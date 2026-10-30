#Requires -Version 5.1
<#
.SYNOPSIS
    Deploys Claude Code harness configuration from this repo to ~/.claude/

.DESCRIPTION
    Copies hooks, rules, commands, and agents from the repository to the
    user's ~/.claude/ directory. Merges settings.json hooks without
    overwriting existing env vars or plugins.

.PARAMETER DryRun
    Show what would be deployed without making changes.

.PARAMETER Force
    Overwrite existing files without prompting.

.EXAMPLE
    .\deploy.ps1              # Interactive deploy
    .\deploy.ps1 -DryRun      # Preview only
    .\deploy.ps1 -Force       # Deploy without prompts
#>

param(
    [switch]$DryRun,
    [switch]$Force,
    [switch]$PruneOrphans
)

$ErrorActionPreference = "Stop"

# --- Paths ---
$RepoRoot = $PSScriptRoot
$ClaudeDir = Join-Path $env:USERPROFILE ".claude"

$Components = @(
    @{ Name = "hooks";    Src = "hooks";    Dest = "hooks";    Filter = "*.js"  },
    @{ Name = "rules";    Src = "rules";    Dest = "rules";    Filter = "*.md"  },
    @{ Name = "commands"; Src = "commands"; Dest = "commands"; Filter = "*.md"  },
    @{ Name = "agents";   Src = "agents";   Dest = "agents";   Filter = "*.md"  }
)

function Write-Status($msg) { Write-Host "[DEPLOY] $msg" -ForegroundColor Cyan }
function Write-Ok($msg)     { Write-Host "[OK]     $msg" -ForegroundColor Green }
function Write-Warn($msg)   { Write-Host "[WARN]   $msg" -ForegroundColor Yellow }
function Write-Fail($msg)   { Write-Host "[FAIL]   $msg" -ForegroundColor Red }

# --- Pre-checks ---
if (-not (Test-Path $ClaudeDir)) {
    Write-Fail "~/.claude/ not found. Is Claude Code installed?"
    exit 1
}

$SettingsFile = Join-Path $ClaudeDir "settings.json"
if (-not (Test-Path $SettingsFile)) {
    Write-Warn "settings.json not found. A template will be created."
}

# --- Deploy files ---
$totalCopied = 0

foreach ($comp in $Components) {
    $srcDir = Join-Path $RepoRoot $comp.Src
    $destDir = Join-Path $ClaudeDir $comp.Dest

    if (-not (Test-Path $srcDir)) {
        Write-Warn "$($comp.Name): source directory not found, skipping"
        continue
    }

    if (-not (Test-Path $destDir)) {
        if ($DryRun) {
            Write-Status "Would create: $destDir"
        } else {
            New-Item -ItemType Directory -Path $destDir -Force | Out-Null
        }
    }

    $files = Get-ChildItem -Path $srcDir -Filter $comp.Filter -Recurse
    foreach ($file in $files) {
        $relativePath = $file.FullName.Substring($srcDir.Length + 1)
        $destPath = Join-Path $destDir $relativePath
        $destParent = Split-Path $destPath -Parent

        if (-not (Test-Path $destParent)) {
            if ($DryRun) {
                Write-Status "Would create: $destParent"
            } else {
                New-Item -ItemType Directory -Path $destParent -Force | Out-Null
            }
        }

        $shouldCopy = $false
        if ((Test-Path $destPath)) {
            $sha = [System.Security.Cryptography.SHA256]::Create()
            $srcHash = [BitConverter]::ToString($sha.ComputeHash([System.IO.File]::ReadAllBytes($file.FullName))) -replace '-',''
            $destHash = [BitConverter]::ToString($sha.ComputeHash([System.IO.File]::ReadAllBytes($destPath))) -replace '-',''
            $sha.Dispose()
            if ($srcHash -ne $destHash) {
                if ($Force) {
                    $shouldCopy = $true
                } elseif (-not $DryRun) {
                    $answer = Read-Host "Overwrite $($comp.Name)/$relativePath? [y/N]"
                    $shouldCopy = ($answer -eq 'y')
                }
            }
        } else {
            $shouldCopy = $true
        }

        if ($shouldCopy -or $DryRun) {
            if ($DryRun) {
                Write-Status "Would copy: $($comp.Name)/$relativePath"
            } else {
                Copy-Item $file.FullName -Destination $destPath -Force
                Write-Ok "$($comp.Name)/$relativePath"
            }
            $totalCopied++
        }
    }
}

