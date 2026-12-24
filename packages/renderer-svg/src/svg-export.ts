import { formatEdgeRouteSvgPath } from '@nodebraid/edge-routing';
import type { CanvasEdge, CanvasNode, CanvasSnapshot, CanvasView, NodeId } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import { RendererError } from '@nodebraid/renderer-api';

import type { SvgEdgeConfig, SvgNodeContentFactory } from './contracts';
import {
  createDefaultEdgeRoute,
  createEdgeGeometries,
  isDefaultRoutedEdge,
  resolveEdgePresentations,
  type EdgeGeometry,
} from './edge-geometry';
import { createRoutedEdgeElement, splitEdgeLabelLines } from './edge-projection';
import { createNodeContentBuilder, type NodeContentBuilder } from './node-content';
import { compareNodeRenderOrder, computeNodeHierarchy, getNodeDepth, type NodeHierarchy } from './node-hierarchy';
import { buildPortsByNode, resolveEdgeEndpointPoint, type PortsByNode } from './port-geometry';
import { acceptPortSnapshot, acceptRendererDocumentUpdate } from './renderer-state';
import { normalizeEdgeConfig } from './svg-config';
import { SvgRendererError } from './svg-renderer-error';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const XMLNS_NAMESPACE = 'http://www.w3.org/2000/xmlns/';
const DEFAULT_EXPORT_PADDING = 24;
const DEFAULT_PNG_SCALE = 2;
const DEFAULT_DASH_ARRAY = '6 4';
const LABEL_LINE_HEIGHT = 16;
const LABEL_CHAR_WIDTH = 7;
const LABEL_PILL_PADDING_X = 8;
const LABEL_PILL_PADDING_Y = 4;
const STRIPPED_TRANSIENT_ATTRIBUTES = [
  'data-nodebraid-selected',
  'data-nodebraid-reconnecting',
  'aria-selected',
] as const;

const DEFAULT_SVG_EXPORT_STYLES = [
  ".nodebraid-renderer-svg { font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }",
  '.nodebraid-renderer-svg__node { fill: #f8faff; stroke: #4263eb; stroke-width: 2; }',
  '.nodebraid-renderer-svg__containers .nodebraid-renderer-svg__node { fill: #f1f5ff; stroke: #748ffc; stroke-width: 1.5; }',
  '.nodebraid-renderer-svg__edge { color: #7180a0; stroke: #7180a0; stroke-width: 2; }',
  '[data-nodebraid-edge-path] { fill: none; }',
  '[data-nodebraid-edge-arrow] { fill: #7180a0; stroke: none; }',
  '.nodebraid-renderer-svg__edge-label-pill { fill: #ffffff; stroke: #cbd5e1; stroke-width: 1; }',
  '[data-nodebraid-edge-label] { fill: #7180a0; stroke: #ffffff; stroke-width: 4; paint-order: stroke; font-size: 12px; text-anchor: middle; }',
].join('\n');

export interface SvgExportViewBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ExportSvgSnapshotInput {
  readonly view: CanvasView;
  readonly ports?: PortSnapshot;
  readonly edges?: SvgEdgeConfig;
  readonly createNodeContent?: SvgNodeContentFactory;
  readonly padding?: number;
  readonly backgroundColor?: string;
  readonly styles?: string;
  readonly document?: Document;
}

export interface ExportSvgSnapshotResult {
  readonly svg: string;
  readonly viewBox: SvgExportViewBox;
  readonly width: number;
  readonly height: number;
}

export interface ExportPngSnapshotInput extends ExportSvgSnapshotInput {
  readonly scale?: number;
}

export interface ExportPngSnapshotResult {
  readonly blob: Blob;
  readonly bytes: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly viewBox: SvgExportViewBox;
}

interface NormalizedSvgExportInput {
  readonly snapshot: CanvasSnapshot;
  readonly nodesById: ReadonlyMap<NodeId, CanvasNode>;
  readonly ports: PortSnapshot;
  readonly edges: SvgEdgeConfig | undefined;
  readonly createNodeContent: SvgNodeContentFactory | undefined;
  readonly padding: number;
  readonly backgroundColor: string | undefined;
  readonly styles: string | undefined;
  readonly document: Document | undefined;
}

interface MutableBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

type PreparedEdge =
  | Readonly<{ kind: 'routed'; edge: CanvasEdge; geometry: EdgeGeometry }>
  | Readonly<{ kind: 'default-path'; edge: CanvasEdge; strategy: string; pathData: string; bounds: MutableBounds }>
  | Readonly<{
      kind: 'line';
      edge: CanvasEdge;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    }>;

/**
 * Pure offscreen SVG Snapshot exporter. Renders every Node (including nested `parentId` containers)
 * and Edge directly from `CanvasView` + optional `PortSnapshot` without reading live Renderer DOM,
 * preserving all off-screen entities even when `viewportCulling` is enabled.
 */
export function exportSvgSnapshot(input: ExportSvgSnapshotInput): ExportSvgSnapshotResult {
  const accepted = normalizeSvgExportInput(input, false);
  return renderOffscreenSvg(accepted);
}

/**
 * Rasterizes an offscreen SVG Snapshot into a high-resolution PNG `Blob` and `Uint8Array`
 * via browser `Image` + `<canvas>`. Rejects invalid options or headless environments with `SvgRendererError`.
 */
