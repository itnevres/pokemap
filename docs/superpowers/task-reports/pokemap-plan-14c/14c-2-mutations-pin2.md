# 14C-2 mutation checks

| mutant | result | counts | failing tests |
|---|---|---|---|
| M0 baseline | PASS | Tests  17 passed (17) |  |
| M9 swapTo drops hooks | KILLED | ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 2 ⎯⎯⎯⎯⎯⎯⎯ | test 9: the hooks the hub gives every handler report dirty maps and reload the hub's current project 18924ms; test 9: the hooks the hub gives every handler report dirty maps and reload the hub's current project 2819ms; /node/ packages/server/test/hubReload.test.ts > hub reload seam (gba) > test 9: the hooks the hub gives every handler report dirty maps and reload the hub's current project; /node/ packages/server/test/hubReload.test.ts > hub reload seam (gbc) > test 9: the hooks the hub gives every handler report dirty maps and reload the hub's current project |
