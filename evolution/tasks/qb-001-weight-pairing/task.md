# Self-comparison reports spurious weight drift

## Symptom
The repair pipeline's artifact differ reports weight_max_delta = 0.0175
when comparing a snapshot AGAINST ITSELF. A self-comparison must be exactly
0.0. classify() therefore flags signal_shift on identical files.

## Domain facts
- Snapshot weights are stored as (cluster, symbol) rows.
- In the real schema some symbols belong to several clusters (one symbol
  appears in 5 of the clusters).
- The current pairing logic matches weight rows by symbol alone, so a
  multi-cluster symbol cross-products and between-cluster weight
  differences get counted as drift.
- The weight-diff logic and its severity classification live in the repair
  differ module (find it under src/ via the repair pipeline imports).

## Expected behavior
- Comparing any snapshot to itself yields weight_max_delta == 0.0.
- Genuine weight changes must still be detected.
- Do not special-case self-comparison; fix the pairing logic itself.
