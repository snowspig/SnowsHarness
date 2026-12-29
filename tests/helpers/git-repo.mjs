import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { MODES, childEnv } from "../../scripts/verify-gates.mjs";
import { REPO_ROOT } from "./run-hook.mjs";

// Built at runtime so this file itself never contains a credential-shaped string.
export const fakeKey = () => "gh" + "p_" + "aB3dE5fG7h".repeat(4).slice(0, 36);
export const env = {
  ...childEnv(),
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t",
  GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.autocrlf", GIT_CONFIG_VALUE_0: "false",
};

export function makeRepo(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "githooks-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", env }).trim();
  git("init", "-q", "--template=", "-b", "main");
  const write = (rel, body) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  };
  const commit = (msg) => {
    git("add", "-A");
    git("commit", "-q", "-m", msg);
  };
  const head = () => {
    const branch = fs.readFileSync(path.join(root, ".git/HEAD"), "utf8").trim().slice(5);
    return fs.readFileSync(path.join(root, ".git", branch), "utf8").trim();
  };
  write("a.txt", "one\n");
  commit("init");
  return { root, git, write, commit, head };
}

export function addHookFiles(write) {
  write("githooks/pre-commit", fs.readFileSync(path.join(REPO_ROOT, "githooks/pre-commit")));
  write("githooks/pre-push", fs.readFileSync(path.join(REPO_ROOT, "githooks/pre-push")));
}

export const passing = Object.fromEntries(MODES["pre-commit"].map((n) => [n, async () => ({ ok: true })]));
