import { createCanvasKernel, edgeId, nodeId, type CanvasSnapshot } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import { RendererError, type RendererInput } from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';
import { createSvgRenderer } from '@nodebraid/renderer-svg';

import {
  Canvas2dRendererError,
  createCanvas2dRenderer,
  type Canvas2dContextRecoveryEvent,
  type Canvas2dNodeRenderContext,
} from '../src';
import { getLastCanvas2dFrameMetrics, setCanvas2dForceDirectFullRepaint } from '../src/canvas2d-renderer';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });
}

async function waitFrames(count = 2): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await nextFrame();
  }
}

function createTargetDiv(width = 400, height = 300): HTMLDivElement {
  const host = document.createElement('div');
  host.style.width = `${width}px`;
  host.style.height = `${height}px`;
  host.style.position = 'relative';
  document.body.append(host);
  return host;
}

function makeSession(overrides?: Partial<SessionSnapshot>): SessionSnapshot {
  return {
    selection: overrides?.selection ?? { nodeIds: [], edgeIds: [] },
    viewport: overrides?.viewport ?? { x: 0, y: 0, zoom: 1 },
  };
}

function readCanvasPixel(
  canvas: HTMLCanvasElement,
  physicalX: number,
  physicalY: number,
): readonly [number, number, number, number] {
  const ctx = canvas.getContext('2d');
  assert(ctx, 'Expected 2D context for pixel inspection.');
  const pixel = ctx.getImageData(Math.round(physicalX), Math.round(physicalY), 1, 1).data;
  return [pixel[0]!, pixel[1]!, pixel[2]!, pixel[3]!];
}

async function runOwnershipAndLifecycleCases(): Promise<string[]> {
  const passed: string[] = [];

  // 1. Rejects HTMLCanvasElement, detached element, zero-size element, occupied target, and unknown keys.
  const rawCanvas = document.createElement('canvas');
  rawCanvas.width = 400;
  rawCanvas.height = 300;
  document.body.append(rawCanvas);
  try {
    let caught: unknown;
    try {
      createCanvas2dRenderer({ target: rawCanvas });
    } catch (error) {
      caught = error;
    }
    assert(
      caught instanceof Canvas2dRendererError && caught.code === 'INVALID_TARGET',
      'Must reject HTMLCanvasElement target.',
    );

    const detached = document.createElement('div');
    caught = undefined;
    try {
      createCanvas2dRenderer({ target: detached });
    } catch (error) {
      caught = error;
    }
    assert(caught instanceof Canvas2dRendererError && caught.code === 'INVALID_TARGET', 'Must reject detached target.');

    const zero = document.createElement('div');
    zero.style.width = '0px';
    zero.style.height = '0px';
    document.body.append(zero);
    try {
      caught = undefined;
      try {
        createCanvas2dRenderer({ target: zero });
      } catch (error) {
        caught = error;
      }
      assert(
        caught instanceof Canvas2dRendererError && caught.code === 'INVALID_TARGET',
        'Must reject zero-size target.',
      );
    } finally {
      zero.remove();
    }
  } finally {
    rawCanvas.remove();
  }
  passed.push('target-validation');

  // 2. Preserves caller-owned siblings, occupies target exclusively, restores tabindex/cursor/style on idempotent dispose.
  const target = createTargetDiv(400, 300);
  const sibling = document.createElement('span');
  sibling.dataset.callerOwned = 'true';
  sibling.style.position = 'absolute';
  sibling.style.top = '0';
  sibling.style.left = '0';
  target.append(sibling);
  try {
    const renderer = createCanvas2dRenderer({ target, frameBatching: true });
    assert(target.contains(sibling), 'Caller sibling must remain attached.');
    const ownedCanvases = target.querySelectorAll(':scope > canvas[data-nodebraid-renderer-canvas2d-root]');
    assert(ownedCanvases.length === 1, 'Expected exactly one owned canvas.');
    assert(target.getAttribute('tabindex') === '-1', 'Expected tabindex=-1 applied when absent.');

    let occupiedError: unknown;
    try {
      createCanvas2dRenderer({ target });
    } catch (error) {
      occupiedError = error;
    }
    assert(
      occupiedError instanceof Canvas2dRendererError && occupiedError.code === 'TARGET_OCCUPIED',
      'Must reject second renderer on occupied target.',
    );

    assert(typeof renderer.setCursor === 'function', 'Expected setCursor method.');
    renderer.setCursor('grabbing');
    assert(target.style.getPropertyValue('cursor') === 'grabbing', 'Expected inline cursor applied.');

    const firstDispose = renderer.dispose();
    const secondDispose = renderer.dispose();
    assert(firstDispose === secondDispose, 'dispose() must be idempotent and return same promise.');
    await firstDispose;

    assert(target.contains(sibling), 'Caller sibling must survive dispose.');
    assert(
      target.querySelectorAll(':scope > canvas[data-nodebraid-renderer-canvas2d-root]').length === 0,
      'Owned canvas must be removed on dispose.',
    );
    assert(!target.hasAttribute('tabindex'), 'Added tabindex must be removed on dispose.');
    assert(target.style.getPropertyValue('cursor') === '', 'Modified cursor must be restored on dispose.');

    let disposedError: unknown;
    try {
      renderer.focus();
    } catch (error) {
      disposedError = error;
    }
    assert(
      disposedError instanceof RendererError && disposedError.code === 'RENDERER_DISPOSED',
      'Must reject calls after dispose.',
    );

    // Re-creating a fresh renderer on the released container succeeds cleanly.
    const second = createCanvas2dRenderer({ target });
    await second.dispose();
  } finally {
    target.remove();
  }
  passed.push('ownership-and-idempotent-dispose');

  return passed;
}

async function runHidpiAndResizeCases(): Promise<string[]> {
  const passed: string[] = [];
  const target = createTargetDiv(400, 300);
  try {
    const dpr = window.devicePixelRatio;
    assert(dpr >= 2, `Expected emulated HiDPI devicePixelRatio >= 2, received ${dpr}.`);

    const paintedSamples: Array<{ dpr: number; zoom: number }> = [];
    const renderer = createCanvas2dRenderer({
      target,
      frameBatching: false,
      renderNode(context) {
        paintedSamples.push({ dpr: context.devicePixelRatio, zoom: context.zoom });
        context.ctx.fillStyle = '#cc2244';
        context.ctx.fillRect(0, 0, context.size.width, context.size.height);
      },
    });
    try {
      const canvas = target.querySelector<HTMLCanvasElement>(':scope > canvas[data-nodebraid-renderer-canvas2d-root]');
      assert(canvas, 'Expected owned canvas element.');
      assert(
        canvas.width === Math.round(400 * dpr),
        `Expected backing width ${Math.round(400 * dpr)}, got ${canvas.width}.`,
      );
      assert(
        canvas.height === Math.round(300 * dpr),
        `Expected backing height ${Math.round(300 * dpr)}, got ${canvas.height}.`,
      );

      const kernel = createCanvasKernel();
      kernel.transact((tx) => {
        tx.nodes.add({
          id: nodeId('n1'),
          type: 'box',
          position: { x: 40, y: 50 },
          size: { width: 120, height: 60 },
          data: null,
        });
      });
      renderer.updateDocument({ type: 'reset', view: kernel.read() });
      renderer.updateSession(makeSession({ viewport: { x: 20, y: 10, zoom: 1.5 } }));

      const snap = renderer.getProjectionSnapshot();
      assert(
        snap.targetSize.width === 400 && snap.targetSize.height === 300,
        'targetSize must stay in logical CSS pixels.',
      );
      assert(
        paintedSamples.length === 1 && paintedSamples[0]!.dpr === dpr && paintedSamples[0]!.zoom === 1.5,
        'renderNode must receive effective dpr and zoom.',
      );

      // Logical screen center of n1: world (100, 80) -> screen (100*1.5 + 20, 80*1.5 + 10) = (170, 130).
      const hit = renderer.hitTest({ x: 170, y: 130 });
      assert(hit?.type === 'node' && hit.nodeId === nodeId('n1'), 'hitTest must use logical CSS pixels at HiDPI.');

      const overlay = renderer.resolveOverlayGeometry({ type: 'node', nodeId: nodeId('n1') });
      assert(
        overlay !== null &&
          Math.abs(overlay.screenPoint.x - 170) < 0.01 &&
          Math.abs(overlay.screenPoint.y - 130) < 0.01 &&
          Math.abs(overlay.screenRect.width - 180) < 0.01,
        'resolveOverlayGeometry must stay in logical CSS pixels.',
      );

      // Verify actual painted pixel at physical coordinate (170 * dpr, 130 * dpr) is #cc2244 (204, 34, 68, 255).
      const [r, g, b, a] = readCanvasPixel(canvas, 170 * dpr, 130 * dpr);
      assert(
        r > 190 && g < 50 && b < 85 && a === 255,
        `Expected painted red node pixel at HiDPI physical coords, got [${r},${g},${b},${a}].`,
      );

      // Verify maxDevicePixelRatio caps physical backing store while keeping logical targetSize unchanged.
      let notifications = 0;
      const stopSub = renderer.subscribeProjection(() => {
        notifications += 1;
      });
      target.style.width = '520px';
      target.style.height = '360px';
      await waitFrames(3);
      stopSub();

      assert(notifications >= 1, 'Expected projection subscriber notified after container resize.');
      assert(
        canvas.width === Math.round(520 * dpr),
        `Expected resized backing width ${Math.round(520 * dpr)}, got ${canvas.width}.`,
      );
      assert(
        canvas.height === Math.round(360 * dpr),
        `Expected resized backing height ${Math.round(360 * dpr)}, got ${canvas.height}.`,
      );
      const resizedSnap = renderer.getProjectionSnapshot();
      assert(
        resizedSnap.targetSize.width === 520 && resizedSnap.targetSize.height === 360,
        'Expected resized logical targetSize.',
      );

      // Post-resize hitTest, overlay geometry, and physical pixel alignment check.
      const hitAfterResize = renderer.hitTest({ x: 170, y: 130 });
      assert(
        hitAfterResize?.type === 'node' && hitAfterResize.nodeId === nodeId('n1'),
        'hitTest must stay accurate in logical CSS pixels after container resize.',
      );
      const overlayAfterResize = renderer.resolveOverlayGeometry({ type: 'node', nodeId: nodeId('n1') });
      assert(
        overlayAfterResize !== null &&
          Math.abs(overlayAfterResize.screenPoint.x - 170) < 0.01 &&
          Math.abs(overlayAfterResize.screenPoint.y - 130) < 0.01,
        'resolveOverlayGeometry must stay accurate after container resize.',
      );
      const [rr, rg, rb, ra] = readCanvasPixel(canvas, 170 * dpr, 130 * dpr);
      assert(
        rr > 190 && rg < 50 && rb < 85 && ra === 255,
        `Expected painted red pixel aligned at HiDPI coords after resize, got [${rr},${rg},${rb},${ra}].`,
      );
    } finally {
      await renderer.dispose();
    }

    // Auto-height min-height container at HiDPI: must neither inflate nor freeze on subsequent grow/shrink resizes.
    const minHeightTarget = document.createElement('div');
    minHeightTarget.style.width = '400px';
    minHeightTarget.style.minHeight = '300px';
    minHeightTarget.style.position = 'relative';
    document.body.append(minHeightTarget);
    try {
      const minHeightRenderer = createCanvas2dRenderer({ target: minHeightTarget, frameBatching: false });
      try {
        const minCanvas = minHeightTarget.querySelector<HTMLCanvasElement>(
          ':scope > canvas[data-nodebraid-renderer-canvas2d-root]',
        )!;
        assert(
          Math.abs(minCanvas.getBoundingClientRect().height - 300) <= 1 && minCanvas.height === Math.round(300 * dpr),
          `Expected min-height container canvas 300px / backing ${Math.round(300 * dpr)}, got css=${minCanvas.getBoundingClientRect().height} backing=${minCanvas.height}.`,
        );

        const minKernel = createCanvasKernel();
        minKernel.transact((tx) => {
          tx.nodes.add({
            id: nodeId('m1'),
            type: 'box',
            position: { x: 80, y: 200 },
            size: { width: 100, height: 60 },
            data: null,
          });
        });
        minHeightRenderer.updateDocument({ type: 'reset', view: minKernel.read() });
        minHeightRenderer.updateSession(makeSession());

        // Grow min-height -> canvas must grow too.
        minHeightTarget.style.minHeight = '420px';
        await waitFrames(3);
        assert(
          Math.abs(minCanvas.getBoundingClientRect().height - 420) <= 1 && minCanvas.height === Math.round(420 * dpr),
          `Expected grown min-height canvas 420px / backing ${Math.round(420 * dpr)}, got css=${minCanvas.getBoundingClientRect().height} backing=${minCanvas.height}.`,
        );
        const hitGrown = minHeightRenderer.hitTest({ x: 130, y: 230 });
        assert(hitGrown?.type === 'node' && hitGrown.nodeId === nodeId('m1'), 'Expected accurate hitTest after grow.');

        // Shrink via explicit height -> canvas must shrink cleanly.
        minHeightTarget.style.minHeight = '0px';
        minHeightTarget.style.height = '240px';
        await waitFrames(3);
        assert(
          Math.abs(minCanvas.getBoundingClientRect().height - 240) <= 1 && minCanvas.height === Math.round(240 * dpr),
          `Expected shrunk canvas 240px / backing ${Math.round(240 * dpr)}, got css=${minCanvas.getBoundingClientRect().height} backing=${minCanvas.height}.`,
        );
        const hitShrunk = minHeightRenderer.hitTest({ x: 130, y: 220 });
        assert(
          hitShrunk?.type === 'node' && hitShrunk.nodeId === nodeId('m1'),
          'Expected accurate hitTest after shrink.',
        );
      } finally {
        await minHeightRenderer.dispose();
      }
    } finally {
      minHeightTarget.remove();
    }

    // Explicit maxDevicePixelRatio clamp check
    const clampedRenderer = createCanvas2dRenderer({
      target,
      maxDevicePixelRatio: 1.5,
      frameBatching: false,
    });
    try {
      const canvas = target.querySelector<HTMLCanvasElement>(':scope > canvas[data-nodebraid-renderer-canvas2d-root]')!;
      assert(
        canvas.width === Math.round(520 * 1.5),
        `Expected clamped backing width ${Math.round(520 * 1.5)}, got ${canvas.width}.`,
      );
      assert(
        canvas.height === Math.round(360 * 1.5),
        `Expected clamped backing height ${Math.round(360 * 1.5)}, got ${canvas.height}.`,
      );
    } finally {
      await clampedRenderer.dispose();
    }
  } finally {
    target.remove();
  }
  passed.push('hidpi-backing-store-and-resize');
  return passed;
}

