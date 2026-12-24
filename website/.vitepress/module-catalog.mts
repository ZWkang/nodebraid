export interface LocalizedText {
  readonly zh: string;
  readonly en: string;
}

export interface ModuleEntry {
  readonly name: string;
  readonly slug: string;
  readonly summary: LocalizedText;
}

export interface CapabilityGroup {
  readonly slug: string;
  readonly title: string;
  readonly summary: LocalizedText;
  readonly modules: readonly ModuleEntry[];
}

export const capabilityGroups: readonly CapabilityGroup[] = Object.freeze([
  {
    slug: 'foundations',
    title: 'Foundations',
    summary: {
      zh: '公共 facade、Plugin Host 生命周期与统一 Diagnostics contract。',
      en: 'The public facade, Plugin Host lifecycle, and unified Diagnostics contract.',
    },
    modules: [
      {
        name: '@nodebraid/core',
        slug: 'core',
        summary: { zh: '当前公共能力的统一 facade。', en: 'The unified facade for current public capabilities.' },
      },
      {
        name: '@nodebraid/runtime-cordis',
        slug: 'runtime-cordis',
        summary: {
          zh: 'NodeBraid-owned Plugin Host 与生命周期。',
          en: 'The NodeBraid-owned Plugin Host and lifecycle.',
        },
      },
      {
        name: '@nodebraid/diagnostics',
        slug: 'diagnostics',
        summary: {
          zh: '结构化错误与 Diagnostic Event 契约。',
          en: 'Structured errors and Diagnostic Event contracts.',
        },
      },
      {
        name: '@nodebraid/spatial-index',
        slug: 'spatial-index',
        summary: {
          zh: '零依赖增量 AABB 空间索引与确定性区域查询。',
          en: 'Zero-dependency incremental AABB spatial index with deterministic range queries.',
        },
      },
    ],
  },
  {
    slug: 'composition',
    title: 'Composition',
    summary: {
      zh: '显式选择 Renderer 并组装基础 Canvas Runtime。',
      en: 'Explicit Renderer selection and assembly of a basic Canvas Runtime.',
    },
    modules: [
      {
        name: '@nodebraid/preset-basic',
        slug: 'preset-basic',
        summary: {
          zh: '后端无关的 Basic Canvas Composition。',
          en: 'The backend-neutral Basic Canvas Composition.',
        },
      },
    ],
  },
  {
    slug: 'framework-integration',
    title: 'Framework Integration',
    summary: {
      zh: '框架生命周期绑定与稳定 Runtime Snapshot 投影。',
      en: 'Framework lifecycle binding and stable Runtime Snapshot projection.',
    },
    modules: [
      {
        name: '@nodebraid/adapter-react',
        slug: 'adapter-react',
        summary: {
          zh: 'React Runtime 挂载与 Snapshot Hooks。',
          en: 'React Runtime mounting and Snapshot Hooks.',
        },
      },
    ],
  },
  {
    slug: 'graph-state',
    title: 'Graph State',
    summary: {
      zh: '权威 Document、原子 Transaction 与本地 Session 状态。',
      en: 'The authoritative Document, atomic Transactions, and local Session state.',
    },
    modules: [
      {
        name: '@nodebraid/document',
        slug: 'document',
        summary: {
          zh: '版本化完整 Document 文本与应用 Data Codec。',
          en: 'Versioned complete Document text and application Data Codecs.',
        },
      },
      {
        name: '@nodebraid/kernel',
        slug: 'kernel',
        summary: { zh: 'Renderer-independent 图内核。', en: 'The renderer-independent graph kernel.' },
      },
      {
        name: '@nodebraid/canvas-fragment',
        slug: 'canvas-fragment',
        summary: {
          zh: '纯内存 selected-Node 子图值契约。',
          en: 'Pure in-memory selected-Node subgraph values.',
        },
      },
      {
        name: '@nodebraid/plugin-kernel',
        slug: 'plugin-kernel',
        summary: { zh: 'Kernel Runtime Service adapter。', en: 'The Kernel Runtime Service adapter.' },
      },
      {
        name: '@nodebraid/session-api',
        slug: 'session-api',
        summary: {
          zh: 'Selection、Viewport、Session Snapshot 值契约与纯几何/Viewport 辅助函数。',
          en: 'Selection, Viewport, and Session Snapshot value contracts plus pure geometry/Viewport helpers.',
        },
      },
      {
        name: '@nodebraid/plugin-session',
        slug: 'plugin-session',
        summary: { zh: 'Session Runtime Plugin。', en: 'The Session Runtime Plugin.' },
      },
      {
        name: '@nodebraid/validation-api',
        slug: 'validation-api',
        summary: {
          zh: '渲染器无关的图级校验问题与 Snapshot 值契约。',
          en: 'Renderer-independent graph validation issue and Snapshot value contracts.',
        },
      },
      {
        name: '@nodebraid/plugin-validation',
        slug: 'plugin-validation',
        summary: {
          zh: 'Activation-scoped 增量图级校验 Runtime Plugin。',
          en: 'The activation-scoped incremental graph validation Runtime Plugin.',
        },
      },
    ],
  },
  {
    slug: 'execution-history',
    title: 'Execution & History',
    summary: {
      zh: '强类型行为执行与 Document Undo/Redo。',
      en: 'Strongly typed behavior execution and Document Undo/Redo.',
    },
    modules: [
      {
        name: '@nodebraid/plugin-node-editing',
        slug: 'plugin-node-editing',
        summary: {
          zh: '通用 Node 创建与严格起点 Node/Edge data 编辑。',
          en: 'Generic Node creation and source-guarded Node/Edge data editing.',
        },
      },
      {
        name: '@nodebraid/plugin-grouping',
        slug: 'plugin-grouping',
        summary: {
          zh: '原子节点成组、解组、重设父级与世界包围盒计算。',
          en: 'Atomic Node grouping, ungrouping, reparenting, and world bounds calculation.',
        },
      },
      {
        name: '@nodebraid/plugin-command',
        slug: 'plugin-command',
        summary: { zh: 'Activation-scoped typed Command Service。', en: 'An Activation-scoped typed Command Service.' },
      },
      {
        name: '@nodebraid/plugin-history',
        slug: 'plugin-history',
        summary: {
          zh: 'Commit-based History、栈上限、合并与显式分组 Runtime Plugin。',
          en: 'Commit-based History Runtime Plugin with bounded entries, coalescing, and explicit grouping.',
        },
      },
    ],
  },
  {
    slug: 'layout',
    title: 'Layout',
    summary: {
      zh: 'Provider-neutral Layout contract、Runtime integration 与 concrete Providers。',
      en: 'Provider-neutral Layout contracts, Runtime integration, and concrete Providers.',
    },
    modules: [
      {
        name: '@nodebraid/layout-api',
        slug: 'layout-api',
        summary: {
          zh: 'Layout Input、Engine、Proposal 与 validation。',
          en: 'Layout Input, Engine, Proposal, and validation.',
        },
      },
      {
        name: '@nodebraid/plugin-layout',
        slug: 'plugin-layout',
        summary: { zh: 'Layout Runtime Command integration。', en: 'Layout Runtime Command integration.' },
      },
      {
        name: '@nodebraid/layout-dagre',
        slug: 'layout-dagre',
        summary: {
          zh: 'Dagre full 与 subset Layout Provider。',
          en: 'The Dagre full and subset Layout Provider.',
        },
      },
      {
        name: '@nodebraid/layout-elk',
        slug: 'layout-elk',
        summary: {
          zh: 'ELK full、subset、nested、Port-aware layered、incremental 与 Fixed Node Provider。',
          en: 'The ELK full, subset, nested, port-aware layered, incremental, and Fixed Node Provider.',
        },
      },
    ],
  },
  {
    slug: 'interaction',
    title: 'Interaction',
    summary: {
      zh: 'Backend-neutral Preview 值与输入到语义行为的 Runtime 解释。',
      en: 'Backend-neutral Preview values and Runtime interpretation from input to semantic behavior.',
    },
    modules: [
      {
        name: '@nodebraid/interaction-api',
        slug: 'interaction-api',
        summary: {
          zh: 'Drag、Pan、框选、连线/改接、瞬态路径覆盖与连接反馈 Projection 值契约。',
          en: 'Projection and connection-feedback value contracts for drag, pan, box selection, connection/reconnection, and transient overlays.',
        },
      },
      {
        name: '@nodebraid/port-api',
        slug: 'port-api',
        summary: {
          zh: 'Document 之外的不可变 Port 定义与 Snapshot 值契约。',
          en: 'Immutable Port definition and Snapshot values outside the Document.',
        },
      },
      {
        name: '@nodebraid/plugin-port',
        slug: 'plugin-port',
        summary: {
          zh: 'Activation-scoped Port Contribution Runtime。',
          en: 'The activation-scoped Port Contribution Runtime.',
        },
      },
      {
        name: '@nodebraid/plugin-interaction',
        slug: 'plugin-interaction',
        summary: {
          zh: 'Selection、Drag/Grid Snap、Pan、Zoom、连线/改接、放置、快捷键与 Tool Host Runtime。',
          en: 'Interaction Runtime for selection, drag/grid snap, pan, zoom, connection/reconnection, placement, shortcuts, and Tool Host.',
        },
      },
      {
        name: '@nodebraid/plugin-duplicate-selection',
        slug: 'plugin-duplicate-selection',
        summary: {
          zh: '独立 Duplicate Selection Behavior 与 Shortcut Plugin。',
          en: 'Independent Duplicate Selection Behavior and Shortcut Plugins.',
        },
      },
      {
        name: '@nodebraid/plugin-clipboard',
        slug: 'plugin-clipboard',
        summary: {
          zh: '显式 Clipboard Copy/Cut/Paste Behavior 与 Shortcut Plugin。',
          en: 'Explicit Clipboard Copy/Cut/Paste Behavior and Shortcut Plugins.',
        },
      },
      {
        name: '@nodebraid/plugin-arrange',
        slug: 'plugin-arrange',
        summary: {
          zh: '6 向对齐、2 向等距分布与可配置方向键微调 Plugin。',
          en: '6-way alignment, 2-way equal-gap distribution, and configurable arrow-key nudge Plugins.',
        },
      },
    ],
  },
  {
    slug: 'rendering-contract',
    title: 'Rendering Contract',
    summary: {
      zh: 'Backend-neutral Renderer protocol 与 Runtime synchronization。',
      en: 'The backend-neutral Renderer protocol and Runtime synchronization.',
    },
    modules: [
      {
        name: '@nodebraid/edge-routing',
        slug: 'edge-routing',
        summary: {
          zh: '零依赖、渲染器无关的确定性自动边路由与命中距离几何引擎。',
          en: 'Zero-dependency, renderer-agnostic deterministic edge routing and hit-distance geometry.',
        },
      },
      {
        name: '@nodebraid/renderer-api',
        slug: 'renderer-api',
        summary: { zh: 'Renderer Provider contract。', en: 'The Renderer Provider contract.' },
      },
      {
        name: '@nodebraid/plugin-renderer',
        slug: 'plugin-renderer',
        summary: { zh: 'Renderer Runtime adapter。', en: 'The Renderer Runtime adapter.' },
      },
      {
        name: '@nodebraid/renderer-svg',
        slug: 'renderer-svg',
        summary: {
          zh: '参考级官方 SVG Renderer Provider。',
          en: 'The reference-quality official SVG Renderer Provider.',
        },
      },
      {
        name: '@nodebraid/renderer-canvas2d',
        slug: 'renderer-canvas2d',
        summary: {
          zh: '零第三方依赖的官方原生 HTML5 Canvas 2D Renderer Provider。',
          en: 'The zero-dependency official native HTML5 Canvas 2D Renderer Provider.',
        },
      },
    ],
  },
]);

export const modules = Object.freeze(capabilityGroups.flatMap((group) => group.modules));
