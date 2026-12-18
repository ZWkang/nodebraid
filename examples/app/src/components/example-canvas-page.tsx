import {
  ClipboardX,
  Download,
  Focus,
  Grid3x3,
  History as HistoryIcon,
  ImageDown,
  KeyboardOff,
  Lock,
  LockOpen,
  Maximize2,
  Minus,
  Network,
  Plus,
  Redo2,
  RotateCcw,
  Undo2,
  Upload,
} from 'lucide-react';
import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from 'react';

import {
  useHistorySnapshot,
  useKernelView,
  useRuntimeMount,
  useSessionSnapshot,
  type RuntimeMountFailureReporter,
} from '@nodebraid/adapter-react';
import { describeError, redoCommand, undoCommand } from '@nodebraid/core';

import { CanvasMinimap } from '@/components/canvas-minimap';
import { EdgeLabelEditor } from '@/components/edge-label-editor';
import { InlineNodeTitle } from '@/components/inline-node-title';
import { LayoutDirectionControl } from '@/components/layout-direction-control';
import { NodeCreation, NodeDataEditor } from '@/components/node-authoring';
import { NodeSearch } from '@/components/node-search';
import { SelectionArrange } from '@/components/selection-arrange';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  createCanvas2dExampleRuntime,
  createExampleRuntime,
  defaultExampleLayoutDirection,
  exampleGridSnapStep,
  exampleLayoutCommand,
  type ExampleLayoutDirection,
  type ExampleRuntime,
} from '@/example-runtime/create-example-runtime';
import {
  downloadExampleDocument,
  restoreExampleDocument,
  type DraftFailure,
} from '@/example-runtime/document-adapters';
import { canExportSvg, downloadExampleSvg } from '@/example-runtime/svg-export';
import { useClipboardFailure } from '@/example-runtime/use-clipboard-failure';
import { fitViewport, hasPositiveTargetSize, zoomViewportAtCenter } from '@/example-runtime/viewport';

export type ExampleLanguage = 'en' | 'zh';
export type ExampleRendererBackend = 'svg' | 'canvas2d';

type CanvasTargetElement = SVGSVGElement | HTMLDivElement;

function ConnectionStatus({ runtime }: { runtime: ExampleRuntime }) {
  const { getSnapshot, subscribe } = runtime.feedback;
  const state = useSyncExternalStore(subscribe, getSnapshot);
  const reason =
    state.type === 'rejected'
      ? state.reason
      : state.type === 'preview' && state.target.type === 'invalid'
        ? state.target.reason
        : undefined;
  return (
    <span role="status" data-connection-feedback={state.type}>
      {reason?.message}
    </span>
  );
}

const noopSubscribe = () => () => undefined;
const defaultInteractionMode = () => 'edit' as const;

