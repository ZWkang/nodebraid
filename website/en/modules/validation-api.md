---
title: '@nodebraid/validation-api'
description: Renderer-independent graph validation issue and Snapshot value contracts.
---

# `@nodebraid/validation-api`

::: warning Package is not publicly released
This name describes the current source boundary; it is not an npm installation claim. Use the source checkout in the [Quick Start](/en/guide/quick-start).
:::

`@nodebraid/validation-api` defines `ValidationSeverity`, `ValidationTarget`, `ValidationIssue`, `NodeValidationIssues`, `EdgeValidationIssues`, and `ValidationSnapshot`, plus the pure lookup helpers `getNodeValidationIssues`, `getEdgeValidationIssues`, and `hasValidationErrors`.

A `ValidationSnapshot` is aligned with one committed `documentRevision`, `portGeneration`, and `ruleGeneration`, carrying `valid`, severity counts, `failedRuleIds`, and canonically sorted issue collections. These values are not Document entities or persisted state. Runtime rule registration and incremental evaluation belong to [`@nodebraid/plugin-validation`](/en/modules/plugin-validation).

The package depends only on `@nodebraid/kernel`, not Runtime, Port, Session, Interaction, Renderer, DOM, or `@nodebraid/core`.
