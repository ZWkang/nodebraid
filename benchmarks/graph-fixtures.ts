import {
  acceptCanvasFragment,
  edgeId,
  nodeId,
  type CanvasDocumentDataCodec,
  type CanvasEdge,
  type CanvasFragment,
  type CanvasFragmentTextCodec,
  type CanvasNode,
  type EdgeId,
  type NodeId,
  type PortDefinition,
} from '@nodebraid/core';

export interface BenchmarkNodeData {
  readonly label: string;
  readonly stage: string;
  readonly weight: number;
  readonly tags: readonly string[];
}

export interface BenchmarkEdgeData {
  readonly label: string;
}

export interface BenchmarkGraphFixture {
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly columns: number;
  readonly nodes: readonly CanvasNode[];
  readonly edges: readonly CanvasEdge[];
  readonly focalNodeId: NodeId;
  readonly focalNodeIndex: number;
  readonly secondaryNodeId: NodeId;
}

export const BENCHMARK_NODE_SIZE = Object.freeze({ width: 160, height: 84 });
export const BENCHMARK_GRID_SPACING = Object.freeze({ x: 260, y: 150, originX: 60, originY: 60 });

export const BENCHMARK_STEP_PORTS: readonly PortDefinition[] = Object.freeze([
  Object.freeze({ id: 'in', role: 'target' as const }),
  Object.freeze({ id: 'out', role: 'source' as const }),
]);

export function defineBenchmarkNodePorts(node: Pick<CanvasNode, 'type'>): readonly PortDefinition[] {
  return node.type === 'step' ? BENCHMARK_STEP_PORTS : [];
}

function padIndex(index: number): string {
  return String(index).padStart(5, '0');
}

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/**
 * Generates a deterministic, acyclic workflow graph with explicit node sizes,
 * valid `out -> in` port endpoints, and mixed orthogonal/bezier edge types.
 */
export function createBenchmarkGraph(nodeCount: number, edgeCount: number): BenchmarkGraphFixture {
  if (!Number.isInteger(nodeCount) || nodeCount < 2) {
    throw new RangeError(`Benchmark graph requires an integer nodeCount >= 2 (received ${nodeCount}).`);
  }
  if (!Number.isInteger(edgeCount) || edgeCount < 1) {
    throw new RangeError(`Benchmark graph requires an integer edgeCount >= 1 (received ${edgeCount}).`);
  }

  const columns = Math.max(2, Math.ceil(Math.sqrt(nodeCount)));
  const nodes: CanvasNode[] = [];
  for (let i = 0; i < nodeCount; i += 1) {
    const col = i % columns;
    const row = Math.floor(i / columns);
    const id = nodeId(`n-${padIndex(i + 1)}`);
    const data: BenchmarkNodeData = Object.freeze({
      label: `Step ${padIndex(i + 1)}`,
      stage: `stage-${col % 4}`,
      weight: (i % 17) + 1,
      tags: Object.freeze(['workflow', `row-${row % 6}`]),
    });
    nodes.push(
      Object.freeze({
        id,
        type: 'step',
        position: Object.freeze({
          x: BENCHMARK_GRID_SPACING.originX + col * BENCHMARK_GRID_SPACING.x,
          y: BENCHMARK_GRID_SPACING.originY + row * BENCHMARK_GRID_SPACING.y,
        }),
        size: BENCHMARK_NODE_SIZE,
        data,
      }),
    );
  }

  const edges: CanvasEdge[] = [];
  const nextRandom = createSeededRandom(0x5f3759df ^ (nodeCount * 31) ^ (edgeCount * 131));

  const pushEdge = (sourceIndex: number, targetIndex: number, index: number): void => {
    const sourceNode = nodes[sourceIndex]!;
    const targetNode = nodes[targetIndex]!;
    const id = edgeId(`e-${padIndex(index + 1)}`);
    const type = index % 3 === 0 ? 'branch' : 'sequence';
    const data: BenchmarkEdgeData | null = index % 4 === 0 ? Object.freeze({ label: `E${index + 1}` }) : null;
    edges.push(
      Object.freeze({
        id,
        type,
        source: Object.freeze({ nodeId: sourceNode.id, portId: 'out' }),
        target: Object.freeze({ nodeId: targetNode.id, portId: 'in' }),
        data,
      }),
    );
  };

  // Connected forward spine so every node participates in the workflow DAG.
  const spineCount = Math.min(edgeCount, nodeCount - 1);
  for (let i = 0; i < spineCount; i += 1) {
    pushEdge(i, i + 1, edges.length);
  }

  // Deterministic forward skip & fan-out edges concentrated within nearby layers.
  const maxSpan = Math.max(2, Math.min(columns * 2, nodeCount - 1));
  while (edges.length < edgeCount) {
    const sourceIndex = Math.floor(nextRandom() * (nodeCount - 1));
    const remaining = nodeCount - 1 - sourceIndex;
    const span = Math.max(1, Math.min(maxSpan, remaining));
    const offset = 1 + Math.floor(nextRandom() * span);
    pushEdge(sourceIndex, sourceIndex + offset, edges.length);
  }

  // Focal node sits near the front of the graph so it stays inside the initial viewport and has incident edges.
  const focalNodeIndex = Math.min(1, nodeCount - 2);
  const secondaryNodeIndex = Math.min(nodeCount - 1, focalNodeIndex + 1);

  return Object.freeze({
    nodeCount,
    edgeCount,
    columns,
    nodes: Object.freeze(nodes),
    edges: Object.freeze(edges),
    focalNodeId: nodes[focalNodeIndex]!.id,
    focalNodeIndex,
    secondaryNodeId: nodes[secondaryNodeIndex]!.id,
  });
}

