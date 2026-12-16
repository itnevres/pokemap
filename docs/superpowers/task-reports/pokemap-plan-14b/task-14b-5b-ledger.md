# Task 14B-5b ledger: brush table editor

Tier: **Medium** (UI components; role table logic is covered by automatic tests: assign, T17 fill mapping, validation, save bodies). One combined spec-and-quality review. Stacked on 14B-5a (PR #139, branch `claude/pensive-gagarin-475980`).

## Routing (no Codex, user directive)

- Brief: `OVERNIGHT\h-14b-tools\brief-14b-5b.md`. `chain.py --tier sonnet --no-codex` (free hops, then Claude Sonnet floor). Trivial `--verify` (tests/typecheck need the shared lock, queue is hours long); conductor verifies through the lock.
