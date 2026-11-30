What this change does: Cleanly rebases the align/distribute selection feature for the private Basic SVG Examples Application (examples/app) onto main (8192a03ec6be), preserving Layout Direction while committing node moves atomically via moveNodesCommand with bilingual toolbar controls and unit/Chromium tests.

Verified on rebased commit (6d981bae):
- Rebase conflict resolutions: package.json preserves layout-direction.browser.ts and appends align-distribute.browser.ts (6 Chromium suites); basic-svg.tsx preserves <Fragment key={generation}> and <LayoutDirectionControl> alongside <SelectionArrange> (+3 lines); basic-svg.browser.ts matches [data-example-control] order.
- Implementation & tests blobs for align-distribute.ts, selection-arrange.tsx, align-distribute.test.ts, and align-distribute.browser.ts are identical to the previously verified pass.
- pr-risk floor: examples/app/package.json triggers high path floor.

Verdict: passed.