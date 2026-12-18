import { expect, test } from 'bun:test';
import { edgeId, nodeId } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import {
  historyPlugin,
  historyService,
  redoCommand,
  undoCommand,
  type HistoryService,
} from '@nodebraid/plugin-history';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPortContributionPlugin, portPlugin, portService, type PortService } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import type {
  CanvasRenderer,
  HitResult,
  KeyboardInput,
  PointerInput,
  RendererDocumentUpdate,
  RendererInput,
  RendererInputListener,
  ScreenPoint,
} from '@nodebraid/renderer-api';
import type { DiagnosticEvent } from '@nodebraid/diagnostics';
import type { InteractionProjection } from '@nodebraid/interaction-api';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import type { SessionSnapshot } from '@nodebraid/session-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  connectionFeedbackService,
  interactionDiagnosticEvents,
  interactionPlugin,
  reconnectEdgeCommand,
  type ConnectionFeedbackService,
  type ConnectionRuleContext,
  type InteractionConfig,
  type ReconnectEdgeInput,
} from '../src';

const nodeA = nodeId('node-a');
const nodeB = nodeId('node-b');
const nodeC = nodeId('node-c');
const edgeAB = edgeId('edge-ab');
const edgeData = Object.freeze({ label: 'Approve', tags: ['v1'] });

class TestRenderer implements CanvasRenderer {
  hit: HitResult | null = null;
  listener: RendererInputListener | undefined;
  readonly projections: Array<InteractionProjection | null> = [];
  readonly releasedPointers: number[] = [];

  updateDocument(_update: RendererDocumentUpdate): void {}
  updateSession(_snapshot: SessionSnapshot): void {}
  updateInteraction(projection: InteractionProjection | null): void {
    this.projections.push(projection);
  }
  getProjectionSnapshot() {
    return {
      viewport: { x: 0, y: 0, zoom: 1 },
      targetSize: { width: 800, height: 600 },
      visibleWorldRect: { x: 0, y: 0, width: 800, height: 600 },
      documentRevision: 0,
      interactive: false,
    };
  }
  subscribeProjection(): () => void {
    return () => undefined;
  }
  resolveOverlayGeometry() {
    return null;
  }
  subscribeInput(listener: RendererInputListener): () => void {
    this.listener = listener;
    return () => {
      this.listener = undefined;
    };
  }
  hitTest(_point: ScreenPoint): HitResult | null {
    return this.hit;
  }
  capturePointer(_pointerId: number): void {}
  releasePointer(pointerId: number): void {
    this.releasedPointers.push(pointerId);
  }
  focus(): void {}
  dispose(): Promise<void> {
    return Promise.resolve();
  }
  emit(input: RendererInput): void {
    this.listener?.(input);
  }
}

async function activate(config?: InteractionConfig, withPorts = true) {
  const renderer = new TestRenderer();
  const faults: unknown[] = [];
  const events: DiagnosticEvent[] = [];
  const host = createPluginHost({
    diagnostics: {
      sink: (event) => events.push(event),
      faultReporter: (fault) => faults.push(fault.error),
    },
  });
  let commands!: CommandService;
  let kernel!: KernelService;
  let history!: HistoryService;
  let ports!: PortService;
  let feedback!: ConnectionFeedbackService;
  let session!: SessionService;
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(historyPlugin),
    host.install(createRendererPlugin(() => renderer)),
    host.install(interactionPlugin, config),
    host.install(
      definePlugin({
        requires: {
          commands: commandService,
          kernel: kernelService,
          history: historyService,
          ports: portService,
          feedback: connectionFeedbackService,
          session: sessionService,
        },
        setup({ services }) {
          commands = services.commands;
          kernel = services.kernel;
          history = services.history;
          ports = services.ports;
          feedback = services.feedback;
          session = services.session;
        },
      }),
    ),
  ];
  if (withPorts) {
    installations.push(
      host.install(
        createPortContributionPlugin({
          id: 'reconnect-test-ports',
          definePorts() {
            return [
              { id: 'in', role: 'target' },
              { id: 'out', role: 'source' },
            ];
          },
        }),
      ),
    );
  }
  await Promise.all(installations.map((installation) => installation.whenActive()));
  kernel.transact((tx) => {
    for (const [id, x] of [
      [nodeA, 0],
      [nodeB, 200],
      [nodeC, 400],
    ] as const) {
      tx.nodes.add({ id, type: 'step', position: { x, y: 0 }, size: { width: 100, height: 60 }, data: null });
    }
    tx.edges.add({
      id: edgeAB,
      type: 'sequence',
      source: withPorts ? { nodeId: nodeA, portId: 'out' } : { nodeId: nodeA },
      target: withPorts ? { nodeId: nodeB, portId: 'in' } : { nodeId: nodeB },
      data: edgeData,
    });
  });
  return { host, renderer, commands, kernel, history, ports, feedback, session, faults, events };
}