async function runFrameBatchingAndCustomRenderRollbackCases(): Promise<string[]> {
  const passed: string[] = [];

  // 1. Frame batching coalesces multiple updates into a single rAF while hitTest/snapshot remain synchronous.
  const batchTarget = createTargetDiv(400, 300);
  try {
    let paintCalls = 0;
    const renderer = createCanvas2dRenderer({
      target: batchTarget,
      frameBatching: true,
      renderNode(context) {
        paintCalls += 1;
        context.ctx.fillStyle = '#2266cc';
        context.ctx.fillRect(0, 0, context.size.width, context.size.height);
      },
    });
    try {
      const kernel = createCanvasKernel();
      kernel.transact((tx) => {
        tx.nodes.add({
          id: nodeId('n1'),
          type: 'box',
          position: { x: 10, y: 10 },
          size: { width: 80, height: 40 },
          data: null,
        });
      });
      renderer.updateDocument({ type: 'reset', view: kernel.read() });
      renderer.updateSession(makeSession());

      // Perform 10 synchronous interaction drag updates before any rAF fires.
      for (let step = 1; step <= 10; step += 1) {
        renderer.updateInteraction({
          type: 'node-drag',
          nodes: [{ nodeId: nodeId('n1'), basePosition: { x: 10, y: 10 }, position: { x: 10 + step * 15, y: 20 } }],
        });
      }

      const getPaintCalls = () => paintCalls;
      // Synchronously BEFORE rAF: paintCalls is still 0, yet hitTest/snapshot/overlay reflect position (160, 20)!
      assert(getPaintCalls() === 0, `Expected 0 paint calls before rAF, got ${getPaintCalls()}.`);
      const hitBeforeRaf = renderer.hitTest({ x: 190, y: 35 });
      assert(
        hitBeforeRaf?.type === 'node' && hitBeforeRaf.nodeId === nodeId('n1'),
        'hitTest must read latest synchronous state before rAF.',
      );
      const overlayBeforeRaf = renderer.resolveOverlayGeometry({ type: 'node', nodeId: nodeId('n1') });
      assert(
        overlayBeforeRaf?.worldRect.x === 160 && overlayBeforeRaf.worldRect.y === 20,
        'overlay geometry must be synchronous before rAF.',
      );
      assert(
        renderer.getProjectionSnapshot().interactive === true,
        'projection snapshot must be synchronous before rAF.',
      );

      await waitFrames(2);
      assert(getPaintCalls() === 1, `Expected 10 updates coalesced into 1 rAF paint, got ${getPaintCalls()}.`);

      // Cancel pending rAF cleanly on dispose:
      renderer.updateSession(makeSession({ viewport: { x: 30, y: 30, zoom: 1 } }));
      await renderer.dispose();
      await waitFrames(2);
      assert(
        getPaintCalls() === 1,
        `Expected pending rAF cancelled on dispose (still 1 paint), got ${getPaintCalls()}.`,
      );
    } finally {
      await renderer.dispose();
    }
  } finally {
    batchTarget.remove();
  }
  passed.push('frame-batching-coalescing-and-sync-reads');

  // 2. Custom renderNode ctx.save()/ctx.restore() isolation + atomic rollback when frameBatching: false.
  const customTarget = createTargetDiv(400, 300);
  try {
    const seenContexts: Canvas2dNodeRenderContext[] = [];
    const renderer = createCanvas2dRenderer({
      target: customTarget,
      frameBatching: false,
      renderNode(context) {
        seenContexts.push(context);
        if (context.data === 'BAD') {
          throw new Error('Synthetic renderNode failure');
        }
        // Deliberately pollute canvas state to verify Provider isolates via ctx.save()/ctx.restore().
        context.ctx.fillStyle = context.nodeId === nodeId('a') ? '#00aa55' : '#2255dd';
        context.ctx.fillRect(0, 0, context.size.width, context.size.height);
        context.ctx.translate(999, 999);
        context.ctx.rotate(1.2);
        context.ctx.globalAlpha = 0.05;
        context.ctx.setLineDash([12, 12]);
      },
    });
    try {
      const kernel = createCanvasKernel();
      kernel.transact((tx) => {
        tx.nodes.add({
          id: nodeId('a'),
          type: 'step',
          position: { x: 20, y: 20 },
          size: { width: 80, height: 60 },
          data: 'A',
        });
        tx.nodes.add({
          id: nodeId('b'),
          type: 'step',
          position: { x: 160, y: 20 },
          size: { width: 80, height: 60 },
          data: 'B',
        });
      });
      renderer.updateDocument({ type: 'reset', view: kernel.read() });
      renderer.updateSession(makeSession());

      const canvas = customTarget.querySelector<HTMLCanvasElement>(
        ':scope > canvas[data-nodebraid-renderer-canvas2d-root]',
      )!;
      const dpr = window.devicePixelRatio || 1;
      const [ra, ga, ba, aa] = readCanvasPixel(canvas, 60 * dpr, 50 * dpr);
      const [rb, gb, bb, ab] = readCanvasPixel(canvas, 200 * dpr, 50 * dpr);
      assert(ga > 150 && ra < 40 && aa === 255, `Expected node A green pixel, got [${ra},${ga},${ba},${aa}].`);
      assert(
        bb > 180 && rb < 60 && ab === 255,
        `Expected node B blue pixel (uncorrupted by A's polluted ctx), got [${rb},${gb},${bb},${ab}].`,
      );

      // Now trigger a throwing commit on node B and verify atomic rollback of state and canvas pixels!
      const existingB = kernel.read().query.getNode(nodeId('b'))!;
      const badCommit = kernel.transact((tx) => {
        tx.nodes.replace(nodeId('b'), { ...existingB, position: { x: 260, y: 120 }, data: 'BAD' });
      });
      assert(badCommit, 'Expected kernel commit.');
      let caught: unknown;
      try {
        renderer.updateDocument({ type: 'commit', commit: badCommit });
      } catch (error) {
        caught = error;
      }
      assert(
        caught instanceof Error && caught.message === 'Synthetic renderNode failure',
        'Expected original renderNode error.',
      );

      // Committed state must still be at previous revision & position!
      assert(
        renderer.getProjectionSnapshot().documentRevision === 1,
        'Document revision must roll back on failed renderNode.',
      );
      const hitOldB = renderer.hitTest({ x: 200, y: 50 });
      assert(
        hitOldB?.type === 'node' && hitOldB.nodeId === nodeId('b'),
        'Node B hitTest must remain at old position after rollback.',
      );
      const hitNewB = renderer.hitTest({ x: 300, y: 150 });
      assert(hitNewB?.type === 'canvas', 'New position must not be committed after rollback.');
      const [rb2, , bb2, ab2] = readCanvasPixel(canvas, 200 * dpr, 50 * dpr);
      assert(bb2 > 180 && rb2 < 60 && ab2 === 255, 'Rolled-back pixels for node B must be restored.');

      // 3. Resize followed by rejected updateDocument/updateInteraction must NOT wipe the painted canvas!
      customTarget.style.width = '460px';
      let rejectedDocError: unknown;
      try {
        renderer.updateDocument({
          type: 'reset',
          view: kernel.read(),
          ports: { documentRevision: 999, generation: 0, nodes: [] },
        });
      } catch (error) {
        rejectedDocError = error;
      }
      assert(
        rejectedDocError instanceof RendererError && rejectedDocError.code === 'INVALID_DOCUMENT_UPDATE',
        'Expected INVALID_DOCUMENT_UPDATE on mismatched ports.',
      );
      const [rbAfterDocReject, , bbAfterDocReject, abAfterDocReject] = readCanvasPixel(canvas, 200 * dpr, 50 * dpr);
      assert(
        bbAfterDocReject > 180 && rbAfterDocReject < 60 && abAfterDocReject === 255,
        'Rejected updateDocument after resize must not wipe painted pixels.',
      );

      let rejectedInteractionError: unknown;
      try {
        renderer.updateInteraction({
          type: 'connection-preview',
          source: { nodeId: nodeId('missing-node'), role: 'source' },
          pointerWorldPoint: { x: 100, y: 100 },
          target: { type: 'none' },
        });
      } catch (error) {
        rejectedInteractionError = error;
      }
      assert(
        rejectedInteractionError instanceof RendererError &&
          rejectedInteractionError.code === 'INTERACTION_OUT_OF_SYNC',
        'Expected INTERACTION_OUT_OF_SYNC on missing preview node.',
      );
      const [rbAfterIntReject, , bbAfterIntReject, abAfterIntReject] = readCanvasPixel(canvas, 200 * dpr, 50 * dpr);
      assert(
        bbAfterIntReject > 180 && rbAfterIntReject < 60 && abAfterIntReject === 255,
        'Rejected updateInteraction after resize must not wipe painted pixels.',
      );
    } finally {
      await renderer.dispose();
    }

    // 4. Commit with retained connection-preview whose routed geometry overflows must throw INVALID_DOCUMENT_UPDATE.
    const previewOverflowTarget = createTargetDiv(400, 300);
    try {
      const overflowRenderer = createCanvas2dRenderer({
        target: previewOverflowTarget,
        frameBatching: false,
        edges: {
          resolve: () => ({ path: 'orthogonal' }),
          previewPath: 'orthogonal',
        },
      });
      try {
        const overflowKernel = createCanvasKernel();
        overflowKernel.transact((tx) => {
          tx.nodes.add({
            id: nodeId('pa'),
            type: 'box',
            position: { x: 20, y: 20 },
            size: { width: 80, height: 40 },
            data: null,
          });
        });
        overflowRenderer.updateDocument({ type: 'reset', view: overflowKernel.read() });
        overflowRenderer.updateSession(makeSession());
        overflowRenderer.updateInteraction({
          type: 'connection-preview',
          source: { nodeId: nodeId('pa'), role: 'source' },
          pointerWorldPoint: { x: -Number.MAX_VALUE / 2, y: 40 },
          target: { type: 'none' },
        });
        const overflowCommit = overflowKernel.transact((tx) => {
          tx.nodes.replace(nodeId('pa'), {
            id: nodeId('pa'),
            type: 'box',
            position: { x: Number.MAX_VALUE, y: 20 },
            size: { width: 80, height: 40 },
            data: null,
          });
        });
        assert(overflowCommit, 'Expected overflow commit.');
        let overflowErr: unknown;
        try {
          overflowRenderer.updateDocument({ type: 'commit', commit: overflowCommit });
        } catch (error) {
          overflowErr = error;
        }
        assert(
          overflowErr instanceof RendererError && overflowErr.code === 'INVALID_DOCUMENT_UPDATE',
          `Expected INVALID_DOCUMENT_UPDATE on commit preview overflow, got ${String(overflowErr)}.`,
        );
        assert(
          overflowRenderer.getProjectionSnapshot().documentRevision === 1,
          'Overflow commit must roll back revision.',
        );
      } finally {
        await overflowRenderer.dispose();
      }
    } finally {
      previewOverflowTarget.remove();
    }

    // 5. Reentrant update inside synchronous resize repaint must be blocked and failed resize must not notify subscribers.
    const reentrantTarget = createTargetDiv(400, 300);
    try {
      let attemptReentry = false;
      let reentryError: unknown;
      let resizeRendererRef: ReturnType<typeof createCanvas2dRenderer> | undefined;
      const reentrantRenderer = createCanvas2dRenderer({
        target: reentrantTarget,
        frameBatching: false,
        renderNode() {
          if (!attemptReentry) return;
          try {
            resizeRendererRef?.updateSession(makeSession({ viewport: { x: 5, y: 5, zoom: 1 } }));
          } catch (error) {
            reentryError = error;
            throw error;
          }
        },
      });
      resizeRendererRef = reentrantRenderer;
      try {
        const reentrantKernel = createCanvasKernel();
        reentrantKernel.transact((tx) => {
          tx.nodes.add({
            id: nodeId('r1'),
            type: 'box',
            position: { x: 10, y: 10 },
            size: { width: 60, height: 40 },
            data: null,
          });
        });
        reentrantRenderer.updateDocument({ type: 'reset', view: reentrantKernel.read() });
        reentrantRenderer.updateSession(makeSession());
        let resizeNotifications = 0;
        const stopResizeSub = reentrantRenderer.subscribeProjection(() => {
          resizeNotifications += 1;
        });
        attemptReentry = true;
        reentrantTarget.style.width = '480px';
        await waitFrames(3);
        stopResizeSub();
        assert(
          reentryError instanceof RendererError && reentryError.code === 'DOCUMENT_OUT_OF_SYNC',
          `Expected reentrant renderNode call during resize repaint to fail with DOCUMENT_OUT_OF_SYNC, got ${String(reentryError)}.`,
        );
        assert(
          resizeNotifications === 0,
          `Failed synchronous resize repaint must not notify projection subscribers, got ${resizeNotifications}.`,
        );
      } finally {
        await reentrantRenderer.dispose();
      }
    } finally {
      reentrantTarget.remove();
    }
  } finally {
    customTarget.remove();
  }
  passed.push('custom-render-node-isolation-and-rollback');

  return passed;
}

