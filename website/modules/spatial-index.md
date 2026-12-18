---
title: '@nodebraid/spatial-index'
description: NodeBraid 零运行期、零 DOM 依赖的增量 AABB 空间索引与确定性区域查询契约。
---

# `@nodebraid/spatial-index`

`@nodebraid/spatial-index` 是一个零运行期依赖、零 DOM 依赖、无副作用的叶子 package。它提供跨后端可复用的 2D 轴对齐包围盒（AABB）空间索引，用于加速矩形范围查询与带容差点查询，并始终按规范 ID 升序返回确定性结果。

::: warning Package 尚未公开发布
该名称表示当前源码模块边界，不代表可以从 npm 安装。请按 [Quick Start](/guide/quick-start) 从源码验证。
:::

## 解决的问题

当画布规模增长到数千个 Node 与 Edge 时，线性扫描区域查询和命中测试会成为主要瓶颈。`@nodebraid/spatial-index` 将空间检索抽离为独立于 Kernel 权威状态与具体 Renderer DOM 的纯派生结构：

- 统一 `WorldBounds`（`minX/minY/maxX/maxY`）与 `SpatialEntry<Id>` 几何边界表达；
- 同时支持一次性 `bulkLoad()` 与增量 `insert()`、`update()`、`remove()`、`clear()`；
- 闭区间相交语义支持负坐标、零面积点/线包围盒以及带非负容差的点查询；
- 所有查询结果按 UTF-16 规范 ID 升序返回，与暴力扫描保持 100% 一致。

## 何时使用

- 在具体 Renderer（如 [`@nodebraid/renderer-svg`](/modules/renderer-svg)）中加速节点、端口、锚点与连线的命中测试粗筛或视口裁剪。
- 在 [`@nodebraid/kernel`](/modules/kernel) 等纯图查询层中按需惰性构建 revision-bound 的 Node 区域索引。
- 在应用或插件中对自定义世界坐标矩形执行高性能、可重复的 2D 空间检索。

普通应用也可以直接从 [`@nodebraid/core`](/modules/core) 使用同一组重导出。需要零 Runtime 依赖的底层模块应直接依赖 `@nodebraid/spatial-index`。

## 提供能力

- `createSpatialIndex<Id extends string = string>()`：创建空的增量 `SpatialIndex<Id>` 实例。
- `WorldBounds`：以有限数值 `minX <= maxX`、`minY <= maxY` 表达的世界坐标闭区间包围盒。
- `SpatialEntry<Id>`：绑定唯一非空字符串 `id` 与 `bounds` 的索引条目。
- `SpatialIndex<Id>`：提供 `insert`、`update`、`remove`、`bulkLoad`、`queryRect`、`queryPoint` 与 `clear` 同步操作。

## 依赖与组合

```text
@nodebraid/kernel ─────────▶ @nodebraid/spatial-index
@nodebraid/renderer-svg ───▶ @nodebraid/spatial-index
@nodebraid/core ───────────▶ re-export only
```

该 package 没有任何运行时或 DOM 依赖，也不了解 Kernel Document、Session、Plugin Host 或具体渲染树。调用方决定何时构建、增量更新或丢弃索引；索引条目属于派生数据，不会修改调用方传入的对象。

## 公共入口

| 类别 | 公共入口                                      |
| ---- | --------------------------------------------- |
| 工厂 | `createSpatialIndex`                          |
| 类型 | `WorldBounds`、`SpatialEntry`、`SpatialIndex` |

Package 只有一个公开子路径：`@nodebraid/spatial-index`。

```ts
import { createSpatialIndex, type WorldBounds } from '@nodebraid/spatial-index';

const index = createSpatialIndex<string>();
index.bulkLoad([
  { id: 'b', bounds: { minX: 100, minY: 0, maxX: 180, maxY: 60 } },
  { id: 'a', bounds: { minX: 0, minY: 0, maxX: 80, maxY: 60 } },
]);

const rect: WorldBounds = { minX: -10, minY: -10, maxX: 120, maxY: 40 };
console.log(index.queryRect(rect)); // ['a', 'b']
console.log(index.queryPoint({ x: 90, y: 30 }, 10)); // ['a', 'b']
```

## 行为与错误语义

- **闭区间相交**：当且仅当 `a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY` 时视为相交；零面积点/线段、负坐标和边界接触均参与命中。
- **单次属性读取与输入隔离**：入口同步读取并复制调用方输入的边界数值，后续修改外部对象不会破坏索引结构。
- **显式校验与原子性**：非对象输入、空 ID、非有限坐标、反转边界（`min > max`）或负数容差会同步抛出 `TypeError` / `RangeError`；`bulkLoad()` 在任意条目无效时保持原有索引不变。
- **确定性排序**：`queryRect()` 与 `queryPoint()` 返回全新数组，并按规范字符串代码单元升序排列。

## 限制与非目标

- 不拥有权威图状态，也不做序列化、持久化或跨进程同步。
- 不依赖 DOM、SVG、Canvas 或具体几何曲线算法；复杂 Edge 需由调用方提供保守 AABB 并在粗筛后做精确几何判定。
- 不暴露内部树结构或节点分裂细节，也不提供异步索引接口。

## 验证依据

- `packages/spatial-index/tests/index.test.ts` 通过边界测试与多组随机差分模糊测试验证 `insert`、`update`、`remove`、`bulkLoad`、`queryRect`、`queryPoint` 与 `clear` 在负坐标、零面积包围盒、容差点查询和极端坐标下与暴力扫描 100% 一致。
- `packages/spatial-index/tests/types.test.ts` 验证泛型 `Id` 保留与只读契约类型。
- `tests/boundary-reads.test.ts` 验证公开入口对调用方输入属性的单次读取边界。
- declaration isolation 检查验证构建产物在无 workspace 环境下保持零依赖独立。