test('reconnectEdgeCommand rewires target or source while preserving Edge ID, untouched endpoint, type, data, and 1-step Undo', async () => {
  const { host, commands, kernel, history } = await activate();
  try {
    const targetCommit = await commands.execute(reconnectEdgeCommand, {
      edgeId: edgeAB,
      baseSource: { nodeId: nodeA, portId: 'out' },
      baseTarget: { nodeId: nodeB, portId: 'in' },
      source: { nodeId: nodeA, portId: 'out', role: 'source' },
      target: { nodeId: nodeC, portId: 'in', role: 'target' },
    });
    expect(targetCommit?.changeSet).toMatchObject({
      origin: 'interaction',
      commandId: 'interaction.edge.reconnect',
    });
    const afterTarget = kernel.read().query.getEdge(edgeAB)!;
    expect(afterTarget).toEqual({
      id: edgeAB,
      type: 'sequence',
      source: { nodeId: nodeA, portId: 'out' },
      target: { nodeId: nodeC, portId: 'in' },
      data: edgeData,
    });
    expect(afterTarget.data).toBe(edgeData);
    expect(kernel.read().snapshot.edges).toHaveLength(1);

    await commands.execute(undoCommand, undefined);
    expect(kernel.read().query.getEdge(edgeAB)).toEqual({
      id: edgeAB,
      type: 'sequence',
      source: { nodeId: nodeA, portId: 'out' },
      target: { nodeId: nodeB, portId: 'in' },
      data: edgeData,
    });
    expect(kernel.read().query.getEdge(edgeAB)!.data).toBe(edgeData);

    await commands.execute(redoCommand, undefined);
    expect(kernel.read().query.getEdge(edgeAB)!.target).toEqual({ nodeId: nodeC, portId: 'in' });

    const sourceCommit = await commands.execute(reconnectEdgeCommand, {
      edgeId: edgeAB,
      baseSource: { nodeId: nodeA, portId: 'out' },
      baseTarget: { nodeId: nodeC, portId: 'in' },
      source: { nodeId: nodeB, portId: 'out', role: 'source' },
      target: { nodeId: nodeC, portId: 'in', role: 'target' },
    });
    expect(sourceCommit).not.toBeNull();
    const afterSource = kernel.read().query.getEdge(edgeAB)!;
    expect(afterSource).toEqual({
      id: edgeAB,
      type: 'sequence',
      source: { nodeId: nodeB, portId: 'out' },
      target: { nodeId: nodeC, portId: 'in' },
      data: edgeData,
    });
    expect(afterSource.data).toBe(edgeData);

    await commands.execute(undoCommand, undefined);
    expect(kernel.read().query.getEdge(edgeAB)!.source).toEqual({ nodeId: nodeA, portId: 'out' });
    expect(kernel.read().query.getEdge(edgeAB)!.target).toEqual({ nodeId: nodeC, portId: 'in' });
    expect(history.getSnapshot()).toMatchObject({ canUndo: true, canRedo: true, redoCount: 1, isDirty: true });
  } finally {
    await host.dispose();
  }
});

test('reconnectEdgeCommand returns null without advancing revision or History when endpoints are unchanged', async () => {
  const { host, commands, kernel, history } = await activate({
    connectionRule: () => ({ type: 'deny', reason: { code: 'LOCKED', message: 'No new edges.' } }),
  });
  try {
    const before = kernel.read();
    const historyBefore = history.getSnapshot();
    const commit = await commands.execute(reconnectEdgeCommand, {
      edgeId: edgeAB,
      baseSource: { nodeId: nodeA, portId: 'out' },
      baseTarget: { nodeId: nodeB, portId: 'in' },
      source: { nodeId: nodeA, portId: 'out', role: 'source' },
      target: { nodeId: nodeB, portId: 'in', role: 'target' },
    });
    expect(commit).toBeNull();
    expect(kernel.read()).toBe(before);
    expect(history.getSnapshot()).toBe(historyBefore);
  } finally {
    await host.dispose();
  }
});