export async function exportPngSnapshot(input: ExportPngSnapshotInput): Promise<ExportPngSnapshotResult> {
  const accepted = normalizeSvgExportInput(input, true);
  const scale = accepted.scale;
  const svgResult = renderOffscreenSvg(accepted);

  const pixelWidth = Math.ceil(svgResult.width * scale);
  const pixelHeight = Math.ceil(svgResult.height * scale);
  if (!Number.isSafeInteger(pixelWidth) || !Number.isSafeInteger(pixelHeight) || pixelWidth <= 0 || pixelHeight <= 0) {
    throw new SvgRendererError('INVALID_CONFIG', 'PNG export requires positive finite output pixel dimensions.', {
      width: svgResult.width,
      height: svgResult.height,
      scale,
    });
  }

  const doc = accepted.document ?? resolveGlobalDocument();
  const win = resolveDocumentWindow(doc);
  const ImageCtor = resolveImageConstructor(win);
  const BlobCtor = resolveBlobConstructor(win);

  if (!doc || typeof doc.createElement !== 'function' || !ImageCtor || !BlobCtor) {
    throw new SvgRendererError(
      'EXPORT_UNAVAILABLE',
      'PNG export requires a browser environment with HTMLCanvasElement 2D context and Image decoding.',
    );
  }

  const canvas = doc.createElement('canvas') as HTMLCanvasElement | null;
  if (!canvas || typeof canvas.getContext !== 'function') {
    throw new SvgRendererError(
      'EXPORT_UNAVAILABLE',
      'PNG export requires HTMLCanvasElement support in the current environment.',
    );
  }
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;

  let context: CanvasRenderingContext2D | null = null;
  try {
    context = canvas.getContext('2d');
  } catch (cause) {
    throw new SvgRendererError(
      'EXPORT_UNAVAILABLE',
      'Failed to acquire 2D canvas context for PNG export.',
      {},
      { cause },
    );
  }
  if (!context || typeof context.drawImage !== 'function') {
    throw new SvgRendererError(
      'EXPORT_UNAVAILABLE',
      'PNG export requires a 2D canvas rendering context in the current environment.',
    );
  }

  const scaledSvg = rewriteRootSvgDimensions(svgResult.svg, pixelWidth, pixelHeight);
  const urlApi = resolveUrlApi(win);
  let objectUrl: string | undefined;

  try {
    let imageSource: string;
    if (urlApi) {
      const svgBlob = new BlobCtor([scaledSvg], { type: 'image/svg+xml;charset=utf-8' });
      objectUrl = urlApi.createObjectURL(svgBlob);
      imageSource = objectUrl;
    } else {
      imageSource = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(scaledSvg)}`;
    }
    const image = await decodeSvgImage(ImageCtor, imageSource, pixelWidth, pixelHeight);
    context.clearRect(0, 0, pixelWidth, pixelHeight);
    context.drawImage(image, 0, 0, pixelWidth, pixelHeight);
    const blob = await encodeCanvasToPngBlob(canvas, BlobCtor);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (bytes.byteLength === 0) {
      throw new SvgRendererError('EXPORT_FAILED', 'Canvas produced empty PNG output.');
    }
    return Object.freeze({
      blob,
      bytes,
      width: pixelWidth,
      height: pixelHeight,
      viewBox: svgResult.viewBox,
    });
  } catch (error) {
    if (error instanceof SvgRendererError) throw error;
    throw new SvgRendererError('EXPORT_FAILED', 'Failed to rasterize SVG Snapshot to PNG.', {}, { cause: error });
  } finally {
    if (objectUrl !== undefined && urlApi) {
      try {
        urlApi.revokeObjectURL(objectUrl);
      } catch {
        // Ignore cleanup errors when revoking temporary export object URLs.
      }
    }
    canvas.width = 0;
    canvas.height = 0;
  }
}

function renderOffscreenSvg(accepted: NormalizedSvgExportInput): ExportSvgSnapshotResult {
  const { snapshot, nodesById, ports, edges, createNodeContent, padding, backgroundColor, styles } = accepted;

  const hierarchy = computeNodeHierarchy(snapshot.nodes, nodesById);
  const { containerNodes, leafNodes } = partitionNodesByHierarchy(snapshot.nodes, hierarchy);
  const portsByNode = buildPortsByNode(ports);
  const preparedEdges = prepareEdges(snapshot, nodesById, ports, portsByNode, edges);
  const bounds = computeMathematicalBounds(snapshot.nodes, preparedEdges);
  const cssText = buildCombinedStyles(styles);
  const doc = accepted.document ?? resolveGlobalDocument();

  if (createNodeContent !== undefined && !doc) {
    throw new SvgRendererError(
      'EXPORT_UNAVAILABLE',
      'Custom createNodeContent requires a DOM Document for offscreen SVG export.',
    );
  }

  if (doc !== undefined) {
    return renderSvgWithDocument(
      doc,
      hierarchy,
      containerNodes,
      leafNodes,
      preparedEdges,
      bounds,
      padding,
      backgroundColor,
      cssText,
      createNodeContent,
    );
  }

  const viewBox = finalizeViewBox(bounds, padding, snapshot.nodes.length === 0);
  const svg = serializeSvgAsString(
    viewBox,
    hierarchy,
    containerNodes,
    leafNodes,
    preparedEdges,
    backgroundColor,
    cssText,
  );
  return Object.freeze({
    svg,
    viewBox,
    width: viewBox.width,
    height: viewBox.height,
  });
}

function renderSvgWithDocument(
  doc: Document,
  hierarchy: NodeHierarchy,
  containerNodes: readonly CanvasNode[],
  leafNodes: readonly CanvasNode[],
  preparedEdges: readonly PreparedEdge[],
  mathBounds: MutableBounds,
  padding: number,
  backgroundColor: string | undefined,
  cssText: string,
  createNodeContent: SvgNodeContentFactory | undefined,
): ExportSvgSnapshotResult {
  const nodeContentBuilder = createNodeContent ? createExportNodeContentBuilder(createNodeContent, doc) : undefined;
  const svg = doc.createElementNS(SVG_NAMESPACE, 'svg') as SVGSVGElement;
  if (typeof svg.setAttributeNS === 'function') {
    svg.setAttributeNS(XMLNS_NAMESPACE, 'xmlns', SVG_NAMESPACE);
  } else {
    svg.setAttribute('xmlns', SVG_NAMESPACE);
  }

  const styleElement = doc.createElementNS(SVG_NAMESPACE, 'style');
  styleElement.textContent = sanitizeXmlText(cssText);
  svg.append(styleElement);

  let backgroundRect: SVGRectElement | undefined;
  if (backgroundColor !== undefined) {
    backgroundRect = doc.createElementNS(SVG_NAMESPACE, 'rect') as SVGRectElement;
    backgroundRect.setAttribute('data-nodebraid-export-background', '');
    backgroundRect.setAttribute('fill', sanitizeXmlText(backgroundColor));
    svg.append(backgroundRect);
  }

  const rootGroup = doc.createElementNS(SVG_NAMESPACE, 'g') as SVGGElement;
  rootGroup.setAttribute('class', 'nodebraid-renderer-svg');
  rootGroup.setAttribute('data-nodebraid-renderer-svg-root', '');

  let containersLayer: SVGGElement | undefined;
  if (hierarchy.hasNesting) {
    containersLayer = doc.createElementNS(SVG_NAMESPACE, 'g') as SVGGElement;
    containersLayer.setAttribute('class', 'nodebraid-renderer-svg__containers');
    for (const node of containerNodes) {
      containersLayer.append(createExportNodeElement(doc, node, getNodeDepth(hierarchy, node.id), nodeContentBuilder));
    }
    rootGroup.append(containersLayer);
  }

  const edgesLayer = doc.createElementNS(SVG_NAMESPACE, 'g') as SVGGElement;
  edgesLayer.setAttribute('class', 'nodebraid-renderer-svg__edges');
  for (const prepared of preparedEdges) {
    edgesLayer.append(createExportEdgeElement(doc, prepared));
  }
  rootGroup.append(edgesLayer);

  const nodesLayer = doc.createElementNS(SVG_NAMESPACE, 'g') as SVGGElement;
  nodesLayer.setAttribute('class', 'nodebraid-renderer-svg__nodes');
  for (const node of leafNodes) {
    nodesLayer.append(createExportNodeElement(doc, node, getNodeDepth(hierarchy, node.id), nodeContentBuilder));
  }
  rootGroup.append(nodesLayer);

  svg.append(rootGroup);
  sanitizeSubtree(svg);

  const isEmpty = containerNodes.length === 0 && leafNodes.length === 0;
  if (!isEmpty) {
    const measured = measureSvgRootBounds(doc, svg, rootGroup);
    if (measured !== null) {
      includeBounds(mathBounds, measured.minX, measured.minY, measured.maxX, measured.maxY);
    }
  }

  const viewBox = finalizeViewBox(mathBounds, padding, isEmpty);
  applyViewBoxAttributes(svg, backgroundRect, viewBox);
  const serialized = serializeDomSvg(svg, doc);
  return Object.freeze({
    svg: serialized,
    viewBox,
    width: viewBox.width,
    height: viewBox.height,
  });
}

function createExportNodeContentBuilder(factory: SvgNodeContentFactory, doc: Document): NodeContentBuilder {
  const defaultView = Reflect.get(doc, 'defaultView') as (Window & typeof globalThis) | null | undefined;
  if (
    defaultView &&
    typeof defaultView.Node === 'function' &&
    typeof defaultView.Element === 'function' &&
    Object.getOwnPropertyDescriptor(defaultView.Node.prototype, 'parentNode')?.get &&
    Object.getOwnPropertyDescriptor(defaultView.Element.prototype, 'namespaceURI')?.get
  ) {
    return createNodeContentBuilder(factory);
  }

  const owned = new WeakSet<object>();
  return (node, size, targetDocument) => {
    const root: unknown = factory(
      Object.freeze({
        nodeId: node.id,
        type: node.type,
        size: Object.freeze({ width: size.width, height: size.height }),
        data: node.data,
        document: targetDocument,
      }),
    );
    if (!isRecord(root) || Reflect.get(root, 'namespaceURI') !== SVG_NAMESPACE) {
      throw new SvgRendererError('INVALID_NODE_CONTENT', 'Node content must be an SVGElement.', {
        nodeId: node.id,
        issue: 'INVALID_ELEMENT',
      });
    }
    const parent: unknown = Reflect.get(root, 'parentNode');
    if ((parent !== null && parent !== undefined) || owned.has(root)) {
      throw new SvgRendererError('INVALID_NODE_CONTENT', 'Node content must be a fresh, detached SVG root.', {
        nodeId: node.id,
        issue: 'CONTENT_ALREADY_OWNED',
      });
    }
    owned.add(root);
    return root as unknown as SVGElement;
  };
}

function createExportNodeElement(
  doc: Document,
  node: CanvasNode,
  depth: number,
  nodeContent?: NodeContentBuilder,
): SVGElement {
  const element = doc.createElementNS(SVG_NAMESPACE, nodeContent ? 'g' : 'rect') as SVGElement;
  element.setAttribute('class', 'nodebraid-renderer-svg__node');
  element.setAttribute('data-nodebraid-node-id', sanitizeXmlText(node.id));
  element.setAttribute('data-nodebraid-node-type', sanitizeXmlText(node.type));
  element.setAttribute('data-nodebraid-depth', String(depth));
  if (node.parentId !== undefined) {
    element.setAttribute('data-nodebraid-parent-id', sanitizeXmlText(node.parentId));
  }
  if (nodeContent) {
    element.setAttribute('transform', `translate(${node.position.x} ${node.position.y})`);
    element.append(nodeContent(node, node.size!, doc));
  } else {
    element.setAttribute('x', String(node.position.x));
    element.setAttribute('y', String(node.position.y));
    element.setAttribute('width', String(node.size!.width));
    element.setAttribute('height', String(node.size!.height));
  }
  return element;
}

function createExportEdgeElement(doc: Document, prepared: PreparedEdge): SVGElement {
  if (prepared.kind === 'routed') {
    return createRoutedEdgeElement(doc, prepared.edge.id, prepared.edge.type, prepared.geometry);
  }
  if (prepared.kind === 'default-path') {
    const element = doc.createElementNS(SVG_NAMESPACE, 'path') as SVGPathElement;
    element.setAttribute('class', 'nodebraid-renderer-svg__edge');
    element.setAttribute('data-nodebraid-edge-id', sanitizeXmlText(prepared.edge.id));
    element.setAttribute('data-nodebraid-edge-type', sanitizeXmlText(prepared.edge.type));
    element.setAttribute('data-nodebraid-edge-path', prepared.strategy);
    element.setAttribute('d', prepared.pathData);
    element.setAttribute('fill', 'none');
    return element;
  }
  const element = doc.createElementNS(SVG_NAMESPACE, 'line') as SVGLineElement;
  element.setAttribute('class', 'nodebraid-renderer-svg__edge');
  element.setAttribute('data-nodebraid-edge-id', sanitizeXmlText(prepared.edge.id));
  element.setAttribute('data-nodebraid-edge-type', sanitizeXmlText(prepared.edge.type));
  element.setAttribute('x1', String(prepared.x1));
  element.setAttribute('y1', String(prepared.y1));
  element.setAttribute('x2', String(prepared.x2));
  element.setAttribute('y2', String(prepared.y2));
  return element;
}

function measureSvgRootBounds(doc: Document, svg: SVGSVGElement, rootGroup: SVGGElement): MutableBounds | null {
  const body = Reflect.get(doc, 'body') as HTMLElement | null | undefined;
  if (!body || typeof body.append !== 'function' || typeof doc.createElement !== 'function') {
    return null;
  }
  const getBBox = Reflect.get(rootGroup, 'getBBox') as (() => DOMRect) | undefined;
  if (typeof getBBox !== 'function') return null;

  const host = doc.createElement('div');
  host.style.position = 'fixed';
  host.style.left = '-99999px';
  host.style.top = '-99999px';
  host.style.visibility = 'hidden';
  host.style.pointerEvents = 'none';
  try {
    host.append(svg);
    body.append(host);
    const box = getBBox.call(rootGroup);
    const maxX = box.x + box.width;
    const maxY = box.y + box.height;
    if (
      !Number.isFinite(box.x) ||
      !Number.isFinite(box.y) ||
      !Number.isFinite(box.width) ||
      !Number.isFinite(box.height) ||
      !Number.isFinite(maxX) ||
      !Number.isFinite(maxY) ||
      (box.width === 0 && box.height === 0)
    ) {
      return null;
    }
    return {
      minX: box.x,
      minY: box.y,
      maxX,
      maxY,
    };
  } catch {
    return null;
  } finally {
    svg.remove();
    host.remove();
  }
}

function applyViewBoxAttributes(
  svg: SVGSVGElement,
  backgroundRect: SVGRectElement | undefined,
  viewBox: SvgExportViewBox,
): void {
  const vx = String(viewBox.x);
  const vy = String(viewBox.y);
  const vw = String(viewBox.width);
  const vh = String(viewBox.height);
  svg.setAttribute('viewBox', `${vx} ${vy} ${vw} ${vh}`);
  svg.setAttribute('width', vw);
  svg.setAttribute('height', vh);
  if (backgroundRect) {
    backgroundRect.setAttribute('x', vx);
    backgroundRect.setAttribute('y', vy);
    backgroundRect.setAttribute('width', vw);
    backgroundRect.setAttribute('height', vh);
  }
}

function serializeSvgAsString(
  viewBox: SvgExportViewBox,
  hierarchy: NodeHierarchy,
  containerNodes: readonly CanvasNode[],
  leafNodes: readonly CanvasNode[],
  preparedEdges: readonly PreparedEdge[],
  backgroundColor: string | undefined,
  cssText: string,
): string {
  const parts: string[] = [];
  parts.push(
    `<svg xmlns="${SVG_NAMESPACE}" viewBox="${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}" width="${viewBox.width}" height="${viewBox.height}">`,
  );
  parts.push(`<style>${escapeXmlText(cssText)}</style>`);
  if (backgroundColor !== undefined) {
    parts.push(
      `<rect data-nodebraid-export-background="" x="${viewBox.x}" y="${viewBox.y}" width="${viewBox.width}" height="${viewBox.height}" fill="${escapeXmlAttribute(backgroundColor)}"/>`,
    );
  }
  parts.push('<g class="nodebraid-renderer-svg" data-nodebraid-renderer-svg-root="">');
  if (hierarchy.hasNesting) {
    parts.push('<g class="nodebraid-renderer-svg__containers">');
    for (const node of containerNodes) {
      parts.push(serializeNodeRectString(node, getNodeDepth(hierarchy, node.id)));
    }
    parts.push('</g>');
  }
  parts.push('<g class="nodebraid-renderer-svg__edges">');
  for (const prepared of preparedEdges) {
    parts.push(serializeEdgeString(prepared));
  }
  parts.push('</g>');
  parts.push('<g class="nodebraid-renderer-svg__nodes">');
  for (const node of leafNodes) {
    parts.push(serializeNodeRectString(node, getNodeDepth(hierarchy, node.id)));
  }
  parts.push('</g>');
  parts.push('</g></svg>');
  return parts.join('');
}

function serializeNodeRectString(node: CanvasNode, depth: number): string {
  const parentAttr =
    node.parentId === undefined ? '' : ` data-nodebraid-parent-id="${escapeXmlAttribute(node.parentId)}"`;
  return `<rect class="nodebraid-renderer-svg__node" data-nodebraid-node-id="${escapeXmlAttribute(node.id)}" data-nodebraid-node-type="${escapeXmlAttribute(node.type)}" data-nodebraid-depth="${depth}"${parentAttr} x="${node.position.x}" y="${node.position.y}" width="${node.size!.width}" height="${node.size!.height}"/>`;
}

function serializeEdgeString(prepared: PreparedEdge): string {
  if (prepared.kind === 'routed') {
    const { edge, geometry } = prepared;
    let dashAttrs = '';
    if (geometry.dashed === true) {
      dashAttrs = ` stroke-dasharray="${DEFAULT_DASH_ARRAY}" data-nodebraid-edge-dashed="true"`;
    } else if (typeof geometry.dashed === 'string') {
      const escapedDash = escapeXmlAttribute(geometry.dashed);
      dashAttrs = ` stroke-dasharray="${escapedDash}" data-nodebraid-edge-dashed="${escapedDash}"`;
    }
    const animatedAttr = geometry.animated === true ? ' data-nodebraid-edge-animated="true"' : '';
    const pathPart = `<path class="nodebraid-renderer-svg__edge-path" data-nodebraid-edge-path="${escapeXmlAttribute(geometry.path)}" d="${escapeXmlAttribute(geometry.pathData)}" fill="none"${dashAttrs}${animatedAttr}/>`;

    let arrowPart = '';
    const arrowMode = geometry.arrow ?? 'end';
    if (arrowMode === 'end') {
      arrowPart = `<path class="nodebraid-renderer-svg__edge-arrow" data-nodebraid-edge-arrow="" d="${escapeXmlAttribute(geometry.arrowData)}"/>`;
    } else if (arrowMode === 'start' && geometry.startArrowData !== undefined) {
      arrowPart = `<path class="nodebraid-renderer-svg__edge-arrow nodebraid-renderer-svg__edge-arrow--start" data-nodebraid-edge-arrow="start" d="${escapeXmlAttribute(geometry.startArrowData)}"/>`;
    } else if (arrowMode === 'both') {
      if (geometry.startArrowData !== undefined) {
        arrowPart += `<path class="nodebraid-renderer-svg__edge-arrow nodebraid-renderer-svg__edge-arrow--start" data-nodebraid-edge-arrow="start" d="${escapeXmlAttribute(geometry.startArrowData)}"/>`;
      }
      arrowPart += `<path class="nodebraid-renderer-svg__edge-arrow nodebraid-renderer-svg__edge-arrow--end" data-nodebraid-edge-arrow="end" d="${escapeXmlAttribute(geometry.arrowData)}"/>`;
    }

    let labelPart = '';
    if (geometry.label !== undefined) {
      const labelStyle = geometry.labelStyle;
      const { lines, truncated } = splitEdgeLabelLines(geometry.label, labelStyle?.maxLines);
      const pill = labelStyle?.pill === true;
      if (pill) {
        let maxChars = 1;
        for (const line of lines) {
          if (line.length > maxChars) maxChars = line.length;
        }
        const pillWidth = maxChars * LABEL_CHAR_WIDTH + LABEL_PILL_PADDING_X * 2;
        const pillHeight = lines.length * LABEL_LINE_HEIGHT + LABEL_PILL_PADDING_Y * 2;
        labelPart += `<rect class="nodebraid-renderer-svg__edge-label-pill" data-nodebraid-edge-label-pill="" x="${geometry.labelPoint.x - pillWidth / 2}" y="${geometry.labelPoint.y - pillHeight / 2}" width="${pillWidth}" height="${pillHeight}" rx="6" ry="6"/>`;
      }
      const customClass = labelStyle?.className?.trim();
      const labelClass =
        customClass && customClass.length > 0
          ? `nodebraid-renderer-svg__edge-label ${customClass}`
          : 'nodebraid-renderer-svg__edge-label';
      const truncatedAttr = truncated ? ' data-nodebraid-edge-label-truncated="true"' : '';
      const baselineAttr = pill ? ' dominant-baseline="central"' : '';
      if (lines.length <= 1) {
        labelPart += `<text class="${escapeXmlAttribute(labelClass)}" data-nodebraid-edge-label=""${truncatedAttr} x="${geometry.labelPoint.x}" y="${geometry.labelPoint.y}" text-anchor="middle"${baselineAttr}>${escapeXmlText(lines[0] ?? '')}</text>`;
      } else {
        const startY = geometry.labelPoint.y - ((lines.length - 1) * LABEL_LINE_HEIGHT) / 2;
        const tspans = lines
          .map(
            (line, index) =>
              `<tspan x="${geometry.labelPoint.x}" dy="${index === 0 ? '0' : String(LABEL_LINE_HEIGHT)}">${escapeXmlText(line)}</tspan>`,
          )
          .join('');
        labelPart += `<text class="${escapeXmlAttribute(labelClass)}" data-nodebraid-edge-label=""${truncatedAttr} x="${geometry.labelPoint.x}" y="${startY}" text-anchor="middle"${baselineAttr}>${tspans}</text>`;
      }
    }

    return `<g class="nodebraid-renderer-svg__edge" data-nodebraid-edge-id="${escapeXmlAttribute(edge.id)}" data-nodebraid-edge-type="${escapeXmlAttribute(edge.type)}">${pathPart}${arrowPart}${labelPart}</g>`;
  }
  if (prepared.kind === 'default-path') {
    return `<path class="nodebraid-renderer-svg__edge" data-nodebraid-edge-id="${escapeXmlAttribute(prepared.edge.id)}" data-nodebraid-edge-type="${escapeXmlAttribute(prepared.edge.type)}" data-nodebraid-edge-path="${escapeXmlAttribute(prepared.strategy)}" d="${escapeXmlAttribute(prepared.pathData)}" fill="none"/>`;
  }
  return `<line class="nodebraid-renderer-svg__edge" data-nodebraid-edge-id="${escapeXmlAttribute(prepared.edge.id)}" data-nodebraid-edge-type="${escapeXmlAttribute(prepared.edge.type)}" x1="${prepared.x1}" y1="${prepared.y1}" x2="${prepared.x2}" y2="${prepared.y2}"/>`;
}

function serializeDomSvg(svg: SVGSVGElement, doc: Document): string {
  const win = resolveDocumentWindow(doc);
  const Serializer =
    (win && typeof win.XMLSerializer === 'function' ? win.XMLSerializer : undefined) ??
    (typeof globalThis.XMLSerializer === 'function' ? globalThis.XMLSerializer : undefined);
  if (Serializer) {
    return sanitizeXmlText(new Serializer().serializeToString(svg));
  }
  return serializeDomNodeFallback(svg);
}

function serializeDomNodeFallback(node: Node): string {
  const nodeType = Reflect.get(node, 'nodeType') as number | undefined;
  if (nodeType === 3) {
    return escapeXmlText(String(Reflect.get(node, 'nodeValue') ?? ''));
  }
  const tagName = String(Reflect.get(node, 'localName') ?? Reflect.get(node, 'tagName') ?? 'g');
  const attrs: string[] = [];
  const attributes = Reflect.get(node, 'attributes') as
    ArrayLike<{ readonly name: string; readonly value: string }> | undefined;
  if (attributes) {
    for (let index = 0; index < attributes.length; index += 1) {
      const attr = attributes[index]!;
      attrs.push(` ${attr.name}="${escapeXmlAttribute(attr.value)}"`);
    }
  }
  const childNodes = Reflect.get(node, 'childNodes') as ArrayLike<Node> | undefined;
  const children: string[] = [];
  if (childNodes && childNodes.length > 0) {
    for (let index = 0; index < childNodes.length; index += 1) {
      children.push(serializeDomNodeFallback(childNodes[index]!));
    }
  } else {
    const text = Reflect.get(node, 'textContent');
    if (typeof text === 'string' && text.length > 0) {
      children.push(escapeXmlText(text));
    }
  }
  if (children.length === 0) return `<${tagName}${attrs.join('')}/>`;
  return `<${tagName}${attrs.join('')}>${children.join('')}</${tagName}>`;
}

function prepareEdges(
  snapshot: CanvasSnapshot,
  nodesById: ReadonlyMap<NodeId, CanvasNode>,
  ports: PortSnapshot,
  portsByNode: PortsByNode,
  edgesConfig: SvgEdgeConfig | undefined,
): readonly PreparedEdge[] {
  if (edgesConfig !== undefined) {
    const presentations = resolveEdgePresentations(snapshot, edgesConfig);
    const geometries = createEdgeGeometries(snapshot, ports, presentations, portsByNode);
    return snapshot.edges.map((edge) => ({
      kind: 'routed' as const,
      edge,
      geometry: geometries.get(edge.id)!,
    }));
  }

  return snapshot.edges.map((edge): PreparedEdge => {
    if (isDefaultRoutedEdge(edge)) {
      const route = createDefaultEdgeRoute(edge, nodesById, ports, portsByNode);
      const routeRight = route.bounds.x + route.bounds.width;
      const routeBottom = route.bounds.y + route.bounds.height;
      if (!Number.isFinite(routeRight) || !Number.isFinite(routeBottom)) {
        throw new SvgRendererError('EXPORT_FAILED', 'Edge bounds overflowed finite SVG coordinates.', {
          edgeId: edge.id,
        });
      }
      const bounds: MutableBounds = {
        minX: Math.min(route.bounds.x, route.sourceHandle.x, route.targetHandle.x),
        minY: Math.min(route.bounds.y, route.sourceHandle.y, route.targetHandle.y),
        maxX: Math.max(routeRight, route.sourceHandle.x, route.targetHandle.x),
        maxY: Math.max(routeBottom, route.sourceHandle.y, route.targetHandle.y),
      };
      return {
        kind: 'default-path',
        edge,
        strategy: route.strategy,
        pathData: formatEdgeRouteSvgPath(route.segments),
        bounds,
      };
    }
    const source = resolveEdgeEndpointPoint(nodesById, ports, edge.source, 'source', edge.id, false, portsByNode);
    const target = resolveEdgeEndpointPoint(nodesById, ports, edge.target, 'target', edge.id, false, portsByNode);
    return {
      kind: 'line',
      edge,
      x1: source.x,
      y1: source.y,
      x2: target.x,
      y2: target.y,
    };
  });
}

function partitionNodesByHierarchy(
  nodes: readonly CanvasNode[],
  hierarchy: NodeHierarchy,
): Readonly<{ containerNodes: readonly CanvasNode[]; leafNodes: readonly CanvasNode[] }> {
  if (!hierarchy.hasNesting) {
    return { containerNodes: [], leafNodes: nodes };
  }
  const containerNodes: CanvasNode[] = [];
  const leafNodes: CanvasNode[] = [];
  for (const node of nodes) {
    if (hierarchy.containerIds.has(node.id)) containerNodes.push(node);
    else leafNodes.push(node);
  }
  containerNodes.sort((left, right) => compareNodeRenderOrder(left.id, right.id, hierarchy));
  leafNodes.sort((left, right) => compareNodeRenderOrder(left.id, right.id, hierarchy));
  return { containerNodes, leafNodes };
}

function computeMathematicalBounds(
  nodes: readonly CanvasNode[],
  preparedEdges: readonly PreparedEdge[],
): MutableBounds {
  const bounds: MutableBounds = {
    minX: Number.POSITIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
  };
  for (const node of nodes) {
    const x = node.position.x;
    const y = node.position.y;
    const right = x + node.size!.width;
    const bottom = y + node.size!.height;
    if (!Number.isFinite(right) || !Number.isFinite(bottom)) {
      throw new SvgRendererError('EXPORT_FAILED', 'Node bounds overflowed finite SVG coordinates.', {
        nodeId: node.id,
      });
    }
    includeBounds(bounds, x, y, right, bottom);
  }
  for (const prepared of preparedEdges) {
    if (prepared.kind === 'routed') {
      const { geometry } = prepared;
      const right = geometry.bounds.x + geometry.bounds.width;
      const bottom = geometry.bounds.y + geometry.bounds.height;
      if (!Number.isFinite(right) || !Number.isFinite(bottom)) {
        throw new SvgRendererError('EXPORT_FAILED', 'Edge bounds overflowed finite SVG coordinates.', {
          edgeId: prepared.edge.id,
        });
      }
      includeBounds(bounds, geometry.bounds.x, geometry.bounds.y, right, bottom);
      includeBounds(
        bounds,
        geometry.sourceHandle.x,
        geometry.sourceHandle.y,
        geometry.sourceHandle.x,
        geometry.sourceHandle.y,
      );
      includeBounds(
        bounds,
        geometry.targetHandle.x,
        geometry.targetHandle.y,
        geometry.targetHandle.x,
        geometry.targetHandle.y,
      );
      if (geometry.label !== undefined) {
        includeBounds(
          bounds,
          geometry.labelPoint.x,
          geometry.labelPoint.y,
          geometry.labelPoint.x,
          geometry.labelPoint.y,
        );
      }
    } else if (prepared.kind === 'default-path') {
      includeBounds(bounds, prepared.bounds.minX, prepared.bounds.minY, prepared.bounds.maxX, prepared.bounds.maxY);
    } else {
      includeBounds(
        bounds,
        Math.min(prepared.x1, prepared.x2),
        Math.min(prepared.y1, prepared.y2),
        Math.max(prepared.x1, prepared.x2),
        Math.max(prepared.y1, prepared.y2),
      );
    }
  }
  return bounds;
}

function includeBounds(target: MutableBounds, x0: number, y0: number, x1: number, y1: number): void {
  if (!Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) return;
  if (x0 < target.minX) target.minX = x0;
  if (y0 < target.minY) target.minY = y0;
  if (x1 > target.maxX) target.maxX = x1;
  if (y1 > target.maxY) target.maxY = y1;
}

function finalizeViewBox(bounds: MutableBounds, padding: number, isEmpty: boolean): SvgExportViewBox {
  if (isEmpty) {
    const span = roundPositiveSvgExtent(padding * 2);
    if (!Number.isFinite(span)) {
      throw new SvgRendererError('EXPORT_FAILED', 'SVG export viewBox padding overflowed finite coordinates.');
    }
    return Object.freeze({ x: 0, y: 0, width: span, height: span });
  }
  const rawX = bounds.minX - padding;
  const rawY = bounds.minY - padding;
  const rawWidth = bounds.maxX - bounds.minX + padding * 2;
  const rawHeight = bounds.maxY - bounds.minY + padding * 2;
  if (!Number.isFinite(rawX) || !Number.isFinite(rawY) || !Number.isFinite(rawWidth) || !Number.isFinite(rawHeight)) {
    throw new SvgRendererError('EXPORT_FAILED', 'Computed SVG export viewBox is not finite.');
  }
  const width = roundPositiveSvgExtent(rawWidth);
  const height = roundPositiveSvgExtent(rawHeight);
  return Object.freeze({
    x: rawWidth < 0.01 ? (Object.is(rawX, -0) ? 0 : rawX) : roundSvgCoord(rawX),
    y: rawHeight < 0.01 ? (Object.is(rawY, -0) ? 0 : rawY) : roundSvgCoord(rawY),
    width,
    height,
  });
}

function roundPositiveSvgExtent(value: number): number {
  const rounded = roundSvgCoord(value);
  return value > 0 && rounded === 0 ? value : rounded;
}

function normalizeSvgExportInput(input: unknown, allowScale: false): NormalizedSvgExportInput;
function normalizeSvgExportInput(
  input: unknown,
  allowScale: true,
): NormalizedSvgExportInput & Readonly<{ scale: number }>;
function normalizeSvgExportInput(
  input: unknown,
  allowScale: boolean,
): NormalizedSvgExportInput & Readonly<{ scale?: number }> {
  if (!isRecord(input)) {
    throw new SvgRendererError('INVALID_CONFIG', 'SVG export input must be an object.');
  }
  const allowedKeys = allowScale
    ? new Set([
        'view',
        'ports',
        'edges',
        'createNodeContent',
        'padding',
        'backgroundColor',
        'styles',
        'document',
        'scale',
      ])
    : new Set(['view', 'ports', 'edges', 'createNodeContent', 'padding', 'backgroundColor', 'styles', 'document']);
  for (const key of Reflect.ownKeys(input)) {
    if (typeof key === 'string' && allowedKeys.has(key)) continue;
    throw new SvgRendererError('INVALID_CONFIG', 'SVG export input contains an unknown field.', {
      field: typeof key === 'string' ? key : '[symbol]',
    });
  }

  const acceptedDocument = acceptRendererDocumentUpdate({ type: 'reset', view: input.view });
  if (acceptedDocument.type !== 'reset') {
    throw new RendererError('INVALID_DOCUMENT_UPDATE', 'SVG export requires a valid CanvasView.');
  }
  const capturedSnapshot = acceptedDocument.snapshot;
  const nodesById = new Map<NodeId, CanvasNode>();
  for (const node of capturedSnapshot.nodes) {
    if (!node.size) {
      throw new RendererError('INVALID_DOCUMENT_UPDATE', 'SVG Node projection requires an explicit Size.', {
        issue: 'MISSING_NODE_SIZE',
        nodeId: node.id,
      });
    }
    nodesById.set(node.id, node);
  }

  const ports = acceptPortSnapshot(input.ports, capturedSnapshot, nodesById);
  const edges = normalizeEdgeConfig(input.edges);

  const rawCreateNodeContent = input.createNodeContent;
  if (rawCreateNodeContent !== undefined && typeof rawCreateNodeContent !== 'function') {
    throw new SvgRendererError('INVALID_CONFIG', 'createNodeContent must be a synchronous function.', {
      field: 'createNodeContent',
    });
  }

  const rawPadding = input.padding;
  if (rawPadding !== undefined && (typeof rawPadding !== 'number' || !Number.isFinite(rawPadding) || rawPadding < 0)) {
    throw new SvgRendererError('INVALID_CONFIG', 'padding must be a finite non-negative number.', {
      field: 'padding',
    });
  }

  const rawBackgroundColor = input.backgroundColor;
  if (
    rawBackgroundColor !== undefined &&
    (typeof rawBackgroundColor !== 'string' || rawBackgroundColor.trim().length === 0)
  ) {
    throw new SvgRendererError('INVALID_CONFIG', 'backgroundColor must be a non-empty string.', {
      field: 'backgroundColor',
    });
  }

  const rawStyles = input.styles;
  if (rawStyles !== undefined && typeof rawStyles !== 'string') {
    throw new SvgRendererError('INVALID_CONFIG', 'styles must be a string.', { field: 'styles' });
  }

  const rawDocument = input.document;
  if (
    rawDocument !== undefined &&
    (!isRecord(rawDocument) || typeof Reflect.get(rawDocument, 'createElementNS') !== 'function')
  ) {
    throw new SvgRendererError('INVALID_CONFIG', 'document must be a DOM Document.', { field: 'document' });
  }

  let scale: number | undefined;
  if (allowScale) {
    const rawScale = input.scale;
    if (rawScale !== undefined && (typeof rawScale !== 'number' || !Number.isFinite(rawScale) || rawScale <= 0)) {
      throw new SvgRendererError('INVALID_CONFIG', 'PNG export scale must be a finite positive number.', {
        field: 'scale',
      });
    }
    scale = rawScale ?? DEFAULT_PNG_SCALE;
  }

  return Object.freeze({
    snapshot: capturedSnapshot,
    nodesById,
    ports,
    edges,
    createNodeContent: rawCreateNodeContent as SvgNodeContentFactory | undefined,
    padding: rawPadding === undefined ? DEFAULT_EXPORT_PADDING : rawPadding === 0 ? 0 : rawPadding,
    backgroundColor: rawBackgroundColor,
    styles: rawStyles,
    document: rawDocument as Document | undefined,
    ...(allowScale ? { scale } : {}),
  });
}

function buildCombinedStyles(customStyles: string | undefined): string {
  if (customStyles === undefined || customStyles.trim().length === 0) {
    return DEFAULT_SVG_EXPORT_STYLES;
  }
  return `${DEFAULT_SVG_EXPORT_STYLES}\n${customStyles}`;
}

function sanitizeSubtree(root: Element): void {
  for (const attr of STRIPPED_TRANSIENT_ATTRIBUTES) {
    if (typeof root.removeAttribute === 'function') root.removeAttribute(attr);
  }
  const attributes = Reflect.get(root, 'attributes') as
    ArrayLike<{ readonly name: string; readonly value: string }> | undefined;
  if (attributes && typeof root.setAttribute === 'function') {
    for (let index = 0; index < attributes.length; index += 1) {
      const attr = attributes[index]!;
      const sanitized = sanitizeXmlText(attr.value);
      if (sanitized !== attr.value) root.setAttribute(attr.name, sanitized);
    }
  }
  const childNodes = Reflect.get(root, 'childNodes') as ArrayLike<Node> | undefined;
  if (!childNodes) return;
  for (let index = 0; index < childNodes.length; index += 1) {
    const child = childNodes[index]!;
    if (child.nodeType === 3 && typeof child.nodeValue === 'string') {
      const sanitized = sanitizeXmlText(child.nodeValue);
      if (sanitized !== child.nodeValue) child.nodeValue = sanitized;
    } else if (child.nodeType === 1) {
      sanitizeSubtree(child as Element);
    } else if (child.nodeType === undefined) {
      if (Reflect.get(child, 'childNodes') !== undefined) {
        sanitizeSubtree(child as unknown as Element);
      } else if (typeof child.textContent === 'string') {
        const sanitized = sanitizeXmlText(child.textContent);
        if (sanitized !== child.textContent) child.textContent = sanitized;
      }
    }
  }
}

function rewriteRootSvgDimensions(svg: string, pixelWidth: number, pixelHeight: number): string {
  return svg.replace(
    /^<svg\b([^>]*)>/,
    (_full, attrs: string) =>
      `<svg${attrs
        .replace(/(\s)width="[^"]*"/, `$1width="${pixelWidth}"`)
        .replace(/(\s)height="[^"]*"/, `$1height="${pixelHeight}"`)}>`,
  );
}

function decodeSvgImage(
  ImageCtor: typeof Image,
  src: string,
  width: number,
  height: number,
): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new ImageCtor(width, height);
    image.decoding = 'sync';
    image.onload = () => {
      image.onload = null;
      image.onerror = null;
      resolve(image);
    };
    image.onerror = () => {
      image.onload = null;
      image.onerror = null;
      reject(new SvgRendererError('EXPORT_FAILED', 'Browser failed to decode exported SVG image.'));
    };
    image.src = src;
  });
}

