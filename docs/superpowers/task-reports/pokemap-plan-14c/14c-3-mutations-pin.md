# 14C-3 mutation checks

| Mutant | Result | First failing tests |
|---|---|---|
| M10 placement overlap ignores component | KILLED | × ignores a map of another component even when the new rectangle reaches its world position 7ms; FAIL  /node/ packages/core/test/edit/connections.test.ts > checkNewConnection (stub world A, B, D) > ig |
