---
title: '@nodebraid/validation-api'
description: 渲染器无关的图级校验问题与 Snapshot 值契约。
---

# `@nodebraid/validation-api`

::: warning Package 尚未公开发布
该名称表示当前源码模块边界，不代表可以从 npm 安装。请按 [Quick Start](/guide/quick-start) 从源码验证。
:::

`@nodebraid/validation-api` 定义 `ValidationSeverity`、`ValidationTarget`、`ValidationIssue`、`NodeValidationIssues`、`EdgeValidationIssues` 与 `ValidationSnapshot`，以及只读查询 helper `getNodeValidationIssues`、`getEdgeValidationIssues`、`hasValidationErrors`。

`ValidationSnapshot` 与一个已提交 `documentRevision`、`portGeneration` 和 `ruleGeneration` 对齐，包含 `valid`、分级计数、`failedRuleIds` 与规范排序的问题集合；它不是 Document Entity，也不进入持久化文档。Runtime 规则注册与增量求值属于 [`@nodebraid/plugin-validation`](/modules/plugin-validation)。

本 package 只依赖 `@nodebraid/kernel`，不依赖 Runtime、Port、Session、Interaction、Renderer、DOM 或 `@nodebraid/core`。
