import { test } from "node:test";
import assert from "node:assert/strict";
import { runHook } from "../helpers/run-hook.mjs";

test("completes fast with health checks disabled", () => {
  const t0 = Date.now();
  const r = runHook("hooks/session-start.js", {}, { env: { SNOWS_HEALTH_CHECKS: "0" } });
  const elapsed = Date.now() - t0;
  assert.equal(r.exitCode, 0);
  assert.match(r.stderr, /Session Start/);
  assert.ok(elapsed < 2500, `took ${elapsed}ms — jitter sleep not removed?`);
});

test("unreachable router is reported honestly", () => {
  const r = runHook("hooks/session-start.js", {}, {
    env: { SNOWS_HEALTH_CHECKS: "1", SNOWS_ROUTER_URL: "http://127.0.0.1:1" },
  });
  assert.match(r.stderr, /SnowsRouter:.*(unreachable|NOT RUNNING)/i);
  assert.doesNotMatch(r.stderr, /SnowsRouter: OK/);
});
