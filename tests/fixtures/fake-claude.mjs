// tests/fixtures/fake-claude.mjs
// Minimal claude CLI double: ignores argv, prints a result envelope with a
// nonzero cost so cost-ledger accounting can be verified without an API.
console.log(JSON.stringify({
  type: "result",
  is_error: false,
  result: '{"pick":"B","scores":{"A":1,"B":4},"reasons":"fake judge prefers B"}',
  total_cost_usd: 0.42,
  num_turns: 2,
  duration_ms: 100,
  session_id: "fake",
}));