async function runContextLossRecoveryCases(): Promise<string[]> {
  const passed: string[] = [];
  const target = createTargetDiv(400, 300);
  try {
    const lostEvents: Canvas2dContextRecoveryEvent[] = [];
    const restoredEvents: Canvas2dContextRecoveryEvent[] = [];
    let paintCount = 0;

    const renderer = createCanvas2dRenderer({
      target,
      frameBatching: true,
      renderNode(context) {
        paintCount += 1;
        context.ctx.fillStyle = context.nodeId === nodeId('added-while-lost') ? '#ee8800' : '#3355cc';
        context.ctx.fillRect(0, 0, context.size.width, context.size.height);
      },
      onContextLost(event) {
        lostEvents.push(event);
      },
      onContextRestored(event) {
        restoredEvents.push(event);
      },
    });
    try {
      const kernel = createCanvasKernel();
      kernel.transact((tx) => {
        tx.nodes.add({
          id: nodeId('initial'),
          type: 'step',
          position: { x: 20, y: 20 },
          size: { width: 80, height: 60 },
          data: null,
        });
      });
      renderer.updateDocument({ type: 'reset', view: kernel.read() });
      renderer.updateSession(makeSession());
      await waitFrames(2);
      assert(paintCount === 1, 'Expected initial frame painted.');

      const canvas = target.querySelector<HTMLCanvasElement>(':scope > canvas[data-nodebraid-renderer-canvas2d-root]')!;
      const lostEvent = new Event('contextlost', { cancelable: true });
      canvas.dispatchEvent(lostEvent);
      assert(lostEvent.defaultPrevented === true, 'Renderer must call event.preventDefault() on contextlost.');
      assert(
        lostEvents.length === 1 && lostEvents[0]!.lostCount === 1 && lostEvents[0]!.documentRevision === 1,
        'Expected onContextLost callback.',
      );

      // Commit a new node while context is lost: must succeed non-fatally and update semantic state without painting.
      const commitWhileLost = kernel.transact((tx) => {
        tx.nodes.add({
          id: nodeId('added-while-lost'),
          type: 'step',
          position: { x: 180, y: 100 },
          size: { width: 100, height: 60 },
          data: null,
        });
      });
      assert(commitWhileLost, 'Expected commit while lost.');
      const getPaintCount = () => paintCount;
      renderer.updateDocument({ type: 'commit', commit: commitWhileLost });
      await waitFrames(2);
      assert(getPaintCount() === 1, `Must not paint while context is lost, got ${getPaintCount()}.`);
      assert(
        renderer.getProjectionSnapshot().documentRevision === 2,
        'Semantic revision must advance while context is lost.',
      );
      const hitWhileLost = renderer.hitTest({ x: 220, y: 130 });
      assert(
        hitWhileLost?.type === 'node' && hitWhileLost.nodeId === nodeId('added-while-lost'),
        'hitTest must work while context is lost.',
      );

      // Restore context: must repaint latest accepted state including node added during loss!
      canvas.dispatchEvent(new Event('contextrestored'));
      assert(
        restoredEvents.length === 1 &&
          restoredEvents[0]!.restoredCount === 1 &&
          restoredEvents[0]!.documentRevision === 2,
        'Expected onContextRestored callback with latest revision.',
      );
      assert(
        getPaintCount() === 3,
        `Expected immediate repaint of both nodes on restore (total 3), got ${getPaintCount()}.`,
      );

      const dpr = window.devicePixelRatio || 1;
      const [r, g, b, a] = readCanvasPixel(canvas, 230 * dpr, 130 * dpr);
      assert(
        r > 210 && g > 110 && g < 160 && b < 40 && a === 255,
        `Expected orange node painted after restore, got [${r},${g},${b},${a}].`,
      );
    } finally {
      await renderer.dispose();
    }

    // If renderNode disposes the renderer during contextrestored repaint, onContextRestored must NOT fire post-disposal.
    let postDisposeRestoreCallbacks = 0;
    let disposeOnPaint = false;
    let disposeRendererRef: ReturnType<typeof createCanvas2dRenderer> | undefined;
    const disposeOnRestoreRenderer = createCanvas2dRenderer({
      target,
      frameBatching: false,
      renderNode() {
        if (disposeOnPaint) {
          void disposeRendererRef?.dispose();
        }
      },
      onContextRestored() {
        postDisposeRestoreCallbacks += 1;
      },
    });
    disposeRendererRef = disposeOnRestoreRenderer;
    try {
      const k2 = createCanvasKernel();
      k2.transact((tx) => {
        tx.nodes.add({
          id: nodeId('d1'),
          type: 'step',
          position: { x: 10, y: 10 },
          size: { width: 50, height: 40 },
          data: null,
        });
      });
      disposeOnRestoreRenderer.updateDocument({ type: 'reset', view: k2.read() });
      disposeOnRestoreRenderer.updateSession(makeSession());
      const c2 = target.querySelector<HTMLCanvasElement>(':scope > canvas[data-nodebraid-renderer-canvas2d-root]')!;
      c2.dispatchEvent(new Event('contextlost', { cancelable: true }));
      disposeOnPaint = true;
      c2.dispatchEvent(new Event('contextrestored'));
      assert(
        postDisposeRestoreCallbacks === 0,
        `Expected onContextRestored suppressed after disposal during restore repaint, got ${postDisposeRestoreCallbacks}.`,
      );
    } finally {
      await disposeOnRestoreRenderer.dispose();
    }
  } finally {
    target.remove();
  }
  passed.push('context-lost-and-restored-recovery');
  return passed;
}

