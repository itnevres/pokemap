# 14C-5 mutation checks (second run, after review fixes)

| Mutant | Result | First failing tests |
|---|---|---|
| M4 skip the group registration | KILLED | × refuses nothing and warns about nothing 47ms; × plans exactly the eight files, in order 28ms; × new map.bin is six copies of fill 0x3001 (01 30), and is new 29ms |
| M12 include placed before the neighbour line | KILLED | × event_scripts.s includes Delta's scripts right after Alpha's include 32ms; × the include goes after Beta's include and the group after Beta 21ms; × the include goes after the LAST include line (Hall |
| M21 inserted line ignores the neighbour line's own terminator | KILLED | × event_scripts.s with mixed line endings: the new line takes the Alpha line's own bare LF 28ms; FAIL  /node/ packages/core/test/edit/newMap.test.ts > review gaps > event_scripts.s with mixed line end |
| M22 non-planar direction not refused | KILLED | × refuses INVALID_FORM for a connection direction of dive and touches nothing 34ms; FAIL  /node/ packages/core/test/edit/newMap.test.ts > review gaps > refuses INVALID_FORM for a connection direction  |
| M23 fill block not validated | KILLED | × refuses INVALID_FORM for a fill with elevation 99 and touches nothing 32ms; FAIL  /node/ packages/core/test/edit/newMap.test.ts > review gaps > refuses INVALID_FORM for a fill with elevation 99 and  |
| M24 connection key added when key set lacks it dropped | KILLED | × a neighbour with no connections key gets the forward link appended as its last key 27ms; FAIL  /node/ packages/core/test/edit/newMap.test.ts > review gaps > a neighbour with no connections key gets  |
