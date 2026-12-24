import { edgeId, nodeId } from '@nodebraid/kernel';
import { commandService, type CommandService } from '@nodebraid/plugin-command';
import { undoCommand, redoCommand } from '@nodebraid/plugin-history';
import { type ConnectionCanvasDropContext, type NodeEdgeDropContext } from '@nodebraid/plugin-interaction';
import { kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { portService, type PortService } from '@nodebraid/plugin-port';
import { createBasicCanvasPlugin } from '@nodebraid/preset-basic';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { createSvgRenderer } from '../src';

const namespace = 'http://www.w3.org/2000/svg';

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

function createTarget() {
  const element = document.createElementNS(namespace, 'svg');
  element.setAttribute('width', '600');
  element.setAttribute('height', '400');
  element.style.position = 'fixed';
  element.style.left = '0px';
  element.style.top = '0px';
  element.style.width = '600px';
  element.style.height = '400px';
  document.body.append(element);
  return element;
}

function dispatchPointer(
  target: Element,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  x: number,
  y: number,
  pointerId = 1,
) {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId,
      pointerType: 'mouse',
      button: type === 'pointermove' ? -1 : 0,
      buttons: type === 'pointerup' ? 0 : 1,
      clientX: x,
      clientY: y,
    }),
  );
}

async function flushMicrotasks(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20));
}

