import { createCanvasKernel, edgeId, nodeId } from '@nodebraid/kernel';
import { interactionDiagnosticEvents, type KeyboardActivationTarget } from '@nodebraid/plugin-interaction';
import { kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPortContributionPlugin } from '@nodebraid/plugin-port';
import { sessionService, type SessionService } from '@nodebraid/plugin-session';
import { createBasicCanvasPlugin } from '@nodebraid/preset-basic';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { createSvgRenderer } from '../src';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

function createTarget(width = 640, height = 400): SVGSVGElement {
  const svg = document.createElementNS(SVG_NAMESPACE, 'svg');
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  svg.style.width = `${width}px`;
  svg.style.height = `${height}px`;
  svg.style.display = 'block';
  document.body.append(svg);
  return svg;
}

export async function runAccessibilityCases(): Promise<Record<string, unknown>> {
  const results: Record<string, unknown> = {};

  // 1. Default root attributes, custom overrides, and clean restoration on dispose().
  {
    const defaultSvg = createTarget();
    const defaultRenderer = createSvgRenderer({ target: defaultSvg });
    const defaultAttrs = {
      tabindex: defaultSvg.getAttribute('tabindex'),
      role: defaultSvg.getAttribute('role'),
      ariaLabel: defaultSvg.getAttribute('aria-label'),
      hasLiveRegion: Boolean(defaultSvg.querySelector('[data-nodebraid-status-announcer]')),
    };
    await defaultRenderer.dispose();
    const restoredDefaultAttrs = {
      tabindex: defaultSvg.getAttribute('tabindex'),
      role: defaultSvg.getAttribute('role'),
      ariaLabel: defaultSvg.getAttribute('aria-label'),
    };
    defaultSvg.remove();

    const customSvg = createTarget();
    customSvg.setAttribute('tabindex', '3');
    customSvg.setAttribute('role', 'region');
    customSvg.setAttribute('aria-label', 'Caller label');
    const customRenderer = createSvgRenderer({
      target: customSvg,
      accessibility: {
        rootTabIndex: -1,
        canvasLabel: 'Workflow canvas',
        announceStatus: true,
      },
    });
    const customAttrs = {
      tabindex: customSvg.getAttribute('tabindex'),
      role: customSvg.getAttribute('role'),
      ariaLabel: customSvg.getAttribute('aria-label'),
      liveAttr: customSvg.querySelector('[data-nodebraid-status-announcer]')?.getAttribute('aria-live') ?? null,
    };
    await customRenderer.dispose();
    const restoredCustomAttrs = {
      tabindex: customSvg.getAttribute('tabindex'),
      role: customSvg.getAttribute('role'),
      ariaLabel: customSvg.getAttribute('aria-label'),
      hasLiveRegion: Boolean(customSvg.querySelector('[data-nodebraid-status-announcer]')),
    };
    customSvg.remove();

    results.rootAttributes = {
      defaultAttrs,
      restoredDefaultAttrs,
      customAttrs,
      restoredCustomAttrs,
    };
  }

  // 2. Entity ARIA attributes, instance-scoped IDs, aria-activedescendant, viewportCulling, commit label update, reset, and aria-live.
  {
    const svgA = createTarget(400, 300);
    const svgB = createTarget(400, 300);
    const kernel = createCanvasKernel();
    const n1 = nodeId('step-1');
    const n2 = nodeId('step-2');
    const e1 = edgeId('flow-1');
    kernel.transact((tx) => {
      tx.nodes.add({
        id: n1,
        type: 'step',
        position: { x: 40, y: 40 },
        size: { width: 120, height: 60 },
        data: { label: 'Start' },
      });
      tx.nodes.add({
        id: n2,
        type: 'step',
        position: { x: 900, y: 40 },
        size: { width: 120, height: 60 },
        data: { label: 'Far End' },
      });
      tx.edges.add({
        id: e1,
        type: 'flow',
        source: { nodeId: n1, portId: 'out' },
        target: { nodeId: n2, portId: 'in' },
        data: { label: 'Primary path' },
      });
    });

    const view = kernel.read();
    const ports = {
      documentRevision: view.snapshot.revision,
      generation: 1,
      nodes: [
        { nodeId: n1, ports: [{ id: 'out', role: 'source' as const, side: 'right' as const, label: 'Output' }] },
        { nodeId: n2, ports: [{ id: 'in', role: 'target' as const, side: 'left' as const }] },
      ],
    };

    const describeNode = (node: Readonly<{ id: string; data: unknown }>) =>
      (node.data as { label?: string } | null)?.label ?? `Node ${node.id}`;
    const describeEdge = (edge: Readonly<{ id: string; data: unknown }>) =>
      (edge.data as { label?: string } | null)?.label ?? `Edge ${edge.id}`;

    const rendererA = createSvgRenderer({
      target: svgA,
      viewportCulling: { enabled: true, overscan: 0 },
      accessibility: {
        describeNode,
        describeEdge,
        announceStatus: true,
      },
    });
    const rendererB = createSvgRenderer({
      target: svgB,
      accessibility: { describeNode, describeEdge },
    });

    try {
      rendererA.updateDocument({ type: 'reset', view, ports });
      rendererA.updateSession({ selection: { nodeIds: [n1], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
      rendererB.updateDocument({ type: 'reset', view, ports });
      rendererB.updateSession({ selection: { nodeIds: [n1], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

      const nodeElA = svgA.querySelector('[data-nodebraid-node-id="step-1"]');
      const nodeElB = svgB.querySelector('[data-nodebraid-node-id="step-1"]');
      const edgeElA = svgA.querySelector('[data-nodebraid-edge-id="flow-1"]');
      const portElA = svgA.querySelector('[data-nodebraid-port-node-id="step-1"][data-nodebraid-port-id="out"]');
      const announcer = svgA.querySelector('[data-nodebraid-status-announcer]');

      const initialState = {
        distinctInstanceIds: Boolean(nodeElA?.id && nodeElB?.id && nodeElA.id !== nodeElB.id),
        nodeRole: nodeElA?.getAttribute('role') ?? null,
        nodeLabel: nodeElA?.getAttribute('aria-label') ?? null,
        nodeSelected: nodeElA?.getAttribute('aria-selected') ?? null,
        edgeRole: edgeElA?.getAttribute('role') ?? null,
        edgeLabel: edgeElA?.getAttribute('aria-label') ?? null,
        edgeSelected: edgeElA?.getAttribute('aria-selected') ?? null,
        portLabel: portElA?.getAttribute('aria-label') ?? null,
        activeDescendantMatchesNode: svgA.getAttribute('aria-activedescendant') === nodeElA?.id,
        liveSelectionText: announcer?.textContent ?? null,
      };

      // Pan away so step-1 is culled: aria-activedescendant must clear (no dangling reference).
      rendererA.updateSession({ selection: { nodeIds: [n1], edgeIds: [] }, viewport: { x: -2000, y: 0, zoom: 1 } });
      const culledState = {
        nodeMounted: Boolean(svgA.querySelector('[data-nodebraid-node-id="step-1"]')),
        activeDescendant: svgA.getAttribute('aria-activedescendant'),
      };

      // Pan back into view: aria-activedescendant restores to the remounted node's ID.
      rendererA.updateSession({ selection: { nodeIds: [n1], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
      const remountedNodeEl = svgA.querySelector('[data-nodebraid-node-id="step-1"]');
      const restoredAfterPan = {
        nodeMounted: Boolean(remountedNodeEl),
        activeDescendantMatchesNode: svgA.getAttribute('aria-activedescendant') === remountedNodeEl?.id,
      };

      // Update node label via Commit and verify aria-label updates in place.
      const existingN1 = kernel.read().query.getNode(n1)!;
      const commit = kernel.transact((tx) => {
        tx.nodes.replace(n1, { ...existingN1, data: { label: 'Renamed Start' } });
      });
      if (!commit) throw new Error('Expected label update commit.');
      rendererA.updateDocument({
        type: 'commit',
        commit,
        ports: { ...ports, documentRevision: commit.after.snapshot.revision },
      });
      const updatedLabel = svgA.querySelector('[data-nodebraid-node-id="step-1"]')?.getAttribute('aria-label') ?? null;

      // Multi-select clears aria-activedescendant; deselect clears aria-selected & announces.
      rendererA.updateSession({ selection: { nodeIds: [n1, n2], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
      const multiSelectActiveDescendant = svgA.getAttribute('aria-activedescendant');
      const multiSelectLiveText = announcer?.textContent ?? null;

      rendererA.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
      const clearedState = {
        nodeSelected: svgA.querySelector('[data-nodebraid-node-id="step-1"]')?.getAttribute('aria-selected') ?? null,
        activeDescendant: svgA.getAttribute('aria-activedescendant'),
        liveText: announcer?.textContent ?? null,
      };

      // Structural commit announces addition, and reset clears live text & activeDescendant.
      const addCommit = kernel.transact((tx) => {
        tx.nodes.add({
          id: nodeId('step-3'),
          type: 'step',
          position: { x: 200, y: 120 },
          size: { width: 100, height: 50 },
          data: { label: 'Third' },
        });
      });
      if (!addCommit) throw new Error('Expected add commit.');
      rendererA.updateDocument({
        type: 'commit',
        commit: addCommit,
        ports: { ...ports, documentRevision: addCommit.after.snapshot.revision },
      });
      const addAnnouncement = announcer?.textContent ?? null;

      rendererA.updateDocument({
        type: 'reset',
        view: kernel.read(),
        ports: { ...ports, documentRevision: kernel.read().snapshot.revision },
      });
      const afterReset = {
        activeDescendant: svgA.getAttribute('aria-activedescendant'),
        liveText: announcer?.textContent ?? null,
      };

      results.ariaLifecycle = {
        initialState,
        culledState,
        restoredAfterPan,
        updatedLabel,
        multiSelectActiveDescendant,
        multiSelectLiveText,
        clearedState,
        addAnnouncement,
        afterReset,
      };
    } finally {
      await rendererA.dispose();
      await rendererB.dispose();
      svgA.remove();
      svgB.remove();
    }
  }

  // 3. End-to-end keyboard traversal (Tab / Shift+Tab), Enter activation, and zoom shortcuts in Chromium.
  {
    const svg = createTarget(800, 600);
    const activated: KeyboardActivationTarget[] = [];
    const diagnosticEventNames: string[] = [];
    const host = createPluginHost({
      diagnostics: {
        sink(event) {
          diagnosticEventNames.push(event.name);
        },
      },
    });
    let kernel!: KernelService;
    let session!: SessionService;
    const composition = host.install(
      createBasicCanvasPlugin(
        () =>
          createSvgRenderer({
            target: svg,
            accessibility: {
              canvasLabel: 'Interactive canvas',
              describeNode: (node) => `Step ${node.id}`,
              describeEdge: (edge) => `Link ${edge.id}`,
              announceStatus: true,
            },
          }),
        {
          interaction: {
            keyboardNavigation: {
              enabled: true,
              onActivate(target) {
                activated.push(target);
              },
            },
            zoomShortcuts: {
              enabled: true,
              zoomStep: 1.25,
              fitPadding: 40,
            },
          },
        },
      ),
    );
    const portsPlugin = host.install(
      createPortContributionPlugin({
        id: 'test.a11y-ports',
        definePorts: () => [{ id: 'out', role: 'source', side: 'right' }],
      }),
    );
    const probe = host.install(
      definePlugin({
        name: 'test.a11y-probe',
        requires: { kernel: kernelService, session: sessionService },
        setup(context) {
          kernel = context.services.kernel;
          session = context.services.session;
        },
      }),
    );

    try {
      await Promise.all([composition.whenActive(), portsPlugin.whenActive(), probe.whenActive()]);
      const nB = nodeId('n-b');
      const nA = nodeId('n-a');
      const e1 = edgeId('e-1');
      kernel.transact((tx) => {
        tx.nodes.add({
          id: nB,
          type: 'step',
          position: { x: 320, y: 120 },
          size: { width: 120, height: 60 },
          data: null,
        });
        tx.nodes.add({
          id: nA,
          type: 'step',
          position: { x: 40, y: 120 },
          size: { width: 120, height: 60 },
          data: null,
        });
        tx.edges.add({ id: e1, type: 'flow', source: { nodeId: nA }, target: { nodeId: nB }, data: null });
      });

      svg.focus();
      const dispatchKey = (key: string, code: string, init: KeyboardEventInit = {}) => {
        const event = new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true, ...init });
        svg.dispatchEvent(event);
        return event.defaultPrevented;
      };

      const tab1Prevented = dispatchKey('Tab', 'Tab');
      const sel1 = session.getSnapshot().selection;
      const ad1Matches =
        svg.getAttribute('aria-activedescendant') === svg.querySelector('[data-nodebraid-node-id="n-a"]')?.id;

      const enter1Prevented = dispatchKey('Enter', 'Enter');
      dispatchKey('Tab', 'Tab');
      dispatchKey('Tab', 'Tab');
      const selEdge = session.getSnapshot().selection;
      const adEdgeMatches =
        svg.getAttribute('aria-activedescendant') === svg.querySelector('[data-nodebraid-edge-id="e-1"]')?.id;

      dispatchKey('Tab', 'Tab', { shiftKey: true });
      const selBack = session.getSnapshot().selection;

      const zoomInPrevented = dispatchKey('=', 'Equal', { ctrlKey: true });
      const zoomAfterIn = session.getSnapshot().viewport.zoom;
      const zoomResetPrevented = dispatchKey('0', 'Digit0', { ctrlKey: true });
      const zoomAfterReset = session.getSnapshot().viewport.zoom;

      results.keyboardAndZoom = {
        tab1Prevented,
        sel1,
        ad1Matches,
        enter1Prevented,
        activated,
        emittedActivatedEvent: diagnosticEventNames.includes(interactionDiagnosticEvents.entityActivated),
        selEdge,
        adEdgeMatches,
        selBack,
        zoomInPrevented,
        zoomAfterIn,
        zoomResetPrevented,
        zoomAfterReset,
      };
    } finally {
      await composition.dispose();
      await host.dispose();
      svg.remove();
    }
  }

  return results;
}
