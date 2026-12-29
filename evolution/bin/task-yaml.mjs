// Minimal YAML subset parser for task.yaml: flat "key: value" pairs plus
// one-level "- item" lists. Deliberately not a general YAML implementation —
// our task metadata never nests deeper. Supports comments and CRLF.
//
// Inline comments are stripped: "timeout_s: 900  # why" must yield the number
// 900, not the string "900  # why" (which would silently NaN every numeric
// gate downstream — timeout, cost budget).
// Git commit-ish fields stay strings: an all-digit short hash with a leading
// zero (0123456) would otherwise lose it and point at no commit.
const STRING_KEYS = new Set(["id", "domain", "repo", "pre_commit", "fix_commit", "verify_cmd"]);

export function parseTaskYaml(text) {
  const out = {};
  let currentList = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("- ")) {
      if (currentList) currentList.push(stripInlineComment(line.slice(2).trim()));
      continue;
    }
    const m = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (!m) continue;
    const [, key, rest] = m;
    const value = stripInlineComment(rest.trim());
    if (value === "") {
      currentList = [];
      out[key] = currentList;
    } else {
      currentList = null;
      out[key] = !STRING_KEYS.has(key) && /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : value;
    }
  }
  return out;
}

// Cut a trailing "# comment" that starts after whitespace and is outside
// quotes. "a#b" and "https://x/#frag" keep their hash.
function stripInlineComment(value) {
  let quote = null;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === "#" && (i === 0 || /\s/.test(value[i - 1]))) {
      return value.slice(0, i).trim();
    }
  }
  return value;
}
