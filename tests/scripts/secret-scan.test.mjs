import { test } from "node:test";
import assert from "node:assert/strict";
import { ALLOW_MARKER, isCredentialFile, scanCommits, scanLine, scanStaged, scanWorkspace, secretGate } from "../../scripts/secret-scan.mjs";
import { env, fakeKey, makeRepo } from "../helpers/git-repo.mjs";

test("scanLine finds credentials and ignores placeholders and marked fakes", () => {
  assert.deepEqual(scanLine(`const k = '${fakeKey()}';`), ["GitHub token"]);
  assert.deepEqual(scanLine(`api_key = "${"YOUR_API_KEY_GOES_HERE_123"}"`), []);
  assert.deepEqual(scanLine(`token: "${"some_long_identifier_value"}"`), []);
  assert.deepEqual(scanLine(`${fakeKey()} // ${ALLOW_MARKER}`), []);
  assert.deepEqual(scanLine("-----BEGIN " + "PRIVATE KEY-----"), ["Private key"]);
});

test("credential files are recognized by name and templates are allowed", () => {
  for (const f of [".env", "app/.env.local", "id_rsa", "settings.json", "server.pem"]) assert.ok(isCredentialFile(f), f);
  for (const f of [".env.example", "settings.template.json", "id_rsa.pub", "x/settings.json"]) assert.ok(!isCredentialFile(f), f);
});

test("scanStaged reports the file and line of an added secret without its value", (t) => {
  const { root, git, write } = makeRepo(t);
  write("dir/b.txt", `ok\n${fakeKey()}\n`);
  git("add", "dir/b.txt");
  const findings = scanStaged(root, env);
  assert.deepEqual(findings, [{ file: "dir/b.txt", line: 2, kind: "GitHub token" }]);
  assert.ok(!JSON.stringify(secretGate(findings)).includes(fakeKey()));
});

test("scanStaged ignores removals and unstaged content", (t) => {
  const { root, git, write, commit } = makeRepo(t);
  write("b.txt", `${fakeKey()}\n`);
  commit("secret");
  write("b.txt", "clean\n");
  git("add", "b.txt");
  write("a.txt", `${fakeKey()}\n`);
  assert.deepEqual(scanStaged(root, env), []);
});

test("scanCommits and scanWorkspace cover committed, edited and untracked files", (t) => {
  const { root, write, commit, head } = makeRepo(t);
  const base = head();
  write("c.txt", `${fakeKey()}\n`);
  commit("secret");
  write("server.pem", "binary-ish\n");
  commit("pem");
  assert.deepEqual(scanCommits(root, [`${base}..HEAD`], env).map((f) => f.file).sort(), ["c.txt", "server.pem"]);
  write("a.txt", `${fakeKey()}\n`);
  write("new.txt", `${fakeKey()}\n`);
  assert.deepEqual(scanWorkspace(root, env).map((f) => f.file).sort(), ["a.txt", "new.txt"]);
});
