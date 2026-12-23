import { expect, test } from 'bun:test';

import { alignmentSnapService, type AlignmentSnap, type AlignmentSnapService } from '@nodebraid/plugin-interaction';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { createBasicCanvasPlugin } from '../src';
import { TestCanvasRenderer } from './test-renderer';

test('createBasicCanvasPlugin snapshots alignmentSnap once and exposes alignmentSnapService', async () => {
  let enabledReads = 0;
  let thresholdReads = 0;
  let currentThreshold = 8;
  const alignmentSnapInput = {
    get enabled() {
      enabledReads += 1;
      return true as const;
    },
    get threshold() {
      thresholdReads += 1;
      return currentThreshold;
    },
  };

  const plugin = createBasicCanvasPlugin(() => new TestCanvasRenderer(), {
    interaction: { alignmentSnap: alignmentSnapInput },
  });
  currentThreshold = 999;

  let service: AlignmentSnapService | undefined;
  const consumer = definePlugin({
    requires: { alignmentSnap: alignmentSnapService },
    setup(context) {
      service = context.services.alignmentSnap;
    },
  });

  const host = createPluginHost();
  try {
    const basic = host.install(plugin, {});
    const cons = host.install(consumer);
    await Promise.all([basic.whenActive(), cons.whenActive()]);
    expect(enabledReads).toBe(1);
    expect(thresholdReads).toBe(1);
    expect(service?.getSnapshot()).toEqual({ enabled: true, threshold: 8 } satisfies AlignmentSnap);
  } finally {
    await host.dispose();
  }
});

test('createBasicCanvasPlugin preserves invalid alignmentSnap config errors', async () => {
  const plugin = createBasicCanvasPlugin(() => new TestCanvasRenderer(), {
    interaction: { alignmentSnap: { enabled: false, threshold: 6 } as never },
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
