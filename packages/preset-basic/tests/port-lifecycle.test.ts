import { expect, test } from 'bun:test';

import { edgeId, nodeId } from '@nodebraid/kernel';
import { kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPortContributionPlugin } from '@nodebraid/plugin-port';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { createBasicCanvasPlugin } from '../src';
import { TestCanvasRenderer } from './test-renderer';

for (const scenario of ['ports first', 'canvas first', 'live removal']) {
  test(`port-bound edges during disposal: ${scenario}`, async () => {
    const faults: unknown[] = [];
    const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault.error) } });
    const renderer = new TestCanvasRenderer();
    const deliveries: string[][] = [];
    renderer.updateDocument = (update) => {
      const view = update.type === 'reset' ? update.view : update.commit.after;
      if (!view.snapshot.edges.length) return;
      if (!update.ports) throw new Error('Missing Port Snapshot for port-bound edges.');
      deliveries.push(update.ports.nodes.flatMap((node) => node.ports.map((port) => port.id)));
    };
    const installCanvas = () => host.install(createBasicCanvasPlugin(() => renderer));
    const installPorts = () =>
      host.install(
        createPortContributionPlugin({
          id: 'step-ports',
          definePorts: () => [
            { id: 'out', role: 'source' },
            { id: 'in', role: 'target' },
          ],
        }),
      );
    const earlyPorts = scenario === 'ports first' ? installPorts() : undefined;
    const canvas = installCanvas();
    const ports = earlyPorts ?? installPorts();
    let kernel!: KernelService;
    const consumer = host.install(
      definePlugin({
        requires: { kernel: kernelService },
        setup(context) {
          kernel = context.services.kernel;
        },
      }),
    );
    try {
      await Promise.all([ports.whenActive(), canvas.whenActive(), consumer.whenActive()]);
      kernel.transact((tx) => {
        for (const id of ['a', 'b'])
          tx.nodes.add({ id: nodeId(id), type: 'step', position: { x: 0, y: 0 }, data: null });
        tx.edges.add({
          id: edgeId('edge'),
          type: 'flow',
          source: { nodeId: nodeId('a'), portId: 'out' },
          target: { nodeId: nodeId('b'), portId: 'in' },
          data: null,
        });
      });
      expect(deliveries).toEqual([['in', 'out', 'in', 'out']]);
      deliveries.length = 0;
      if (scenario === 'live removal') {
        await ports.dispose();
        expect(deliveries).toEqual([[]]);
        deliveries.length = 0;
      }
    } finally {
      await host.dispose();
    }
    expect(deliveries).toEqual([]);
    expect(renderer.disposed).toBeTrue();
    expect(faults).toEqual([]);
  });
}
