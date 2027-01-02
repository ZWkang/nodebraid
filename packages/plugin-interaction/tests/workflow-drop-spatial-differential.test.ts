import { describe, expect, test } from 'bun:test';

import type { ConnectionAnchorIdentity, ConnectionAnchorRole } from '@nodebraid/interaction-api';
import {
  createCanvasKernel,
  edgeId,
  nodeId,
  type CanvasEdge,
  type CanvasNode,
  type CanvasView,
  type EdgeEndpoint,
  type EdgeId,
  type NodeId,
  type Point,
} from '@nodebraid/kernel';
import { portPlugin, portService, type PortService } from '@nodebraid/plugin-port';
import { isTrustedPortSnapshot } from '@nodebraid/plugin-port/internal';
import type { Viewport } from '@nodebraid/plugin-session';
import type { NodePortSnapshot, PortDefinition, PortSide, PortSnapshot } from '@nodebraid/port-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  findMagneticConnectionAnchor,
  resolveNodeDragDropTarget,
  type FindMagneticAnchorInput,
  type ResolveNodeDropInput,
} from '../src/workflow-drop-helpers';

const EDGE_DROP_HIT_SCREEN_RADIUS = 16;

function resolvePortSide(definition: Pick<PortDefinition, 'role' | 'side'>): PortSide {
  return definition.side ?? (definition.role === 'target' ? 'left' : 'right');
}

function computePortPointsRef(
  node: CanvasNode,
  definitions: readonly PortDefinition[],
): readonly { portId: string; role: ConnectionAnchorRole; worldPoint: Point }[] {
  if (!node.size) return [];
  const sideCounts: Record<PortSide, number> = { top: 0, right: 0, bottom: 0, left: 0 };
  for (const def of definitions) sideCounts[resolvePortSide(def)] += 1;
  const sideCursor: Record<PortSide, number> = { top: 0, right: 0, bottom: 0, left: 0 };
  const { x, y } = node.position;
  const { width, height } = node.size;
  return definitions.map((def) => {
    const side = resolvePortSide(def);
    const index = sideCursor[side];
    sideCursor[side] = index + 1;
    const count = sideCounts[side];
    const along = (extent: number): number =>
      def.offset !== undefined ? extent * def.offset : (extent * (index + 1)) / (count + 1);
    let worldPoint: Point;
    switch (side) {
      case 'top':
        worldPoint = { x: x + along(width), y };
        break;
      case 'right':
        worldPoint = { x: x + width, y: y + along(height) };
        break;
      case 'bottom':
        worldPoint = { x: x + along(width), y: y + height };
        break;
      case 'left':
        worldPoint = { x, y: y + along(height) };
        break;
    }
    return { portId: def.id, role: def.role, worldPoint };
  });
}

function bruteForceMagnetic(input: FindMagneticAnchorInput): ConnectionAnchorIdentity | undefined {
  const { view, ports, viewport, pointerScreenPoint, radius, requiredRole, excludedNodeId, isAllowed } = input;
  if (radius <= 0 || !Number.isFinite(radius)) return undefined;
  const portsByNode = new Map<NodeId, NodePortSnapshot>();
  for (const entry of ports.nodes) portsByNode.set(entry.nodeId, entry);
  const candidates: { anchor: ConnectionAnchorIdentity; distance: number }[] = [];
  for (const node of view.snapshot.nodes) {
    if (node.id === excludedNodeId) continue;
    if (!node.size || node.size.width <= 0 || node.size.height <= 0) continue;
    const nodePorts = portsByNode.get(node.id);
    if (nodePorts && nodePorts.ports.length > 0) {
      for (const geom of computePortPointsRef(node, nodePorts.ports)) {
        if (geom.role !== requiredRole) continue;
        const sx = geom.worldPoint.x * viewport.zoom + viewport.x;
        const sy = geom.worldPoint.y * viewport.zoom + viewport.y;
        const d = Math.hypot(sx - pointerScreenPoint.x, sy - pointerScreenPoint.y);
        if (d <= radius) {
          candidates.push({
            anchor: Object.freeze({ nodeId: node.id, portId: geom.portId, role: requiredRole }),
            distance: d,
          });
        }
      }
    } else {
      const wx = requiredRole === 'source' ? node.position.x + node.size.width : node.position.x;
      const wy = node.position.y + node.size.height / 2;
      const sx = wx * viewport.zoom + viewport.x;
      const sy = wy * viewport.zoom + viewport.y;
      const d = Math.hypot(sx - pointerScreenPoint.x, sy - pointerScreenPoint.y);
      if (d <= radius) {
        candidates.push({ anchor: Object.freeze({ nodeId: node.id, role: requiredRole }), distance: d });
      }
    }
  }
  candidates.sort((l, r) => {
    if (l.distance !== r.distance) return l.distance - r.distance;
    if (l.anchor.nodeId !== r.anchor.nodeId) return l.anchor.nodeId < r.anchor.nodeId ? -1 : 1;
    const lp = l.anchor.portId ?? '';
    const rp = r.anchor.portId ?? '';
    return lp < rp ? -1 : lp > rp ? 1 : 0;
  });
  for (const c of candidates) {
    if (!isAllowed || isAllowed(c.anchor)) return c.anchor;
  }
  return undefined;
}

