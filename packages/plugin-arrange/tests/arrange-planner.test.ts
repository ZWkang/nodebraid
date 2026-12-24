import { describe, expect, test } from 'bun:test';

import { createCanvasKernel, nodeId, type CanvasNode, type CanvasView } from '@nodebraid/kernel';

import { ArrangeError, planNodeArrangement, type NodeArrangeOperation } from '../src';

function buildView(nodes: readonly CanvasNode[]): CanvasView {
  const kernel = createCanvasKernel();
  if (nodes.length > 0) {
    kernel.transact((transaction) => {
      for (const node of nodes) transaction.nodes.add(node);
    });
  }
  return kernel.read();
}

function makeNode(id: string, x: number, y: number, width?: number, height?: number, parentId?: string): CanvasNode {
  return {
    id: nodeId(id),
    type: 'step',
    position: { x, y },
    ...(width !== undefined && height !== undefined ? { size: { width, height } } : {}),
    ...(parentId === undefined ? {} : { parentId: nodeId(parentId) }),
    data: null,
  };
}

function applyMoves(
  nodes: readonly CanvasNode[],
  moves: ReturnType<typeof planNodeArrangement>,
): readonly CanvasNode[] {
  const byId = new Map(moves.map((move) => [move.nodeId, move.position]));
  return nodes.map((node) => {
    const position = byId.get(node.id);
    return position ? { ...node, position } : node;
  });
}