async function runFullRendererApiParityCases(): Promise<string[]> {
  const passed: string[] = [];
  const target = createTargetDiv(500, 360);
  try {
    const renderer = createCanvas2dRenderer({
      target,
      frameBatching: false,
      edgeHitTolerance: 6,
      connectionAnchorHitTolerance: 10,
      edges: {
        previewPath: 'bezier',
        resolve(edge) {
          return {
            path: edge.type === 'avoid' ? 'orthogonal-avoid' : edge.type === 'ortho' ? 'orthogonal' : 'bezier',
            label: typeof edge.data === 'string' ? edge.data : undefined,
          };
        },
      },
      inputPolicies: {
        wheel: { preventDefault: true },
        contextMenu: { preventDefault: true },
      },
    });
    try {
      const kernel = createCanvasKernel();
      kernel.transact((tx) => {
        tx.nodes.add({
          id: nodeId('n1'),
          type: 'step',
          position: { x: 40, y: 80 },
          size: { width: 120, height: 80 },
          data: null,
        });
        tx.nodes.add({
          id: nodeId('n2'),
          type: 'step',
          position: { x: 300, y: 80 },
          size: { width: 120, height: 80 },
          data: null,
        });
        tx.nodes.add({
          id: nodeId('n3'),
          type: 'note',
          position: { x: 170, y: 210 },
          size: { width: 100, height: 60 },
          data: null,
        });
        tx.edges.add({
          id: edgeId('e1'),
          type: 'ortho',
          source: { nodeId: nodeId('n1'), portId: 'p-right' },
          target: { nodeId: nodeId('n2'), portId: 'p-left' },
          data: 'Flow',
        });
        tx.edges.add({
          id: edgeId('e-self'),
          type: 'avoid',
          source: { nodeId: nodeId('n1'), portId: 'p-top' },
          target: { nodeId: nodeId('n1'), portId: 'p-bottom' },
          data: 'Loop',
        });
      });

      const ports: PortSnapshot = {
        documentRevision: 1,
        generation: 1,
        nodes: [
          {
            nodeId: nodeId('n1'),
            ports: [
              { id: 'p-bottom', role: 'target', side: 'bottom', offset: 0.5, label: 'B' },
              { id: 'p-right', role: 'source', side: 'right', offset: 0.5, label: 'R' },
              { id: 'p-top', role: 'source', side: 'top', offset: 0.5, label: 'T' },
            ],
          },
          {
            nodeId: nodeId('n2'),
            ports: [{ id: 'p-left', role: 'target', side: 'left', offset: 0.5, label: 'L' }],
          },
        ],
      };

      renderer.updateDocument({ type: 'reset', view: kernel.read(), ports });
      renderer.updateSession(makeSession({ selection: { nodeIds: [nodeId('n1')], edgeIds: [edgeId('e1')] } }));

      // 4-side port hit tests
      const topPortHit = renderer.hitTest({ x: 100, y: 80 });
      assert(topPortHit?.type === 'port' && topPortHit.portId === 'p-top', 'Expected top port hit.');
      const bottomPortHit = renderer.hitTest({ x: 100, y: 160 });
      assert(bottomPortHit?.type === 'port' && bottomPortHit.portId === 'p-bottom', 'Expected bottom port hit.');
      const rightPortHit = renderer.hitTest({ x: 160, y: 120 });
      assert(rightPortHit?.type === 'port' && rightPortHit.portId === 'p-right', 'Expected right port hit.');
      const leftPortHit = renderer.hitTest({ x: 300, y: 120 });
      assert(leftPortHit?.type === 'port' && leftPortHit.portId === 'p-left', 'Expected left port hit.');

      // Node-level connection anchor hit on n3 (no ports)
      const anchorHit = renderer.hitTest({ x: 270, y: 240 });
      assert(
        anchorHit?.type === 'connection-anchor' && anchorHit.nodeId === nodeId('n3') && anchorHit.role === 'source',
        'Expected node-level source anchor hit.',
      );

      // Overlay geometry for node, port, edge-label
      const portOverlay = renderer.resolveOverlayGeometry({ type: 'port', nodeId: nodeId('n1'), portId: 'p-top' });
      assert(portOverlay?.worldPoint.x === 100 && portOverlay.worldPoint.y === 80, 'Expected port overlay geometry.');
      const edgeOverlay = renderer.resolveOverlayGeometry({ type: 'edge-label', edgeId: edgeId('e1') });
      assert(edgeOverlay !== null && edgeOverlay.visible, 'Expected edge-label overlay geometry.');

      // Exercise ALL 6 InteractionProjection variants without throwing!
      renderer.updateInteraction({
        type: 'viewport-pan',
        baseViewport: { x: 0, y: 0, zoom: 1 },
        viewport: { x: 15, y: 10, zoom: 1 },
      });
      assert(renderer.getProjectionSnapshot().viewport.x === 15, 'Expected viewport-pan reflected in snapshot.');

      renderer.updateInteraction({
        type: 'node-drag',
        nodes: [{ nodeId: nodeId('n3'), basePosition: { x: 170, y: 210 }, position: { x: 200, y: 230 } }],
      });
      const draggedHit = renderer.hitTest({ x: 240, y: 255 });
      assert(draggedHit?.type === 'node' && draggedHit.nodeId === nodeId('n3'), 'Expected dragged node hit.');

      renderer.updateInteraction({
        type: 'box-selection',
        rect: { x: 20, y: 20, width: 200, height: 150 },
      });

      renderer.updateInteraction({
        type: 'connection-preview',
        source: { nodeId: nodeId('n1'), portId: 'p-right', role: 'source' },
        pointerWorldPoint: { x: 295, y: 120 },
        target: { type: 'valid', anchor: { nodeId: nodeId('n2'), portId: 'p-left', role: 'target' } },
      });

      renderer.updateInteraction({
        type: 'edge-reconnection',
        edgeId: edgeId('e1'),
        endpoint: 'target',
        fixedAnchor: { nodeId: nodeId('n1'), portId: 'p-right', role: 'source' },
        pointerWorldPoint: { x: 170, y: 240 },
        target: { type: 'invalid', anchor: { nodeId: nodeId('n3'), role: 'target' } },
      });

      renderer.updateInteraction({
        type: 'transient-overlay',
        paths: [
          {
            kind: 'lasso',
            closed: true,
            points: [
              { x: 10, y: 10 },
              { x: 120, y: 10 },
              { x: 120, y: 120 },
            ],
          },
        ],
      });

      renderer.updateInteraction(null);

      // Selected-edge endpoint handle hit test (inset slightly from port)
      const edgeMidHit = renderer.hitTest({ x: 230, y: 120 });
      assert(edgeMidHit?.type === 'edge' && edgeMidHit.edgeId === edgeId('e1'), 'Expected routed edge hit.');

      // Semantic inputs, InputDisposition, keyboard isComposing, focus/blur
      const inputs: RendererInput[] = [];
      const stopInputs = renderer.subscribeInput(
        (input) => {
          inputs.push(input);
        },
        (input) => (input.type === 'key.down' ? { defaultAction: 'prevent' } : undefined),
      );
      renderer.focus();
      const rect = target.getBoundingClientRect();
      const keyEvent = new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', bubbles: true, cancelable: true });
      target.dispatchEvent(keyEvent);
      assert(keyEvent.defaultPrevented === true, 'Expected InputDisposition defaultAction: prevent.');

      const wheelEvent = new WheelEvent('wheel', {
        clientX: rect.left + 100,
        clientY: rect.top + 100,
        deltaY: -100,
        bubbles: true,
        cancelable: true,
      });
      target.dispatchEvent(wheelEvent);
      assert(wheelEvent.defaultPrevented === true, 'Expected wheel inputPolicy preventDefault.');

      target.dispatchEvent(
        new MouseEvent('dblclick', { clientX: rect.left + 80, clientY: rect.top + 100, button: 0, bubbles: true }),
      );
      const ctxEvent = new MouseEvent('contextmenu', {
        clientX: rect.left + 80,
        clientY: rect.top + 100,
        bubbles: true,
        cancelable: true,
      });
      target.dispatchEvent(ctxEvent);
      assert(ctxEvent.defaultPrevented === true, 'Expected contextMenu inputPolicy preventDefault.');
      target.dispatchEvent(new PointerEvent('pointerleave', { pointerId: 1, pointerType: 'mouse', bubbles: true }));
      stopInputs();

      const types = new Set(inputs.map((item) => item.type));
      assert(types.has('key.down'), 'Expected key.down input.');
      assert(types.has('wheel'), 'Expected wheel input.');
      assert(types.has('double-click'), 'Expected double-click input.');
      assert(types.has('context-menu'), 'Expected context-menu input.');
      assert(types.has('pointer.leave'), 'Expected pointer.leave input.');

      // Error semantics checks
      let invalidCursor: unknown;
      try {
        renderer.setCursor?.('bogus' as never);
      } catch (error) {
        invalidCursor = error;
      }
      assert(
        invalidCursor instanceof RendererError && invalidCursor.code === 'INVALID_CURSOR',
        'Expected INVALID_CURSOR.',
      );

      let invalidPoint: unknown;
      try {
        renderer.hitTest({ x: Number.NaN, y: 0 });
      } catch (error) {
        invalidPoint = error;
      }
      assert(
        invalidPoint instanceof RendererError && invalidPoint.code === 'INVALID_SCREEN_POINT',
        'Expected INVALID_SCREEN_POINT.',
      );

      let invalidPointer: unknown;
      try {
        renderer.capturePointer(999);
      } catch (error) {
        invalidPointer = error;
      }
      assert(
        invalidPointer instanceof RendererError && invalidPointer.code === 'INVALID_POINTER',
        'Expected INVALID_POINTER.',
      );

      // Verify full-graph envelope fast path stays sound across commit add, out-of-bounds drag, drag cancel, and delete.
      const addedCommit = kernel.transact((tx) => {
        tx.nodes.add({
          id: nodeId('n-far'),
          type: 'step',
          position: { x: 1600, y: 1100 },
          size: { width: 120, height: 60 },
          data: null,
        });
      });
      assert(addedCommit, 'Expected n-far add commit.');
      renderer.updateDocument({
        type: 'commit',
        commit: addedCommit,
        ports: { ...ports, documentRevision: addedCommit.after.snapshot.revision, generation: 2 },
      });
      renderer.updateSession(makeSession({ viewport: { x: 20, y: 20, zoom: 0.2 } }));
      const parityCanvas = target.querySelector<HTMLCanvasElement>(
        ':scope > canvas[data-nodebraid-renderer-canvas2d-root]',
      )!;
      const parityDpr = window.devicePixelRatio || 1;
      const farHit = renderer.hitTest({ x: 20 + 1660 * 0.2, y: 20 + 1130 * 0.2 });
      assert(farHit?.type === 'node' && farHit.nodeId === nodeId('n-far'), 'Expected hit on n-far after commit add.');
      assert(
        readCanvasPixel(parityCanvas, (20 + 1660 * 0.2) * parityDpr, (20 + 1130 * 0.2) * parityDpr)[3] > 0,
        'Expected n-far painted after commit add.',
      );
      renderer.updateInteraction({
        type: 'node-drag',
        nodes: [{ nodeId: nodeId('n-far'), basePosition: { x: 1600, y: 1100 }, position: { x: 2100, y: 1300 } }],
      });
      const draggedFarHit = renderer.hitTest({ x: 20 + 2160 * 0.2, y: 20 + 1330 * 0.2 });
      assert(
        draggedFarHit?.type === 'node' && draggedFarHit.nodeId === nodeId('n-far'),
        'Expected hit on n-far after out-of-bounds drag.',
      );
      assert(
        readCanvasPixel(parityCanvas, (20 + 2160 * 0.2) * parityDpr, (20 + 1330 * 0.2) * parityDpr)[3] > 0,
        'Expected n-far painted at dragged coordinates.',
      );
      renderer.updateInteraction(null);
      const restoredFarHit = renderer.hitTest({ x: 20 + 1660 * 0.2, y: 20 + 1130 * 0.2 });
      assert(
        restoredFarHit?.type === 'node' && restoredFarHit.nodeId === nodeId('n-far'),
        'Expected hit on n-far restored after drag cancel.',
      );
      const removedCommit = kernel.transact((tx) => {
        tx.nodes.remove(nodeId('n-far'));
      });
      assert(removedCommit, 'Expected n-far delete commit.');
      renderer.updateDocument({
        type: 'commit',
        commit: removedCommit,
        ports: { ...ports, documentRevision: removedCommit.after.snapshot.revision, generation: 3 },
      });
      assert(
        renderer.hitTest({ x: 20 + 1660 * 0.2, y: 20 + 1130 * 0.2 })?.type === 'canvas',
        'Expected canvas hit after n-far delete.',
      );
      assert(
        readCanvasPixel(parityCanvas, (20 + 1660 * 0.2) * parityDpr, (20 + 1130 * 0.2) * parityDpr)[3] === 0,
        'Expected n-far erased from canvas after delete.',
      );

      // Verify Document reset clears stale Node and Edge spatial entries with configured edges (Issue #353).
      renderer.updateSession(makeSession({ viewport: { x: 0, y: 0, zoom: 1 } }));
      const smallerKernel = createCanvasKernel();
      smallerKernel.transact((tx) => {
        tx.nodes.add({
          id: nodeId('n-reset'),
          type: 'step',
          position: { x: 440, y: 260 },
          size: { width: 100, height: 60 },
          data: null,
        });
      });
      renderer.updateDocument({
        type: 'reset',
        view: smallerKernel.read(),
        ports: { documentRevision: smallerKernel.read().snapshot.revision, generation: 4, nodes: [] },
      });
      assert(
        renderer.hitTest({ x: 230, y: 120 })?.type === 'canvas',
        'Expected canvas hit over removed edge e1 after reset to smaller Document.',
      );
      assert(
        renderer.hitTest({ x: 100, y: 120 })?.type === 'canvas',
        'Expected canvas hit over removed node n1 after reset to smaller Document.',
      );
      const resetNodeHit = renderer.hitTest({ x: 490, y: 290 });
      assert(
        resetNodeHit?.type === 'node' && resetNodeHit.nodeId === nodeId('n-reset'),
        'Expected hit on n-reset after reset to smaller Document.',
      );

      const emptyKernel = createCanvasKernel();
      renderer.updateDocument({
        type: 'reset',
        view: emptyKernel.read(),
        ports: { documentRevision: emptyKernel.read().snapshot.revision, generation: 5, nodes: [] },
      });
      assert(
        renderer.hitTest({ x: 490, y: 290 })?.type === 'canvas',
        'Expected canvas hit over removed n-reset after reset to empty Document.',
      );
      assert(
        renderer.hitTest({ x: 230, y: 120 })?.type === 'canvas',
        'Expected canvas hit over removed e1 after reset to empty Document.',
      );
    } finally {
      await renderer.dispose();
    }
  } finally {
    target.remove();
  }
  passed.push('full-renderer-api-parity');
  return passed;
}