function bruteForceResolveDrop(input: ResolveNodeDropInput) {
  const {
    view,
    ports,
    viewport,
    worldPoint,
    draggedNodeIds,
    draggedTopLevelNodes,
    reparentEnabled,
    isGroupNode,
    edgeDropEnabled,
    singleDraggedNodeId,
  } = input;
  let containingGroupId: NodeId | undefined;
  if (reparentEnabled) {
    let bestDepth = -1;
    let bestArea = Number.POSITIVE_INFINITY;
    for (const node of view.snapshot.nodes) {
      if (draggedNodeIds.has(node.id)) continue;
      if (!node.size || node.size.width <= 0 || node.size.height <= 0) continue;
      if (
        worldPoint.x < node.position.x ||
        worldPoint.x > node.position.x + node.size.width ||
        worldPoint.y < node.position.y ||
        worldPoint.y > node.position.y + node.size.height
      ) {
        continue;
      }
      const isGroup = isGroupNode
        ? Boolean(isGroupNode(node))
        : node.type === 'group' || view.query.getChildren(node.id).length > 0;
      if (!isGroup) continue;
      let depth = 0;
      let cur = node.parentId;
      while (cur !== undefined) {
        depth += 1;
        cur = view.query.getNode(cur)?.parentId;
      }
      const area = node.size.width * node.size.height;
      if (
        depth > bestDepth ||
        (depth === bestDepth && area < bestArea) ||
        (depth === bestDepth && area === bestArea && (containingGroupId === undefined || node.id < containingGroupId))
      ) {
        containingGroupId = node.id;
        bestDepth = depth;
        bestArea = area;
      }
    }
  }

  let edgeTargetId: EdgeId | undefined;
  if (edgeDropEnabled && singleDraggedNodeId !== undefined) {
    const maxWorldDistance = EDGE_DROP_HIT_SCREEN_RADIUS / viewport.zoom;
    const portsByNode = new Map<NodeId, NodePortSnapshot>();
    for (const entry of ports.nodes) portsByNode.set(entry.nodeId, entry);
    let bestDist = maxWorldDistance;
    const endpointPt = (node: CanvasNode | undefined, ep: EdgeEndpoint, role: ConnectionAnchorRole): Point => {
      if (!node) return { x: 0, y: 0 };
      if (!node.size) return node.position;
      if (ep.portId !== undefined) {
        const np = portsByNode.get(node.id);
        if (np) {
          const found = computePortPointsRef(node, np.ports).find((p) => p.portId === ep.portId);
          if (found) return found.worldPoint;
        }
      }
      return {
        x: role === 'source' ? node.position.x + node.size.width : node.position.x,
        y: node.position.y + node.size.height / 2,
      };
    };
    const distSeg = (p: Point, a: Point, b: Point): number => {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const lsq = dx * dx + dy * dy;
      if (lsq <= 0 || !Number.isFinite(lsq)) return Math.hypot(p.x - a.x, p.y - a.y);
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lsq));
      return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
    };
    const distEdge = (edge: CanvasEdge): number => {
      const s = endpointPt(view.query.getNode(edge.source.nodeId), edge.source, 'source');
      const t = endpointPt(view.query.getNode(edge.target.nodeId), edge.target, 'target');
      const verts = edge.waypoints && edge.waypoints.length > 0 ? [s, ...edge.waypoints, t] : [s, t];
      let best = Number.POSITIVE_INFINITY;
      for (let i = 0; i < verts.length - 1; i += 1) {
        const d = distSeg(worldPoint, verts[i]!, verts[i + 1]!);
        if (d < best) best = d;
      }
      return best;
    };
    for (const edge of view.snapshot.edges) {
      if (edge.source.nodeId === singleDraggedNodeId || edge.target.nodeId === singleDraggedNodeId) continue;
      const d = distEdge(edge);
      if (d <= bestDist && (d < bestDist || edgeTargetId === undefined || edge.id < edgeTargetId)) {
        bestDist = d;
        edgeTargetId = edge.id;
      }
    }
  }

  if (edgeTargetId !== undefined) {
    return { dropTarget: Object.freeze({ type: 'edge' as const, edgeId: edgeTargetId }), containingGroupId };
  }
  if (containingGroupId !== undefined && draggedTopLevelNodes.some((n) => n.baseParentId !== containingGroupId)) {
    return { dropTarget: Object.freeze({ type: 'group' as const, nodeId: containingGroupId }), containingGroupId };
  }
  return { containingGroupId };
}

