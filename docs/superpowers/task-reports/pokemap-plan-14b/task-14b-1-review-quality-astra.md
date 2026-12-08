QUALITY: APPROVED

Checked mask arithmetic, role labels, weighted distance and tie-breaking, duplicates, single-pass iterator consumption, strict indexing, browser imports, and CRLF fixture parsing.

Numeric inputs undergo JavaScript bitwise coercion; mapped candidates are compared and returned literally, so callers must supply canonical masks. No correctness defect found within that contract.

The subset test is deterministic and checks nearest-distance and tie invariants; separate hand-computed cases anchor the distance function. No vacuous assertions, dead code, or concrete hot-path performance problem found.

Read-only review; no tests or builds run.