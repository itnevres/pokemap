Verdict: **Pass for the scoped fixes, with one residual ordering issue and two nits.** Static review only; no commands, tests, or edits.

1. **Should-fix — library changes can still bypass the loading guard.** `packages/ui/src/shared/PatternPanel.tsx:101,163`: start a create against library A, switch to B while B’s GET is pending, then resolve A’s create. Its unguarded completion populates `patterns`, making `listLoading` false before B settles. B’s response subsequently overwrites that state. Associate mutation completions and loading state with the current library generation; test this deferred sequence. This is a pre-existing residual race, not a blocker for the explicitly scoped first-load fix.

2. **Nit — inaccurate corruption comment.** `packages/core/src/world/patterns.ts:120`: duplicate **names** do not make DELETE/PATCH target the wrong entry; those routes select by ID. Explain duplicate IDs as ambiguous addressing and duplicate names as violating the naming invariant.

3. **Nit — Unicode boundary coverage is missing.** `packages/core/test/world/patterns.test.ts:95`: add Unicode whitespace and astral-character cases, including 32 emoji accepted versus 33 rejected. The implementation correctly matches the route’s UTF-16 `.length`; existing ASCII tests do not preserve that distinction.

The Escape marker correctly precedes React’s bubble handler, StrictMode list cleanup suppresses stale GET results, and string validation precedes the Set checks. The added row attribute introduces no accessibility semantics change; the loading hint remains readable text.