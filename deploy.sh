#!/usr/bin/env bash
# deploy.sh — Bash deploy script for SnowsHarness
# Equivalent to deploy.ps1 for Linux/macOS
#
# Usage:
#   ./deploy.sh              # Interactive deploy
#   ./deploy.sh --dry-run    # Preview only
#   ./deploy.sh --force      # Deploy without prompts

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CLAUDE_DIR="$HOME/.claude"
FORCE=false
DRY_RUN=false
PRUNE_ORPHANS=false

# Parse arguments
for arg in "$@"; do
  case "$arg" in
    --dry-run|-n) DRY_RUN=true ;;
    --force|-f)   FORCE=true ;;
    --prune-orphans) PRUNE_ORPHANS=true ;;
    --help|-h)
      echo "Usage: $0 [--dry-run|--force]"
      echo "  --dry-run, -n   Preview what will change"
      echo "  --force, -f     Deploy without prompts"
      exit 0
      ;;
    *) echo "Unknown argument: $arg"; exit 1 ;;
  esac
done

# Logging functions
log_status() { echo "[DEPLOY] $1"; }
log_ok()     { echo "[OK]     $1"; }
log_warn()   { echo "[WARN]   $1" >&2; }
log_fail()   { echo "[FAIL]   $1" >&2; }

# Pre-checks
if [[ ! -d "$CLAUDE_DIR" ]]; then
  log_fail "~/.claude/ not found. Is Claude Code installed?"
  exit 1
fi

SETTINGS_FILE="$CLAUDE_DIR/settings.json"
if [[ ! -f "$SETTINGS_FILE" ]]; then
  log_warn "settings.json not found. A template will be created."
fi

# SHA-256 hash function
sha256_file() {
  if command -v sha256sum &>/dev/null; then
    sha256sum "$1" | cut -d' ' -f1
  elif command -v shasum &>/dev/null; then
    shasum -a 256 "$1" | cut -d' ' -f1
  else
    echo "different"
  fi
}

# Components to deploy
declare -A COMPONENTS
COMPONENTS[hooks]="*.js"
COMPONENTS[rules]="*.md"
COMPONENTS[commands]="*.md"
COMPONENTS[agents]="*.md"

# Deploy files
total_copied=0

for name in hooks rules commands agents; do
  filter="${COMPONENTS[$name]}"
  src_dir="$SCRIPT_DIR/$name"
  dest_dir="$CLAUDE_DIR/$name"

  [[ -d "$src_dir" ]] || continue

  if [[ ! -d "$dest_dir" ]]; then
    if $DRY_RUN; then
      log_status "Would create: $dest_dir"
    else
      mkdir -p "$dest_dir"
    fi
  fi

  while IFS= read -r -d '' file; do
    rel_path="${file#$src_dir/}"
    dest_path="$dest_dir/$rel_path"
    dest_parent="$(dirname "$dest_path")"

    [[ -d "$dest_parent" ]] || mkdir -p "$dest_parent"

    should_copy=false
    if [[ -f "$dest_path" ]]; then
      src_hash="$(sha256_file "$file")"
      dest_hash="$(sha256_file "$dest_path")"
      if [[ "$src_hash" != "$dest_hash" ]]; then
        if $FORCE; then
          should_copy=true
        elif ! $DRY_RUN; then
          read -rp "Overwrite $name/$rel_path? [y/N] " answer
          [[ "$answer" =~ ^[yY]$ ]] && should_copy=true
        fi
      fi
    else
      should_copy=true
    fi

    if $should_copy; then
      if $DRY_RUN; then
        log_status "Would copy: $name/$rel_path"
      else
        cp "$file" "$dest_path"
        log_ok "$name/$rel_path"
      fi
      ((total_copied++)) || true
    fi
  done < <(find "$src_dir" -name "$filter" -type f -print0)
done

# Test gate: refuse to deploy a broken harness
if [[ -f "$SCRIPT_DIR/package.json" ]]; then
  log_status "Running quality gates (pre-commit)..."
  if $DRY_RUN; then
    log_status "Would run: node scripts/verify-gates.mjs --mode pre-commit"
  else
    node "$SCRIPT_DIR/scripts/verify-gates.mjs" --mode pre-commit \
      || { log_fail "Quality gates failed - deploy aborted."; exit 1; }
  fi
fi

# Merge settings.json (deep merge via shared Node script — same code path as
# deploy.ps1, so both platforms produce identical results).
TEMPLATE_FILE="$SCRIPT_DIR/settings.template.json"
if [[ -f "$TEMPLATE_FILE" ]]; then
  log_status "Merging hook registrations into settings.json..."

  if $DRY_RUN; then
    log_status "Would deep-merge template hooks/env/permissions into $SETTINGS_FILE"
  else
    if [[ ! -f "$SETTINGS_FILE" ]]; then
      cp "$TEMPLATE_FILE" "$SETTINGS_FILE"
      log_ok "Created settings.json from template"
    fi
    if [[ "$(uname -s)" == "Linux" || "$(uname -s)" == "Darwin" ]]; then
      PSHELL_VAL="0"
    else
      PSHELL_VAL="1"
    fi

    node "$SCRIPT_DIR/scripts/merge-settings.mjs" \
      "$SETTINGS_FILE" "$TEMPLATE_FILE" "$SETTINGS_FILE" "--pshell=$PSHELL_VAL"

    log_ok "settings.json deep-merged (env/permissions/mcp preserved, hooks at command level)"
  fi
fi

# Orphan report (and optional prune) for deployed hook files not in the repo
if [[ -d "$SCRIPT_DIR/hooks" && -d "$CLAUDE_DIR/hooks" ]]; then
  ORPHANS=$(comm -23 \
    <(find "$CLAUDE_DIR/hooks" -name '*.js' -type f -exec basename {} \; | sort -u) \
    <(find "$SCRIPT_DIR/hooks" -name '*.js' -type f -exec basename {} \; | sort -u))
  if [[ -n "$ORPHANS" ]]; then
    if $PRUNE_ORPHANS; then
      echo "$ORPHANS" | while read -r f; do
        log_warn "Removing orphan: $f"
        rm -f "$CLAUDE_DIR/hooks/$f"
      done
    else
      log_warn "Orphaned hook files (in ~/.claude/hooks but not in repo - delete manually if unused, or redeploy with --prune-orphans):"
      echo "$ORPHANS" | sed 's/^/    /'
    fi
  fi
fi

# Summary
echo ""
if $DRY_RUN; then
  log_status "Dry run complete. $total_copied files would be deployed."
  log_status "Run without --dry-run to apply."
else
  log_ok "Deploy complete. $total_copied files deployed."
  echo ""
  log_status "Next steps:"
  echo "  1. Review settings.json for hooks and env vars"
  echo "  2. Run /harness-check to verify everything"
  echo "  3. Install plugins: /plugin install <name>"
fi