export function selectConnectedSlice(
  fixture: BenchmarkGraphFixture,
  maxNodes: number,
): Readonly<{ nodeIds: readonly NodeId[]; edgeIds: readonly EdgeId[] }> {
  const count = Math.max(2, Math.min(fixture.nodeCount, maxNodes));
  const nodeIds = fixture.nodes.slice(0, count).map((node) => node.id);
  const selectedSet = new Set<NodeId>(nodeIds);
  const edgeIds = fixture.edges
    .filter((edge) => selectedSet.has(edge.source.nodeId) && selectedSet.has(edge.target.nodeId))
    .map((edge) => edge.id);
  return Object.freeze({
    nodeIds: Object.freeze(nodeIds),
    edgeIds: Object.freeze(edgeIds),
  });
}

export const benchmarkDocumentDataCodec: CanvasDocumentDataCodec = Object.freeze({
  format: 'nodebraid.benchmark.json/v1',
  encode(data: unknown): string {
    return JSON.stringify(data);
  },
  decode(text: string): unknown {
    return JSON.parse(text) as unknown;
  },
});

const FRAGMENT_ENVELOPE_TYPE = 'nodebraid.benchmark/canvas-fragment';
const FRAGMENT_ENVELOPE_VERSION = 1;

export const benchmarkFragmentTextCodec: CanvasFragmentTextCodec = Object.freeze({
  encode(fragment: CanvasFragment): string {
    return JSON.stringify({
      type: FRAGMENT_ENVELOPE_TYPE,
      version: FRAGMENT_ENVELOPE_VERSION,
      fragment,
    });
  },
  decode(text: string): CanvasFragment {
    const parsed = JSON.parse(text) as unknown;
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed) ||
      Reflect.get(parsed, 'type') !== FRAGMENT_ENVELOPE_TYPE ||
      Reflect.get(parsed, 'version') !== FRAGMENT_ENVELOPE_VERSION
    ) {
      throw new Error('Unexpected benchmark clipboard fragment envelope.');
    }
    return acceptCanvasFragment(Reflect.get(parsed, 'fragment'));
  },
});
