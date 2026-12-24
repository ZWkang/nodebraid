import { describe, expect, test } from 'bun:test';

import { edgeId, nodeId, type CanvasEdge, type CanvasNode, type GraphChange } from '@nodebraid/kernel';

import {
  createAccessibilityInstancePrefix,
  formatAccessibleEntityDomId,
  formatCommitAnnouncement,
  formatPortAriaLabel,
  formatSelectionAnnouncement,
  resolveEdgeAriaLabel,
  resolveNodeAriaLabel,
} from '../src/svg-accessibility';
import { normalizeAccessibilityConfig } from '../src/svg-config';
import { SvgRendererError } from '../src/svg-renderer-error';

const sampleNode = (id: string, data: unknown = null): CanvasNode => ({
  id: nodeId(id),
  type: 'step',
  position: { x: 10, y: 20 },
  size: { width: 120, height: 60 },
  data,
});

const sampleEdge = (id: string, data: unknown = null): CanvasEdge => ({
  id: edgeId(id),
  type: 'flow',
  source: { nodeId: nodeId('a') },
  target: { nodeId: nodeId('b') },
  data,
});

describe('accessibility config validation', () => {
  test('defaults when omitted and normalizes valid accessibility configs', () => {
    expect(normalizeAccessibilityConfig(undefined)).toEqual({
      rootTabIndex: undefined,
      canvasLabel: undefined,
      describeNode: undefined,
      describeEdge: undefined,
      announceStatus: false,
    });

    const describeNode = (node: Readonly<CanvasNode>) => `Step ${node.id}`;
    const describeEdge = (edge: Readonly<CanvasEdge>) => `Flow ${edge.id}`;
    expect(
      normalizeAccessibilityConfig({
        rootTabIndex: -0,
        canvasLabel: 'Workflow editor',
        describeNode,
        describeEdge,
        announceStatus: true,
      }),
    ).toEqual({
      rootTabIndex: 0,
      canvasLabel: 'Workflow editor',
      describeNode,
      describeEdge,
      announceStatus: true,
    });
    expect(normalizeAccessibilityConfig({ rootTabIndex: -1 }).rootTabIndex).toBe(-1);
    expect(normalizeAccessibilityConfig({ rootTabIndex: 2 }).rootTabIndex).toBe(2);
  });

  test('rejects invalid accessibility configs and unknown fields with INVALID_CONFIG', () => {
    const invalid: unknown[] = [
      null,
      [],
      'canvas',
      { unexpected: true },
      { [Symbol('extra')]: true },
      {
        get rootTabIndex(): never {
          throw new Error('Unknown accessibility keys must be rejected before reading rootTabIndex.');
        },
        unexpected: true,
      },
      { rootTabIndex: -2 },
      { rootTabIndex: 1.5 },
      { rootTabIndex: Number.NaN },
      { rootTabIndex: Number.POSITIVE_INFINITY },
      { rootTabIndex: '0' },
      { canvasLabel: '' },
      { canvasLabel: '   ' },
      { canvasLabel: 42 },
      { describeNode: 'not-a-fn' },
      { describeEdge: 123 },
      { announceStatus: 'polite' },
    ];
    for (const candidate of invalid) {
      expect(() => normalizeAccessibilityConfig(candidate)).toThrow(SvgRendererError);
      try {
        normalizeAccessibilityConfig(candidate);
      } catch (error) {
        expect(error).toMatchObject({ domain: 'renderer.svg', code: 'INVALID_CONFIG' });
      }
    }
  });
});

