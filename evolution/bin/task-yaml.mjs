// Minimal YAML subset parser for task.yaml: flat "key: value" pairs plus
// one-level "- item" lists. Deliberately not a general YAML implementation —
// our task metadata never nests deeper. Supports comments and CRLF.
export function parseTaskYaml(text) {
  const out = {};
  let currentList = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("- ")) {
      if (currentList) currentList.push(line.slice(2).trim());
      continue;
    }
    const m = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (!m) continue;
    const [, key, rest] = m;
    if (rest === "") {
      currentList = [];
      out[key] = currentList;
    } else {
      currentList = null;
      out[key] = /^-?\d+(\.\d+)?$/.test(rest) ? Number(rest) : rest;
    }
  }
  return out;
}
