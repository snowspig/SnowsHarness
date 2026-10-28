# Memory Palace (brief)

Cross-session memory lives in `~/.claude/projects/<project>/memory/`:
- `MEMORY.md` — active context (L1); `identity.md` — who the user is (L0)
- `wings/<topic>/{facts,events,preferences}.md` — topic memory (L2)

When the user says "remember X": decide the wing + type, write with the
`## Title` + `**Date**` + `**Status**` format, mark critical facts with ★
and surface them in MEMORY.md Active Context. Full protocol: run `/memory`.

Why: the full protocol cost ~6.4KB resident in every session for a rarely
exercised path. Remove this pointer when a native memory system exists.
