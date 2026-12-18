---
status: accepted
---

# 支持 React Adapter 细粒度 Selector、通用服务订阅与 SSR / React 18 兼容

本决定扩展并显式修订 [ADR-0083](./0083-bind-react-runtime-lifecycle-to-a-callback-ref.md) 中 `@nodebraid/adapter-react` v0 暂不支持 selector、通用只读服务 Hook 与 SSR 的阶段性限制，同时继续守住其生命周期所有权与窄依赖边界。

真实 React 应用中，高频 Viewport 平移／缩放或无关节点提交会让仅消费 `selection`、单个 Node 属性或某项 `HistorySnapshot` 字段的组件随全量 Snapshot 重渲染；同时，除了 Kernel、Session 与 History 之外，应用还需以同样只读方式订阅 `gridSnapService`、`interactionToolService`、`connectionFeedbackService` 等 Runtime Service，并在 Next.js／Remix 等 React 18/19 SSR 环境中完成服务端渲染与客户端水合。

因此 `@nodebraid/adapter-react` 做出如下演进：

1. **向后兼容的细粒度 Selector 重载**：`useKernelView(kernel)`、`useSessionSnapshot(session)` 与 `useHistorySnapshot(history)` 保留原有的无 selector 签名，并新增 `(service, selector, isEqual = Object.is)` 重载。Hook 按实例缓存已提交切片与当前快照投影：当上游 Snapshot 更新而 `isEqual(previous, next)` 为真时返回既有引用，使未变化切片的消费者在 60fps 平移／缩放或无关提交期间重渲染次数为 0；当 `service`、`selector` 或 `isEqual` 引用变化时立即基于当前快照重新投影，不保留过期闭包，并在 `selector` 抛出异常时不污染缓存。
2. **通用只读订阅服务契约与 Hook**：导出窄接口 `SubscribableSnapshotService<Snapshot>`（`{ getSnapshot(): Snapshot; subscribe(listener: () => void): () => void }`）与 `useServiceSnapshot(service, selector?, isEqual?)`。应用可直接订阅 `gridSnapService`、`interactionToolService`、`connectionFeedbackService`、`sessionService`、`historyService` 及任意满足该契约的只读快照服务（依赖特定 `CanvasSnapshot` 的派生服务如 `portService` 可由调用方按需适配），从而无需扩大 `@nodebraid/adapter-react` 的包依赖。
3. **SSR 安全路径与 React 18/19 兼容**：
   - 所有 Snapshot Hooks 将 `useSyncExternalStore` 的 `getServerSnapshot` 绑定到同一稳定快照／selector 缓存读取函数，使持有已就绪只读 Service 的 `renderToString` 与 `hydrateRoot` 不再因缺失 `getServerSnapshot` 抛错；应用仍负责确保服务端与客户端初始水合读取一致的只读快照。
   - `useRuntimeMount()` 与内部提交态同步改用 SSR 安全的 isomorphic layout effect（存在浏览器 DOM 时使用 `useLayoutEffect` 维持 ADR-0083 的 commit-phase 撤销与 Reporter 更新语义；服务端回退 `useEffect` 避免 React 18 SSR 警告）。服务端渲染期间 `useRuntimeMount()` 保持 `pending` 且不调用 `RuntimeFactory`，客户端水合挂载 ref 后再按既有串行协议启动。
   - `packages/adapter-react/package.json` 将 `peerDependencies.react` 从 `>=19.0.0 <20.0.0` 放宽为 `>=18.0.0 <20.0.0`；实现仅使用 React 18 起稳定的 `useSyncExternalStore`、标准 Hooks 与 `void` callback ref。

ADR-0083 的其余非目标与所有权约束全部保持不变：Adapter 仍不引入 Provider、Context、React Node Component、受控 Document、写入代理、Renderer JSX、Tool Registry 或跨框架抽象；`useRuntimeMount()` 仍保持单 live Target、严格串行 create/dispose、迟到结果释放与 dispose failure 终态语义；声明检查继续禁止 `Context`、`Provider`、`HTMLElement`、`SVGElement` 及 `@nodebraid/core`、Cordis、Renderer、Port/Interaction Plugin 依赖泄漏。
