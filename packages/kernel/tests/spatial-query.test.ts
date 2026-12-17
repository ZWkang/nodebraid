import { describe, expect, test } from 'bun:test';

import { NodeBraidError } from '@nodebraid/diagnostics';

import { createCanvasKernel, edgeId, KernelError, nodeId, type TransactionContext } from '../src';

describe('CanvasQuery.queryNodesInRect', () => {
  test('matches sized nodes by default, supports includeUnsized, negative coords, zero-area rects, and canonical order', () => {
    const kernel = createCanvasKernel();
    const sizedZ = nodeId('z-node');
    const sizedA = nodeId('a-node');
    const zeroSized = nodeId('m-zero');
    const unsized = nodeId('b-unsized');
    const farNode = nodeId('far-node');
    const edge = edgeId('edge-across-query');

    kernel.transact((tx) => {
      tx.nodes.add({
        id: sizedZ,
        type: 'task',
        position: { x: -50, y: -40 },
        size: { width: 60, height: 50 },
        data: null,
      });
      tx.nodes.add({
        id: sizedA,
        type: 'task',
        position: { x: 10, y: 10 },
        size: { width: 40, height: 30 },
        data: null,
      });
      tx.nodes.add({
        id: zeroSized,
        type: 'pin',
        position: { x: 10, y: 10 },
        size: { width: 0, height: 0 },
        data: null,
      });
      tx.nodes.add({
        id: unsized,
        type: 'note',
        position: { x: 10, y: 10 },
        data: null,
      });
      tx.nodes.add({
        id: farNode,
        type: 'task',
        position: { x: 500, y: 500 },
        size: { width: 80, height: 40 },
        data: null,
      });
      // Edge spans across the query region; Kernel must never include or index Edges.
      tx.edges.add({
        id: edge,
        type: 'flow',
        source: { nodeId: sizedZ },
        target: { nodeId: farNode },
        data: null,
      });
    });

    const view = kernel.read();
    // Closed-interval point rect at (10, 10) touches sizedZ (maxX=10, maxY=10), sizedA (minX=10, minY=10), zeroSized, and unsized.
    const defaultMatches = view.query.queryNodesInRect({ minX: 10, minY: 10, maxX: 10, maxY: 10 });
    expect(defaultMatches.map((node) => node.id)).toEqual([sizedA, zeroSized, sizedZ]);
    expect(Object.isFrozen(defaultMatches)).toBe(true);
    expect(defaultMatches[0]).toBe(view.query.getNode(sizedA)!);

    const withUnsized = view.query.queryNodesInRect(
      { minX: 10, minY: 10, maxX: 10, maxY: 10 },
      { includeUnsized: true },
    );
    expect(withUnsized.map((node) => node.id)).toEqual([sizedA, unsized, zeroSized, sizedZ]);
    expect(withUnsized[1]).toBe(view.query.getNode(unsized)!);

    // Query strictly between sizedZ and farNode where only the edge passes through returns empty.
    expect(view.query.queryNodesInRect({ minX: 200, minY: 200, maxX: 300, maxY: 300 })).toEqual([]);
  });

  test('binds strictly to each committed CanvasView revision and reflects live Draft mutations', () => {
    const kernel = createCanvasKernel();
    const a = nodeId('a');
    const b = nodeId('b');

    kernel.transact((tx) => {
      tx.nodes.add({ id: a, type: 'task', position: { x: 0, y: 0 }, size: { width: 50, height: 50 }, data: null });
    });
    const rev1 = kernel.read();
    expect(rev1.snapshot.revision).toBe(1);
    expect(rev1.query.queryNodesInRect({ minX: 0, minY: 0, maxX: 50, maxY: 50 }).map((n) => n.id)).toEqual([a]);

    let leakedTx!: TransactionContext;
    const commit = kernel.transact((tx) => {
      leakedTx = tx;
      tx.nodes.replace(a, {
        ...tx.query.getNode(a)!,
        position: { x: 200, y: 200 },
      });
      tx.nodes.add({ id: b, type: 'task', position: { x: 10, y: 10 }, size: { width: 20, height: 20 }, data: null });
      // Live Draft query reflects uncommitted mutations immediately.
      expect(tx.query.queryNodesInRect({ minX: 0, minY: 0, maxX: 50, maxY: 50 }).map((n) => n.id)).toEqual([b]);
      expect(tx.query.queryNodesInRect({ minX: 190, minY: 190, maxX: 260, maxY: 260 }).map((n) => n.id)).toEqual([a]);
    })!;

    const rev2 = commit.after;
    expect(rev2.snapshot.revision).toBe(2);
    // Revision 1 view remains unchanged after revision 2 commits.
    expect(rev1.query.queryNodesInRect({ minX: 0, minY: 0, maxX: 50, maxY: 50 }).map((n) => n.id)).toEqual([a]);
    expect(rev1.query.queryNodesInRect({ minX: 190, minY: 190, maxX: 260, maxY: 260 })).toEqual([]);
    // Revision 2 view reflects committed state and repeated queries stay consistent.
    expect(rev2.query.queryNodesInRect({ minX: 0, minY: 0, maxX: 50, maxY: 50 }).map((n) => n.id)).toEqual([b]);
    expect(rev2.query.queryNodesInRect({ minX: 190, minY: 190, maxX: 260, maxY: 260 }).map((n) => n.id)).toEqual([a]);

    // Closed Draft query rejects with TRANSACTION_CLOSED.
    expect(() => leakedTx.query.queryNodesInRect({ minX: 0, minY: 0, maxX: 10, maxY: 10 })).toThrow(
      expect.objectContaining({ name: 'KernelError', domain: 'kernel', code: 'TRANSACTION_CLOSED' }),
    );
  });

  test('rejects invalid rects and options with KernelError', () => {
    const kernel = createCanvasKernel();
    const view = kernel.read();

    const invalidInputs: Array<[unknown, unknown?]> = [
      [null],
      [[]],
      [{ minX: Number.NaN, minY: 0, maxX: 10, maxY: 10 }],
      [{ minX: 0, minY: Number.POSITIVE_INFINITY, maxX: 10, maxY: 10 }],
      [{ minX: 0, minY: 0, maxX: Number.NEGATIVE_INFINITY, maxY: 10 }],
      [{ minX: 0, minY: 0, maxX: 10, maxY: '10' }],
      [{ minX: 20, minY: 0, maxX: 10, maxY: 10 }],
      [{ minX: 0, minY: 20, maxX: 10, maxY: 10 }],
      [{ minX: 0, minY: 0, maxX: 10, maxY: 10 }, null],
      [{ minX: 0, minY: 0, maxX: 10, maxY: 10 }, []],
      [{ minX: 0, minY: 0, maxX: 10, maxY: 10 }, { includeUnsized: 'yes' }],
    ];

    for (const [rect, options] of invalidInputs) {
      let caught: unknown;
      try {
        view.query.queryNodesInRect(rect as never, options as never);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(KernelError);
      expect(caught).toBeInstanceOf(NodeBraidError);
      expect(caught).toMatchObject({ name: 'KernelError', domain: 'kernel', code: 'INVALID_QUERY_RECT' });
    }
  });

  test('matches brute-force scan across large graphs, replay, and intermediate Draft states', () => {
    const kernel = createCanvasKernel();
    kernel.transact((tx) => {
      for (let i = 0; i < 600; i += 1) {
        const x = (i % 30) * 100 - 1500;
        const y = Math.floor(i / 30) * 80 - 800;
        tx.nodes.add({
          id: nodeId(`n-${String(i).padStart(4, '0')}`),
          type: 'task',
          position: { x, y },
          ...(i % 5 === 0 ? {} : { size: { width: 60, height: 40 } }),
          data: null,
        });
      }
    });
    const rev1 = kernel.read();
    const queryRect = { minX: -200, minY: -100, maxX: 300, maxY: 200 };
    const expectedSized = rev1.snapshot.nodes
      .filter(
        (n) =>
          n.size !== undefined &&
          n.position.x <= queryRect.maxX &&
          n.position.x + n.size.width >= queryRect.minX &&
          n.position.y <= queryRect.maxY &&
          n.position.y + n.size.height >= queryRect.minY,
      )
      .map((n) => n.id);
    const expectedAll = rev1.snapshot.nodes
      .filter((n) => {
        const w = n.size?.width ?? 0;
        const h = n.size?.height ?? 0;
        return (
          n.position.x <= queryRect.maxX &&
          n.position.x + w >= queryRect.minX &&
          n.position.y <= queryRect.maxY &&
          n.position.y + h >= queryRect.minY
        );
      })
      .map((n) => n.id);

    expect(rev1.query.queryNodesInRect(queryRect).map((n) => n.id)).toEqual(expectedSized);
    expect(rev1.query.queryNodesInRect(queryRect, { includeUnsized: true }).map((n) => n.id)).toEqual(expectedAll);

    // Move one node out of queryRect, then undo via reverse replay, and verify each revision's query stays isolated.
    const movedId = expectedSized[0]!;
    const moveCommit = kernel.transact((tx) => {
      const target = tx.query.getNode(movedId)!;
      // Temporarily stage an invalid coordinate in Draft, verify Draft query skips it safely, then set final valid position.
      tx.nodes.replace(movedId, { ...target, position: { x: Number.NaN, y: 0 } });
      expect(tx.query.queryNodesInRect(queryRect).some((n) => n.id === movedId)).toBe(false);
      tx.nodes.replace(movedId, { ...target, position: { x: 5000, y: 5000 } });
    })!;
    expect(moveCommit.after.query.queryNodesInRect(queryRect).map((n) => n.id)).toEqual(expectedSized.slice(1));
    expect(rev1.query.queryNodesInRect(queryRect).map((n) => n.id)).toEqual(expectedSized);

    const undoCommit = kernel.transact((tx) => tx.applyChangeSet(moveCommit.changeSet, 'reverse'))!;
    expect(undoCommit.after.query.queryNodesInRect(queryRect).map((n) => n.id)).toEqual(expectedSized);
  });
});
