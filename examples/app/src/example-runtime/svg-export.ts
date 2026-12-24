import {
  exportPngSnapshot,
  exportSvgSnapshot,
  type CanvasNode,
  type ExportPngSnapshotResult,
  type ExportSvgSnapshotResult,
  type KernelService,
  type PortService,
} from '@nodebraid/core';

import { exampleEdgeConfig } from './create-example-runtime';
import { createExampleNodeContent } from './node-content';

export const svgExportPadding = 24;

const exampleSvgExportStyles =
  '.example-node-label { fill: #14213d; stroke: none; font-size: 14px; font-weight: 600; }';

export interface ExampleSvgExportServices {
  readonly kernel: KernelService;
  readonly ports: PortService;
}

export function canExportSvg(nodes: readonly CanvasNode[]): boolean {
  return nodes.length > 0;
}

export function exportExampleSvg(runtime: ExampleSvgExportServices, doc?: Document): ExportSvgSnapshotResult | null {
  const view = runtime.kernel.read();
  if (!canExportSvg(view.snapshot.nodes)) return null;
  const ports = runtime.ports.snapshot(view.snapshot);
  return exportSvgSnapshot({
    view,
    ports,
    edges: exampleEdgeConfig,
    createNodeContent: createExampleNodeContent,
    padding: svgExportPadding,
    backgroundColor: '#ffffff',
    styles: exampleSvgExportStyles,
    ...(doc === undefined ? {} : { document: doc }),
  });
}

export function exportExamplePng(
  runtime: ExampleSvgExportServices,
  scale = 2,
  doc?: Document,
): Promise<ExportPngSnapshotResult | null> {
  const view = runtime.kernel.read();
  if (!canExportSvg(view.snapshot.nodes)) return Promise.resolve(null);
  const ports = runtime.ports.snapshot(view.snapshot);
  return exportPngSnapshot({
    view,
    ports,
    edges: exampleEdgeConfig,
    createNodeContent: createExampleNodeContent,
    padding: svgExportPadding,
    backgroundColor: '#ffffff',
    styles: exampleSvgExportStyles,
    scale,
    ...(doc === undefined ? {} : { document: doc }),
  });
}

export function serializeExampleSvg(runtime: ExampleSvgExportServices, doc?: Document): string | null {
  return exportExampleSvg(runtime, doc)?.svg ?? null;
}

export function downloadExampleSvg(runtime: ExampleSvgExportServices, filename = 'nodebraid-canvas.svg'): boolean {
  const svg = serializeExampleSvg(runtime);
  if (svg === null) return false;
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  try {
    link.click();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
  return true;
}
