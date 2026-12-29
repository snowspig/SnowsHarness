import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SKILLS = fileURLToPath(new URL("../skills/", import.meta.url));
const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function frontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/.exec(text.replace(/^\uFEFF/, ""));
  assert.ok(m, "SKILL.md must start with a closed YAML frontmatter block");
  const lines = m[1].split(/\r?\n/);
  const fields = {};
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z0-9_-]+):[ \t]*(.*)$/.exec(lines[i]);
    assert.ok(kv, `invalid frontmatter line: ${lines[i]}`);
    let value = kv[2].trim();
    if (/^[>|][-+]?$/.test(value)) {
      const block = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) block.push(lines[++i].trim());
      value = block.join(" ");
    } else if (/^(".*"|'.*')$/.test(value)) {
      value = value.slice(1, -1);
    } else {
      assert.doesNotMatch(value, /: |\s#/, `unquoted YAML value needs quotes: ${value}`);
    }
    assert.ok(!(kv[1] in fields), `duplicate frontmatter key: ${kv[1]}`);
    fields[kv[1]] = value.trim();
  }
  return fields;
}

const dirs = fs.readdirSync(SKILLS, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);

test("skills/ contains at least one skill", () => {
  assert.ok(dirs.length > 0);
});

for (const dir of dirs) {
  test(`skill ${dir} has valid frontmatter`, () => {
    const file = path.join(SKILLS, dir, "SKILL.md");
    assert.ok(fs.existsSync(file), `${dir}/SKILL.md is missing`);
    const { name, description } = frontmatter(fs.readFileSync(file, "utf8"));
    assert.equal(name, dir);
    assert.match(name, NAME);
    assert.ok(description, "description must be non-empty");
  });
}
