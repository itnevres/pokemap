# Plan 5: rows 1a and 5a (merged)

Merged: 1a (#153), 5a (#150). Text as it stood at `b2d9b69b`.

1. **The "link out" option is mostly built.** The project symbol index maps a script label to its file (`packages/server/src/projectSymbols.ts`), and Add Event already creates and copies scripts (`packages/core/src/addEvent/gbaBuild.ts`, `gbcBuild.ts`). What is missing is the line number and the link.
- (1a) the symbol index returns file and line for a label, both families: `packages/server/src/projectSymbols.ts` and its test, Medium, `npx vitest run --no-file-parallelism packages/server/test/projectSymbols.test.ts`.
- (5a) A pin test that a map with weather-trigger coord events and a secret-base bg event saves byte-identically after an unrelated edit, on a scratch copy: `packages/core/test/write/corpus.test.ts` or a sibling; Low.
- 1a: the symbol index test returns file and line for a label in both families; 1b: the link opens the right file and line, checked live.
- 5a: the pin test passes on a scratch copy.