describe('planNodeArrangement', () => {
  test('supports all 6 alignment operations with differing sizes and idempotency on repeat', () => {
    const nodes = [
      makeNode('a', 100, 50, 100, 40), // x:[100..200], y:[50..90]
      makeNode('b', 160, 130, 200, 80), // x:[160..360], y:[130..210]
      makeNode('c', 220, 250, 60, 100), // x:[220..280], y:[250..350]
    ];
    const ids = nodes.map((node) => node.id);

    const cases: readonly Readonly<{
      op: NodeArrangeOperation;
      expected: Record<string, { x: number; y: number }>;
    }>[] = [
      {
        op: 'align-left',
        expected: { a: { x: 100, y: 50 }, b: { x: 100, y: 130 }, c: { x: 100, y: 250 } },
      },
      {
        // maxRight = 360 -> a: 260, b: 160 (unchanged), c: 300
        op: 'align-right',
        expected: { a: { x: 260, y: 50 }, b: { x: 160, y: 130 }, c: { x: 300, y: 250 } },
      },
      {
        // minLeft = 100, maxRight = 360 -> center = 230 -> a: 180, b: 130, c: 200
        op: 'align-center-x',
        expected: { a: { x: 180, y: 50 }, b: { x: 130, y: 130 }, c: { x: 200, y: 250 } },
      },
      {
        op: 'align-top',
        expected: { a: { x: 100, y: 50 }, b: { x: 160, y: 50 }, c: { x: 220, y: 50 } },
      },
      {
        // maxBottom = 350 -> a: 310, b: 270, c: 250 (unchanged)
        op: 'align-bottom',
        expected: { a: { x: 100, y: 310 }, b: { x: 160, y: 270 }, c: { x: 220, y: 250 } },
      },
      {
        // minTop = 50, maxBottom = 350 -> center = 200 -> a: 180, b: 160, c: 150
        op: 'align-center-y',
        expected: { a: { x: 100, y: 180 }, b: { x: 160, y: 160 }, c: { x: 220, y: 150 } },
      },
    ];

    for (const { op, expected } of cases) {
      const view = buildView(nodes);
      const moves = planNodeArrangement(view, ids, op);
      expect(moves.map((move) => move.nodeId)).toEqual(moves.map((move) => move.nodeId).sort());
      const updated = applyMoves(nodes, moves);
      expect(Object.fromEntries(updated.map((node) => [node.id, node.position]))).toEqual(expected);

      // Idempotent second pass produces zero moves.
      expect(planNodeArrangement(buildView(updated), ids, op)).toEqual([]);
    }
  });

  test('supports horizontal and vertical equal-gap distribution with varying sizes and overflow fallback', () => {
    const horizontalNodes = [
      makeNode('n3', 560, 10, 120, 60),
      makeNode('n1', 60, 20, 100, 60),
      makeNode('n2', 200, 30, 180, 60),
    ];
    // Span: [60..680] = 620; extents = 100 + 180 + 120 = 400; total gap = 220 -> each gap = 110.
    // n1 stays 60 (end 160), n2 moves to 270 (end 450), n3 stays 560.
    const hMoves = planNodeArrangement(
      buildView(horizontalNodes),
      horizontalNodes.map((n) => n.id),
      'distribute-horizontal',
    );
    expect(hMoves).toEqual([{ nodeId: nodeId('n2'), basePosition: { x: 200, y: 30 }, position: { x: 270, y: 30 } }]);
    expect(
      planNodeArrangement(
        buildView(applyMoves(horizontalNodes, hMoves)),
        horizontalNodes.map((n) => n.id),
        'distribute-horizontal',
      ),
    ).toEqual([]);

    const verticalNodes = [
      makeNode('v1', 10, 40, 100, 60),
      makeNode('v2', 20, 120, 100, 100),
      makeNode('v3', 30, 400, 100, 80),
    ];
    // Span: [40..480] = 440; extents = 60 + 100 + 80 = 240; total gap = 200 -> each gap = 100.
    // v1 stays 40 (end 100), v2 moves to 200 (end 300), v3 stays 400.
    const vMoves = planNodeArrangement(
      buildView(verticalNodes),
      verticalNodes.map((n) => n.id),
      'distribute-vertical',
    );
    expect(vMoves).toEqual([{ nodeId: nodeId('v2'), basePosition: { x: 20, y: 120 }, position: { x: 20, y: 200 } }]);

    // Overflowing nodes remain idempotent on repeat.
    const crowded = [makeNode('c1', 0, 0, 200, 50), makeNode('c2', 10, 0, 200, 50), makeNode('c3', 40, 0, 200, 50)];
    const first = planNodeArrangement(
      buildView(crowded),
      crowded.map((n) => n.id),
      'distribute-horizontal',
    );
    const second = planNodeArrangement(
      buildView(applyMoves(crowded, first)),
      crowded.map((n) => n.id),
      'distribute-horizontal',
    );
    expect(second).toEqual([]);
  });

  test('propagates movement to nested descendants without double-offsetting when ancestor and descendants are both selected', () => {
    const nodes = [
      makeNode('group-a', 200, 100, 240, 180),
      makeNode('child-a1', 220, 130, 80, 40, 'group-a'),
      makeNode('grandchild-a1', 230, 140, 40, 20, 'child-a1'),
      makeNode('child-a2-unselected', 320, 150, 80, 40, 'group-a'),
      makeNode('sibling-b', 40, 300, 100, 60),
    ];
    const view = buildView(nodes);

    // Selecting group-a + child-a1 + grandchild-a1 + sibling-b has ONLY 2 top-most targets: group-a and sibling-b!
    // align-left shifts group-a from x=200 -> x=40 (dx = -160) and translates ALL descendants by -160 ONCE.
    const alignMoves = planNodeArrangement(
      view,
      [nodeId('group-a'), nodeId('child-a1'), nodeId('grandchild-a1'), nodeId('sibling-b')],
      'align-left',
    );
    expect(alignMoves).toEqual([
      { nodeId: nodeId('child-a1'), basePosition: { x: 220, y: 130 }, position: { x: 60, y: 130 } },
      { nodeId: nodeId('child-a2-unselected'), basePosition: { x: 320, y: 150 }, position: { x: 160, y: 150 } },
      { nodeId: nodeId('grandchild-a1'), basePosition: { x: 230, y: 140 }, position: { x: 70, y: 140 } },
      { nodeId: nodeId('group-a'), basePosition: { x: 200, y: 100 }, position: { x: 40, y: 100 } },
    ]);

    // Selecting ONLY group-a and its descendant child-a1 has only 1 top-most target -> below align threshold (2) -> no-op.
    expect(planNodeArrangement(view, [nodeId('group-a'), nodeId('child-a1')], 'align-left')).toEqual([]);

    // Selecting group-a, child-a1, sibling-b has only 2 top-most targets -> below distribute threshold (3) -> no-op.
    expect(
      planNodeArrangement(view, [nodeId('group-a'), nodeId('child-a1'), nodeId('sibling-b')], 'distribute-horizontal'),
    ).toEqual([]);

    // Selecting ONLY children inside an unselected container aligns those siblings independently without moving the parent.
    const childAlign = planNodeArrangement(view, [nodeId('child-a1'), nodeId('child-a2-unselected')], 'align-right');
    // child-a1 right=300, child-a2 right=400 -> child-a1 shifts +100 -> x=320, grandchild-a1 shifts +100 -> x=330.
    expect(childAlign).toEqual([
      { nodeId: nodeId('child-a1'), basePosition: { x: 220, y: 130 }, position: { x: 320, y: 130 } },
      { nodeId: nodeId('grandchild-a1'), basePosition: { x: 230, y: 140 }, position: { x: 330, y: 140 } },
    ]);
  });

  test('normalizes signed zero, deduplicates/ignores missing node IDs, and validates malformed inputs', () => {
    const view = buildView([makeNode('a', -0, 10, 100, 50), makeNode('b', 40, 20, 100, 50)]);
    const moves = planNodeArrangement(view, [nodeId('a'), nodeId('a'), nodeId('missing'), nodeId('b')], 'align-left');
    expect(moves).toHaveLength(1);
    expect(Object.is(moves[0]!.position.x, 0)).toBe(true);

    // Invalid operation
    expect(() => planNodeArrangement(view, [nodeId('a'), nodeId('b')], 'invalid' as NodeArrangeOperation)).toThrow(
      ArrangeError,
    );
    // Invalid view
    expect(() => planNodeArrangement(null as unknown as CanvasView, [], 'align-left')).toThrow(ArrangeError);
    // Invalid nodeIds
    expect(() => planNodeArrangement(view, 'not-array' as unknown as readonly [], 'align-left')).toThrow(ArrangeError);
    expect(() => planNodeArrangement(view, ['' as unknown as ReturnType<typeof nodeId>], 'align-left')).toThrow(
      ArrangeError,
    );
  });

  test('writes exact computed target coordinates without IEEE-754 delta round-trip drift or anchor shift on repeat', () => {
    // Align-left: 1000 + (0.1 - 1000) !== 0.1 in IEEE-754; top-most target must land on exact 0.1 and stay idempotent.
    const alignLeftNodes = [makeNode('a', 0.1, 0, 100, 50), makeNode('b', 1000, 100, 100, 50)];
    const alignLeftIds = alignLeftNodes.map((n) => n.id);
    const leftMoves = planNodeArrangement(buildView(alignLeftNodes), alignLeftIds, 'align-left');
    expect(leftMoves).toEqual([
      { nodeId: nodeId('b'), basePosition: { x: 1000, y: 100 }, position: { x: 0.1, y: 100 } },
    ]);
    expect(planNodeArrangement(buildView(applyMoves(alignLeftNodes, leftMoves)), alignLeftIds, 'align-left')).toEqual(
      [],
    );

    // Align-right: trailing edge must not overshoot maxEnd = 0.3 or shift the rightmost anchor on repeat.
    const alignRightNodes = [makeNode('a', 0.1, 0, 0.2, 50), makeNode('b', -1000, 100, 0.2, 50)];
    const alignRightIds = alignRightNodes.map((n) => n.id);
    const rightMoves = planNodeArrangement(buildView(alignRightNodes), alignRightIds, 'align-right');
    expect(rightMoves).toHaveLength(1);
    expect(rightMoves[0]!.nodeId).toBe(nodeId('b'));
    expect(rightMoves[0]!.position.x + 0.2).toBeLessThanOrEqual(0.1 + 0.2);
    const afterRight = applyMoves(alignRightNodes, rightMoves);
    expect(planNodeArrangement(buildView(afterRight), alignRightIds, 'align-right')).toEqual([]);

    // Distribute-horizontal and distribute-vertical across large-magnitude + fractional coordinates remain idempotent.
    const distHNodes = [
      makeNode('a', 0.1, 0, 0.2, 10),
      makeNode('b', 1000.3, 0, 0.2, 10),
      makeNode('c', 2000.7, 0, 0.2, 10),
    ];
    const distHIds = distHNodes.map((n) => n.id);
    const distHMoves = planNodeArrangement(buildView(distHNodes), distHIds, 'distribute-horizontal');
    expect(
      planNodeArrangement(buildView(applyMoves(distHNodes, distHMoves)), distHIds, 'distribute-horizontal'),
    ).toEqual([]);

    const distVNodes = [
      makeNode('a', 0, 0.1, 10, 0.2),
      makeNode('b', 0, 1000.3, 10, 0.2),
      makeNode('c', 0, 2000.7, 10, 0.2),
    ];
    const distVIds = distVNodes.map((n) => n.id);
    const distVMoves = planNodeArrangement(buildView(distVNodes), distVIds, 'distribute-vertical');
    expect(planNodeArrangement(buildView(applyMoves(distVNodes, distVMoves)), distVIds, 'distribute-vertical')).toEqual(
      [],
    );
  });

  test('avoids extreme-coordinate overflow/underflow across alignments, distributions, and nested descendants', () => {
    // 1. Align-left / align-right / align-center across opposite-sign 1e308 spans and overflowing position + size.
    const extremeAlignNodes = [
      makeNode('left', -1e308, -1e308, 100, 50),
      makeNode('right', 1e308, 1e308, 1e308, 1e308),
    ];
    const extremeIds = extremeAlignNodes.map((n) => n.id);
    for (const op of [
      'align-left',
      'align-right',
      'align-center-x',
      'align-top',
      'align-bottom',
      'align-center-y',
    ] as const) {
      const moves = planNodeArrangement(buildView(extremeAlignNodes), extremeIds, op);
      for (const move of moves) {
        expect(Number.isFinite(move.position.x)).toBe(true);
        expect(Number.isFinite(move.position.y)).toBe(true);
      }
      const after = applyMoves(extremeAlignNodes, moves);
      expect(planNodeArrangement(buildView(after), extremeIds, op)).toEqual([]);
    }

    // 2. Nested descendant shifts accurately across an opposite-sign 1e308 span without intermediate delta overflow.
    const nestedExtremeNodes = [
      makeNode('anchor', 1e308, 0, 100, 50),
      makeNode('parent', -1e308, 0, 100, 50),
      makeNode('child', -1e308, 20, 40, 20, 'parent'),
    ];
    const nestedMoves = planNodeArrangement(
      buildView(nestedExtremeNodes),
      [nodeId('anchor'), nodeId('parent')],
      'align-right',
    );
    expect(nestedMoves).toEqual([
      { nodeId: nodeId('child'), basePosition: { x: -1e308, y: 20 }, position: { x: 1e308, y: 20 } },
      { nodeId: nodeId('parent'), basePosition: { x: -1e308, y: 0 }, position: { x: 1e308, y: 0 } },
    ]);

    // 3. Distribution with overflowing position + size stays finite and idempotent.
    const overflowingDistNodes = [
      makeNode('a', 0, 0, 100, 50),
      makeNode('b', 1e308, 0, 1e308, 50),
      makeNode('c', 1.5e308, 0, 100, 50),
    ];
    const distIds = overflowingDistNodes.map((n) => n.id);
    const distMoves = planNodeArrangement(buildView(overflowingDistNodes), distIds, 'distribute-horizontal');
    expect(distMoves.length).toBeGreaterThan(0);
    for (const move of distMoves) {
      expect(Number.isFinite(move.position.x)).toBe(true);
      expect(Number.isFinite(move.position.y)).toBe(true);
    }
    expect(
      planNodeArrangement(buildView(applyMoves(overflowingDistNodes, distMoves)), distIds, 'distribute-horizontal'),
    ).toEqual([]);

    // 4. ULP tie-break clamping avoids repeated swaps on extreme magnitudes.
    const ulpMax = 2 ** (1023 - 52);
    const ulpNodes = [
      makeNode('a', Number.MAX_VALUE - 2 * ulpMax, 0, 2 * ulpMax, 50),
      makeNode('b', Number.MAX_VALUE - ulpMax, 0, ulpMax, 50),
      makeNode('c', Number.MAX_VALUE, 0, 100, 50),
    ];
    const ulpIds = ulpNodes.map((n) => n.id);
    const ulpMoves = planNodeArrangement(buildView(ulpNodes), ulpIds, 'distribute-horizontal');
    for (const move of ulpMoves) expect(Number.isFinite(move.position.x)).toBe(true);
    expect(planNodeArrangement(buildView(applyMoves(ulpNodes, ulpMoves)), ulpIds, 'distribute-horizontal')).toEqual([]);
  });
});
