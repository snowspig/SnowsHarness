import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  ALLOW_MARKER,
  decodeBlob,
  isCredentialFile,
  scanCommits,
  scanLine,
  scanStaged,
  scanWorkspace,
  secretGate,
} from "../../scripts/secret-scan.mjs";
import { env, fakeKey, makeRepo } from "../helpers/git-repo.mjs";

test("scanLine finds credentials and ignores placeholders and marked fakes", () => {
  assert.deepEqual(scanLine(`const k = '${fakeKey()}';`), ["GitHub token"]);
  assert.deepEqual(scanLine(`api_key = "${"YOUR_API_KEY_GOES_HERE_123"}"`), []);
  assert.deepEqual(scanLine(`token: "${"some_long_identifier_value"}"`), []);
  assert.deepEqual(scanLine(`${fakeKey()} // ${ALLOW_MARKER}`), []);
  assert.deepEqual(scanLine("-----BEGIN " + "PRIVATE KEY-----"), ["Private key"]);
});

// Fake values are concatenated at runtime so this file holds no secret-shaped string.
test("more token formats are recognized", () => {
  assert.deepEqual(scanLine("token: " + "glpat-" + "AbC1dEf2gHi3jKl4mNo5pQr6"), ["GitLab token"]);
  assert.deepEqual(scanLine("key = " + "sk_live_" + "AbC1dEf2gHi3jKl4"), ["Stripe live key"]);
  assert.deepEqual(scanLine("//registry.npmjs.org/:_authToken=" + "npm_AbC1dEf2gHi3jKl4mNo5"), ["npm token"]);
  assert.deepEqual(
    scanLine("Bearer " + "eyJ" + "hbGciOiJIUzI1NiJ9" + ".eyJ" + "zdWIiOiIxMjM0" + ".x9y8"),
    ["JWT", "Bearer token"],
  );
  assert.deepEqual(scanLine('password: "' + "correcthorsebattery" + '"'), ["Hardcoded password"]);
  assert.deepEqual(scanLine('password: "' + "short" + '"'), []);
  assert.deepEqual(scanLine("password: placeholder_value"), []);
});

test("credential files are recognized by name and templates are allowed", () => {
  for (const f of [
    ".env", "app/.env.local", "id_rsa", "settings.json", "server.pem",
    ".npmrc", ".netrc", ".envrc", "secrets.yaml", "aws/credentials", "db.kdbx",
  ]) {
    assert.ok(isCredentialFile(f), f);
  }
  for (const f of [".env.example", "settings.template.json", "id_rsa.pub", "x/settings.json", "credentials.md", "npmrc"]) {
    assert.ok(!isCredentialFile(f), f);
  }
});

test("decodeBlob decodes UTF-16 with and without BOM and rejects other binary", () => {
  assert.equal(decodeBlob(Buffer.from("abc\n", "utf16le")).text, "abc\n");
  assert.equal(decodeBlob(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("abc\n", "utf16le")])).text, "abc\n");
  const bigEndian = Buffer.from("abc\n", "utf16le");
  bigEndian.swap16();
  assert.equal(decodeBlob(Buffer.concat([Buffer.from([0xfe, 0xff]), bigEndian])).text, "abc\n");
  assert.equal(decodeBlob(Buffer.from("plain text\n")).text, "plain text\n");
  assert.deepEqual(decodeBlob(Buffer.from([0, 1, 2, 3, 4, 5])), { text: null, reason: "binary" });
});

test("scanStaged reports the file and line of an added secret without its value", (t) => {
  const { root, git, write } = makeRepo(t);
  write("dir/b.txt", `ok\n${fakeKey()}\n`);
  git("add", "dir/b.txt");
  const { findings, skipped } = scanStaged(root, env);
  assert.deepEqual(findings, [{ file: "dir/b.txt", line: 2, kind: "GitHub token" }]);
  assert.deepEqual(skipped, []);
  assert.ok(!JSON.stringify(secretGate(findings, skipped)).includes(fakeKey()));
});

test("scanStaged flags credential files by name", (t) => {
  const { root, git, write } = makeRepo(t);
  write(".env", "X=1\n");
  git("add", ".env");
  assert.deepEqual(scanStaged(root, env).findings, [{ file: ".env", line: 0, kind: "Credential file" }]);
});

test("scanStaged ignores removals and unstaged content", (t) => {
  const { root, git, write, commit } = makeRepo(t);
  write("b.txt", `${fakeKey()}\n`);
  commit("secret");
  write("b.txt", "clean\n");
  git("add", "b.txt");
  write("a.txt", `${fakeKey()}\n`);
  assert.deepEqual(scanStaged(root, env), { findings: [], skipped: [] });
});

test("secrets in UTF-16 files are found by staged, commit and workspace scans", (t) => {
  const { root, git, head } = makeRepo(t);
  const base = head();
  fs.writeFileSync(path.join(root, "u16.txt"), Buffer.from(`const t = '${fakeKey()}';\n`, "utf16le"));
  git("add", "u16.txt");
  const expected = [{ file: "u16.txt", line: 1, kind: "GitHub token" }];
  assert.deepEqual(scanStaged(root, env), { findings: expected, skipped: [] });
  git("commit", "-q", "-m", "u16");
  assert.deepEqual(scanCommits(root, [`${base}..HEAD`], env), { findings: expected, skipped: [] });
  fs.writeFileSync(path.join(root, "untracked.u16"), Buffer.from(`${fakeKey()}\n`, "utf16le"));
  // The workspace scan covers uncommitted work only, so the committed file is not repeated.
  assert.deepEqual(scanWorkspace(root, env).findings.map((f) => f.file), ["untracked.u16"]);
});

test("files that cannot be decoded are reported as skipped, not silently ignored", (t) => {
  const { root, git, write, commit } = makeRepo(t);
  write("real.bin", Buffer.from([0, 1, 2, 3, 4, 5]));
  commit("binary");
  const { findings, skipped } = scanCommits(root, ["HEAD"], env);
  assert.deepEqual(findings, []);
  assert.deepEqual(skipped, [{ file: "real.bin", reason: "binary" }]);
  const gate = secretGate(findings, skipped);
  assert.equal(gate.ok, true);
  assert.match(gate.message, /1 file\(s\) skipped as binary: real\.bin/);
});

test("scanCommits and scanWorkspace cover committed, edited and untracked files", (t) => {
  const { root, write, commit, head } = makeRepo(t);
  const base = head();
  write("c.txt", `${fakeKey()}\n`);
  commit("secret");
  write("server.pem", "binary-ish\n");
  commit("pem");
  assert.deepEqual(scanCommits(root, [`${base}..HEAD`], env).findings.map((f) => f.file).sort(), ["c.txt", "server.pem"]);
  write("a.txt", `${fakeKey()}\n`);
  write("new.txt", `${fakeKey()}\n`);
  assert.deepEqual(scanWorkspace(root, env).findings.map((f) => f.file).sort(), ["a.txt", "new.txt"]);
});
