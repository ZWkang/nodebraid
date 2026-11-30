import type { CanvasNode, KernelService, NodeId, SessionService, Size, Viewport } from '@nodebraid/core';

import { acceptExampleData } from './example-data-codec';

export interface NodeSearchMatch {
  readonly id: NodeId;
  readonly title: string;
}

export function getNodeDisplayTitle(node: Pick<CanvasNode, 'type' | 'data'>): string {
  return acceptExampleData(node.data)?.label ?? node.type;
}

export function searchNodesByTitle(nodes: readonly CanvasNode[], query: string): readonly NodeSearchMatch[] {
  const normalizedQuery = query.trim().toLowerCase();
  if (normalizedQuery.length === 0) return [];
  const matches: NodeSearchMatch[] = [];
  for (const node of nodes) {
    const title = getNodeDisplayTitle(node);
    if (title.toLowerCase().includes(normalizedQuery)) {
      matches.push({ id: node.id, title });
    }
  }
  matches.sort((left, right) => compareIds(left.id, right.id));
  return matches;
}

export function centerViewportOnNode(
  node: Pick<CanvasNode, 'position' | 'size'>,
  currentViewport: Viewport,
  targetSize: Size,
): Viewport {
  const centerX = node.position.x + (node.size?.width ?? 0) / 2;
  const centerY = node.position.y + (node.size?.height ?? 0) / 2;
  return {
    x: targetSize.width / 2 - centerX * currentViewport.zoom,
    y: targetSize.height / 2 - centerY * currentViewport.zoom,
    zoom: currentViewport.zoom,
  };
}

export function locateNode(
  services: Readonly<{ kernel: KernelService; session: SessionService }>,
  targetSize: Size,
  id: NodeId,
): boolean {
  const node = services.kernel.read().query.getNode(id);
  if (!node) return false;
  const nextViewport = centerViewportOnNode(node, services.session.getSnapshot().viewport, targetSize);
  services.session.setViewport(nextViewport);
  services.session.setSelection({ nodeIds: [node.id], edgeIds: [] });
  return true;
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