test('reconnectEdgeCommand evaluates ConnectionRule with reconnectingEdgeId and preserves graph & History on denial', async () => {
  const seen: ConnectionRuleContext[] = [];
  const { host, commands, kernel, history } = await activate({
    connectionRule(context) {
      seen.push(context);
      if (context.target.nodeId === nodeC) {
        return { type: 'deny', reason: { code: 'FORBIDDEN', message: 'Target C is blocked.' } };
      }
      return { type: 'allow' };
    },
  });
  try {
    const before = kernel.read();
    const historyBefore = history.getSnapshot();
    await expect(
      commands.execute(reconnectEdgeCommand, {
        edgeId: edgeAB,
        baseSource: { nodeId: nodeA, portId: 'out' },
        baseTarget: { nodeId: nodeB, portId: 'in' },
        source: { nodeId: nodeA, portId: 'out', role: 'source' },
        target: { nodeId: nodeC, portId: 'in', role: 'target' },
      }),
    ).rejects.toMatchObject({
      domain: 'interaction',
      code: 'CONNECTION_REJECTED',
      details: { reasonCode: 'FORBIDDEN', reasonMessage: 'Target C is blocked.' },
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.reconnectingEdgeId).toBe(edgeAB);
    expect(seen[0]!.source).toEqual({ nodeId: nodeA, portId: 'out' });
    expect(seen[0]!.target).toEqual({ nodeId: nodeC, portId: 'in' });
    expect(kernel.read()).toBe(before);
    expect(history.getSnapshot()).toBe(historyBefore);
  } finally {
    await host.dispose();
  }
});

test('reconnectEdgeCommand rejects invalid shapes, self-loops, changing both endpoints, and stale edges/ports', async () => {
  const { host, commands, kernel } = await activate();
  try {
    const before = kernel.read();
    const invalidCases: ReconnectEdgeInput[] = [
      // Self-loop
      {
        edgeId: edgeAB,
        baseSource: { nodeId: nodeA, portId: 'out' },
        baseTarget: { nodeId: nodeB, portId: 'in' },
        source: { nodeId: nodeA, portId: 'out', role: 'source' },
        target: { nodeId: nodeA, portId: 'in', role: 'target' },
      },
      // Changing both source and target simultaneously
      {
        edgeId: edgeAB,
        baseSource: { nodeId: nodeA, portId: 'out' },
        baseTarget: { nodeId: nodeB, portId: 'in' },
        source: { nodeId: nodeB, portId: 'out', role: 'source' },
        target: { nodeId: nodeC, portId: 'in', role: 'target' },
      },
      // Wrong anchor role
      {
        edgeId: edgeAB,
        baseSource: { nodeId: nodeA, portId: 'out' },
        baseTarget: { nodeId: nodeB, portId: 'in' },
        source: { nodeId: nodeA, portId: 'out', role: 'target' },
        target: { nodeId: nodeC, portId: 'in', role: 'target' },
      },
    ];
    for (const input of invalidCases) {
      await expect(commands.execute(reconnectEdgeCommand, input)).rejects.toMatchObject({
        domain: 'interaction',
        code: 'INVALID_CONNECTION',
      });
    }
    const staleCases: ReconnectEdgeInput[] = [
      // Missing edge
      {
        edgeId: edgeId('missing-edge'),
        baseSource: { nodeId: nodeA, portId: 'out' },
        baseTarget: { nodeId: nodeB, portId: 'in' },
        source: { nodeId: nodeA, portId: 'out', role: 'source' },
        target: { nodeId: nodeC, portId: 'in', role: 'target' },
      },
      // Mismatched baseTarget
      {
        edgeId: edgeAB,
        baseSource: { nodeId: nodeA, portId: 'out' },
        baseTarget: { nodeId: nodeC, portId: 'in' },
        source: { nodeId: nodeA, portId: 'out', role: 'source' },
        target: { nodeId: nodeC, portId: 'in', role: 'target' },
      },
      // Missing target node
      {
        edgeId: edgeAB,
        baseSource: { nodeId: nodeA, portId: 'out' },
        baseTarget: { nodeId: nodeB, portId: 'in' },
        source: { nodeId: nodeA, portId: 'out', role: 'source' },
        target: { nodeId: nodeId('ghost'), portId: 'in', role: 'target' },
      },
      // Undefined port
      {
        edgeId: edgeAB,
        baseSource: { nodeId: nodeA, portId: 'out' },
        baseTarget: { nodeId: nodeB, portId: 'in' },
        source: { nodeId: nodeA, portId: 'out', role: 'source' },
        target: { nodeId: nodeC, portId: 'missing-port', role: 'target' },
      },
    ];
    for (const input of staleCases) {
      await expect(commands.execute(reconnectEdgeCommand, input)).rejects.toMatchObject({
        domain: 'interaction',
        code: 'STALE_GESTURE',
      });
    }
    expect(kernel.read()).toBe(before);
  } finally {
    await host.dispose();
  }
});

test('reconnectEdgeCommand reads each caller input property once and observes abort before reading input', async () => {
  const { host, commands, kernel } = await activate();
  try {
    const controller = new AbortController();
    const reason = new Error('aborted');
    controller.abort(reason);
    let readCount = 0;
    const abortedInput = {
      get edgeId() {
        readCount++;
        return edgeAB;
      },
    } as unknown as ReconnectEdgeInput;
    await expect(commands.execute(reconnectEdgeCommand, abortedInput, { signal: controller.signal })).rejects.toBe(
      reason,
    );
    expect(readCount).toBe(0);

    const reads = new Map<string, number>();
    const track = <T>(key: string, value: T): T => {
      reads.set(key, (reads.get(key) ?? 0) + 1);
      return value;
    };
    const input: ReconnectEdgeInput = {
      get edgeId() {
        return track('edgeId', edgeAB);
      },
      get baseSource() {
        return track('baseSource', {
          get nodeId() {
            return track('baseSource.nodeId', nodeA);
          },
          get portId() {
            return track('baseSource.portId', 'out');
          },
        });
      },
      get baseTarget() {
        return track('baseTarget', {
          get nodeId() {
            return track('baseTarget.nodeId', nodeB);
          },
          get portId() {
            return track('baseTarget.portId', 'in');
          },
        });
      },
      get source() {
        return track('source', {
          get nodeId() {
            return track('source.nodeId', nodeA);
          },
          get portId() {
            return track('source.portId', 'out');
          },
          get role() {
            return track('source.role', 'source' as const);
          },
        });
      },
      get target() {
        return track('target', {
          get nodeId() {
            return track('target.nodeId', nodeC);
          },
          get portId() {
            return track('target.portId', 'in');
          },
          get role() {
            return track('target.role', 'target' as const);
          },
        });
      },
    };
    await commands.execute(reconnectEdgeCommand, input);
    for (const [key, count] of reads) {
      expect({ key, count }).toEqual({ key, count: 1 });
    }
    expect(kernel.read().query.getEdge(edgeAB)?.target).toEqual({ nodeId: nodeC, portId: 'in' });
  } finally {
    await host.dispose();
  }
});

function pointer(
  type: PointerInput['type'],
  point: Readonly<{ x: number; y: number }>,
  options: Partial<Pick<PointerInput, 'pointerType' | 'modifiers' | 'button'>> = {},
): PointerInput {
  return {
    type,
    pointerId: 1,
    pointerType: options.pointerType ?? 'mouse',
    screenPoint: point,
    worldPoint: point,
    button: options.button !== undefined ? options.button : type === 'pointer.down' ? 'primary' : null,
    pressedButtons: type === 'pointer.down' ? ['primary'] : [],
    modifiers: options.modifiers ?? { alt: false, control: false, meta: false, shift: false },
  };
}

function keyDown(code: string, key = code): KeyboardInput {
  return {
    type: 'key.down',
    key,
    code,
    repeat: false,
    modifiers: { alt: false, control: false, meta: false, shift: false },
  };
}

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

test('dragging target or source edge-endpoint reconnects without materializeEdge, preserves Edge identity/data, and undoes in one step', async () => {
  const { host, renderer, commands, kernel, feedback, faults } = await activate();
  try {
    // 1. Reconnect target end from B:in -> C:in
    renderer.hit = { type: 'edge-endpoint', edgeId: edgeAB, endpoint: 'target', worldPoint: { x: 184, y: 30 } };
    renderer.emit(pointer('pointer.down', { x: 184, y: 30 }));
    expect(renderer.projections.at(-1)).toEqual({
      type: 'edge-reconnection',
      edgeId: edgeAB,
      endpoint: 'target',
      fixedAnchor: { nodeId: nodeA, portId: 'out', role: 'source' },
      pointerWorldPoint: { x: 184, y: 30 },
      target: { type: 'none' },
    });
    expect(feedback.getSnapshot()).toEqual({
      type: 'preview',
      edgeId: edgeAB,
      endpoint: 'target',
      source: { nodeId: nodeA, portId: 'out', role: 'source' },
      target: { type: 'none' },
    });

    // Hovering a source port while dragging target end stays 'none'
    renderer.hit = { type: 'port', nodeId: nodeC, portId: 'out', role: 'source', worldPoint: { x: 500, y: 30 } };
    renderer.emit(pointer('pointer.move', { x: 500, y: 30 }));
    expect(renderer.projections.at(-1)).toMatchObject({ type: 'edge-reconnection', target: { type: 'none' } });

    // Hovering C:in is valid
    renderer.hit = { type: 'port', nodeId: nodeC, portId: 'in', role: 'target', worldPoint: { x: 400, y: 30 } };
    renderer.emit(pointer('pointer.move', { x: 400, y: 30 }));
    expect(renderer.projections.at(-1)).toMatchObject({
      type: 'edge-reconnection',
      target: { type: 'valid', anchor: { nodeId: nodeC, portId: 'in', role: 'target' } },
    });

    renderer.emit(pointer('pointer.up', { x: 400, y: 30 }));
    await settle();
    expect(renderer.projections.at(-1)).toBeNull();
    expect(feedback.getSnapshot()).toEqual({ type: 'idle' });
    expect(kernel.read().query.getEdge(edgeAB)).toEqual({
      id: edgeAB,
      type: 'sequence',
      source: { nodeId: nodeA, portId: 'out' },
      target: { nodeId: nodeC, portId: 'in' },
      data: edgeData,
    });
    expect(kernel.read().query.getEdge(edgeAB)!.data).toBe(edgeData);

    // 1-step Undo restores B:in
    await commands.execute(undoCommand, undefined);
    expect(kernel.read().query.getEdge(edgeAB)).toEqual({
      id: edgeAB,
      type: 'sequence',
      source: { nodeId: nodeA, portId: 'out' },
      target: { nodeId: nodeB, portId: 'in' },
      data: edgeData,
    });

    // 2. Reconnect source end from A:out -> C:out (keeping target B:in)
    renderer.hit = { type: 'edge-endpoint', edgeId: edgeAB, endpoint: 'source', worldPoint: { x: 116, y: 30 } };
    renderer.emit(pointer('pointer.down', { x: 116, y: 30 }));
    expect(renderer.projections.at(-1)).toEqual({
      type: 'edge-reconnection',
      edgeId: edgeAB,
      endpoint: 'source',
      fixedAnchor: { nodeId: nodeB, portId: 'in', role: 'target' },
      pointerWorldPoint: { x: 116, y: 30 },
      target: { type: 'none' },
    });
    expect(feedback.getSnapshot()).toEqual({
      type: 'preview',
      edgeId: edgeAB,
      endpoint: 'source',
      source: { nodeId: nodeA, portId: 'out', role: 'source' },
      target: { type: 'none' },
    });
    renderer.hit = { type: 'port', nodeId: nodeC, portId: 'out', role: 'source', worldPoint: { x: 500, y: 30 } };
    renderer.emit(pointer('pointer.move', { x: 500, y: 30 }));
    expect(renderer.projections.at(-1)).toMatchObject({
      type: 'edge-reconnection',
      endpoint: 'source',
      target: { type: 'valid', anchor: { nodeId: nodeC, portId: 'out', role: 'source' } },
    });
    expect(feedback.getSnapshot()).toEqual({
      type: 'preview',
      edgeId: edgeAB,
      endpoint: 'source',
      source: { nodeId: nodeC, portId: 'out', role: 'source' },
      target: { type: 'valid', anchor: { nodeId: nodeB, portId: 'in', role: 'target' } },
    });
    renderer.emit(pointer('pointer.up', { x: 500, y: 30 }));
    await settle();

    expect(kernel.read().query.getEdge(edgeAB)).toEqual({
      id: edgeAB,
      type: 'sequence',
      source: { nodeId: nodeC, portId: 'out' },
      target: { nodeId: nodeB, portId: 'in' },
      data: edgeData,
    });
    expect(kernel.read().query.getEdge(edgeAB)!.data).toBe(edgeData);

    await commands.execute(undoCommand, undefined);
    expect(kernel.read().query.getEdge(edgeAB)!.source).toEqual({ nodeId: nodeA, portId: 'out' });
    expect(kernel.read().query.getEdge(edgeAB)!.target).toEqual({ nodeId: nodeB, portId: 'in' });
    expect(faults).toEqual([]);
  } finally {
    await host.dispose();
  }
});

test('rule rejection and self-loop during reconnection preserve graph & History and publish directed rejection feedback', async () => {
  const nodeD = nodeId('node-d');
  const { host, renderer, kernel, history, feedback, faults } = await activate({
    connectionRule({ target, view, reconnectingEdgeId }) {
      const incoming = view.query
        .getIncomingEdges(target.nodeId)
        .filter((edge) => edge.id !== reconnectingEdgeId && edge.target.portId === target.portId);
      if (incoming.length >= 1) {
        return { type: 'deny', reason: { code: 'FULL', message: 'Port already connected.' } };
      }
      return { type: 'allow' };
    },
  });
  try {
    // Add nodeD and an edge C -> D so D:in is full, and edge C -> B is NOT present yet
    kernel.transact((tx) => {
      tx.nodes.add({
        id: nodeD,
        type: 'step',
        position: { x: 600, y: 0 },
        size: { width: 100, height: 60 },
        data: null,
      });
      tx.edges.add({
        id: edgeId('edge-cd'),
        type: 'sequence',
        source: { nodeId: nodeC, portId: 'out' },
        target: { nodeId: nodeD, portId: 'in' },
        data: null,
      });
    });

    const before = kernel.read();
    const historyBefore = history.getSnapshot();

    // Drag edgeAB target to full D:in -> denied by rule
    renderer.hit = { type: 'edge-endpoint', edgeId: edgeAB, endpoint: 'target', worldPoint: { x: 184, y: 30 } };
    renderer.emit(pointer('pointer.down', { x: 184, y: 30 }));
    renderer.hit = { type: 'port', nodeId: nodeD, portId: 'in', role: 'target', worldPoint: { x: 600, y: 30 } };
    renderer.emit(pointer('pointer.move', { x: 600, y: 30 }));
    expect(feedback.getSnapshot()).toEqual({
      type: 'preview',
      edgeId: edgeAB,
      endpoint: 'target',
      source: { nodeId: nodeA, portId: 'out', role: 'source' },
      target: {
        type: 'invalid',
        anchor: { nodeId: nodeD, portId: 'in', role: 'target' },
        reason: { origin: 'rule', code: 'FULL', message: 'Port already connected.' },
      },
    });
    renderer.emit(pointer('pointer.up', { x: 600, y: 30 }));
    await settle();
    expect(kernel.read()).toBe(before);
    expect(history.getSnapshot()).toBe(historyBefore);
    expect(feedback.getSnapshot()).toEqual({
      type: 'rejected',
      edgeId: edgeAB,
      endpoint: 'target',
      source: { nodeId: nodeA, portId: 'out', role: 'source' },
      target: { nodeId: nodeD, portId: 'in', role: 'target' },
      reason: { origin: 'rule', code: 'FULL', message: 'Port already connected.' },
    });

    // Drag edgeAB source onto B:out (self-loop with fixed target B:in) -> structural rejection with directed (B:out -> B:in)
    renderer.hit = { type: 'edge-endpoint', edgeId: edgeAB, endpoint: 'source', worldPoint: { x: 116, y: 30 } };
    renderer.emit(pointer('pointer.down', { x: 116, y: 30 }));
    renderer.hit = { type: 'port', nodeId: nodeB, portId: 'out', role: 'source', worldPoint: { x: 300, y: 30 } };
    renderer.emit(pointer('pointer.move', { x: 300, y: 30 }));
    expect(feedback.getSnapshot()).toEqual({
      type: 'preview',
      edgeId: edgeAB,
      endpoint: 'source',
      source: { nodeId: nodeB, portId: 'out', role: 'source' },
      target: {
        type: 'invalid',
        anchor: { nodeId: nodeB, portId: 'in', role: 'target' },
        reason: { origin: 'structure', code: 'SELF_LOOP', message: 'A node cannot connect to itself.' },
      },
    });
    renderer.emit(pointer('pointer.up', { x: 300, y: 30 }));
    await settle();
    expect(kernel.read()).toBe(before);
    expect(history.getSnapshot()).toBe(historyBefore);
    expect(feedback.getSnapshot()).toEqual({
      type: 'rejected',
      edgeId: edgeAB,
      endpoint: 'source',
      source: { nodeId: nodeB, portId: 'out', role: 'source' },
      target: { nodeId: nodeB, portId: 'in', role: 'target' },
      reason: { origin: 'structure', code: 'SELF_LOOP', message: 'A node cannot connect to itself.' },
    });

    // Reconnecting edgeAB's source from A:out to C:out keeps target B:in; rule excludes edgeAB so capacity is 0 < 1 -> ALLOWED!
    renderer.hit = { type: 'edge-endpoint', edgeId: edgeAB, endpoint: 'source', worldPoint: { x: 116, y: 30 } };
    renderer.emit(pointer('pointer.down', { x: 116, y: 30 }));
    renderer.hit = { type: 'port', nodeId: nodeC, portId: 'out', role: 'source', worldPoint: { x: 500, y: 30 } };
    renderer.emit(pointer('pointer.move', { x: 500, y: 30 }));
    expect(feedback.getSnapshot()).toEqual({
      type: 'preview',
      edgeId: edgeAB,
      endpoint: 'source',
      source: { nodeId: nodeC, portId: 'out', role: 'source' },
      target: { type: 'valid', anchor: { nodeId: nodeB, portId: 'in', role: 'target' } },
    });
    renderer.emit(pointer('pointer.up', { x: 500, y: 30 }));
    await settle();
    expect(kernel.read().query.getEdge(edgeAB)?.source).toEqual({ nodeId: nodeC, portId: 'out' });
    expect(feedback.getSnapshot()).toEqual({ type: 'idle' });
    expect(faults).toEqual([]);
  } finally {
    await host.dispose();
  }
});

test('Escape, pointer.cancel, blank canvas drop, and original-endpoint drop cancel cleanly without changing graph or History', async () => {
  const { host, renderer, kernel, history, feedback, events } = await activate();
  try {
    const before = kernel.read();
    const historyBefore = history.getSnapshot();

    // 1. Escape
    renderer.hit = { type: 'edge-endpoint', edgeId: edgeAB, endpoint: 'target', worldPoint: { x: 184, y: 30 } };
    renderer.emit(pointer('pointer.down', { x: 184, y: 30 }));
    renderer.hit = { type: 'port', nodeId: nodeC, portId: 'in', role: 'target', worldPoint: { x: 400, y: 30 } };
    renderer.emit(pointer('pointer.move', { x: 400, y: 30 }));
    renderer.emit(keyDown('Escape'));
    expect(renderer.projections.at(-1)).toBeNull();
    expect(feedback.getSnapshot()).toEqual({ type: 'idle' });
    renderer.emit(pointer('pointer.up', { x: 400, y: 30 }));
    await settle();
    expect(kernel.read()).toBe(before);
    expect(history.getSnapshot()).toBe(historyBefore);
    expect(events.at(-1)).toMatchObject({
      name: interactionDiagnosticEvents.gestureCancelled,
      attributes: { gestureType: 'edge-reconnection', reason: 'escape' },
    });

    // 2. Drop on blank canvas
    renderer.hit = { type: 'edge-endpoint', edgeId: edgeAB, endpoint: 'target', worldPoint: { x: 184, y: 30 } };
    renderer.emit(pointer('pointer.down', { x: 184, y: 30 }));
    renderer.hit = { type: 'canvas', worldPoint: { x: 250, y: 120 } };
    renderer.emit(pointer('pointer.move', { x: 250, y: 120 }));
    renderer.emit(pointer('pointer.up', { x: 250, y: 120 }));
    await settle();
    expect(kernel.read()).toBe(before);
    expect(history.getSnapshot()).toBe(historyBefore);
    expect(feedback.getSnapshot()).toEqual({ type: 'idle' });

    // 3. Drop back on original endpoint (B:in)
    renderer.hit = { type: 'edge-endpoint', edgeId: edgeAB, endpoint: 'target', worldPoint: { x: 184, y: 30 } };
    renderer.emit(pointer('pointer.down', { x: 184, y: 30 }));
    renderer.hit = { type: 'port', nodeId: nodeB, portId: 'in', role: 'target', worldPoint: { x: 200, y: 30 } };
    renderer.emit(pointer('pointer.move', { x: 200, y: 30 }));
    renderer.emit(pointer('pointer.up', { x: 200, y: 30 }));
    await settle();
    expect(kernel.read()).toBe(before);
    expect(history.getSnapshot()).toBe(historyBefore);
    expect(feedback.getSnapshot()).toEqual({ type: 'idle' });

    // 4. pointer.cancel
    renderer.hit = { type: 'edge-endpoint', edgeId: edgeAB, endpoint: 'source', worldPoint: { x: 116, y: 30 } };
    renderer.emit(pointer('pointer.down', { x: 116, y: 30 }));
    renderer.emit(pointer('pointer.cancel', { x: 116, y: 30 }));
    await settle();
    expect(renderer.projections.at(-1)).toBeNull();
    expect(kernel.read()).toBe(before);
    expect(history.getSnapshot()).toBe(historyBefore);
  } finally {
    await host.dispose();
  }
});

test('reconnection refreshes stationary feedback on concurrent commits, cancels when edge becomes stale, and guards non-mouse / additive clicks', async () => {
  const { host, renderer, kernel, feedback, session, events, faults } = await activate({
    connectionRule({ target, view, reconnectingEdgeId }) {
      const full = view.query
        .getIncomingEdges(target.nodeId)
        .some((edge) => edge.id !== reconnectingEdgeId && edge.target.portId === target.portId);
      return full ? { type: 'deny', reason: { code: 'FULL', message: 'Full' } } : { type: 'allow' };
    },
  });
  try {
    // Non-mouse pointer rejected
    renderer.hit = { type: 'edge-endpoint', edgeId: edgeAB, endpoint: 'target', worldPoint: { x: 184, y: 30 } };
    renderer.emit(pointer('pointer.down', { x: 184, y: 30 }, { pointerType: 'touch' }));
    expect(events.at(-1)).toMatchObject({
      name: interactionDiagnosticEvents.inputRejected,
      attributes: { gestureType: 'edge-reconnection', reason: 'unsupported-pointer' },
    });
    expect(renderer.projections).toEqual([]);

    // Additive Shift-click toggles Edge selection without reconnecting
    renderer.emit(
      pointer(
        'pointer.down',
        { x: 184, y: 30 },
        { modifiers: { alt: false, control: false, meta: false, shift: true } },
      ),
    );
    renderer.emit(
      pointer('pointer.up', { x: 184, y: 30 }, { modifiers: { alt: false, control: false, meta: false, shift: true } }),
    );
    expect(session.getSnapshot().selection.edgeIds).toEqual([edgeAB]);
    expect(renderer.projections).toEqual([]);

    // Stationary pointer refreshes when C:in becomes occupied then freed
    renderer.emit(pointer('pointer.down', { x: 184, y: 30 }));
    renderer.hit = { type: 'port', nodeId: nodeC, portId: 'in', role: 'target', worldPoint: { x: 400, y: 30 } };
    renderer.emit(pointer('pointer.move', { x: 400, y: 30 }));
    expect(feedback.getSnapshot()).toMatchObject({ type: 'preview', target: { type: 'valid' } });

    kernel.transact((tx) => {
      tx.edges.add({
        id: edgeId('blocker'),
        type: 'sequence',
        source: { nodeId: nodeB, portId: 'out' },
        target: { nodeId: nodeC, portId: 'in' },
        data: null,
      });
    });
    expect(feedback.getSnapshot()).toMatchObject({
      type: 'preview',
      target: { type: 'invalid', reason: { origin: 'rule', code: 'FULL' } },
    });

    // External commit removing edgeAB cancels reconnection as stale
    kernel.transact((tx) => tx.edges.remove(edgeAB));
    expect(renderer.projections.at(-1)).toBeNull();
    expect(feedback.getSnapshot()).toEqual({ type: 'idle' });
    expect(events.filter((event) => event.name === interactionDiagnosticEvents.gestureCancelled)).toMatchObject([
      {
        name: interactionDiagnosticEvents.gestureCancelled,
        attributes: { gestureType: 'edge-reconnection', reason: 'stale' },
      },
    ]);
    expect(faults).toEqual([]);
  } finally {
    await host.dispose();
  }
});

test('disposing a Port Contribution mid-reconnection clears candidate loss and cancels fixed-anchor loss as stale', async () => {
  const { host, renderer, kernel, feedback, events, faults } = await activate(undefined, false);
  const fixedPorts = host.install(
    createPortContributionPlugin({
      id: 'reconnect-fixed-ports',
      definePorts(node) {
        if (node.id === nodeA) return [{ id: 'out', role: 'source' }];
        if (node.id === nodeB) return [{ id: 'in', role: 'target' }];
        return [];
      },
    }),
  );
  const candidatePorts = host.install(
    createPortContributionPlugin({
      id: 'reconnect-candidate-ports',
      definePorts(node) {
        if (node.id === nodeC) return [{ id: 'in', role: 'target' }];
        return [];
      },
    }),
  );
  try {
    await Promise.all([fixedPorts.whenActive(), candidatePorts.whenActive()]);
    kernel.transact((tx) => {
      const existing = tx.query.getEdge(edgeAB)!;
      tx.edges.replace(edgeAB, {
        ...existing,
        source: { nodeId: nodeA, portId: 'out' },
        target: { nodeId: nodeB, portId: 'in' },
      });
    });

    renderer.hit = { type: 'edge-endpoint', edgeId: edgeAB, endpoint: 'target', worldPoint: { x: 184, y: 30 } };
    renderer.emit(pointer('pointer.down', { x: 184, y: 30 }));
    renderer.hit = { type: 'port', nodeId: nodeC, portId: 'in', role: 'target', worldPoint: { x: 400, y: 30 } };
    renderer.emit(pointer('pointer.move', { x: 400, y: 30 }));
    expect(renderer.projections.at(-1)).toMatchObject({
      type: 'edge-reconnection',
      target: { type: 'valid', anchor: { nodeId: nodeC, portId: 'in', role: 'target' } },
    });

    // Disposing only the hovered candidate Port clears target to 'none' while keeping the gesture active.
    await candidatePorts.dispose();
    expect(renderer.projections.at(-1)).toMatchObject({
      type: 'edge-reconnection',
      target: { type: 'none' },
    });
    expect(feedback.getSnapshot()).toEqual({
      type: 'preview',
      edgeId: edgeAB,
      endpoint: 'target',
      source: { nodeId: nodeA, portId: 'out', role: 'source' },
      target: { type: 'none' },
    });
    expect(renderer.releasedPointers).toEqual([]);

    // Disposing the fixed endpoint Port cancels the active reconnection as stale.
    await fixedPorts.dispose();
    expect(renderer.projections.at(-1)).toBeNull();
    expect(renderer.releasedPointers).toEqual([1]);
    expect(feedback.getSnapshot()).toEqual({ type: 'idle' });
    expect(events.filter((event) => event.name === interactionDiagnosticEvents.gestureCancelled)).toMatchObject([
      {
        name: interactionDiagnosticEvents.gestureCancelled,
        attributes: { gestureType: 'edge-reconnection', reason: 'stale' },
      },
    ]);
    expect(faults).toEqual([]);
  } finally {
    await host.dispose();
  }
});