describe('instance-scoped accessible DOM IDs and labels', () => {
  test('generates unique per-instance prefixes and injective whitespace-free DOM IDs', () => {
    const firstPrefix = createAccessibilityInstancePrefix();
    const secondPrefix = createAccessibilityInstancePrefix();
    expect(firstPrefix).not.toBe(secondPrefix);

    const rawIds = ['node-1', 'node_1', 'node 1', 'node_20_1', 'a:b/c#d', '节点 A', 'a-b', 'a_b'];
    const domIds = rawIds.map((id) => formatAccessibleEntityDomId(firstPrefix, 'node', id));
    expect(new Set(domIds).size).toBe(rawIds.length);
    for (const domId of domIds) {
      expect(/\s/.test(domId)).toBeFalse();
      expect(domId.startsWith(`${firstPrefix}-node-`)).toBeTrue();
    }

    expect(formatAccessibleEntityDomId(firstPrefix, 'node', 'shared')).not.toBe(
      formatAccessibleEntityDomId(firstPrefix, 'edge', 'shared'),
    );
    expect(formatAccessibleEntityDomId(firstPrefix, 'node', 'shared')).not.toBe(
      formatAccessibleEntityDomId(secondPrefix, 'node', 'shared'),
    );
  });

  test('resolves node, edge, and port ARIA labels safely even when custom formatters fail or return blank', () => {
    const node = sampleNode('discover', { label: 'Discover' });
    const edge = sampleEdge('link-1', { label: 'Next' });

    expect(resolveNodeAriaLabel(node)).toBe('Node discover');
    expect(resolveEdgeAriaLabel(edge)).toBe('Edge link-1');
    expect(resolveNodeAriaLabel(node, (n) => `Custom ${(n.data as { label: string }).label}`)).toBe('Custom Discover');
    expect(resolveEdgeAriaLabel(edge, (e) => `Custom ${(e.data as { label: string }).label}`)).toBe('Custom Next');

    expect(
      resolveNodeAriaLabel(node, () => {
        throw new Error('formatter boom');
      }),
    ).toBe('Node discover');
    expect(resolveNodeAriaLabel(node, () => '   ')).toBe('Node discover');
    expect(resolveNodeAriaLabel(node, () => 42 as unknown as string)).toBe('Node discover');
    expect(
      resolveEdgeAriaLabel(edge, () => {
        throw new Error('formatter boom');
      }),
    ).toBe('Edge link-1');
    expect(resolveEdgeAriaLabel(edge, () => '')).toBe('Edge link-1');

    expect(formatPortAriaLabel('out', 'source', 'right')).toBe('Port out (source, right)');
    expect(formatPortAriaLabel('in', 'target', 'left', 'Primary input')).toBe('Primary input (target, left)');
    expect(formatPortAriaLabel('in', 'target', 'top', '   ')).toBe('Port in (target, top)');
  });

  test('formats concise polite announcements for selection and structural commit changes', () => {
    const a = sampleNode('a', { label: 'Alpha' });
    const b = sampleNode('b');
    const e1 = sampleEdge('e1', { label: 'Alpha to Beta' });
    const nodes = new Map([
      [a.id, a],
      [b.id, b],
    ]);
    const edges = new Map([[e1.id, e1]]);
    const describeNode = (node: Readonly<CanvasNode>) =>
      (node.data as { label?: string } | null)?.label ?? `Node ${node.id}`;
    const describeEdge = (edge: Readonly<CanvasEdge>) =>
      (edge.data as { label?: string } | null)?.label ?? `Edge ${edge.id}`;

    expect(
      formatSelectionAnnouncement(
        { nodeIds: [], edgeIds: [] },
        (id) => nodes.get(id),
        (id) => edges.get(id),
      ),
    ).toBe('Selection cleared.');
    expect(
      formatSelectionAnnouncement(
        { nodeIds: [a.id], edgeIds: [] },
        (id) => nodes.get(id),
        (id) => edges.get(id),
        describeNode,
        describeEdge,
      ),
    ).toBe('Selected Alpha.');
    expect(
      formatSelectionAnnouncement(
        { nodeIds: [], edgeIds: [e1.id] },
        (id) => nodes.get(id),
        (id) => edges.get(id),
        describeNode,
        describeEdge,
      ),
    ).toBe('Selected Alpha to Beta.');
    expect(
      formatSelectionAnnouncement(
        { nodeIds: [a.id, b.id], edgeIds: [e1.id] },
        (id) => nodes.get(id),
        (id) => edges.get(id),
      ),
    ).toBe('Selected 2 nodes and 1 edge.');

    const moveOnly: readonly GraphChange[] = [
      { entity: 'node', id: a.id, before: a, after: { ...a, position: { x: 20, y: 20 } } },
    ];
    expect(formatCommitAnnouncement(moveOnly)).toBeUndefined();

    const addEdge: readonly GraphChange[] = [{ entity: 'edge', id: e1.id, before: null, after: e1 }];
    expect(formatCommitAnnouncement(addEdge)).toBe('Added 1 edge.');

    const cascadeRemove: readonly GraphChange[] = [
      { entity: 'node', id: a.id, before: a, after: null },
      { entity: 'edge', id: e1.id, before: e1, after: null },
    ];
    expect(formatCommitAnnouncement(cascadeRemove)).toBe('Removed 1 node, removed 1 edge.');
  });
});