export async function runWorkflowDragConnectCases(): Promise<string[]> {
  const passed: string[] = [];

  // 1. Magnetic connection snap (not shadowed by closer incompatible port) + onDropOnCanvas
  {
    const target = createTarget();
    let edgeSeq = 0;
    const canvasDrops: ConnectionCanvasDropContext[] = [];
    const srcId = nodeId('wf-src');
    const tgtId = nodeId('wf-tgt');

    const host = createPluginHost();
    try {
      await host
        .install(
          createBasicCanvasPlugin(createSvgRenderer, {
            interaction: {
              connectionRule: ({ target: endpoint }) =>
                endpoint.portId === 'denied-in'
                  ? { type: 'deny', reason: { code: 'DENIED', message: 'Denied' } }
                  : { type: 'allow' },
              connection: {
                magneticRadius: 45,
                materializeEdge: ({ source, target: endpoint }) => ({
                  id: edgeId(`wf-e-${++edgeSeq}`),
                  type: 'flow',
                  source,
                  target: endpoint,
                  data: null,
                }),
                onDropOnCanvas: (ctx) => canvasDrops.push(ctx),
              },
            },
          }),
          { target },
        )
        .whenActive();

      let services!: { kernel: KernelService; ports: PortService };
      await host
        .install(
          definePlugin({
            name: 'wf-browser-reader-1',
            requires: { kernel: kernelService, ports: portService },
            setup(context) {
              services = context.services;
            },
          }),
        )
        .whenActive();

      services.ports.register({
        id: 'wf-ports',
        definePorts(node) {
          if (node.id === srcId) return [{ id: 'out', role: 'source', side: 'right', offset: 0.5 }];
          if (node.id === tgtId) {
            return [
              { id: 'denied-in', role: 'target', side: 'left', offset: 0.25 },
              { id: 'valid-in', role: 'target', side: 'left', offset: 0.75 },
            ];
          }
          return [];
        },
      });

      services.kernel.transact((tx) => {
        tx.nodes.add({
          id: srcId,
          type: 'task',
          position: { x: 40, y: 80 },
          size: { width: 100, height: 100 },
          data: null,
        });
        tx.nodes.add({
          id: tgtId,
          type: 'task',
          position: { x: 260, y: 80 },
          size: { width: 100, height: 100 },
          data: null,
        });
      });

      // src:out is at (140, 130); tgt:denied-in is at (260, 105); tgt:valid-in is at (260, 155)
      dispatchPointer(target, 'pointerdown', 140, 130, 1);
      // Move close to denied-in at (260, 115) — distance to valid-in is 40 <= 45, so magnetic snaps to valid-in!
      dispatchPointer(target, 'pointermove', 260, 115, 1);
      dispatchPointer(target, 'pointerup', 260, 175, 1); // distance 20 to valid-in
      await flushMicrotasks();

      const edges = services.kernel.read().snapshot.edges;
      check(edges.length === 1, `Expected 1 magnetic edge, got ${edges.length}`);
      check(
        edges[0]?.target.nodeId === tgtId && edges[0]?.target.portId === 'valid-in',
        `Expected magnetic snap to valid-in, got ${JSON.stringify(edges[0]?.target)}`,
      );

      // Drag from src:out to blank canvas at (480, 320) -> triggers onDropOnCanvas
      dispatchPointer(target, 'pointerdown', 140, 130, 1);
      dispatchPointer(target, 'pointermove', 480, 320, 1);
      dispatchPointer(target, 'pointerup', 480, 320, 1);
      await flushMicrotasks();

      check(canvasDrops.length === 1, `Expected 1 canvas drop, got ${canvasDrops.length}`);
      check(
        canvasDrops[0]?.source.nodeId === srcId && canvasDrops[0]?.source.portId === 'out',
        'Expected canvas drop source to match src:out',
      );
      passed.push('magnetic-connection-and-canvas-drop');
    } finally {
      await host.dispose();
      target.remove();
    }
  }

  // 2. Group drop target highlight ([data-nodebraid-drop-target="group"]), atomic reparent + 1-step Undo/Redo, and edge drop
  {
    const target = createTarget();
    const edgeDrops: NodeEdgeDropContext[] = [];
    const groupId = nodeId('wf-group');
    const taskId = nodeId('wf-task');
    const aId = nodeId('wf-a');
    const bId = nodeId('wf-b');
    const abEdgeId = edgeId('wf-ab');

    const host = createPluginHost();
    try {
      await host
        .install(
          createBasicCanvasPlugin(createSvgRenderer, {
            interaction: {
              nodeDrop: {
                reparentToGroup: { enabled: true },
                onDropOnEdge: (ctx) => edgeDrops.push(ctx),
              },
            },
          }),
          { target },
        )
        .whenActive();

      let services!: { kernel: KernelService; commands: CommandService };
      await host
        .install(
          definePlugin({
            name: 'wf-browser-reader-2',
            requires: { kernel: kernelService, commands: commandService },
            setup(context) {
              services = context.services;
            },
          }),
        )
        .whenActive();

      services.kernel.transact((tx) => {
        tx.nodes.add({
          id: groupId,
          type: 'group',
          position: { x: 240, y: 40 },
          size: { width: 200, height: 140 },
          data: null,
        });
        tx.nodes.add({
          id: taskId,
          type: 'task',
          position: { x: 40, y: 60 },
          size: { width: 80, height: 40 },
          data: null,
        });
        tx.nodes.add({
          id: aId,
          type: 'task',
          position: { x: 40, y: 260 },
          size: { width: 80, height: 40 },
          data: null,
        });
        tx.nodes.add({
          id: bId,
          type: 'task',
          position: { x: 340, y: 260 },
          size: { width: 80, height: 40 },
          data: null,
        });
        tx.edges.add({ id: abEdgeId, type: 'flow', source: { nodeId: aId }, target: { nodeId: bId }, data: null });
      });

      // Drag task into group
      dispatchPointer(target, 'pointerdown', 80, 80, 1);
      dispatchPointer(target, 'pointermove', 320, 100, 1);

      const groupHighlight = target.querySelector('[data-nodebraid-drop-target="group"]');
      check(groupHighlight !== null, 'Expected [data-nodebraid-drop-target="group"] highlight during drag');
      check(
        groupHighlight.getAttribute('data-nodebraid-drop-target-id') === groupId,
        'Expected drop target id to match groupId',
      );
      check(
        groupHighlight.getAttribute('pointer-events') === 'none',
        'Expected drop target highlight to be non-interactive',
      );

      dispatchPointer(target, 'pointerup', 320, 100, 1);
      await flushMicrotasks();

      check(
        target.querySelector('[data-nodebraid-drop-target]') === null,
        'Expected drop target highlight to clear after release',
      );
      const reparented = services.kernel.read().query.getNode(taskId)!;
      check(reparented.parentId === groupId, `Expected task parentId=${groupId}, got ${reparented.parentId}`);
      check(reparented.position.x === 280 && reparented.position.y === 80, 'Expected atomic position update');

      // 1-step Undo restores BOTH position and parentId
      await services.commands.execute(undoCommand, undefined);
      const undone = services.kernel.read().query.getNode(taskId)!;
      check(undone.parentId === undefined, 'Expected 1-step Undo to clear parentId');
      check(undone.position.x === 40 && undone.position.y === 60, 'Expected 1-step Undo to restore position');

      await services.commands.execute(redoCommand, undefined);
      check(
        services.kernel.read().query.getNode(taskId)?.parentId === groupId,
        'Expected 1-step Redo to restore parentId',
      );

      // Drag task onto edge abEdge (from (120, 280) to (340, 280))
      dispatchPointer(target, 'pointerdown', 320, 100, 1);
      dispatchPointer(target, 'pointermove', 230, 280, 1);

      const edgeHighlight = target.querySelector('[data-nodebraid-drop-target="edge"]');
      check(edgeHighlight !== null, 'Expected [data-nodebraid-drop-target="edge"] highlight during drag over edge');
      check(
        edgeHighlight.getAttribute('data-nodebraid-drop-target-id') === abEdgeId,
        'Expected edge drop target id to match abEdgeId',
      );

      dispatchPointer(target, 'pointerup', 230, 280, 1);
      await flushMicrotasks();

      check(
        target.querySelector('[data-nodebraid-drop-target]') === null,
        'Expected edge drop target highlight to clear after release',
      );
      check(edgeDrops.length === 1, `Expected 1 edge drop callback, got ${edgeDrops.length}`);
      check(
        edgeDrops[0]?.nodeId === taskId && edgeDrops[0]?.edgeId === abEdgeId,
        'Expected edge drop callback context to match taskId and abEdgeId',
      );

      passed.push('group-reparent-and-edge-drop-highlight');
    } finally {
      await host.dispose();
      target.remove();
    }
  }

  return passed;
}
