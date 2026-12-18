import { useId, useMemo, useSyncExternalStore, type MouseEvent } from 'react';

import { useKernelView, useRendererProjection, useSessionSnapshot } from '@nodebraid/adapter-react';

import type { ExampleRuntime } from '@/example-runtime/create-example-runtime';
import { centerViewportOnWorldPoint, computeMinimapLayout, defaultMinimapSize } from '@/example-runtime/minimap';

export interface CanvasMinimapProps {
  readonly runtime: ExampleRuntime;
  readonly lang: 'en' | 'zh';
}

const minRenderedNodeSize = 2;

export function CanvasMinimap({ runtime, lang }: CanvasMinimapProps) {
  const titleId = useId();
  const view = useKernelView(runtime.kernel);
  const session = useSessionSnapshot(runtime.session);
  const projection = useRendererProjection(runtime.renderer);
  const interactiveStore = useMemo(() => {
    let tick = 0;
    return {
      subscribe(listener: () => void) {
        return runtime.renderer.subscribeProjection(() => {
          if (runtime.renderer.getProjectionSnapshot().interactive) {
            tick += 1;
            listener();
          }
        });
      },
      getSnapshot() {
        return tick;
      },
    };
  }, [runtime.renderer]);
  useSyncExternalStore(interactiveStore.subscribe, interactiveStore.getSnapshot);

  const effectiveNodes = projection.interactive
    ? view.snapshot.nodes.map((node) => {
        const geometry = runtime.renderer.resolveOverlayGeometry({ type: 'node', nodeId: node.id });
        return geometry ? { ...node, position: { x: geometry.worldRect.x, y: geometry.worldRect.y } } : node;
      })
    : view.snapshot.nodes;

  const layout = computeMinimapLayout(
    effectiveNodes,
    projection.viewport,
    projection.targetSize,
    defaultMinimapSize,
    session.selection.nodeIds,
  );
  const copy = translations[lang];

  const handleClick = (event: MouseEvent<SVGSVGElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;
    const minimapPoint = {
      x: ((event.clientX - bounds.left) / bounds.width) * defaultMinimapSize.width,
      y: ((event.clientY - bounds.top) / bounds.height) * defaultMinimapSize.height,
    };
    const worldPoint = layout.worldPointFromMinimapPoint(minimapPoint);
    const { viewport, targetSize } = runtime.renderer.getProjectionSnapshot();
    runtime.session.setViewport(centerViewportOnWorldPoint(worldPoint, viewport, targetSize));
  };

  return (
    <section
      className="canvas-minimap"
      aria-labelledby={titleId}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div id={titleId} className="canvas-minimap-header">
        {copy.title}
      </div>
      <svg
        className="canvas-minimap-svg"
        data-example-minimap=""
        width={defaultMinimapSize.width}
        height={defaultMinimapSize.height}
        viewBox={`0 0 ${defaultMinimapSize.width} ${defaultMinimapSize.height}`}
        role="img"
        aria-label={copy.ariaLabel}
        onClick={handleClick}
      >
        {layout.nodes.map((node) => {
          const width = Math.max(node.width, minRenderedNodeSize);
          const height = Math.max(node.height, minRenderedNodeSize);
          const x = node.width >= minRenderedNodeSize ? node.x : node.x + (node.width - width) / 2;
          const y = node.height >= minRenderedNodeSize ? node.y : node.y + (node.height - height) / 2;
          return (
            <rect
              key={node.id}
              className="canvas-minimap-node"
              data-minimap-node-id={node.id}
              data-minimap-selected={node.selected ? 'true' : undefined}
              x={x}
              y={y}
              width={width}
              height={height}
              rx={2}
            />
          );
        })}
        <rect
          className="canvas-minimap-viewport"
          data-minimap-viewport=""
          x={layout.viewportRect.x}
          y={layout.viewportRect.y}
          width={layout.viewportRect.width}
          height={layout.viewportRect.height}
          rx={2}
        />
        {layout.isEmpty ? (
          <text
            className="canvas-minimap-empty"
            data-minimap-empty=""
            x={defaultMinimapSize.width / 2}
            y={defaultMinimapSize.height / 2}
            textAnchor="middle"
            dominantBaseline="middle"
          >
            {copy.empty}
          </text>
        ) : null}
      </svg>
    </section>
  );
}

const translations = {
  en: {
    title: 'Minimap',
    ariaLabel: 'Canvas minimap',
    empty: 'Empty canvas',
  },
  zh: {
    title: '缩略图',
    ariaLabel: '画布缩略图',
    empty: '画布为空',
  },
} as const;