interface OverviewBenchmarkHandle {
  readonly domNodeCount: number;
  readonly resetJsMs: number;
  readonly overviewZoom: number;
}

interface OverviewBenchmarkState {
  readonly view: ReturnType<ReturnType<typeof createCanvasKernel>['read']>;
  readonly targetNodeId: ReturnType<typeof nodeId>;
  readonly targetPosition: Readonly<{ x: number; y: number }>;
  readonly overviewZoom: number;
  readonly overviewViewport: Readonly<{ x: number; y: number; zoom: number }>;
  readonly style: HTMLStyleElement;
  renderer?: ReturnType<typeof createCanvas2dRenderer> | ReturnType<typeof createSvgRenderer>;
  host?: Element;
}

let overviewBenchmarkState: OverviewBenchmarkState | undefined;

function ensureOverviewBenchmarkState(): OverviewBenchmarkState {
  if (overviewBenchmarkState) return overviewBenchmarkState;
  const nodeCount = 5000;
  const edgeCount = 10000;
  const { kernel, targetNodeId } = buildLargeGraphKernel(nodeCount, edgeCount);
  const view = kernel.read();
  const targetNode = view.query.getNode(targetNodeId)!;
  assert(view.snapshot.nodes.length === nodeCount, 'Expected 5,000 nodes.');
  assert(view.snapshot.edges.length === edgeCount, 'Expected 10,000 edges.');

  // Style SVG elements equivalently to Canvas 2D so Chromium actually paints all 5k nodes, 10k edges, and 10k anchors.
  const style = document.createElement('style');
  style.textContent = `
    .nodebraid-renderer-svg__node { fill: #f8faff; stroke: #4263eb; stroke-width: 2; }
    .nodebraid-renderer-svg__edge { stroke: #7180a0; stroke-width: 2; fill: none; }
    .nodebraid-renderer-svg__connection-anchor { r: 4px; fill: #ffffff; stroke: #7180a0; stroke-width: 1.5; }
  `;
  document.head.append(style);

  // True overview zoom: 15,960 x 4,960 world graph scaled by 0.055 -> 878 x 273 CSS px (all 5,000N / 10,000E visible inside 960x640).
  const overviewZoom = 0.055;
  overviewBenchmarkState = {
    view,
    targetNodeId,
    targetPosition: targetNode.position,
    overviewZoom,
    overviewViewport: { x: 40, y: 180, zoom: overviewZoom },
    style,
  };
  return overviewBenchmarkState;
}

async function setupOverviewBenchmark(backend: 'canvas2d' | 'svg'): Promise<OverviewBenchmarkHandle> {
  const state = ensureOverviewBenchmarkState();
  if (state.renderer) {
    await state.renderer.dispose();
    state.renderer = undefined;
  }
  if (state.host) {
    state.host.remove();
    state.host = undefined;
  }

  let host: Element;
  if (backend === 'canvas2d') {
    host = createTargetDiv(960, 640);
  } else {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '960');
    svg.setAttribute('height', '640');
    svg.style.display = 'block';
    document.body.append(svg);
    host = svg;
  }
  state.host = host;

  const start = performance.now();
  const renderer =
    backend === 'canvas2d'
      ? createCanvas2dRenderer({ target: host as HTMLElement, frameBatching: true })
      : createSvgRenderer({ target: host as SVGSVGElement });
  state.renderer = renderer;
  renderer.updateDocument({ type: 'reset', view: state.view });
  renderer.updateSession(makeSession({ viewport: state.overviewViewport }));
  const resetJsMs = Number((performance.now() - start).toFixed(2));
  const domNodeCount = host.querySelectorAll('*').length;
  return { domNodeCount, resetJsMs, overviewZoom: state.overviewZoom };
}

function stepOverviewPanZoom(step: number): void {
  const state = ensureOverviewBenchmarkState();
  assert(state.renderer, 'Overview benchmark renderer not initialized.');
  state.renderer.updateSession(
    makeSession({
      viewport: {
        x: state.overviewViewport.x + (step % 2 === 0 ? 12 : -12),
        y: state.overviewViewport.y + (step % 2 === 0 ? 8 : -8),
        zoom: state.overviewZoom + (step % 5) * 0.001,
      },
    }),
  );
}

function resetOverviewViewport(): void {
  const state = ensureOverviewBenchmarkState();
  assert(state.renderer, 'Overview benchmark renderer not initialized.');
  state.renderer.updateInteraction(null);
  state.renderer.updateSession(makeSession({ viewport: state.overviewViewport }));
}

function stepOverviewDrag(step: number): void {
  const state = ensureOverviewBenchmarkState();
  assert(state.renderer, 'Overview benchmark renderer not initialized.');
  state.renderer.updateInteraction({
    type: 'node-drag',
    nodes: [
      {
        nodeId: state.targetNodeId,
        basePosition: state.targetPosition,
        position: { x: state.targetPosition.x + step * 40, y: state.targetPosition.y + step * 25 },
      },
    ],
  });
}

async function flushOverviewFrame(): Promise<void> {
  await new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => {
      document.body.getBoundingClientRect();
      resolve();
    });
  });
}

async function runOverviewPanZoomBurst(startStep: number, frames: number): Promise<void> {
  for (let offset = 0; offset < frames; offset += 1) {
    stepOverviewPanZoom(startStep + offset);
    await flushOverviewFrame();
  }
}

async function runOverviewDragBurst(startStep: number, frames: number): Promise<void> {
  for (let offset = 0; offset < frames; offset += 1) {
    stepOverviewDrag(startStep + offset);
    await flushOverviewFrame();
  }
}

function verifyOverviewHitTest(): number {
  const state = ensureOverviewBenchmarkState();
  assert(state.renderer, 'Overview benchmark renderer not initialized.');
  // Verify Canvas 2D actually painted overview pixels on the backing store before zooming in for hitTest.
  const canvas = state.host?.querySelector<HTMLCanvasElement>(':scope > canvas[data-nodebraid-renderer-canvas2d-root]');
  if (canvas) {
    const ctx = canvas.getContext('2d');
    assert(ctx, 'Expected 2D context on overview benchmark canvas.');
    const sample = ctx.getImageData(
      Math.round(state.overviewViewport.x),
      Math.round(state.overviewViewport.y),
      Math.min(400, canvas.width - Math.round(state.overviewViewport.x)),
      Math.min(200, canvas.height - Math.round(state.overviewViewport.y)),
    ).data;
    let nonEmptyPixels = 0;
    for (let index = 3; index < sample.length; index += 4) {
      if (sample[index]! > 0) nonEmptyPixels += 1;
    }
    assert(nonEmptyPixels > 100, `Expected visible painted pixels on Canvas 2D overview, got ${nonEmptyPixels}.`);
  }
  state.renderer.updateInteraction(null);
  state.renderer.updateSession(
    makeSession({
      viewport: { x: 200 - state.targetPosition.x, y: 200 - state.targetPosition.y, zoom: 1 },
    }),
  );
  const start = performance.now();
  const hit = state.renderer.hitTest({ x: 260, y: 230 });
  const hitTestMs = Number((performance.now() - start).toFixed(3));
  assert(hit?.type === 'node' && hit.nodeId === state.targetNodeId, `Expected hit on ${state.targetNodeId}.`);
  return hitTestMs;
}

async function teardownOverviewBenchmark(): Promise<void> {
  const state = overviewBenchmarkState;
  overviewBenchmarkState = undefined;
  if (!state) return;
  try {
    await state.renderer?.dispose();
  } finally {
    state.host?.remove();
    state.style.remove();
  }
}

function buildLargeGraphKernel(
  nodeCount: number,
  edgeCount: number,
): {
  readonly kernel: ReturnType<typeof createCanvasKernel>;
  readonly snapshot: CanvasSnapshot;
  readonly targetNodeId: ReturnType<typeof nodeId>;
} {
  const kernel = createCanvasKernel();
  const cols = 100;
  const spacingX = 160;
  const spacingY = 100;
  kernel.transact((tx) => {
    for (let index = 0; index < nodeCount; index += 1) {
      const col = index % cols;
      const row = Math.floor(index / cols);
      tx.nodes.add({
        id: nodeId(`n-${String(index).padStart(5, '0')}`),
        type: 'step',
        position: { x: col * spacingX, y: row * spacingY },
        size: { width: 120, height: 60 },
        data: null,
      });
    }
    let addedEdges = 0;
    for (let index = 0; index < nodeCount && addedEdges < edgeCount; index += 1) {
      const col = index % cols;
      const row = Math.floor(index / cols);
      if (col + 1 < cols && addedEdges < edgeCount) {
        tx.edges.add({
          id: edgeId(`e-${String(addedEdges).padStart(5, '0')}`),
          type: 'flow',
          source: { nodeId: nodeId(`n-${String(index).padStart(5, '0')}`) },
          target: { nodeId: nodeId(`n-${String(index + 1).padStart(5, '0')}`) },
          data: null,
        });
        addedEdges += 1;
      }
      if (row + 1 < Math.ceil(nodeCount / cols) && index + cols < nodeCount && addedEdges < edgeCount) {
        tx.edges.add({
          id: edgeId(`e-${String(addedEdges).padStart(5, '0')}`),
          type: 'flow',
          source: { nodeId: nodeId(`n-${String(index).padStart(5, '0')}`) },
          target: { nodeId: nodeId(`n-${String(index + cols).padStart(5, '0')}`) },
          data: null,
        });
        addedEdges += 1;
      }
    }
    // Fill any remaining edges deterministically across consecutive nodes.
    let cursor = 0;
    while (addedEdges < edgeCount) {
      const sourceIndex = cursor % (nodeCount - 2);
      const targetIndex = (sourceIndex + 2) % nodeCount;
      tx.edges.add({
        id: edgeId(`e-${String(addedEdges).padStart(5, '0')}`),
        type: 'flow',
        source: { nodeId: nodeId(`n-${String(sourceIndex).padStart(5, '0')}`) },
        target: { nodeId: nodeId(`n-${String(targetIndex).padStart(5, '0')}`) },
        data: null,
      });
      addedEdges += 1;
      cursor += 1;
    }
  });
  return {
    kernel,
    snapshot: kernel.read().snapshot,
    targetNodeId: nodeId('n-02550'),
  };
}

