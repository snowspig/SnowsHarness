## 2026-10-29 — adopted harness change

- rules/common/dry-marker.md: add marker rule

Why: the mock always produces a valid proposal

Generalization: mock proposals generalize to every task equally, which is why this is only for dry runs

Evidence: qb-001 base=false cand=true, sh-001 base=false cand=true (cost $0.00)
## 2026-10-30 — adopted harness change

- rules/common/testing.md: add one Principle — "Trust a green run only when tests exercised the code you changed."
- rules/python/patterns.md: add short section "Verify What You Test" — check `module.__file__` points at the edited copy before citing a green run; editable installs and sibling worktrees shadow the edited tree, scope the run with `PYTHONPATH=src`.

Why: In the qb-001 run, the RED/GREEN evidence was valid only because the session improvised a check nothing in the harness asked for: it discovered its pytest runs were resolving to the main checkout's editable install rather than the worktree's code, and had to re-run with `PYTHONPATH=src` ("Tests ran with `PYTHONPATH=src` so they import this worktree's code, not the main checkout's editable install"). Two consequences are visible in the evidence: turns were spent discovering the shadowing mid-run, and — the reliability hazard — a session that misses it cites a green suite computed against stale, unfixed code as proof, or chases a phantom RED that persists after a correct fix. Both recorded runs passed, so this is not a repair of a failure; it converts an improvised compensation into a standing, cheap check performed before test output is trusted. sh-001 is unaffected (its fixture tests resolve locally), so the rule is safe where the trap is absent.

Generalization: Any environment where the tested artifact resolves through a search path or install step rather than the literal edited file — Python editable installs, sibling worktrees, symlinked packages, stale build artifacts — silently redirects a test run, and the redirection is invisible in the pass/fail output itself. The principle: a passing run is evidence only if it exercised the code you changed, so confirm the resolved target before citing the run; failing that, re-scope the run to your copy. It holds for any src-layout Python repo sitting beside an installed copy of itself, and for the non-Python analogues where a resolved-path/artifact check serves the same purpose.

Evidence: qb-001 base=true cand=true, sh-001 base=true cand=true (cost $3.20)
