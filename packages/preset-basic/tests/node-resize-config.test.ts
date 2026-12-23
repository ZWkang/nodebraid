import { expect, test } from 'bun:test';

import { nodeId } from '@nodebraid/kernel';
import { commandService, type CommandService } from '@nodebraid/plugin-command';
import { resizeNodeCommand } from '@nodebraid/plugin-interaction';
import { kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { createBasicCanvasPlugin } from '../src';
import { TestCanvasRenderer } from './test-renderer';

test('createBasicCanvasPlugin snapshots minNodeSize once and enforces it in resizeNodeCommand', async () => {
  let widthReads = 0;
  let heightReads = 0;
  let currentWidth = 50;
  const minNodeSizeInput = {
    get width() {
      widthReads += 1;
      return currentWidth;
    },
    get height() {
      heightReads += 1;
      return 40;
    },
  };

  const plugin = createBasicCanvasPlugin(() => new TestCanvasRenderer(), {
    interaction: { minNodeSize: minNodeSizeInput },
  });
  currentWidth = 999;

  let kernel!: KernelService;
  let commands!: CommandService;
  const consumer = definePlugin({
    requires: { kernel: kernelService, commands: commandService },
    setup(context) {
      kernel = context.services.kernel;
      commands = context.services.commands;
    },
  });

  const host = createPluginHost();
  try {
    const basic = host.install(plugin, {});
    const cons = host.install(consumer);
    await Promise.all([basic.whenActive(), cons.whenActive()]);
    expect(widthReads).toBe(1);
    expect(heightReads).toBe(1);

    const n = nodeId('n1');
    kernel.transact((tx) => {
      tx.nodes.add({ id: n, type: 'task', position: { x: 0, y: 0 }, size: { width: 100, height: 80 }, data: null });
    });

    await expect(
      commands.execute(resizeNodeCommand, {
        nodeId: n,
        basePosition: { x: 0, y: 0 },
        baseSize: { width: 100, height: 80 },
        position: { x: 0, y: 0 },
        size: { width: 49, height: 40 },
      }),
    ).rejects.toMatchObject({ domain: 'interaction', code: 'INVALID_RESIZE' });

    const commit = await commands.execute(resizeNodeCommand, {
      nodeId: n,
      basePosition: { x: 0, y: 0 },
      baseSize: { width: 100, height: 80 },
      position: { x: 0, y: 0 },
      size: { width: 50, height: 40 },
    });
    expect(commit).not.toBeNull();
  } finally {
    await host.dispose();
  }
});

test('createBasicCanvasPlugin preserves invalid minNodeSize config errors', async () => {
  const plugin = createBasicCanvasPlugin(() => new TestCanvasRenderer(), {
    interaction: { minNodeSize: { width: 0, height: 24 } },
  });
  const host = createPluginHost({
    diagnostics: { sink: () => undefined, faultReporter: () => undefined },
  });
  try {
    const installation = host.install(plugin, {});
    await expect(installation.whenActive()).rejects.toMatchObject({
      domain: 'interaction',
      code: 'INVALID_CONFIG',
    });
  } finally {
    await host.dispose();
  }
});
