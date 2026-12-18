---
title: '@nodebraid/plugin-validation'
description: Activation-scoped incremental graph validation Runtime Plugin.
---

# `@nodebraid/plugin-validation`

::: warning Package is not publicly released
This name describes the current source boundary; it is not an npm installation claim. Use the source checkout in the [Quick Start](/en/guide/quick-start).
:::

`validationPlugin` statically requires `kernelService` and `portService` and provides one narrow `validationService` (`register`, `getSnapshot`, `subscribe`) per Canvas Runtime. It is installed on demand, is not bundled in `@nodebraid/preset-basic`, and has no Renderer, Session, Interaction, or DOM dependencies.

```ts
import { createValidationRulePlugin } from '@nodebraid/plugin-validation';

const requiredLabelRule = createValidationRulePlugin({
  id: 'acme.required-label',
  scope: 'node',
  validate({ node }) {
    const label = (node.data as { label?: string } | null)?.label;
    return label ? [] : [{ code: 'MISSING_LABEL', severity: 'error', message: 'Node requires a label.' }];
  },
});
```

Rules declare a `node`, `edge`, or `graph` scope. On Document commits, `node` and `edge` rules incrementally re-evaluate only affected entities (including incident edges of changed nodes), while `portGeneration` changes trigger aligned re-evaluation. Rules must run synchronously; throwing, returning a thenable, or returning malformed findings is isolated per rule via host diagnostics and recorded in `failedRuleIds` without blocking Kernel commits or affecting healthy rules.