export function ExampleCanvasPage({
  backend,
  lang,
}: Readonly<{ backend: ExampleRendererBackend; lang: ExampleLanguage }>) {
  const [generation, setGeneration] = useState(0);
  const activeGeneration = useRef(0);
  const mounted = useRef(true);
  const [errorMessage, setErrorMessage] = useState<string>();
  const [draftFailure, setDraftFailure] = useState<DraftFailure>();
  const [placing, setPlacing] = useState(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const isGenerationActive = useCallback(
    (targetGeneration: number) => mounted.current && activeGeneration.current === targetGeneration,
    [],
  );
  const reportFailure = useCallback(
    (targetGeneration: number, error: unknown) => {
      if (!isGenerationActive(targetGeneration)) return;
      setErrorMessage(describeExampleError(error));
      queueMicrotask(() => {
        throw error;
      });
    },
    [isGenerationActive],
  );
  const reportViewportError = useCallback(
    (targetGeneration: number, error: unknown) => {
      if (!isGenerationActive(targetGeneration)) return;
      if (error instanceof RangeError) {
        setErrorMessage(describeExampleError(error));
        return;
      }
      reportFailure(targetGeneration, error);
    },
    [isGenerationActive, reportFailure],
  );
  const reportFileError = useCallback(
    (targetGeneration: number, error: unknown) => {
      if (!isGenerationActive(targetGeneration)) return;
      setErrorMessage(error === undefined ? undefined : describeExampleError(error));
    },
    [isGenerationActive],
  );
  const reportMountFailure = useCallback<RuntimeMountFailureReporter>(({ error }) => {
    queueMicrotask(() => {
      throw error;
    });
  }, []);

  const runtimeFactory = useCallback(
    (target: CanvasTargetElement) => {
      const onDraftFailure = (failure?: DraftFailure) => {
        if (isGenerationActive(generation)) setDraftFailure(failure);
      };
      if (backend === 'canvas2d') {
        return createCanvas2dExampleRuntime(target as HTMLDivElement, onDraftFailure);
      }
      return createExampleRuntime(target as SVGSVGElement, onDraftFailure);
    },
    [backend, generation, isGenerationActive],
  );

  const mount = useRuntimeMount<CanvasTargetElement, ExampleRuntime>(runtimeFactory, reportMountFailure);
  const ready = mount.snapshot.status === 'ready' ? mount.snapshot : undefined;
  const interactionMode = useSyncExternalStore(
    ready ? ready.runtime.interactionMode.subscribe : noopSubscribe,
    ready ? ready.runtime.interactionMode.getSnapshot : defaultInteractionMode,
  );
  const status = mount.snapshot.status === 'pending' ? 'loading' : mount.snapshot.status;
  const copy = translations[lang];
  const heading = backend === 'canvas2d' ? canvas2dHeadings[lang] : svgHeadings[lang];
  const displayedError =
    mount.snapshot.status === 'failed' ? describeExampleError(mount.snapshot.failure.error) : errorMessage;
  const draftError =
    draftFailure && `${copy.draftFailure[draftFailure.operation]} ${describeExampleError(draftFailure.cause)}`;

  return (
    <main
      className="basic-svg-page"
      data-example-status={status}
      data-example-backend={backend}
      data-node-placement={placing}
      data-interaction-mode={interactionMode}
    >
      <section className="example-introduction">
        <div className="example-introduction-header">
          <p className="eyebrow">Interactive Example</p>
          <nav
            className="backend-switcher"
            data-backend-switcher
            aria-label={lang === 'zh' ? '渲染后端导航' : 'Renderer backend navigation'}
          >
            <a
              data-backend-link="svg"
              href={`/basic-svg?lang=${lang}`}
              aria-current={backend === 'svg' ? 'page' : undefined}
            >
              {lang === 'zh' ? 'SVG 后端' : 'SVG backend'}
            </a>
            <a
              data-backend-link="canvas2d"
              href={`/canvas2d?lang=${lang}`}
              aria-current={backend === 'canvas2d' ? 'page' : undefined}
            >
              {lang === 'zh' ? 'Canvas 2D 后端' : 'Canvas 2D backend'}
            </a>
          </nav>
        </div>
        <h1>{heading.title}</h1>
        <p>{heading.description}</p>
      </section>
      <div className="example-workspace">
        <section className="canvas-column">
          {ready ? (
            <Fragment key={generation}>
              <NodeCreation runtime={ready.runtime} lang={lang} onPlacementChange={setPlacing} />
              <CanvasToolbar
                backend={backend}
                copy={copy}
                lang={lang}
                runtime={ready.runtime}
                target={ready.target}
                isActive={() => isGenerationActive(generation)}
                onResetExample={() => {
                  try {
                    ready.runtime.clearLocalDraft();
                  } catch (error) {
                    setDraftFailure({ operation: 'reset', cause: error });
                    return;
                  }
                  activeGeneration.current += 1;
                  setPlacing(false);
                  setDraftFailure(undefined);
                  setErrorMessage(undefined);
                  setGeneration(activeGeneration.current);
                }}
                onError={(error) => reportFailure(generation, error)}
                onViewportError={(error) => reportViewportError(generation, error)}
                onFileError={(error) => reportFileError(generation, error)}
              />
            </Fragment>
          ) : null}
          <section className="canvas-frame" aria-label={copy.canvasLabel}>
            {ready && <InlineNodeTitle key={generation} runtime={ready.runtime} lang={lang} />}
            {ready && <ConnectionStatus runtime={ready.runtime} />}
            {backend === 'canvas2d' ? (
              <div ref={mount.ref} className="canvas-target" tabIndex={0} />
            ) : (
              <svg ref={mount.ref} className="canvas-target" width="960" height="640" tabIndex={0} />
            )}
            {ready && <CanvasMinimap runtime={ready.runtime} lang={lang} />}
          </section>
        </section>
        <aside className="example-sidebar">
          {ready ? (
            <NodeSearch
              key={`node-search-${generation}`}
              runtime={ready.runtime}
              target={ready.target}
              lang={lang}
              onError={(error) => reportViewportError(generation, error)}
            />
          ) : null}
          {ready && <EdgeLabelEditor runtime={ready.runtime} lang={lang} />}
          {ready ? <NodeDataEditor key={generation} runtime={ready.runtime} lang={lang} /> : null}
          {ready ? (
            <RuntimeStatus copy={copy} runtime={ready.runtime} />
          ) : (
            <LoadingStatus copy={copy} status={mount.snapshot.status === 'failed' ? 'failed' : 'loading'} />
          )}
          {displayedError || draftError ? (
            <Card className="error-card" role="alert">
              <CardHeader>
                <CardTitle>{copy.error}</CardTitle>
                {displayedError && <CardDescription>{displayedError}</CardDescription>}
                {draftError && <CardDescription>{draftError}</CardDescription>}
              </CardHeader>
            </Card>
          ) : null}
          <Card>
            <CardHeader>
              <CardTitle>{copy.instructions}</CardTitle>
              <CardDescription>{copy.instructionsDescription}</CardDescription>
            </CardHeader>
            <CardContent>
              <ol className="instructions-list">
                {copy.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </aside>
      </div>
    </main>
  );
}

interface CanvasToolbarProps {
  readonly backend: ExampleRendererBackend;
  readonly copy: Copy;
  readonly lang: ExampleLanguage;
  readonly runtime: ExampleRuntime;
  readonly target: CanvasTargetElement;
  readonly isActive: () => boolean;
  readonly onResetExample: () => void;
  readonly onError: (error: unknown) => void;
  readonly onViewportError: (error: unknown) => void;
  readonly onFileError: (error: unknown) => void;
}

function CanvasToolbar({
  backend,
  copy,
  lang,
  runtime,
  target,
  isActive,
  onResetExample,
  onError,
  onViewportError,
  onFileError,
}: CanvasToolbarProps) {
  const [layoutDirection, setLayoutDirection] = useState<ExampleLayoutDirection>(defaultExampleLayoutDirection);
  const [clipboardShortcutsEnabled, setClipboardShortcutsEnabled] = useState(true);
  const [duplicateShortcutEnabled, setDuplicateShortcutEnabled] = useState(true);
  const [importing, setImporting] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  const view = useKernelView(runtime.kernel);
  const history = useHistorySnapshot(runtime.history);
  const gridSnap = useSyncExternalStore(runtime.gridSnap.subscribe, runtime.gridSnap.getSnapshot);
  const interactionMode = useSyncExternalStore(runtime.interactionMode.subscribe, runtime.interactionMode.getSnapshot);
  const isReadOnly = interactionMode === 'read-only';
  const hasNodes = canExportSvg(view.snapshot.nodes);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const isCurrent = () => mounted.current && isActive();
  const run = (operation: () => void | Promise<void>) => {
    try {
      void Promise.resolve(operation()).catch((error: unknown) => {
        if (isCurrent()) onError(error);
      });
    } catch (error) {
      if (isCurrent()) onError(error);
    }
  };

  return (
    <div className="canvas-toolbar" role="toolbar" aria-label={copy.toolbar}>
      <ToolbarButton
        label={copy.undo}
        icon={<Undo2 />}
        disabled={!history.canUndo}
        onClick={() => run(async () => void (await runtime.commands.execute(undoCommand, undefined)))}
      />
      <ToolbarButton
        label={copy.redo}
        icon={<Redo2 />}
        disabled={!history.canRedo}
        onClick={() => run(async () => void (await runtime.commands.execute(redoCommand, undefined)))}
      />
      <LayoutDirectionControl value={layoutDirection} onChange={setLayoutDirection} lang={lang} />
      <ToolbarButton
        label={copy.autoLayout}
        icon={<Network />}
        onClick={() =>
          run(
            async () =>
              void (await runtime.commands.execute(exampleLayoutCommand, {
                mode: 'full',
                fixedNodeIds: [],
                config: { direction: layoutDirection },
              })),
          )
        }
      />
      <ToolbarButton
        label={copy.snapToGrid}
        icon={<Grid3x3 />}
        variant={gridSnap.enabled ? 'default' : 'outline'}
        aria-pressed={gridSnap.enabled}
        onClick={() =>
          runtime.gridSnap.set(gridSnap.enabled ? { enabled: false } : { enabled: true, step: exampleGridSnapStep })
        }
      />
      <ToolbarButton
        label={copy.readOnlyMode}
        icon={isReadOnly ? <Lock /> : <LockOpen />}
        variant={isReadOnly ? 'default' : 'outline'}
        aria-pressed={isReadOnly}
        onClick={() => runtime.interactionMode.set(isReadOnly ? 'edit' : 'read-only')}
      />
      <Separator orientation="vertical" className="toolbar-separator" />
      <SelectionArrange
        runtime={runtime}
        lang={lang}
        onError={(error) => {
          if (isCurrent()) onError(error);
        }}
      />
      <Separator orientation="vertical" className="toolbar-separator" />
      <ToolbarButton
        label={copy.zoomIn}
        icon={<Plus />}
        onClick={() => zoomAtCenter(runtime, target, 1.2, onViewportError)}
      />
      <ToolbarButton
        label={copy.zoomOut}
        icon={<Minus />}
        onClick={() => zoomAtCenter(runtime, target, 1 / 1.2, onViewportError)}
      />
      <ToolbarButton
        label={copy.fitView}
        icon={<Maximize2 />}
        disabled={!hasNodes}
        onClick={() => fitView(runtime, target, onViewportError)}
      />
      <ToolbarButton
        label={copy.resetView}
        icon={<Focus />}
        onClick={() => runtime.session.setViewport({ x: 0, y: 0, zoom: 1 })}
      />
      <Separator orientation="vertical" className="toolbar-separator" />
      <ToolbarButton
        label={copy.exportDocument}
        icon={<Download />}
        onClick={() => {
          try {
            downloadExampleDocument(runtime);
          } catch (error) {
            onFileError(error);
          }
        }}
      />
      {backend === 'svg' ? (
        <ToolbarButton
          label={copy.exportSvg}
          icon={<ImageDown />}
          disabled={!hasNodes}
          onClick={() => {
            try {
              downloadExampleSvg(runtime, target as SVGSVGElement);
            } catch (error) {
              onFileError(error);
            }
          }}
        />
      ) : null}
      <ToolbarButton
        label={copy.importDocument}
        icon={<Upload />}
        disabled={importing}
        onClick={() => fileInput.current?.click()}
      />
      <input
        ref={fileInput}
        type="file"
        accept=".json,application/json"
        aria-label={copy.documentFile}
        hidden
        disabled={importing}
        onChange={async (event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (!file) return;
          setImporting(true);
          onFileError(undefined);
          try {
            const text = await file.text();
            if (!isCurrent()) return;
            await restoreExampleDocument(runtime, text);
          } catch (error) {
            if (isCurrent()) onFileError(error);
          } finally {
            if (mounted.current) setImporting(false);
          }
        }}
      />
      <Separator orientation="vertical" className="toolbar-separator" />
      <ToolbarButton label={copy.resetExample} icon={<RotateCcw />} onClick={onResetExample} />
      <ToolbarButton
        label={copy.disableClipboardShortcuts}
        icon={<ClipboardX />}
        disabled={!clipboardShortcutsEnabled}
        onClick={() =>
          run(async () => {
            await runtime.disposeClipboardShortcuts();
            if (!isCurrent()) return;
            setClipboardShortcutsEnabled(false);
            target.focus();
          })
        }
      />
      <ToolbarButton
        label={copy.disableDuplicateShortcut}
        icon={<KeyboardOff />}
        disabled={!duplicateShortcutEnabled}
        onClick={() =>
          run(async () => {
            await runtime.disposeDuplicateShortcut();
            if (!isCurrent()) return;
            setDuplicateShortcutEnabled(false);
            target.focus();
          })
        }
      />
    </div>
  );
}

function ToolbarButton({
  label,
  icon,
  variant = 'outline',
  ...props
}: ComponentProps<typeof Button> & { label: string; icon: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button aria-label={label} data-example-control variant={variant} size="icon" {...props}>
            {icon}
          </Button>
        }
      />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function RuntimeStatus({ copy, runtime }: Readonly<{ copy: Copy; runtime: ExampleRuntime }>) {
  const view = useKernelView(runtime.kernel);
  const session = useSessionSnapshot(runtime.session);
  const history = useHistorySnapshot(runtime.history);
  const clipboardFailure = useClipboardFailure(runtime);
  const selected = [...session.selection.nodeIds, ...session.selection.edgeIds];

  return (
    <Card>
      <CardHeader>
        <div className="status-heading">
          <CardTitle>{copy.runtime}</CardTitle>
          <Badge variant="secondary">{copy.ready}</Badge>
        </div>
        <CardDescription>{copy.runtimeDescription}</CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="metrics-grid">
          <Metric label={copy.revision} name="revision" value={String(view.snapshot.revision)} />
          <Metric label={copy.nodes} name="nodes" value={String(view.snapshot.nodes.length)} />
          <Metric label={copy.edges} name="edges" value={String(view.snapshot.edges.length)} />
          <Metric
            label={copy.selection}
            name="selection"
            value={selected.length === 0 ? copy.none : selected.join(', ')}
          />
          <Metric label={copy.zoom} name="zoom" value={`${session.viewport.zoom.toFixed(2)}×`} />
          <Metric
            label={copy.history}
            name="history"
            value={`${history.canUndo ? copy.undo : '—'} / ${history.canRedo ? copy.redo : '—'}`}
            icon={<HistoryIcon />}
          />
          <Metric
            label={copy.clipboardFailure}
            name="clipboard-failure"
            value={clipboardFailure ? `${clipboardFailure.code}:${clipboardFailure.causeName}` : copy.none}
          />
        </dl>
      </CardContent>
    </Card>
  );
}

function LoadingStatus({ copy, status }: Readonly<{ copy: Copy; status: 'loading' | 'failed' }>) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{copy.runtime}</CardTitle>
        <CardDescription>{status === 'failed' ? copy.failed : copy.loading}</CardDescription>
      </CardHeader>
    </Card>
  );
}

function Metric({
  label,
  name,
  value,
  icon,
}: Readonly<{ label: string; name: string; value: string; icon?: ReactNode }>) {
  return (
    <div className="metric">
      <dt>{label}</dt>
      <dd data-example-metric={name}>
        {icon}
        {value}
      </dd>
    </div>
  );
}

function zoomAtCenter(runtime: ExampleRuntime, target: Element, factor: number, onError: (error: unknown) => void) {
  const bounds = target.getBoundingClientRect();
  if (!hasPositiveTargetSize(bounds)) return;
  try {
    const current = runtime.session.getSnapshot().viewport;
    runtime.session.setViewport(zoomViewportAtCenter(current, bounds, factor));
  } catch (error) {
    onError(error);
  }
}

function fitView(runtime: ExampleRuntime, target: Element, onError: (error: unknown) => void) {
  const bounds = target.getBoundingClientRect();
  if (!hasPositiveTargetSize(bounds)) return;
  try {
    const nodes = runtime.kernel.read().snapshot.nodes;
    const viewport = fitViewport(nodes, bounds);
    if (viewport) runtime.session.setViewport(viewport);
  } catch (error) {
    onError(error);
  }
}

function describeExampleError(error: unknown): string {
  const description = describeError(error);
  if ('message' in description) return description.message;
  if (description.kind === 'circular') return `Circular error reference: ${description.reference}`;
  return `Unknown ${description.type} failure.`;
}

const svgHeadings: Readonly<Record<ExampleLanguage, Readonly<{ title: string; description: string }>>> = {
  en: {
    title: 'Basic SVG Canvas',
    description:
      'Create and customize nodes, edit their data, and combine selection, clipboard, layout, connections, and file saving.',
  },
  zh: {
    title: '基础 SVG 画布',
    description: '创建与自定义节点、编辑节点数据，并组合选择、剪贴板、布局、连接与文件保存能力。',
  },
};

const canvas2dHeadings: Readonly<Record<ExampleLanguage, Readonly<{ title: string; description: string }>>> = {
  en: {
    title: 'Canvas 2D Canvas',
    description:
      'Runs the exact same NodeBraid runtime, plugins, layout, and editing controls by swapping only the Renderer Factory to @nodebraid/renderer-canvas2d.',
  },
  zh: {
    title: 'Canvas 2D 画布',
    description:
      '复用完全一致的 NodeBraid Runtime、插件、布局与编辑控制，仅将 Renderer Factory 切换为 @nodebraid/renderer-canvas2d。',
  },
};

interface Copy {
  readonly canvasLabel: string;
  readonly toolbar: string;
  readonly undo: string;
  readonly redo: string;
  readonly autoLayout: string;
  readonly snapToGrid: string;
  readonly readOnlyMode: string;
  readonly zoomIn: string;
  readonly zoomOut: string;
  readonly fitView: string;
  readonly resetView: string;
  readonly resetExample: string;
  readonly draftFailure: Readonly<Record<DraftFailure['operation'], string>>;
  readonly exportDocument: string;
  readonly exportSvg: string;
  readonly importDocument: string;
  readonly documentFile: string;
  readonly disableClipboardShortcuts: string;
  readonly disableDuplicateShortcut: string;
  readonly runtime: string;
  readonly runtimeDescription: string;
  readonly ready: string;
  readonly loading: string;
  readonly failed: string;
  readonly revision: string;
  readonly nodes: string;
  readonly edges: string;
  readonly selection: string;
  readonly zoom: string;
  readonly history: string;
  readonly clipboardFailure: string;
  readonly none: string;
  readonly instructions: string;
  readonly instructionsDescription: string;
  readonly steps: readonly string[];
  readonly error: string;
}

const translations: Readonly<Record<ExampleLanguage, Copy>> = {
  en: {
    canvasLabel: 'Interactive canvas',
    toolbar: 'Canvas controls',
    undo: 'Undo',
    redo: 'Redo',
    autoLayout: 'Auto layout',
    snapToGrid: 'Snap to grid',
    readOnlyMode: 'Read-only mode',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    fitView: 'Fit view',
    resetView: 'Reset view',
    resetExample: 'Reset example',
    draftFailure: {
      restore: 'Local draft could not be restored. Autosave is paused to preserve it.',
      save: 'Local draft could not be saved.',
      reset: 'Local draft could not be cleared.',
    },
    exportDocument: 'Export document',
    exportSvg: 'Export SVG',
    importDocument: 'Import document',
    documentFile: 'Document file',
    disableClipboardShortcuts: 'Disable clipboard shortcuts',
    disableDuplicateShortcut: 'Disable duplicate shortcut',
    runtime: 'Runtime state',
    runtimeDescription: 'Observed only through public NodeBraid services.',
    ready: 'Ready',
    loading: 'Starting the Canvas Runtime…',
    failed: 'The Canvas Runtime failed.',
    revision: 'Revision',
    nodes: 'Nodes',
    edges: 'Edges',
    selection: 'Selection',
    zoom: 'Zoom',
    history: 'History',
    clipboardFailure: 'Clipboard failure',
    none: 'None',
    instructions: 'Try the interaction loop',
    instructionsDescription: 'Every stable graph change becomes a Kernel Commit.',
    steps: [
      'Choose Card or Note, then click empty canvas to place one node. Esc cancels placement.',
      'Edit the selected node in Node properties. Apply once, or cancel the draft without changing the canvas.',
      'Click a node to select it.',
      'Drag across empty canvas space to box-select intersecting nodes.',
      'Press Ctrl/Cmd+C, Ctrl/Cmd+X, and Ctrl/Cmd+V while the canvas is focused to copy, cut, and paste the Selection.',
      'Press Ctrl/Cmd+D while the canvas is focused to duplicate the Selection.',
      'Press Delete or Backspace while the canvas is focused to remove the Selection, and Ctrl/Cmd+Z or Ctrl/Cmd+Shift+Z / Ctrl/Cmd+Y to undo and redo.',
      'Drag a selected node, or enable Snap to grid to align dragged nodes to the 16-unit world grid.',
      'Toggle Read-only mode to keep pan, zoom, selection, Ctrl/Cmd+A, and Ctrl/Cmd+C while blocking canvas edits.',
      'Press Arrow keys while the canvas is focused to nudge selected nodes by 8 world units (Shift+Arrow for 16).',
      'Choose Left to right or Top to bottom, then use Auto layout to arrange nodes; Undo restores their previous positions.',
      'Drag from a source anchor to a target anchor.',
      'Select an edge and drag either endpoint handle to reconnect it to another port; Esc cancels.',
      'Pan the canvas or use the mouse wheel to zoom.',
      'Export your canvas to a file, then import it to replace the current canvas. Undo starts with your next edit.',
    ],
    error: 'Runtime error',
  },
  zh: {
    canvasLabel: '交互画布',
    toolbar: '画布控制',
    undo: '撤销',
    redo: '重做',
    autoLayout: '自动布局',
    snapToGrid: '网格吸附',
    readOnlyMode: '只读模式',
    zoomIn: '放大',
    zoomOut: '缩小',
    fitView: '适应画布',
    resetView: '重置视图',
    resetExample: '重置示例',
    draftFailure: {
      restore: '本地草稿恢复失败。为保留原稿，本次编辑已暂停自动保存。',
      save: '本地草稿保存失败。',
      reset: '本地草稿清除失败。',
    },
    exportDocument: '导出文档',
    exportSvg: '导出 SVG 图片',
    importDocument: '导入文档',
    documentFile: '文档文件',
    disableClipboardShortcuts: '停用剪贴板快捷键',
    disableDuplicateShortcut: '停用复制快捷键',
    runtime: 'Runtime 状态',
    runtimeDescription: '只通过 NodeBraid 公共 Service 观察。',
    ready: '已就绪',
    loading: '正在启动 Canvas Runtime…',
    failed: 'Canvas Runtime 启动失败。',
    revision: 'Revision',
    nodes: 'Node',
    edges: 'Edge',
    selection: 'Selection',
    zoom: '缩放',
    history: 'History',
    clipboardFailure: 'Clipboard failure',
    none: '无',
    instructions: '体验完整交互闭环',
    instructionsDescription: '每次稳定图变化都会成为一个 Kernel Commit。',
    steps: [
      '选择卡片或便笺，然后点击画布空白处放置一个节点；按 Esc 取消放置。',
      '在节点属性中编辑，应用后提交一次修改，或取消草稿。',
      '点击 Node 完成选择。',
      '从画布空白处拖动，框选相交的 Node。',
      '画布获得焦点后按 Ctrl/Cmd+C、Ctrl/Cmd+X 与 Ctrl/Cmd+V，复制、剪切并粘贴当前 Selection。',
      '画布获得焦点后按 Ctrl/Cmd+D，复制当前 Selection。',
      '画布获得焦点后按 Delete 或 Backspace 删除当前 Selection，按 Ctrl/Cmd+Z 与 Ctrl/Cmd+Shift+Z / Ctrl/Cmd+Y 撤销与重做。',
      '拖动已选择的 Node，或开启网格吸附按 16 世界坐标步长对齐。',
      '切换只读模式以保留平移、缩放、选择、Ctrl/Cmd+A 与 Ctrl/Cmd+C，同时阻断画布编辑。',
      '画布获得焦点后按方向键按 8 世界坐标步长微调选中节点（按住 Shift 为 16）。',
      '选择从左到右或从上到下布局方向，再点击自动布局排列 Node；撤销可恢复布局前的位置。',
      '从 source anchor 拖向 target anchor。',
      '选中已有连线后拖动任意一端手柄改接到其他端口；按 Esc 取消。',
      '拖动画布或使用滚轮缩放。',
      '将画布导出为文件，再导入以替换当前画布；撤销从导入后的新编辑开始记录。',
    ],
    error: 'Runtime 错误',
  },
};
