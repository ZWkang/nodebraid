import { describe, expect, test } from 'bun:test';

import { createCanvasKernel, edgeId, nodeId, type CanvasNode, type CanvasView } from '../src';
import { getSpatialIndexBuildCount } from '../src/internal';

function bruteForceQuery(
  view: CanvasView,
  rect: { minX: number; minY: number; maxX: number; maxY: number },
  includeUnsized: boolean,
): CanvasNode[] {
  const matches: CanvasNode[] = [];
  for (const node of view.snapshot.nodes) {
    if (node.size === undefined) {
      if (!includeUnsized) continue;
      if (
        node.position.x >= rect.minX &&
        node.position.x <= rect.maxX &&
        node.position.y >= rect.minY &&
        node.position.y <= rect.maxY
      ) {
        matches.push(node);
      }
      continue;
    }
    const maxX = Math.min(Number.MAX_VALUE, node.position.x + node.size.width);
    const maxY = Math.min(Number.MAX_VALUE, node.position.y + node.size.height);
    if (node.position.x <= rect.maxX && maxX >= rect.minX && node.position.y <= rect.maxY && maxY >= rect.minY) {
      matches.push(node);
    }
  }
  return matches;
}

describe('Cross-version spatial index slot reuse', () => {
  test('reuses ID-only spatial index with 0 new builds across continuous data-only, edge-only, and reparent commits while isolating views', () => {
    const kernel = createCanvasKernel();
    const g1 = nodeId('g1');
    const a = nodeId('a');
    const b = nodeId('b');
    const u = nodeId('u');

    kernel.transact((tx) => {
      tx.nodes.add({
        id: g1,
        type: 'group',
        position: { x: 0, y: 0 },
        size: { width: 300, height: 300 },
        data: { v: 0 },
      });
      tx.nodes.add({
        id: a,
        type: 'task',
        position: { x: 10, y: 10 },
        size: { width: 50, height: 50 },
        data: { v: 0 },
      });
      tx.nodes.add({
        id: b,
        type: 'task',
        position: { x: 200, y: 200 },
        size: { width: 50, height: 50 },
        data: { v: 0 },
      });
      tx.nodes.add({ id: u, type: 'note', position: { x: 20, y: 20 }, data: { v: 0 } });
    });

    const rev1 = kernel.read();
    const rect = { minX: 0, minY: 0, maxX: 80, maxY: 80 };

    // Prime both sized and unsized spatial indexes on rev1.
    const buildsBeforePrime = getSpatialIndexBuildCount();
    expect(rev1.query.queryNodesInRect(rect, { includeUnsized: true }).map((n) => n.id)).toEqual([a, g1, u]);
    expect(getSpatialIndexBuildCount() - buildsBeforePrime).toBe(2);

    const buildsAfterPrime = getSpatialIndexBuildCount();

    // 1. Continuous data-only updates on sized and unsized nodes: 0 new tree builds!
    for (let tick = 1; tick <= 10; tick += 1) {
      kernel.transact((tx) => {
        const curA = tx.query.getNode(a)!;
        const curU = tx.query.getNode(u)!;
        tx.nodes.replace(a, { ...curA, data: { v: tick } });
        tx.nodes.replace(u, { ...curU, data: { v: tick } });
      });
      const current = kernel.read();
      const hits = current.query.queryNodesInRect(rect, { includeUnsized: true });
      expect(hits.map((n) => n.id)).toEqual([a, g1, u]);
      expect((hits[0]!.data as { v: number }).v).toBe(tick);
      expect((hits[2]!.data as { v: number }).v).toBe(tick);
    }

    // 2. Pure edge-only commits (add, waypoint update, remove): 0 new tree builds!
    const e1 = edgeId('e1');
    kernel.transact((tx) => {
      tx.edges.add({ id: e1, type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
    });
    expect(
      kernel
        .read()
        .query.queryNodesInRect(rect)
        .map((n) => n.id),
    ).toEqual([a, g1]);

    kernel.transact((tx) => {
      const edge = tx.query.getEdge(e1)!;
      tx.edges.replace(e1, { ...edge, waypoints: [{ x: 100, y: 100 }] });
    });
    expect(
      kernel
        .read()
        .query.queryNodesInRect(rect)
        .map((n) => n.id),
    ).toEqual([a, g1]);

    kernel.transact((tx) => {
      tx.edges.remove(e1);
    });
    expect(
      kernel
        .read()
        .query.queryNodesInRect(rect)
        .map((n) => n.id),
    ).toEqual([a, g1]);

    // 3. Reparent & type-only change without geometry change: 0 new tree builds!
    kernel.transact((tx) => {
      const curA = tx.query.getNode(a)!;
      tx.nodes.replace(a, { ...curA, type: 'action', parentId: g1 });
    });
    const afterReparent = kernel.read();
    const reparentHits = afterReparent.query.queryNodesInRect(rect);
    expect(reparentHits[0]!.type).toBe('action');
    expect(reparentHits[0]!.parentId).toBe(g1);

    expect(getSpatialIndexBuildCount() - buildsAfterPrime).toBe(0);

    // Old view rev1 is completely isolated and still resolves its own v: 0 entities!
    const oldHits = rev1.query.queryNodesInRect(rect, { includeUnsized: true });
    expect((oldHits[0]!.data as { v: number }).v).toBe(0);
    expect(oldHits[0]!.parentId).toBeUndefined();
    expect((oldHits[2]!.data as { v: number }).v).toBe(0);
  });

  test('invalidates only affected spatial slot on geometry, membership, and measured-state transitions', () => {
    const kernel = createCanvasKernel();
    const s1 = nodeId('s1');
    const u1 = nodeId('u1');
    const s2 = nodeId('s2');

    kernel.transact((tx) => {
      tx.nodes.add({ id: s1, type: 'task', position: { x: 0, y: 0 }, size: { width: 40, height: 40 }, data: null });
      tx.nodes.add({ id: u1, type: 'note', position: { x: 10, y: 10 }, data: null });
    });

    const v1 = kernel.read();
    const rect = { minX: 0, minY: 0, maxX: 50, maxY: 50 };
    expect(v1.query.queryNodesInRect(rect, { includeUnsized: true }).map((n) => n.id)).toEqual([s1, u1]);

    // Move sized node -> only sized slot rebuilds (1 build, not 2).
    const b1 = getSpatialIndexBuildCount();
    const moveCommit = kernel.transact((tx) => {
      const cur = tx.query.getNode(s1)!;
      tx.nodes.replace(s1, { ...cur, position: { x: 500, y: 500 } });
    })!;
    expect(moveCommit.after.query.queryNodesInRect(rect, { includeUnsized: true }).map((n) => n.id)).toEqual([u1]);
    expect(getSpatialIndexBuildCount() - b1).toBe(1);
    // Old v1 still sees s1 at (0, 0).
    expect(v1.query.queryNodesInRect(rect).map((n) => n.id)).toEqual([s1]);

    // Move unsized node -> only unsized slot rebuilds (1 build, not 2).
    const b2 = getSpatialIndexBuildCount();
    kernel.transact((tx) => {
      const cur = tx.query.getNode(u1)!;
      tx.nodes.replace(u1, { ...cur, position: { x: 600, y: 600 } });
    });
    expect(kernel.read().query.queryNodesInRect(rect, { includeUnsized: true })).toEqual([]);
    expect(getSpatialIndexBuildCount() - b2).toBe(1);

    // Transition unsized -> sized -> BOTH slots rebuild (2 builds).
    const b3 = getSpatialIndexBuildCount();
    kernel.transact((tx) => {
      const cur = tx.query.getNode(u1)!;
      tx.nodes.replace(u1, { ...cur, size: { width: 20, height: 20 } });
    });
    expect(
      kernel
        .read()
        .query.queryNodesInRect({ minX: 595, minY: 595, maxX: 625, maxY: 625 }, { includeUnsized: true })
        .map((n) => n.id),
    ).toEqual([u1]);
    expect(getSpatialIndexBuildCount() - b3).toBe(2);

    // Add and remove a sized node -> sized slot rebuilds, unsized stays shared.
    const b4 = getSpatialIndexBuildCount();
    kernel.transact((tx) => {
      tx.nodes.add({ id: s2, type: 'task', position: { x: 5, y: 5 }, size: { width: 10, height: 10 }, data: null });
    });
    expect(
      kernel
        .read()
        .query.queryNodesInRect(rect, { includeUnsized: true })
        .map((n) => n.id),
    ).toEqual([s2]);
    expect(getSpatialIndexBuildCount() - b4).toBe(1);

    const b5 = getSpatialIndexBuildCount();
    kernel.transact((tx) => {
      tx.nodes.remove(s2);
    });
    expect(kernel.read().query.queryNodesInRect(rect, { includeUnsized: true })).toEqual([]);
    expect(getSpatialIndexBuildCount() - b5).toBe(1);

    // Reverse replay of moveCommit restores s1 to (0, 0).
    kernel.transact((tx) => {
      tx.applyChangeSet(moveCommit.changeSet, 'reverse');
    });
    expect(
      kernel
        .read()
        .query.queryNodesInRect(rect)
        .map((n) => n.id),
    ).toEqual([s1]);
  });

  test('does not retain previous CanvasView chain across shared spatial index slots', () => {
    const kernel = createCanvasKernel();
    const id = nodeId('n0');
    kernel.transact((tx) => {
      tx.nodes.add({
        id,
        type: 'task',
        position: { x: 0, y: 0 },
        size: { width: 100, height: 100 },
        data: { step: 0 },
      });
    });

    const runChainAndGetWeakRef = (): { weakOldView: WeakRef<CanvasView>; latestView: CanvasView } => {
      let capturedRef: WeakRef<CanvasView> | undefined;
      for (let step = 1; step <= 50; step += 1) {
        kernel.transact((tx) => {
          const cur = tx.query.getNode(id)!;
          tx.nodes.replace(id, { ...cur, data: { step } });
        });
        const v = kernel.read();
        v.query.queryNodesInRect({ minX: 0, minY: 0, maxX: 50, maxY: 50 });
        if (step === 1) {
          capturedRef = new WeakRef(v);
        }
      }
      return { weakOldView: capturedRef!, latestView: kernel.read() };
    };

    const { weakOldView, latestView } = runChainAndGetWeakRef();
    const hits = latestView.query.queryNodesInRect({ minX: 0, minY: 0, maxX: 50, maxY: 50 });
    expect((hits[0]!.data as { step: number }).step).toBe(50);

    // Force GC cycles; because the shared slot holds only IDs and no CanvasView/Map closure,
    // rev 2 is not strongly reachable from latestView.
    Bun.gc(true);
    Bun.gc(true);
    expect(weakOldView.deref()).toBeUndefined();
  });

  test('matches brute-force scan across randomized mixed geometry and data-only commits', () => {
    let seed = 0x12345678;
    const nextRand = (): number => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x1_0000_0000;
    };

    const kernel = createCanvasKernel();
    const ids = Array.from({ length: 60 }, (_, i) => nodeId(`n-${i}`));
    kernel.transact((tx) => {
      for (const id of ids) {
        const sized = nextRand() > 0.25;
        tx.nodes.add({
          id,
          type: 'task',
          position: { x: Math.floor(nextRand() * 1000) - 500, y: Math.floor(nextRand() * 1000) - 500 },
          ...(sized ? { size: { width: Math.floor(nextRand() * 120), height: Math.floor(nextRand() * 80) } } : {}),
          data: { rev: 0 },
        });
      }
    });

    for (let step = 1; step <= 25; step += 1) {
      const mode = step % 3;
      const targetId = ids[Math.floor(nextRand() * ids.length)]!;
      kernel.transact((tx) => {
        const cur = tx.query.getNode(targetId)!;
        if (mode === 0) {
          tx.nodes.replace(targetId, { ...cur, data: { rev: step } });
        } else if (mode === 1) {
          tx.nodes.replace(targetId, {
            ...cur,
            position: { x: Math.floor(nextRand() * 1000) - 500, y: Math.floor(nextRand() * 1000) - 500 },
          });
        } else {
          const { size: _old, ...rest } = cur;
          tx.nodes.replace(targetId, cur.size === undefined ? { ...rest, size: { width: 40, height: 30 } } : rest);
        }
      });

      const view = kernel.read();
      for (let q = 0; q < 5; q += 1) {
        const x1 = Math.floor(nextRand() * 1000) - 500;
        const y1 = Math.floor(nextRand() * 1000) - 500;
        const rect = {
          minX: x1,
          minY: y1,
          maxX: x1 + Math.floor(nextRand() * 300),
          maxY: y1 + Math.floor(nextRand() * 300),
        };
        for (const includeUnsized of [false, true]) {
          const actual = view.query.queryNodesInRect(rect, { includeUnsized });
          const expected = bruteForceQuery(view, rect, includeUnsized);
          expect(actual).toEqual(expected);
        }
      }
    }
  });
});