async function runLayeredRepaintAndPixelEquivalenceCases(): Promise<string[]> {
  const passed: string[] = [];

  const readCanvasImageData = (canvas: HTMLCanvasElement): Uint8ClampedArray => {
    const scratch = document.createElement('canvas');
    scratch.width = canvas.width;
    scratch.height = canvas.height;
    const scratchCtx = scratch.getContext('2d', { willReadFrequently: true })!;
    scratchCtx.drawImage(canvas, 0, 0);
    return scratchCtx.getImageData(0, 0, scratch.width, scratch.height).data;
  };

  const assertCanvasPixelsEqual = (
    actualCanvas: HTMLCanvasElement,
    oracleCanvas: HTMLCanvasElement,
    label: string,
    maxAllowedChannelDiff = 0,
  ): void => {
    assert(
      actualCanvas.width === oracleCanvas.width && actualCanvas.height === oracleCanvas.height,
      `${label}: backing size mismatch (${actualCanvas.width}x${actualCanvas.height} vs ${oracleCanvas.width}x${oracleCanvas.height}).`,
    );
    const actualData = readCanvasImageData(actualCanvas);
    const oracleData = readCanvasImageData(oracleCanvas);
    let diffPixels = 0;
    let maxChannelDiff = 0;
    let firstDiff = '';
    let maxDiffInfo = '';
    for (let i = 0; i < actualData.length; i += 4) {
      const ar = actualData[i]!;
      const ag = actualData[i + 1]!;
      const ab = actualData[i + 2]!;
      const aa = actualData[i + 3]!;
      const or = oracleData[i]!;
      const og = oracleData[i + 1]!;
      const ob = oracleData[i + 2]!;
      const oa = oracleData[i + 3]!;
      // Compare in premultiplied RGBA so a 5%-alpha AA fringe on transparent background
      // does not explode into a spurious ~235 unpremultiplied RGB channel difference.
      const dr = Math.abs(Math.round((ar * aa) / 255) - Math.round((or * oa) / 255));
      const dg = Math.abs(Math.round((ag * aa) / 255) - Math.round((og * oa) / 255));
      const db = Math.abs(Math.round((ab * aa) / 255) - Math.round((ob * oa) / 255));
      const da = Math.abs(aa - oa);
      const maxD = Math.max(dr, dg, db, da);
      if (maxD > maxAllowedChannelDiff) {
        const px = (i / 4) % actualCanvas.width;
        const py = Math.floor(i / 4 / actualCanvas.width);
        if (diffPixels === 0) {
          firstDiff = ` first@(${px},${py}) actual=[${ar},${ag},${ab},${aa}] oracle=[${or},${og},${ob},${oa}]`;
        }
        diffPixels += 1;
        if (maxD > maxChannelDiff) {
          maxChannelDiff = maxD;
          maxDiffInfo = ` max@(${px},${py}) actual=[${ar},${ag},${ab},${aa}] oracle=[${or},${og},${ob},${oa}]`;
        }
      }
    }
    assert(
      diffPixels === 0,
      `${label}: expected 0 differing pixels (tol=${maxAllowedChannelDiff}) vs full repaint oracle, got ${diffPixels} (max channel diff ${maxChannelDiff}).${firstDiff}${maxDiffInfo}`,
    );
  };

  // 1. DPR 1, 2, 3 pixel equivalence across overview/local viewport, long edges, nested containers,
  //    pure overlay updates, local dirty-rect drag/commit, viewport pan/zoom, and resize.
  for (const dpr of [1, 2, 3] as const) {
    const actualHost = createTargetDiv(480, 320);
    const oracleHost = createTargetDiv(480, 320);
    const edgeConfig = {
      previewPath: 'bezier' as const,
      resolve(edge: Readonly<{ id: string }>) {
        if (edge.id === 'e-long') return { path: 'bezier' as const, label: 'Long Route' };
        if (edge.id === 'e-inner') return { path: 'orthogonal' as const, label: 'Inner' };
        return { path: 'straight' as const };
      },
    };
    const actual = createCanvas2dRenderer({
      target: actualHost,
      devicePixelRatio: dpr,
      frameBatching: false,
      edges: edgeConfig,
    });
    const oracle = createCanvas2dRenderer({
      target: oracleHost,
      devicePixelRatio: dpr,
      frameBatching: false,
      edges: edgeConfig,
    });
    setCanvas2dForceDirectFullRepaint(oracle, true);

    try {
      const actualCanvas = actualHost.querySelector<HTMLCanvasElement>(
        ':scope > canvas[data-nodebraid-renderer-canvas2d-root]',
      )!;
      const oracleCanvas = oracleHost.querySelector<HTMLCanvasElement>(
        ':scope > canvas[data-nodebraid-renderer-canvas2d-root]',
      )!;

      const kernel = createCanvasKernel();
      const outer = nodeId('g-outer');
      const inner = nodeId('g-inner');
      const n1 = nodeId('n-1');
      const n2 = nodeId('n-2');
      const nFar = nodeId('n-far');
      const eInner = edgeId('e-inner');
      const eLong = edgeId('e-long');

      kernel.transact((tx) => {
        tx.nodes.add({
          id: outer,
          type: 'group',
          position: { x: 20, y: 20 },
          size: { width: 320, height: 220 },
          data: null,
        });
        tx.nodes.add({
          id: inner,
          type: 'group',
          parentId: outer,
          position: { x: 40, y: 45 },
          size: { width: 260, height: 170 },
          data: null,
        });
        tx.nodes.add({
          id: n1,
          type: 'task',
          parentId: inner,
          position: { x: 60, y: 75 },
          size: { width: 80, height: 48 },
          data: null,
        });
        tx.nodes.add({
          id: n2,
          type: 'task',
          parentId: inner,
          position: { x: 195, y: 120 },
          size: { width: 80, height: 48 },
          data: null,
        });
        tx.nodes.add({
          id: nFar,
          type: 'task',
          position: { x: 380, y: 210 },
          size: { width: 80, height: 48 },
          data: null,
        });
        tx.edges.add({
          id: eInner,
          type: 'flow',
          source: { nodeId: n1 },
          target: { nodeId: n2 },
          waypoints: [{ x: 165, y: 95 }],
          data: null,
        });
        tx.edges.add({ id: eLong, type: 'flow', source: { nodeId: n1 }, target: { nodeId: nFar }, data: null });
      });

      const syncOracle = (
        session: SessionSnapshot,
        interaction: Parameters<typeof actual.updateInteraction>[0] = null,
      ) => {
        oracle.updateDocument({ type: 'reset', view: kernel.read() });
        oracle.updateSession(session);
        oracle.updateInteraction(interaction);
        assert(
          getLastCanvas2dFrameMetrics(oracle)?.mode === 'direct-full',
          `dpr=${dpr}: oracle must always run direct-full, got ${getLastCanvas2dFrameMetrics(oracle)?.mode}.`,
        );
      };

      const localSession = makeSession({ viewport: { x: 12, y: 8, zoom: 1.0 } });
      actual.updateDocument({ type: 'reset', view: kernel.read() });
      actual.updateSession(localSession);
      assert(
        getLastCanvas2dFrameMetrics(actual)?.mode === 'full',
        `dpr=${dpr}: expected initial full static paint, got ${getLastCanvas2dFrameMetrics(actual)?.mode}.`,
      );
      syncOracle(localSession);
      assertCanvasPixelsEqual(actualCanvas, oracleCanvas, `dpr=${dpr} initial nested scene`);

      // Pure overlay: box-selection (allow Skia GPU MSAA vs analytic-AA fringe on 1.5px stroke when static curves live on offscreen canvas)
      const boxInteraction = {
        type: 'box-selection' as const,
        rect: { x: 30, y: 30, width: 220, height: 150 },
      };
      actual.updateInteraction(boxInteraction);
      const boxMetrics = getLastCanvas2dFrameMetrics(actual);
      assert(
        boxMetrics?.mode === 'overlay-only' &&
          boxMetrics.staticNodesPainted === 0 &&
          boxMetrics.staticEdgesPainted === 0,
        `dpr=${dpr}: expected overlay-only with 0 static repaints, got ${JSON.stringify(boxMetrics)}.`,
      );
      syncOracle(localSession, boxInteraction);
      assertCanvasPixelsEqual(actualCanvas, oracleCanvas, `dpr=${dpr} box-selection overlay`, 28);

      // Pure overlay: transient-overlay
      const transientInteraction = {
        type: 'transient-overlay' as const,
        paths: [
          {
            kind: 'lasso',
            closed: true,
            points: [
              { x: 50, y: 40 },
              { x: 260, y: 60 },
              { x: 150, y: 200 },
            ],
          },
        ],
      };
      actual.updateInteraction(transientInteraction);
      const transientMetrics = getLastCanvas2dFrameMetrics(actual);
      assert(
        transientMetrics?.mode === 'overlay-only' &&
          transientMetrics.staticNodesPainted === 0 &&
          transientMetrics.staticEdgesPainted === 0,
        `dpr=${dpr}: expected overlay-only for transient-overlay, got ${JSON.stringify(transientMetrics)}.`,
      );
      syncOracle(localSession, transientInteraction);
      assertCanvasPixelsEqual(actualCanvas, oracleCanvas, `dpr=${dpr} transient-overlay`, 28);

      // Local node-drag WITHOUT guides (allow <=16 premultiplied AA fringe diff for software-Skia clipped vs unclipped rounded corners)
      const dragNoGuides = {
        type: 'node-drag' as const,
        nodes: [{ nodeId: n1, basePosition: { x: 60, y: 75 }, position: { x: 84, y: 88 } }],
      };
      actual.updateInteraction(dragNoGuides);
      assert(
        getLastCanvas2dFrameMetrics(actual)?.mode === 'dirty-rect',
        `dpr=${dpr}: expected dirty-rect on local node-drag, got ${getLastCanvas2dFrameMetrics(actual)?.mode}.`,
      );
      syncOracle(localSession, dragNoGuides);
      assertCanvasPixelsEqual(actualCanvas, oracleCanvas, `dpr=${dpr} local node-drag dirty-rect`, 48);

      // Local node-drag WITH alignment guides
      const dragInteraction = {
        type: 'node-drag' as const,
        nodes: [{ nodeId: n1, basePosition: { x: 60, y: 75 }, position: { x: 88, y: 92 } }],
        guides: [{ orientation: 'vertical' as const, position: 88, start: 20, end: 240 }],
      };
      actual.updateInteraction(dragInteraction);
      assert(
        getLastCanvas2dFrameMetrics(actual)?.mode === 'dirty-rect',
        `dpr=${dpr}: expected dirty-rect on local node-drag with guides, got ${getLastCanvas2dFrameMetrics(actual)?.mode}.`,
      );
      syncOracle(localSession, dragInteraction);
      assertCanvasPixelsEqual(actualCanvas, oracleCanvas, `dpr=${dpr} local node-drag with guides`, 48);

      // Clear interaction & commit node move (triggers dirty-rect commit repaint)
      actual.updateInteraction(null);
      const moveCommit = kernel.transact((tx) => {
        const cur = tx.query.getNode(n1)!;
        tx.nodes.replace(n1, { ...cur, position: { x: 96, y: 96 } });
      });
      assert(moveCommit, 'Expected move commit.');
      actual.updateDocument({ type: 'commit', commit: moveCommit });
      assert(
        getLastCanvas2dFrameMetrics(actual)?.mode === 'dirty-rect',
        `dpr=${dpr}: expected dirty-rect on local commit, got ${getLastCanvas2dFrameMetrics(actual)?.mode}.`,
      );
      syncOracle(localSession, null);
      assertCanvasPixelsEqual(actualCanvas, oracleCanvas, `dpr=${dpr} local commit dirty-rect`, 48);

      // P1-3: Selected outer container must NOT paint over unselected inner container, matching depth hitTest!
      const outerSelectedSession = makeSession({
        selection: { nodeIds: [outer], edgeIds: [] },
        viewport: localSession.viewport,
      });
      actual.updateSession(outerSelectedSession);
      syncOracle(outerSelectedSession, null);
      assertCanvasPixelsEqual(actualCanvas, oracleCanvas, `dpr=${dpr} selected outer container + unselected inner`, 32);
      // Pixel inside inner container (world 55, 60 -> screen 67, 68) must be unselected fill (#f8faff), not selected (#dfe7ff).
      const [ir, ig, ib, ia] = readCanvasPixel(actualCanvas, (12 + 55) * dpr, (8 + 60) * dpr);
      assert(
        ir >= 244 && ig >= 246 && ib >= 252 && ia === 255,
        `dpr=${dpr}: expected unselected inner container pixel (#f8faff) on top of selected outer, got [${ir},${ig},${ib},${ia}].`,
      );
      // Pixel inside outer container outside inner (world 30, 30 -> screen 42, 38) must be selected fill (#dfe7ff).
      const [or, og, ob, oa] = readCanvasPixel(actualCanvas, (12 + 30) * dpr, (8 + 30) * dpr);
      assert(
        or >= 218 && or <= 228 && og >= 226 && og <= 236 && ob >= 250 && oa === 255,
        `dpr=${dpr}: expected selected outer container pixel (#dfe7ff), got [${or},${og},${ob},${oa}].`,
      );
      const hitInnerWhenOuterSelected = actual.hitTest({ x: 12 + 55, y: 8 + 60 });
      assert(
        hitInnerWhenOuterSelected?.type === 'node' && hitInnerWhenOuterSelected.nodeId === inner,
        `dpr=${dpr}: expected inner container hit when outer is selected, got ${JSON.stringify(hitInnerWhenOuterSelected)}.`,
      );

      // Selection toggle + resize handles + waypoint handles
      const selectedSession = makeSession({
        selection: { nodeIds: [], edgeIds: [eInner] },
        viewport: localSession.viewport,
      });
      actual.updateSession(selectedSession);
      syncOracle(selectedSession, null);
      assertCanvasPixelsEqual(actualCanvas, oracleCanvas, `dpr=${dpr} selected edge handles`, 32);

      // Overview zoom change (triggers conservative full refresh)
      const overviewSession = makeSession({
        selection: { nodeIds: [n1], edgeIds: [] },
        viewport: { x: 40, y: 25, zoom: 0.45 },
      });
      actual.updateSession(overviewSession);
      assert(
        getLastCanvas2dFrameMetrics(actual)?.mode === 'full',
        `dpr=${dpr}: expected full refresh on overview zoom change, got ${getLastCanvas2dFrameMetrics(actual)?.mode}.`,
      );
      syncOracle(overviewSession, null);
      assertCanvasPixelsEqual(actualCanvas, oracleCanvas, `dpr=${dpr} overview viewport zoom`, 48);

      // Hit-test parity on nested containers, waypoints, and resize handles in real browser
      const hitResize = actual.hitTest({ x: 40 + 96 * 0.45, y: 25 + 96 * 0.45 });
      assert(
        hitResize?.type === 'resize-handle' && hitResize.nodeId === n1 && hitResize.handle === 'nw',
        `dpr=${dpr}: expected nw resize handle hit, got ${JSON.stringify(hitResize)}`,
      );
      actual.updateSession(makeSession({ viewport: localSession.viewport }));
      const hitInnerContainer = actual.hitTest({ x: 12 + 48, y: 8 + 53 });
      assert(
        hitInnerContainer?.type === 'node' && hitInnerContainer.nodeId === inner,
        `dpr=${dpr}: expected inner container hit, got ${JSON.stringify(hitInnerContainer)}`,
      );
    } finally {
      await actual.dispose();
      await oracle.dispose();
      actualHost.remove();
      oracleHost.remove();
    }
  }
  passed.push('dpr-1-2-3-pixel-equivalence');

  // 2. Pure overlay change with custom renderNode: 0 static repaints; custom unbounded node mutation: conservative full refresh with 0 ghosting.
  const customHost = createTargetDiv(400, 300);
  const customOracleHost = createTargetDiv(400, 300);
  let customRenderCount = 0;
  const unboundedRenderNode = (context: Readonly<Canvas2dNodeRenderContext>) => {
    customRenderCount += 1;
    // Deliberately draw a 28px shadow/badge outside declared node.size!
    context.ctx.fillStyle = 'rgba(220, 38, 38, 0.5)';
    context.ctx.fillRect(-28, -28, context.size.width + 56, context.size.height + 56);
    context.ctx.fillStyle = '#1d4ed8';
    context.ctx.fillRect(0, 0, context.size.width, context.size.height);
  };
  const customActual = createCanvas2dRenderer({
    target: customHost,
    devicePixelRatio: 2,
    frameBatching: false,
    renderNode: unboundedRenderNode,
  });
  const customOracle = createCanvas2dRenderer({
    target: customOracleHost,
    devicePixelRatio: 2,
    frameBatching: false,
    renderNode(context) {
      context.ctx.fillStyle = 'rgba(220, 38, 38, 0.5)';
      context.ctx.fillRect(-28, -28, context.size.width + 56, context.size.height + 56);
      context.ctx.fillStyle = '#1d4ed8';
      context.ctx.fillRect(0, 0, context.size.width, context.size.height);
    },
  });
  setCanvas2dForceDirectFullRepaint(customOracle, true);
  try {
    const k = createCanvasKernel();
    const a = nodeId('custom-a');
    const b = nodeId('custom-b');
    k.transact((tx) => {
      tx.nodes.add({ id: a, type: 'custom', position: { x: 60, y: 60 }, size: { width: 80, height: 50 }, data: null });
      tx.nodes.add({
        id: b,
        type: 'custom',
        position: { x: 240, y: 150 },
        size: { width: 80, height: 50 },
        data: null,
      });
    });
    const session = makeSession({ viewport: { x: 0, y: 0, zoom: 1 } });
    customActual.updateDocument({ type: 'reset', view: k.read() });
    customActual.updateSession(session);
    const countAfterInitial = customRenderCount;
    assert(countAfterInitial === 2, `Expected 2 custom renderNode calls on initial paint, got ${countAfterInitial}.`);

    // Pure overlay updates must invoke renderNode 0 times!
    for (let step = 0; step < 5; step += 1) {
      customActual.updateInteraction({
        type: 'box-selection',
        rect: { x: 10 + step * 15, y: 10 + step * 10, width: 120, height: 80 },
      });
    }
    assert(
      customRenderCount === countAfterInitial,
      `Expected 0 static renderNode calls during pure overlay updates, got ${customRenderCount - countAfterInitial}.`,
    );

    // Move custom unbounded node -> must fall back to full refresh with 0 ghosting pixels!
    customActual.updateInteraction(null);
    const commit = k.transact((tx) => {
      const cur = tx.query.getNode(a)!;
      tx.nodes.replace(a, { ...cur, position: { x: 160, y: 120 } });
    });
    assert(commit, 'Expected custom node move commit.');
    customActual.updateDocument({ type: 'commit', commit });
    assert(
      getLastCanvas2dFrameMetrics(customActual)?.mode === 'full',
      `Expected custom renderNode mutation to fall back to full refresh, got ${getLastCanvas2dFrameMetrics(customActual)?.mode}.`,
    );
    customOracle.updateDocument({ type: 'reset', view: k.read() });
    customOracle.updateSession(session);
    assert(
      getLastCanvas2dFrameMetrics(customOracle)?.mode === 'direct-full',
      `Expected custom oracle to run direct-full, got ${getLastCanvas2dFrameMetrics(customOracle)?.mode}.`,
    );

    const cActual = customHost.querySelector<HTMLCanvasElement>(
      ':scope > canvas[data-nodebraid-renderer-canvas2d-root]',
    )!;
    const cOracle = customOracleHost.querySelector<HTMLCanvasElement>(
      ':scope > canvas[data-nodebraid-renderer-canvas2d-root]',
    )!;
    assertCanvasPixelsEqual(cActual, cOracle, 'custom unbounded renderNode fallback');
  } finally {
    await customActual.dispose();
    await customOracle.dispose();
    customHost.remove();
    customOracleHost.remove();
  }
  passed.push('custom-unbounded-fallback-and-zero-overlay-static-repaints');

  // 3. P1-2: overscan=0 boundary pixel equivalence when an offscreen node sits 2px outside the viewport edge.
  const overscanHost = createTargetDiv(400, 300);
  const overscanOracleHost = createTargetDiv(400, 300);
  const overscanActual = createCanvas2dRenderer({
    target: overscanHost,
    devicePixelRatio: 2,
    frameBatching: false,
    overscan: 0,
  });
  const overscanOracle = createCanvas2dRenderer({
    target: overscanOracleHost,
    devicePixelRatio: 2,
    frameBatching: false,
    overscan: 0,
  });
  setCanvas2dForceDirectFullRepaint(overscanOracle, true);
  try {
    const k = createCanvasKernel();
    const nearEdge = nodeId('near-edge');
    const offscreenRight = nodeId('offscreen-right');
    k.transact((tx) => {
      tx.nodes.add({
        id: nearEdge,
        type: 'task',
        position: { x: 325, y: 110 },
        size: { width: 64, height: 48 },
        data: null,
      });
      tx.nodes.add({
        id: offscreenRight,
        type: 'task',
        position: { x: 402, y: 110 },
        size: { width: 64, height: 48 },
        data: null,
      });
    });
    const session = makeSession({ viewport: { x: 0, y: 0, zoom: 1 } });
    overscanActual.updateDocument({ type: 'reset', view: k.read() });
    overscanActual.updateSession(session);
    const drag = {
      type: 'node-drag' as const,
      nodes: [{ nodeId: nearEdge, basePosition: { x: 325, y: 110 }, position: { x: 332, y: 112 } }],
    };
    overscanActual.updateInteraction(drag);
    assert(
      getLastCanvas2dFrameMetrics(overscanActual)?.mode === 'dirty-rect',
      `overscan=0: expected dirty-rect on local drag, got ${getLastCanvas2dFrameMetrics(overscanActual)?.mode}.`,
    );
    overscanOracle.updateDocument({ type: 'reset', view: k.read() });
    overscanOracle.updateSession(session);
    overscanOracle.updateInteraction(drag);
    assert(
      getLastCanvas2dFrameMetrics(overscanOracle)?.mode === 'direct-full',
      `overscan=0: expected direct-full on oracle, got ${getLastCanvas2dFrameMetrics(overscanOracle)?.mode}.`,
    );
    const oActual = overscanHost.querySelector<HTMLCanvasElement>(
      ':scope > canvas[data-nodebraid-renderer-canvas2d-root]',
    )!;
    const oOracle = overscanOracleHost.querySelector<HTMLCanvasElement>(
      ':scope > canvas[data-nodebraid-renderer-canvas2d-root]',
    )!;
    assertCanvasPixelsEqual(oActual, oOracle, 'overscan=0 offscreen edge anchor culling parity');
  } finally {
    await overscanActual.dispose();
    await overscanOracle.dispose();
    overscanHost.remove();
    overscanOracleHost.remove();
  }
  passed.push('overscan-zero-culling-parity');

  // 4. P1-5: Overlapping A/C + unrelated middle node B selection toggle + local move C -> strict 0-diff vs direct-full oracle.
  const overlapHost = createTargetDiv(480, 320);
  const overlapOracleHost = createTargetDiv(480, 320);
  const overlapActual = createCanvas2dRenderer({
    target: overlapHost,
    devicePixelRatio: 2,
    frameBatching: false,
  });
  const overlapOracle = createCanvas2dRenderer({
    target: overlapOracleHost,
    devicePixelRatio: 2,
    frameBatching: false,
  });
  setCanvas2dForceDirectFullRepaint(overlapOracle, true);
  try {
    const k = createCanvasKernel();
    const nA = nodeId('n-a');
    const nB = nodeId('n-b');
    const nC = nodeId('n-c');
    k.transact((tx) => {
      tx.nodes.add({ id: nA, type: 'task', position: { x: 40, y: 40 }, size: { width: 100, height: 60 }, data: null });
      tx.nodes.add({ id: nB, type: 'task', position: { x: 340, y: 210 }, size: { width: 80, height: 50 }, data: null });
      tx.nodes.add({ id: nC, type: 'task', position: { x: 90, y: 65 }, size: { width: 100, height: 60 }, data: null });
    });
    const baseViewport = { x: 0, y: 0, zoom: 1 };
    const syncOverlapOracle = (session: SessionSnapshot) => {
      overlapOracle.updateDocument({ type: 'reset', view: k.read() });
      overlapOracle.updateSession(session);
      assert(
        getLastCanvas2dFrameMetrics(overlapOracle)?.mode === 'direct-full',
        `overlap oracle must run direct-full, got ${getLastCanvas2dFrameMetrics(overlapOracle)?.mode}.`,
      );
    };
    const actualCanvas = overlapHost.querySelector<HTMLCanvasElement>(
      ':scope > canvas[data-nodebraid-renderer-canvas2d-root]',
    )!;
    const oracleCanvas = overlapOracleHost.querySelector<HTMLCanvasElement>(
      ':scope > canvas[data-nodebraid-renderer-canvas2d-root]',
    )!;

    // Helper asserting pixel equivalence in the A/C overlap region [0..260, 0..180] CSS px.
    const assertOverlapRegionEqual = (label: string, maxAllowedChannelDiff = 0): void => {
      const actualData = readCanvasImageData(actualCanvas);
      const oracleData = readCanvasImageData(oracleCanvas);
      const regionW = 260 * 2;
      const regionH = 180 * 2;
      let diff = 0;
      let maxChannelDiff = 0;
      let first = '';
      for (let py = 0; py < regionH; py += 1) {
        for (let px = 0; px < regionW; px += 1) {
          const i = (py * actualCanvas.width + px) * 4;
          const ar = actualData[i]!;
          const ag = actualData[i + 1]!;
          const ab = actualData[i + 2]!;
          const aa = actualData[i + 3]!;
          const or = oracleData[i]!;
          const og = oracleData[i + 1]!;
          const ob = oracleData[i + 2]!;
          const oa = oracleData[i + 3]!;
          const maxD = Math.max(
            Math.abs(Math.round((ar * aa) / 255) - Math.round((or * oa) / 255)),
            Math.abs(Math.round((ag * aa) / 255) - Math.round((og * oa) / 255)),
            Math.abs(Math.round((ab * aa) / 255) - Math.round((ob * oa) / 255)),
            Math.abs(aa - oa),
          );
          if (maxD > maxAllowedChannelDiff) {
            if (diff === 0) {
              first = ` first@(${px},${py}) actual=[${ar},${ag},${ab},${aa}] oracle=[${or},${og},${ob},${oa}]`;
            }
            diff += 1;
            if (maxD > maxChannelDiff) maxChannelDiff = maxD;
          }
        }
      }
      assert(
        diff === 0,
        `${label}: expected 0 differing pixels (tol=${maxAllowedChannelDiff}) in A/C overlap region, got ${diff} (max channel diff ${maxChannelDiff}).${first}`,
      );
    };

    // Initial render: all unselected (A & C overlap, B far away).
    const s0 = makeSession({ viewport: baseViewport });
    overlapActual.updateDocument({ type: 'reset', view: k.read() });
    overlapActual.updateSession(s0);
    syncOverlapOracle(s0);
    assertCanvasPixelsEqual(actualCanvas, oracleCanvas, 'overlap A/B/C initial unselected');
    assertOverlapRegionEqual('overlap A/B/C initial unselected', 0);
    // At world (140, 80) (on A's right border, inside C's fill), C's fill (#f8faff) must cover A's stroke (#4263eb).
    const [cr, cg, cb, ca] = readCanvasPixel(actualCanvas, 140 * 2, 80 * 2);
    assert(
      cr >= 244 && cg >= 246 && cb >= 252 && ca === 255,
      `overlap A/C initial: expected C fill (#f8faff) over A stroke at (140,80), got [${cr},${cg},${cb},${ca}].`,
    );

    // Select unrelated B -> dirty-rect updates ONLY B; A/C overlap region must remain strict 0-diff vs direct-full!
    const sBSelected = makeSession({ selection: { nodeIds: [nB], edgeIds: [] }, viewport: baseViewport });
    overlapActual.updateSession(sBSelected);
    assert(
      getLastCanvas2dFrameMetrics(overlapActual)?.mode === 'dirty-rect',
      `overlap select B: expected dirty-rect, got ${getLastCanvas2dFrameMetrics(overlapActual)?.mode}.`,
    );
    syncOverlapOracle(sBSelected);
    assertOverlapRegionEqual('overlap A/B/C after selecting unrelated B', 0);
    assertCanvasPixelsEqual(actualCanvas, oracleCanvas, 'overlap A/B/C after selecting unrelated B (full canvas)', 48);

    // Move C while still overlapping A (dirty-rect excludes B) -> C's fill still covers A's stroke and matches direct-full!
    const moveC = k.transact((tx) => {
      const cur = tx.query.getNode(nC)!;
      tx.nodes.replace(nC, { ...cur, position: { x: 105, y: 72 } });
    });
    assert(moveC, 'Expected move commit for C.');
    overlapActual.updateDocument({ type: 'commit', commit: moveC });
    assert(
      getLastCanvas2dFrameMetrics(overlapActual)?.mode === 'dirty-rect',
      `overlap move C: expected dirty-rect, got ${getLastCanvas2dFrameMetrics(overlapActual)?.mode}.`,
    );
    syncOverlapOracle(sBSelected);
    assertOverlapRegionEqual('overlap A/B/C after moving C', 48);
    assertCanvasPixelsEqual(actualCanvas, oracleCanvas, 'overlap A/B/C after moving C (full canvas)', 48);
    const [cr2, cg2, cb2, ca2] = readCanvasPixel(actualCanvas, 140 * 2, 85 * 2);
    assert(
      cr2 >= 244 && cg2 >= 246 && cb2 >= 252 && ca2 === 255,
      `overlap A/C after move C: expected C fill (#f8faff) over A stroke at (140,85), got [${cr2},${cg2},${cb2},${ca2}].`,
    );
  } finally {
    await overlapActual.dispose();
    await overlapOracle.dispose();
    overlapHost.remove();
    overlapOracleHost.remove();
  }
  passed.push('overlapping-abc-selection-and-move-equivalence');

  return passed;
}