function encodeCanvasToPngBlob(canvas: HTMLCanvasElement, BlobCtor: typeof Blob): Promise<Blob> {
  if (typeof canvas.toBlob === 'function') {
    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (!blob) {
          reject(new SvgRendererError('EXPORT_FAILED', 'Canvas failed to encode PNG Blob.'));
          return;
        }
        resolve(blob);
      }, 'image/png');
    });
  }
  if (typeof canvas.toDataURL === 'function') {
    const dataUrl = canvas.toDataURL('image/png');
    const prefix = 'data:image/png;base64,';
    if (!dataUrl.startsWith(prefix)) {
      return Promise.reject(new SvgRendererError('EXPORT_FAILED', 'Canvas failed to encode PNG data URL.'));
    }
    const binary = globalThis.atob(dataUrl.slice(prefix.length));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return Promise.resolve(new BlobCtor([bytes], { type: 'image/png' }));
  }
  return Promise.reject(
    new SvgRendererError('EXPORT_UNAVAILABLE', 'HTMLCanvasElement does not support toBlob or toDataURL.'),
  );
}

function resolveGlobalDocument(): Document | undefined {
  const candidate = globalThis.document;
  return typeof candidate === 'object' && candidate !== null && typeof candidate.createElementNS === 'function'
    ? candidate
    : undefined;
}

