---
title: '@nodebraid/plugin-validation'
description: Activation-scoped 增量图级校验 Runtime Plugin。
---

# `@nodebraid/plugin-validation`

::: warning Package 尚未公开发布
该名称表示当前源码模块边界，不代表可以从 npm 安装。请按 [Quick Start](/guide/quick-start) 从源码验证。
:::

`validationPlugin` 静态依赖 `kernelService` 与 `portService`，为单个 Canvas Runtime 提供窄 `validationService`（`register`、`getSnapshot`、`subscribe`）。该能力按需安装，不打包进 `@nodebraid/preset-basic`，也不依赖 Renderer、Session、Interaction 或 DOM。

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

规则支持 `node`、`edge` 与 `graph` 三种作用域：`node` 与 `edge` 规则在 Document 提交时按 `ChangeSet` 仅增量重算受影响实体（含受影响 Node 的关联边），在 `portGeneration` 变化时全量对齐重算。规则必须同步执行；抛错、返回 thenable 或畸形结果按单条规则隔离并通过宿主 Diagnostics 上报，记入 `failedRuleIds`，不阻塞 Kernel 提交且保留其他健康规则结果。