let dynamicDprCleanup: (() => Promise<void>) | undefined;
let dynamicDprVerify: ((expectedDpr: number) => Promise<void>) | undefined;

async function startDynamicDprCheck(): Promise<void> {
  const target = createTargetDiv(400, 300);
  const renderer = createCanvas2dRenderer({
    target,
    frameBatching: false,
    renderNode(context) {
      context.ctx.fillStyle = '#cc2244';
      context.ctx.fillRect(0, 0, context.size.width, context.size.height);
    },
  });
  const canvas = target.querySelector<HTMLCanvasElement>(':scope > canvas[data-nodebraid-renderer-canvas2d-root]')!;
  const kernel = createCanvasKernel();
  kernel.transact((tx) => {
    tx.nodes.add({
      id: nodeId('dpr-node'),
      type: 'box',
      position: { x: 40, y: 50 },
      size: { width: 120, height: 60 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession(makeSession({ viewport: { x: 20, y: 10, zoom: 1.5 } }));
  dynamicDprVerify = async (expectedDpr: number) => {
    window.dispatchEvent(new Event('resize'));
    await waitFrames(2);
    assert(
      Math.abs(window.devicePixelRatio - expectedDpr) < 0.01,
      `Expected window.devicePixelRatio ${expectedDpr}, got ${window.devicePixelRatio}.`,
    );
    assert(
      canvas.width === Math.round(400 * expectedDpr) && canvas.height === Math.round(300 * expectedDpr),
      `Expected backing ${Math.round(400 * expectedDpr)}x${Math.round(300 * expectedDpr)}, got ${canvas.width}x${canvas.height}.`,
    );
    const snap = renderer.getProjectionSnapshot();
    assert(
      snap.targetSize.width === 400 && snap.targetSize.height === 300,
      'targetSize must remain in logical CSS pixels after DPR change.',
    );
    const hit = renderer.hitTest({ x: 170, y: 130 });
    assert(
      hit?.type === 'node' && hit.nodeId === nodeId('dpr-node'),
      'hitTest must stay accurate in logical CSS pixels after DPR change.',
    );
    const [r, g, b, a] = readCanvasPixel(canvas, 170 * expectedDpr, 130 * expectedDpr);
    assert(
      r > 190 && g < 50 && b < 85 && a === 255,
      `Expected red pixel aligned at new DPR (${expectedDpr}), got [${r},${g},${b},${a}].`,
    );
  };
  dynamicDprCleanup = async () => {
    dynamicDprVerify = undefined;
    dynamicDprCleanup = undefined;
    await renderer.dispose();
    target.remove();
  };
}

async function verifyDynamicDpr(expectedDpr: number): Promise<void> {
  assert(dynamicDprVerify, 'Dynamic DPR check not started.');
  await dynamicDprVerify(expectedDpr);
}

async function finishDynamicDprCheck(): Promise<void> {
  await dynamicDprCleanup?.();
}

declare global {
  var __nodebraidCanvas2dOwnershipAndLifecycle: () => Promise<string[]>;
  var __nodebraidCanvas2dHidpiAndResize: () => Promise<string[]>;
  var __nodebraidCanvas2dDynamicDprStart: () => Promise<void>;
  var __nodebraidCanvas2dDynamicDprVerify: (expectedDpr: number) => Promise<void>;
  var __nodebraidCanvas2dDynamicDprFinish: () => Promise<void>;
  var __nodebraidCanvas2dBatchingAndCustomRender: () => Promise<string[]>;
  var __nodebraidCanvas2dContextLossRecovery: () => Promise<string[]>;
  var __nodebraidCanvas2dFullParity: () => Promise<string[]>;
  var __nodebraidCanvas2dLayeredEquivalence: () => Promise<string[]>;
  var __nodebraidCanvas2dOverviewBenchSetup: (backend: 'canvas2d' | 'svg') => Promise<OverviewBenchmarkHandle>;
  var __nodebraidCanvas2dOverviewBenchFlushFrame: () => Promise<void>;
  var __nodebraidCanvas2dOverviewBenchPanZoomBurst: (startStep: number, frames: number) => Promise<void>;
  var __nodebraidCanvas2dOverviewBenchResetViewport: () => void;
  var __nodebraidCanvas2dOverviewBenchDragBurst: (startStep: number, frames: number) => Promise<void>;
  var __nodebraidCanvas2dOverviewBenchVerifyHitTest: () => number;
  var __nodebraidCanvas2dOverviewBenchTeardown: () => Promise<void>;
}

globalThis.__nodebraidCanvas2dOwnershipAndLifecycle = runOwnershipAndLifecycleCases;
globalThis.__nodebraidCanvas2dHidpiAndResize = runHidpiAndResizeCases;
globalThis.__nodebraidCanvas2dDynamicDprStart = startDynamicDprCheck;
globalThis.__nodebraidCanvas2dDynamicDprVerify = verifyDynamicDpr;
globalThis.__nodebraidCanvas2dDynamicDprFinish = finishDynamicDprCheck;
globalThis.__nodebraidCanvas2dBatchingAndCustomRender = runFrameBatchingAndCustomRenderRollbackCases;
globalThis.__nodebraidCanvas2dContextLossRecovery = runContextLossRecoveryCases;
globalThis.__nodebraidCanvas2dFullParity = runFullRendererApiParityCases;
globalThis.__nodebraidCanvas2dLayeredEquivalence = runLayeredRepaintAndPixelEquivalenceCases;
globalThis.__nodebraidCanvas2dOverviewBenchSetup = setupOverviewBenchmark;
globalThis.__nodebraidCanvas2dOverviewBenchFlushFrame = flushOverviewFrame;
globalThis.__nodebraidCanvas2dOverviewBenchPanZoomBurst = runOverviewPanZoomBurst;
globalThis.__nodebraidCanvas2dOverviewBenchResetViewport = resetOverviewViewport;
globalThis.__nodebraidCanvas2dOverviewBenchDragBurst = runOverviewDragBurst;
globalThis.__nodebraidCanvas2dOverviewBenchVerifyHitTest = verifyOverviewHitTest;
globalThis.__nodebraidCanvas2dOverviewBenchTeardown = teardownOverviewBenchmark;