describe('Workflow drop & magnetic snap spatial pre-filtering differential checks', () => {
  test('handles out-of-bounds ports, unsized nodes, and waypoint polylines identically to brute force', () => {
    const kernel = createCanvasKernel();
    const nFar = nodeId('n-far');
    const nUnsized = nodeId('n-unsized');
    const nDragged = nodeId('n-dragged');
    const nOther = nodeId('n-other');
    const eWaypoints = edgeId('e-wp');

    kernel.transact((tx) => {
      tx.nodes.add({ id: nFar, type: 'task', position: { x: 0, y: 0 }, size: { width: 100, height: 100 }, data: null });
      tx.nodes.add({ id: nUnsized, type: 'note', position: { x: 500, y: 500 }, data: null });
      tx.nodes.add({
        id: nDragged,
        type: 'task',
        position: { x: -200, y: -200 },
        size: { width: 40, height: 40 },
        data: null,
      });
      tx.nodes.add({
        id: nOther,
        type: 'task',
        position: { x: 800, y: 0 },
        size: { width: 80, height: 40 },
        data: null,
      });
      // Add > 32 edges so edge spatial index activates!
      for (let i = 0; i < 40; i += 1) {
        tx.edges.add({
          id: edgeId(`e-bg-${i}`),
          type: 'flow',
          source: { nodeId: nFar },
          target: { nodeId: nOther },
          data: null,
        });
      }
      // Waypoint polyline swings far down to (400, 900) where no nodes exist.
      tx.edges.add({
        id: eWaypoints,
        type: 'flow',
        source: { nodeId: nUnsized },
        target: { nodeId: nOther },
        waypoints: [
          { x: 400, y: 900 },
          { x: 700, y: 900 },
        ],
        data: null,
      });
    });

    const view = kernel.read();
    // Out-of-bounds port on nFar: offset = 4.0 on top side -> worldPoint (400, 0), far outside nFar's [0,100] AABB!
    const ports: PortSnapshot = Object.freeze({
      documentRevision: view.snapshot.revision,
      generation: 1,
      nodes: Object.freeze([
        Object.freeze({
          nodeId: nFar,
          ports: Object.freeze([
            Object.freeze({ id: 'oob-target', role: 'target' as const, side: 'top' as const, offset: 4.0 }),
          ]),
        }),
      ]),
    });
    const viewport: Viewport = Object.freeze({ x: 0, y: 0, zoom: 1 });

    // Magnetic snap at (402, 1) must still find nFar's out-of-bounds port!
    const magnetic = findMagneticConnectionAnchor({
      view,
      ports,
      viewport,
      pointerScreenPoint: { x: 402, y: 1 },
      radius: 15,
      requiredRole: 'target',
      excludedNodeId: nDragged,
    });
    expect(magnetic).toEqual({ nodeId: nFar, portId: 'oob-target', role: 'target' });

    // Unsized node at (500, 500) must NOT be matched by magnetic snap.
    expect(
      findMagneticConnectionAnchor({
        view,
        ports,
        viewport,
        pointerScreenPoint: { x: 500, y: 500 },
        radius: 20,
        requiredRole: 'target',
        excludedNodeId: nDragged,
      }),
    ).toBeUndefined();

    // Edge drop near waypoint segment (550, 902) must hit eWaypoints!
    const drop = resolveNodeDragDropTarget({
      view,
      ports,
      viewport,
      worldPoint: { x: 550, y: 902 },
      draggedNodeIds: new Set([nDragged]),
      draggedTopLevelNodes: [{ nodeId: nDragged, baseParentId: undefined }],
      reparentEnabled: true,
      edgeDropEnabled: true,
      singleDraggedNodeId: nDragged,
    });
    expect(drop.dropTarget).toEqual({ type: 'edge', edgeId: eWaypoints });
  });

  test('matches brute-force reference with zero differences on randomized graphs with trusted PortSnapshot, ports, nesting, and waypoints', async () => {
    let seed = 0x9e3779b9;
    const rand = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x1_0000_0000;
    };

    const host = createPluginHost();
    const portInstall = host.install(portPlugin);
    let portsSvc: PortService | undefined;
    const consumer = host.install(
      definePlugin({
        requires: { ports: portService },
        setup(ctx) {
          portsSvc = ctx.services.ports;
        },
      }),
    );
    await Promise.all([portInstall.whenActive(), consumer.whenActive()]);

    try {
      const kernel = createCanvasKernel();
      const nodeIds: NodeId[] = [];
      const defsByNode = new Map<NodeId, readonly PortDefinition[]>();

      kernel.transact((tx) => {
        for (let i = 0; i < 80; i += 1) {
          const id = nodeId(`n-${String(i).padStart(3, '0')}`);
          nodeIds.push(id);
          const isGroup = i < 12;
          const unsized = !isGroup && rand() < 0.15;
          const parentId =
            !isGroup && i > 15 && rand() < 0.35
              ? nodeIds[Math.floor(rand() * 12)]!
              : i >= 6 && i < 12
                ? nodeIds[i - 6]!
                : undefined;
          tx.nodes.add({
            id,
            type: isGroup ? 'group' : 'task',
            position: { x: Math.floor(rand() * 1200) - 200, y: Math.floor(rand() * 900) - 200 },
            ...(unsized
              ? {}
              : {
                  size: {
                    width: isGroup ? 200 + Math.floor(rand() * 300) : Math.floor(rand() * 140),
                    height: isGroup ? 160 + Math.floor(rand() * 240) : Math.floor(rand() * 100),
                  },
                }),
            ...(parentId !== undefined ? { parentId } : {}),
            data: null,
          });

          if (rand() < 0.4) {
            const defs: PortDefinition[] = [];
            const count = 1 + Math.floor(rand() * 3);
            for (let p = 0; p < count; p += 1) {
              const sides: PortSide[] = ['left', 'right', 'top', 'bottom'];
              defs.push(
                Object.freeze({
                  id: `p-${p}`,
                  role: rand() < 0.5 ? 'source' : 'target',
                  side: sides[Math.floor(rand() * 4)]!,
                  ...(rand() < 0.5 ? { offset: rand() } : {}),
                }),
              );
            }
            defsByNode.set(id, Object.freeze(defs));
          }
        }

        for (let e = 0; e < 120; e += 1) {
          const s = nodeIds[Math.floor(rand() * nodeIds.length)]!;
          const t = nodeIds[Math.floor(rand() * nodeIds.length)]!;
          const hasWp = rand() < 0.35;
          tx.edges.add({
            id: edgeId(`e-${String(e).padStart(3, '0')}`),
            type: 'flow',
            source: { nodeId: s },
            target: { nodeId: t },
            ...(hasWp
              ? {
                  waypoints: [
                    { x: Math.floor(rand() * 1400) - 300, y: Math.floor(rand() * 1100) - 300 },
                    { x: Math.floor(rand() * 1400) - 300, y: Math.floor(rand() * 1100) - 300 },
                  ],
                }
              : {}),
            data: null,
          });
        }
      });

      const reg = portsSvc!.register({
        id: 'diff-ports',
        definePorts: (node) => defsByNode.get(node.id) ?? [],
      });

      const view: CanvasView = kernel.read();
      const ports: PortSnapshot = portsSvc!.snapshot(view.snapshot);
      expect(isTrustedPortSnapshot(ports)).toBe(true);

      for (let trial = 0; trial < 80; trial += 1) {
        const viewport: Viewport = Object.freeze({
          x: Math.floor(rand() * 400) - 200,
          y: Math.floor(rand() * 400) - 200,
          zoom: 0.25 + rand() * 2.5,
        });
        const worldPoint: Point = { x: rand() * 1200 - 200, y: rand() * 900 - 200 };
        const pointerScreenPoint: Point = {
          x: worldPoint.x * viewport.zoom + viewport.x,
          y: worldPoint.y * viewport.zoom + viewport.y,
        };
        const excludedNodeId = nodeIds[Math.floor(rand() * nodeIds.length)]!;
        const requiredRole: ConnectionAnchorRole = trial % 2 === 0 ? 'target' : 'source';
        const radius = 5 + rand() * 60;

        const magInput: FindMagneticAnchorInput = {
          view,
          ports,
          viewport,
          pointerScreenPoint,
          radius,
          requiredRole,
          excludedNodeId,
        };
        expect(findMagneticConnectionAnchor(magInput)).toEqual(bruteForceMagnetic(magInput));

        const dropInput: ResolveNodeDropInput = {
          view,
          ports,
          viewport,
          worldPoint,
          draggedNodeIds: new Set([excludedNodeId]),
          draggedTopLevelNodes: [{ nodeId: excludedNodeId, baseParentId: undefined }],
          reparentEnabled: true,
          edgeDropEnabled: true,
          singleDraggedNodeId: excludedNodeId,
        };
        expect(resolveNodeDragDropTarget(dropInput)).toEqual(bruteForceResolveDrop(dropInput));
      }

      reg.dispose();
    } finally {
      await host.dispose();
    }
  });

  test('mixed view cannot poison edge drop spatial cache for a real trusted view', async () => {
    const host = createPluginHost();
    const portInstall = host.install(portPlugin);
    let portsSvc: PortService | undefined;
    const consumer = host.install(
      definePlugin({
        requires: { ports: portService },
        setup(ctx) {
          portsSvc = ctx.services.ports;
        },
      }),
    );
    await Promise.all([portInstall.whenActive(), consumer.whenActive()]);

    try {
      const kernelA = createCanvasKernel();
      const kernelB = createCanvasKernel();
      const n1 = nodeId('n1');
      const n2 = nodeId('n2');
      const nDragged = nodeId('n-dragged');
      const e0 = edgeId('e0');

      kernelA.transact((tx) => {
        tx.nodes.add({ id: n1, type: 'task', position: { x: 0, y: 0 }, size: { width: 40, height: 40 }, data: null });
        tx.nodes.add({ id: n2, type: 'task', position: { x: 200, y: 0 }, size: { width: 40, height: 40 }, data: null });
        tx.nodes.add({
          id: nDragged,
          type: 'task',
          position: { x: -100, y: -100 },
          size: { width: 40, height: 40 },
          data: null,
        });
        tx.edges.add({ id: e0, type: 'flow', source: { nodeId: n1 }, target: { nodeId: n2 }, data: null });
        for (let i = 1; i <= 40; i += 1) {
          tx.edges.add({
            id: edgeId(`e-bg-${i}`),
            type: 'flow',
            source: { nodeId: nDragged },
            target: { nodeId: n2 },
            data: null,
          });
        }
      });

      kernelB.transact((tx) => {
        tx.nodes.add({
          id: n1,
          type: 'task',
          position: { x: 10000, y: 10000 },
          size: { width: 40, height: 40 },
          data: null,
        });
        tx.nodes.add({
          id: n2,
          type: 'task',
          position: { x: 10200, y: 10000 },
          size: { width: 40, height: 40 },
          data: null,
        });
      });

      const viewA = kernelA.read();
      const viewB = kernelB.read();
      const trustedPorts = portsSvc!.snapshot(viewA.snapshot);
      const viewport: Viewport = Object.freeze({ x: 0, y: 0, zoom: 1 });

      // Call with a mixed view first (real A snapshot + B query) — must NOT poison shared cache!
      const mixedView: CanvasView = { snapshot: viewA.snapshot, query: viewB.query };
      resolveNodeDragDropTarget({
        view: mixedView,
        ports: trustedPorts,
        viewport,
        worldPoint: { x: 120, y: 20 },
        draggedNodeIds: new Set([nDragged]),
        draggedTopLevelNodes: [{ nodeId: nDragged, baseParentId: undefined }],
        reparentEnabled: false,
        edgeDropEnabled: true,
        singleDraggedNodeId: nDragged,
      });

      // Subsequent call with real viewA must still hit e0 at (120, 20)!
      const realResult = resolveNodeDragDropTarget({
        view: viewA,
        ports: trustedPorts,
        viewport,
        worldPoint: { x: 120, y: 20 },
        draggedNodeIds: new Set([nDragged]),
        draggedTopLevelNodes: [{ nodeId: nDragged, baseParentId: undefined }],
        reparentEnabled: false,
        edgeDropEnabled: true,
        singleDraggedNodeId: nDragged,
      });
      expect(realResult.dropTarget).toEqual({ type: 'edge', edgeId: e0 });
    } finally {
      await host.dispose();
    }
  });

  test('shallow-frozen external PortSnapshot is not cached and reflects subsequent inner port mutations', () => {
    const kernel = createCanvasKernel();
    const n1 = nodeId('n1');
    const nSrc = nodeId('n-src');
    kernel.transact((tx) => {
      tx.nodes.add({ id: n1, type: 'task', position: { x: 0, y: 0 }, size: { width: 100, height: 100 }, data: null });
      tx.nodes.add({
        id: nSrc,
        type: 'task',
        position: { x: -200, y: 0 },
        size: { width: 40, height: 40 },
        data: null,
      });
    });

    const view = kernel.read();
    const mutablePort: { id: string; role: 'target'; side: 'left'; offset: number } = {
      id: 'in-1',
      role: 'target',
      side: 'left',
      offset: 0.1,
    };
    // Shallow-frozen outer PortSnapshot with mutable inner port object.
    const shallowFrozenPorts: PortSnapshot = Object.freeze({
      documentRevision: view.snapshot.revision,
      generation: 1,
      nodes: [{ nodeId: n1, ports: [mutablePort] }],
    });
    expect(isTrustedPortSnapshot(shallowFrozenPorts)).toBe(false);

    const viewport: Viewport = Object.freeze({ x: 0, y: 0, zoom: 1 });

    // Initial offset 0.1 -> port at (0, 10)
    expect(
      findMagneticConnectionAnchor({
        view,
        ports: shallowFrozenPorts,
        viewport,
        pointerScreenPoint: { x: 0, y: 10 },
        radius: 5,
        requiredRole: 'target',
        excludedNodeId: nSrc,
      }),
    ).toEqual({ nodeId: n1, portId: 'in-1', role: 'target' });

    // Mutate inner port offset to 2.5 (out-of-bounds, port moves to (0, 250))!
    mutablePort.offset = 2.5;

    // Must NOT hit stale cached anchor at (0, 10), and MUST hit updated out-of-bounds position (0, 250).
    expect(
      findMagneticConnectionAnchor({
        view,
        ports: shallowFrozenPorts,
        viewport,
        pointerScreenPoint: { x: 0, y: 10 },
        radius: 5,
        requiredRole: 'target',
        excludedNodeId: nSrc,
      }),
    ).toBeUndefined();

    expect(
      findMagneticConnectionAnchor({
        view,
        ports: shallowFrozenPorts,
        viewport,
        pointerScreenPoint: { x: 0, y: 250 },
        radius: 5,
        requiredRole: 'target',
        excludedNodeId: nSrc,
      }),
    ).toEqual({ nodeId: n1, portId: 'in-1', role: 'target' });
  });
});