function resolveDocumentWindow(doc: Document | undefined): (Window & typeof globalThis) | undefined {
  const defaultView = doc ? Reflect.get(doc, 'defaultView') : undefined;
  if (isRecord(defaultView)) return defaultView as Window & typeof globalThis;
  return typeof globalThis.window === 'object' && globalThis.window !== null
    ? (globalThis.window as Window & typeof globalThis)
    : undefined;
}

function resolveImageConstructor(win: (Window & typeof globalThis) | undefined): typeof Image | undefined {
  if (win && typeof win.Image === 'function') return win.Image;
  return typeof globalThis.Image === 'function' ? globalThis.Image : undefined;
}

function resolveBlobConstructor(win: (Window & typeof globalThis) | undefined): typeof Blob | undefined {
  if (win && typeof win.Blob === 'function') return win.Blob;
  return typeof globalThis.Blob === 'function' ? globalThis.Blob : undefined;
}

function resolveUrlApi(
  win: (Window & typeof globalThis) | undefined,
): Readonly<{ createObjectURL(blob: Blob): string; revokeObjectURL(url: string): void }> | undefined {
  const candidate = (win ? Reflect.get(win, 'URL') : undefined) ?? globalThis.URL;
  if (
    candidate &&
    typeof Reflect.get(candidate, 'createObjectURL') === 'function' &&
    typeof Reflect.get(candidate, 'revokeObjectURL') === 'function'
  ) {
    return candidate as Readonly<{ createObjectURL(blob: Blob): string; revokeObjectURL(url: string): void }>;
  }
  return undefined;
}

function roundSvgCoord(value: number): number {
  const rounded = Math.abs(value) >= 1e15 ? value : Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function escapeXmlText(value: string): string {
  return sanitizeXmlText(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeXmlAttribute(value: string): string {
  return escapeXmlText(value).replace(/"/g, '&quot;');
}

function sanitizeXmlText(xml: string): string {
  let result = '';
  for (let index = 0; index < xml.length; index += 1) {
    const code = xml.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = xml.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        result += xml[index]! + xml[index + 1]!;
        index += 1;
      }
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) continue;
    if (
      code === 0x09 ||
      code === 0x0a ||
      code === 0x0d ||
      (code >= 0x20 && code <= 0xd7ff) ||
      (code >= 0xe000 && code <= 0xfffd)
    ) {
      result += xml[index]!;
    }
  }
  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
