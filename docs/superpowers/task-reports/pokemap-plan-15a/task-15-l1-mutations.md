## M1 breakpoint 1031 -> 1030 (literal changed, widths not)
exit=1 (KILLED)
Test Files  1 failed | 1 passed (2)
Tests  1 failed | 26 passed (27)
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯
FAIL  |ui| packages/ui/test/styles.test.ts > styles.css > shows the tree toggle only below the sum of the three declared minimums

## M2 canvas min-width 480 -> 500 (a declared width changed, breakpoint not)
exit=1 (KILLED)
Test Files  1 failed | 1 passed (2)
Tests  1 failed | 26 passed (27)
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯
FAIL  |ui| packages/ui/test/styles.test.ts > styles.css > shows the tree toggle only below the sum of the three declared minimums

## M3 toggle never shown (display: none inside the media block)
exit=1 (KILLED)
Test Files  1 failed | 1 passed (2)
Tests  1 failed | 26 passed (27)
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯
FAIL  |ui| packages/ui/test/styles.test.ts > styles.css > shows the tree toggle only below the sum of the three declared minimums

## M4 Escape key ignored (checks Enter)
exit=1 (KILLED)
Test Files  1 failed | 1 passed (2)
Tests  3 failed | 24 passed (27)
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 3 ⎯⎯⎯⎯⎯⎯⎯
FAIL  |ui| packages/ui/test/shell/treeToggle.test.tsx > tree toggle (L1) > Escape closes an open drawer
FAIL  |ui| packages/ui/test/shell/treeToggle.test.tsx > tree toggle (L1) > Escape with focus inside the drawer returns focus to the toggle
FAIL  |ui| packages/ui/test/shell/treeToggle.test.tsx > tree toggle (L1) > an Escape while a modal is mounted leaves the drawer open (the dialog owns the key)

## M5 drops the defaultPrevented guard
exit=1 (KILLED)
Test Files  1 failed | 1 passed (2)
Tests  1 failed | 26 passed (27)
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯
FAIL  |ui| packages/ui/test/shell/treeToggle.test.tsx > tree toggle (L1) > an Escape another handler already claimed leaves the drawer open

## M6 aria-expanded inverted
exit=1 (KILLED)
Test Files  1 failed | 1 passed (2)
Tests  4 failed | 23 passed (27)
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 4 ⎯⎯⎯⎯⎯⎯⎯
FAIL  |ui| packages/ui/test/shell/treeToggle.test.tsx > tree toggle (L1) > Escape closes an open drawer
FAIL  |ui| packages/ui/test/shell/treeToggle.test.tsx > tree toggle (L1) > choosing a map in the tree closes the drawer
FAIL  |ui| packages/ui/test/shell/treeToggle.test.tsx > tree toggle (L1) > click opens the drawer; a second click closes it
FAIL  |ui| packages/ui/test/shell/treeToggle.test.tsx > tree toggle (L1) > starts closed: aria-expanded=false and no --open class

## M7 choosing a map no longer closes the drawer
exit=1 (KILLED)
Test Files  1 failed | 1 passed (2)
Tests  1 failed | 26 passed (27)
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯
FAIL  |ui| packages/ui/test/shell/treeToggle.test.tsx > tree toggle (L1) > choosing a map in the tree closes the drawer

## M8 modal guard removed
exit=1 (KILLED)
Test Files  1 failed | 1 passed (2)
Tests  1 failed | 26 passed (27)
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯
FAIL  |ui| packages/ui/test/shell/treeToggle.test.tsx > tree toggle (L1) > an Escape while a modal is mounted leaves the drawer open (the dialog owns the key)

## M9 text-field guard removed
exit=1 (KILLED)
Test Files  1 failed | 1 passed (2)
Tests  1 failed | 26 passed (27)
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯
FAIL  |ui| packages/ui/test/shell/treeToggle.test.tsx > tree toggle (L1) > an Escape typed in a text field inside the drawer leaves it open

## M10 focus not returned to the toggle
exit=1 (KILLED)
Test Files  1 failed | 1 passed (2)
Tests  1 failed | 26 passed (27)
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯
FAIL  |ui| packages/ui/test/shell/treeToggle.test.tsx > tree toggle (L1) > Escape with focus inside the drawer returns focus to the toggle

## M11 Escape handler never closes
exit=1 (KILLED)
Test Files  1 failed | 1 passed (2)
Tests  3 failed | 24 passed (27)
⎯⎯⎯⎯⎯⎯⎯ Failed Tests 3 ⎯⎯⎯⎯⎯⎯⎯
FAIL  |ui| packages/ui/test/shell/treeToggle.test.tsx > tree toggle (L1) > Escape closes an open drawer
FAIL  |ui| packages/ui/test/shell/treeToggle.test.tsx > tree toggle (L1) > Escape with focus inside the drawer returns focus to the toggle
FAIL  |ui| packages/ui/test/shell/treeToggle.test.tsx > tree toggle (L1) > an Escape while a modal is mounted leaves the drawer open (the dialog owns the key)
