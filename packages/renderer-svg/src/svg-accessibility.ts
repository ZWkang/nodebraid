import type { CanvasEdge, CanvasNode, EdgeId, GraphChange, NodeId } from '@nodebraid/kernel';
import type { PortRole, PortSide } from '@nodebraid/port-api';
import type { SelectionSnapshot } from '@nodebraid/session-api';

import type { NormalizedAccessibilityConfig } from './svg-config';
import type { DomMutationJournal } from './svg-projection';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const XHTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';
const DEFAULT_CANVAS_LABEL = 'Canvas';

function setAttr(element: SVGElement, name: string, value: string, journal?: DomMutationJournal): void {
  if (journal) journal.setAttribute(element, name, value);
  else element.setAttribute(name, value);
}

function removeAttr(element: SVGElement, name: string, journal?: DomMutationJournal): void {
  if (journal) journal.removeAttribute(element, name);
  else element.removeAttribute(name);
}

let nextAccessibilityInstanceId = 1;

/** @internal */
export interface RootAccessibilityHandle {
  apply(): void;
  restore(errors: unknown[]): void;
}

/** @internal */
export interface SvgStatusLiveRegion {
  readonly wrapper: SVGForeignObjectElement;
  readonly region: HTMLElement;
}

/** @internal Allocates a collision-free per-renderer DOM ID prefix. */
export function createAccessibilityInstancePrefix(): string {
  const id = nextAccessibilityInstanceId;
  nextAccessibilityInstanceId += 1;
  return `nodebraid-svg-${id}`;
}

/** @internal Produces an injective, whitespace-free, instance-scoped DOM `id` for a Node or Edge. */
export function formatAccessibleEntityDomId(prefix: string, entity: 'node' | 'edge', id: string): string {
  return `${prefix}-${entity}-${encodeDomIdSegment(id)}`;
}

function encodeDomIdSegment(raw: string): string {
  let encoded = '';
  for (let index = 0; index < raw.length; index += 1) {
    const code = raw.charCodeAt(index);
    const isSafeAscii =
      (code >= 0x30 && code <= 0x39) ||
      (code >= 0x41 && code <= 0x5a) ||
      (code >= 0x61 && code <= 0x7a) ||
      code === 0x2d;
    encoded += isSafeAscii ? raw[index]! : `_${code.toString(16)}_`;
  }
  return encoded;
}

/** @internal Error-safe ARIA label resolver for a Node element. */
export function resolveNodeAriaLabel(
  node: Readonly<CanvasNode>,
  describeNode?: (node: Readonly<CanvasNode>) => string,
): string {
  if (describeNode !== undefined) {
    try {
      const candidate = describeNode(node);
      if (typeof candidate === 'string' && candidate.trim().length > 0) return candidate;
    } catch {
      // Fall back to deterministic default label when caller formatter throws.
    }
  }
  return `Node ${node.id}`;
}

/** @internal Error-safe ARIA label resolver for an Edge element. */
export function resolveEdgeAriaLabel(
  edge: Readonly<CanvasEdge>,
  describeEdge?: (edge: Readonly<CanvasEdge>) => string,
): string {
  if (describeEdge !== undefined) {
    try {
      const candidate = describeEdge(edge);
      if (typeof candidate === 'string' && candidate.trim().length > 0) return candidate;
    } catch {
      // Fall back to deterministic default label when caller formatter throws.
    }
  }
  return `Edge ${edge.id}`;
}

/** @internal Formats a deterministic ARIA label for a Port element. */
export function formatPortAriaLabel(portId: string, role: PortRole, side: PortSide, label?: string): string {
  if (label !== undefined && label.trim().length > 0) {
    return `${label.trim()} (${role}, ${side})`;
  }
  return `Port ${portId} (${role}, ${side})`;
}

