What this change does: Adds a bilingual LR/TB layout-direction toggle (LayoutDirectionControl) to the Basic SVG Example toolbar, forwards the chosen direction to exampleLayoutCommand only on manual Auto layout, resets selection on Reset example, updates the control-nodebraid capability map, and adds unit + real Chromium browser tests.

Re-review verification (head 2d07712):
1. Duplicate sibling key resolved (basic-svg.tsx:126-149): <Fragment key={generation}> wraps <NodeCreation> and <CanvasToolbar> with both redundant child keys removed.
2. Language-switch ready race resolved (layout-direction.browser.ts:296-317): waitForHeading requires both expected h1 text and [data-example-status] === 'ready'.
3. Capability map updated (capabilities.md:19-70): lists all five Basic SVG browser suites, documents LR/TB direction group and selectors, and links both new test files.

Nice to have (non-blocking): Possible Duplicated Code smell in layout-direction.browser.ts CDP/DOM helpers matching existing per-suite pattern.

Verdict: passed.