# --- Test gate: refuse to deploy a broken harness ---
if (Test-Path (Join-Path $RepoRoot "package.json") -PathType Leaf) {
    Write-Status "Running quality gates (pre-commit)..."
    if ($DryRun) {
        Write-Status "Would run: node scripts/verify-gates.mjs --mode pre-commit"
    } else {
        node (Join-Path $RepoRoot "scripts\verify-gates.mjs") --mode pre-commit
        if ($LASTEXITCODE -ne 0) {
            Write-Fail "Quality gates failed - deploy aborted. Fix or update first."
            exit 1
        }
    }
}

# --- Merge settings.json (deep merge via shared Node script) ---
$TemplateSettings = Join-Path $RepoRoot "settings.template.json"
if (Test-Path $TemplateSettings) {
    Write-Status "Merging hook registrations into settings.json..."

    if ($DryRun) {
        Write-Status "Would deep-merge template hooks/env/permissions into $SettingsFile"
    } else {
        if (-not (Test-Path $SettingsFile)) {
            # First install on this machine: start from the template.
            Copy-Item $TemplateSettings -Destination $SettingsFile
            Write-Warn "Created $SettingsFile from template - fill in env values!"
        }
        $Merger = Join-Path $RepoRoot "scripts/merge-settings.mjs"
        $Pshell = if ($env:OS -eq "Windows_NT") { "1" } else { "0" }
        node $Merger $SettingsFile $TemplateSettings $SettingsFile "--pshell=$Pshell"
        if ($LASTEXITCODE -ne 0) {
            Write-Fail "Settings merge failed - aborting."
            exit 1
        }
        Write-Ok "Settings deep-merged (env/permissions/mcp preserved, hooks at command level)"
    }
}

# --- Orphan report: deployed hook files that no longer exist in the repo ---
$RepoHookDir = Join-Path $RepoRoot "hooks"
if ((Test-Path $RepoHookDir) -and (Test-Path (Join-Path $ClaudeDir "hooks"))) {
    $repoHookNames = (Get-ChildItem $RepoHookDir -Recurse -File -Filter "*.js").Name
    $orphans = Get-ChildItem (Join-Path $ClaudeDir "hooks") -Recurse -File -Filter "*.js" |
        Where-Object { $repoHookNames -notcontains $_.Name }
    if ($orphans) {
        if ($PruneOrphans) {
            foreach ($o in $orphans) {
                if ($DryRun) {
                    Write-Status "Would remove orphan: $($o.Name)"
                } else {
                    Write-Warn "Removing orphan: $($o.Name)"
                    Remove-Item $o.FullName -Force
                }
            }
        } else {
            Write-Warn "Orphaned hook files (in ~/.claude/hooks but not in repo - delete manually if unused, or redeploy with -PruneOrphans):"
            $orphans | ForEach-Object { Write-Host "    $($_.Name)" -ForegroundColor Yellow }
        }
    }
}

# --- Summary ---
if ($DryRun) {
    Write-Host ""
    Write-Status "Dry run complete. $totalCopied files would be deployed."
    Write-Status "Run without -DryRun to apply."
} else {
    Write-Host ""
    Write-Ok "Deploy complete. $totalCopied files deployed."
    Write-Host ""
    Write-Status "Next steps:"
    Write-Host "  1. Review settings.json for hooks and env vars"
    Write-Host "  2. Run /harness-check to verify everything"
    Write-Host "  3. Install plugins: /plugin install <name>"
}