/** @internal Captures and restores root `<svg>` accessibility attributes without clobbering caller-owned values. */
export function createRootAccessibilityHandle(
  target: SVGSVGElement,
  config: NormalizedAccessibilityConfig,
): RootAccessibilityHandle {
  const initialTabIndex = target.getAttribute('tabindex');
  const initialRole = target.getAttribute('role');
  const initialAriaLabel = target.getAttribute('aria-label');
  const initialActiveDescendant = target.getAttribute('aria-activedescendant');

  const shouldSetTabIndex = config.rootTabIndex !== undefined || initialTabIndex === null;
  const targetTabIndex = String(config.rootTabIndex ?? 0);
  const shouldSetRole = initialRole === null;
  const shouldSetAriaLabel = config.canvasLabel !== undefined || initialAriaLabel === null;
  const targetAriaLabel = config.canvasLabel ?? DEFAULT_CANVAS_LABEL;

  let tabIndexApplied = false;
  let roleApplied = false;
  let ariaLabelApplied = false;

  const restoreAttribute = (errors: unknown[], name: string, initialValue: string | null): void => {
    try {
      if (initialValue === null) {
        if (target.hasAttribute(name)) target.removeAttribute(name);
      } else if (target.getAttribute(name) !== initialValue) {
        target.setAttribute(name, initialValue);
      }
    } catch (error) {
      errors.push(error);
    }
  };

  return {
    apply(): void {
      if (shouldSetTabIndex) {
        target.setAttribute('tabindex', targetTabIndex);
        tabIndexApplied = true;
      }
      if (shouldSetRole) {
        target.setAttribute('role', 'application');
        roleApplied = true;
      }
      if (shouldSetAriaLabel) {
        target.setAttribute('aria-label', targetAriaLabel);
        ariaLabelApplied = true;
      }
    },
    restore(errors: unknown[]): void {
      restoreAttribute(errors, 'aria-activedescendant', initialActiveDescendant);
      if (ariaLabelApplied) restoreAttribute(errors, 'aria-label', initialAriaLabel);
      if (roleApplied) restoreAttribute(errors, 'role', initialRole);
      if (tabIndexApplied) restoreAttribute(errors, 'tabindex', initialTabIndex);
    },
  };
}

/** @internal Creates a visually hidden, non-interactive `aria-live="polite"` status announcer inside the SVG target. */
export function createStatusLiveRegion(document: Document): SvgStatusLiveRegion {
  const wrapper = document.createElementNS(SVG_NAMESPACE, 'foreignObject');
  wrapper.setAttribute('class', 'nodebraid-renderer-svg__live-region');
  wrapper.setAttribute('data-nodebraid-live-region', '');
  wrapper.setAttribute('x', '0');
  wrapper.setAttribute('y', '0');
  wrapper.setAttribute('width', '1');
  wrapper.setAttribute('height', '1');
  wrapper.setAttribute('pointer-events', 'none');
  wrapper.setAttribute('style', 'overflow:hidden;opacity:0;pointer-events:none;');

  const region = document.createElementNS(XHTML_NAMESPACE, 'div') as HTMLElement;
  region.setAttribute('role', 'status');
  region.setAttribute('aria-live', 'polite');
  region.setAttribute('aria-atomic', 'true');
  region.setAttribute('data-nodebraid-status-announcer', '');
  region.setAttribute(
    'style',
    'position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;',
  );
  wrapper.append(region);
  return { wrapper, region };
}

/** @internal Applies stable instance-scoped DOM `id`, role, label, and selection ARIA attributes to a Node element. */
export function applyNodeAccessibility(
  element: SVGElement,
  node: Readonly<CanvasNode>,
  prefix: string,
  selected: boolean,
  describeNode?: (node: Readonly<CanvasNode>) => string,
  journal?: DomMutationJournal,
): void {
  setAttr(element, 'id', formatAccessibleEntityDomId(prefix, 'node', node.id), journal);
  setAttr(element, 'role', 'group', journal);
  setAttr(element, 'aria-label', resolveNodeAriaLabel(node, describeNode), journal);
  setAttr(element, 'aria-selected', selected ? 'true' : 'false', journal);
}

/** @internal Applies stable instance-scoped DOM `id`, role, label, and selection ARIA attributes to an Edge element. */
export function applyEdgeAccessibility(
  element: SVGElement,
  edge: Readonly<CanvasEdge>,
  prefix: string,
  selected: boolean,
  describeEdge?: (edge: Readonly<CanvasEdge>) => string,
  journal?: DomMutationJournal,
): void {
  setAttr(element, 'id', formatAccessibleEntityDomId(prefix, 'edge', edge.id), journal);
  setAttr(element, 'role', 'img', journal);
  setAttr(element, 'aria-label', resolveEdgeAriaLabel(edge, describeEdge), journal);
  setAttr(element, 'aria-selected', selected ? 'true' : 'false', journal);
}

/** @internal Updates `aria-label` on an existing Node element when its label may have changed. */
export function syncNodeAriaLabel(
  element: SVGElement,
  node: Readonly<CanvasNode>,
  describeNode: (node: Readonly<CanvasNode>) => string,
  journal: DomMutationJournal,
): void {
  setAttr(element, 'aria-label', resolveNodeAriaLabel(node, describeNode), journal);
}

/** @internal Updates `aria-label` on an existing Edge element when its label may have changed. */
export function syncEdgeAriaLabel(
  element: SVGElement,
  edge: Readonly<CanvasEdge>,
  describeEdge: (edge: Readonly<CanvasEdge>) => string,
  journal: DomMutationJournal,
): void {
  setAttr(element, 'aria-label', resolveEdgeAriaLabel(edge, describeEdge), journal);
}

/** @internal Synchronizes root `aria-activedescendant` to the currently mounted single-selected entity, never leaving dangling IDs. */
export function syncActiveDescendant(
  target: SVGSVGElement,
  selection: SelectionSnapshot | undefined,
  resolveNodeElement: (id: NodeId) => SVGElement | undefined,
  resolveEdgeElement: (id: EdgeId) => SVGElement | undefined,
  journal: DomMutationJournal,
): void {
  if (selection !== undefined) {
    if (selection.nodeIds.length === 1 && selection.edgeIds.length === 0) {
      const domId = resolveNodeElement(selection.nodeIds[0]!)?.getAttribute('id');
      if (domId !== null && domId !== undefined && domId.length > 0) {
        setAttr(target, 'aria-activedescendant', domId, journal);
        return;
      }
    } else if (selection.nodeIds.length === 0 && selection.edgeIds.length === 1) {
      const domId = resolveEdgeElement(selection.edgeIds[0]!)?.getAttribute('id');
      if (domId !== null && domId !== undefined && domId.length > 0) {
        setAttr(target, 'aria-activedescendant', domId, journal);
        return;
      }
    }
  }
  removeAttr(target, 'aria-activedescendant', journal);
}

/** @internal Formats a concise polite status announcement for a Selection transition. */
export function formatSelectionAnnouncement(
  selection: SelectionSnapshot,
  getNode: (id: NodeId) => CanvasNode | undefined,
  getEdge: (id: EdgeId) => CanvasEdge | undefined,
  describeNode?: (node: Readonly<CanvasNode>) => string,
  describeEdge?: (edge: Readonly<CanvasEdge>) => string,
): string {
  const nodeCount = selection.nodeIds.length;
  const edgeCount = selection.edgeIds.length;
  if (nodeCount === 0 && edgeCount === 0) return 'Selection cleared.';
  if (nodeCount === 1 && edgeCount === 0) {
    const id = selection.nodeIds[0]!;
    const node = getNode(id);
    return `Selected ${node ? resolveNodeAriaLabel(node, describeNode) : `Node ${id}`}.`;
  }
  if (nodeCount === 0 && edgeCount === 1) {
    const id = selection.edgeIds[0]!;
    const edge = getEdge(id);
    return `Selected ${edge ? resolveEdgeAriaLabel(edge, describeEdge) : `Edge ${id}`}.`;
  }
  const parts: string[] = [];
  if (nodeCount > 0) parts.push(`${nodeCount} ${nodeCount === 1 ? 'node' : 'nodes'}`);
  if (edgeCount > 0) parts.push(`${edgeCount} ${edgeCount === 1 ? 'edge' : 'edges'}`);
  return `Selected ${parts.join(' and ')}.`;
}

/** @internal Formats a concise polite status announcement for structural Commit additions/removals. */
export function formatCommitAnnouncement(changes: readonly GraphChange[]): string | undefined {
  let addedNodes = 0;
  let removedNodes = 0;
  let addedEdges = 0;
  let removedEdges = 0;
  for (const change of changes) {
    if (change.entity === 'node') {
      if (change.before === null && change.after !== null) addedNodes += 1;
      else if (change.before !== null && change.after === null) removedNodes += 1;
    } else {
      if (change.before === null && change.after !== null) addedEdges += 1;
      else if (change.before !== null && change.after === null) removedEdges += 1;
    }
  }
  const parts: string[] = [];
  if (addedNodes > 0) parts.push(`added ${addedNodes} ${addedNodes === 1 ? 'node' : 'nodes'}`);
  if (removedNodes > 0) parts.push(`removed ${removedNodes} ${removedNodes === 1 ? 'node' : 'nodes'}`);
  if (addedEdges > 0) parts.push(`added ${addedEdges} ${addedEdges === 1 ? 'edge' : 'edges'}`);
  if (removedEdges > 0) parts.push(`removed ${removedEdges} ${removedEdges === 1 ? 'edge' : 'edges'}`);
  if (parts.length === 0) return undefined;
  const joined = parts.join(', ');
  return `${joined[0]!.toUpperCase()}${joined.slice(1)}.`;
}

/** @internal */
export function selectionsEqual(left: SelectionSnapshot, right: SelectionSnapshot): boolean {
  if (left.nodeIds.length !== right.nodeIds.length || left.edgeIds.length !== right.edgeIds.length) return false;
  for (let index = 0; index < left.nodeIds.length; index += 1) {
    if (left.nodeIds[index] !== right.nodeIds[index]) return false;
  }
  for (let index = 0; index < left.edgeIds.length; index += 1) {
    if (left.edgeIds[index] !== right.edgeIds[index]) return false;
  }
  return true;
}
