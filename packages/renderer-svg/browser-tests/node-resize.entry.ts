import { createCanvasKernel, edgeId, nodeId } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import { RendererError } from '@nodebraid/renderer-api';

import { createSvgRenderer } from '../src';

const namespace = 'http://www.w3.org/2000/svg';
const alphaId = nodeId('resize-alpha');
const betaId = nodeId('resize-beta');
const linkId = edgeId('resize-link');

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

function createTarget() {
  const element = document.createElementNS(namespace, 'svg');
  element.setAttribute('width', '400');
  element.setAttribute('height', '300');
  document.body.append(element);
  return element;
}

export async function runNodeResizeCases(): Promise<string[]> {
  const passed: string[] = [];

  // 1. Semantic 4-corner handles, multi-select hiding, and port tie-break priority.
  {
    const target = createTarget();
    const renderer = createSvgRenderer({ target });
    try {
      const kernel = createCanvasKernel();
      kernel.transact((tx) => {
        tx.nodes.add({
          id: alphaId,
          type: 'task',
          position: { x: 40, y: 50 },
          size: { width: 100, height: 60 },
          data: null,
        });
        tx.nodes.add({
          id: betaId,
          type: 'task',
          position: { x: 240, y: 50 },
          size: { width: 80, height: 60 },
          data: null,
        });
        tx.edges.add({
          id: linkId,
          type: 'flow',
          source: { nodeId: alphaId },
          target: { nodeId: betaId },
          data: null,
        });
      });
      const view = kernel.read();
      const ports: PortSnapshot = {
        documentRevision: view.snapshot.revision,
        generation: 0,
        nodes: [
          {
            nodeId: alphaId,
            ports: [{ id: 'nw-port', role: 'target', side: 'top', offset: 0, order: 0 }],
          },
        ],
      };
      renderer.updateDocument({ type: 'reset', view, ports });
      renderer.updateSession({
        selection: { nodeIds: [alphaId], edgeIds: [] },
        viewport: { x: 0, y: 0, zoom: 1 },
      });

      const handles = Array.from(target.querySelectorAll('[data-nodebraid-resize-handle]'));
      check(handles.length === 4, `Expected 4 resize handles, got ${handles.length}`);
      const handleNames = handles.map((el) => el.getAttribute('data-nodebraid-resize-handle'));
      check(
        JSON.stringify(handleNames) === JSON.stringify(['nw', 'ne', 'se', 'sw']),
        `Unexpected handle names: ${JSON.stringify(handleNames)}`,
      );
      check(
        handles.every((el) => el.getAttribute('data-nodebraid-resize-handle-node-id') === alphaId),
        'Expected all handles to reference alphaId',
      );

      // SE corner hits resize-handle.
      const seHit = renderer.hitTest({ x: 140, y: 110 });
      check(
        seHit?.type === 'resize-handle' && seHit.nodeId === alphaId && seHit.handle === 'se',
        `Expected SE resize-handle hit, got ${JSON.stringify(seHit)}`,
      );

      // NW corner (40, 50) overlaps exact port at top offset=0 -> port must win on tie!
      const nwHit = renderer.hitTest({ x: 40, y: 50 });
      check(
        nwHit?.type === 'port' && nwHit.nodeId === alphaId && nwHit.portId === 'nw-port',
        `Expected port to win over resize handle on tie, got ${JSON.stringify(nwHit)}`,
      );

      // Multi-select hides resize handles.
      renderer.updateSession({
        selection: { nodeIds: [alphaId, betaId], edgeIds: [] },
        viewport: { x: 0, y: 0, zoom: 1 },
      });
      check(
        target.querySelectorAll('[data-nodebraid-resize-handle]').length === 0,
        'Expected multi-select to hide resize handles',
      );
      passed.push('handles-and-hit-test-priority');
    } finally {
      await renderer.dispose();
      target.remove();
    }
  }

  // 2. Live default-node resize preview updates rect, connection anchors, incident edge, handles, and rolls back on invalid projection.
  {
    const target = createTarget();
    const renderer = createSvgRenderer({ target });
    try {
      const kernel = createCanvasKernel();
      kernel.transact((tx) => {
        tx.nodes.add({
          id: alphaId,
          type: 'task',
          position: { x: 40, y: 50 },
          size: { width: 100, height: 60 },
          data: null,
        });
        tx.nodes.add({
          id: betaId,
          type: 'task',
          position: { x: 240, y: 50 },
          size: { width: 80, height: 60 },
          data: null,
        });
        tx.edges.add({
          id: linkId,
          type: 'flow',
          source: { nodeId: alphaId },
          target: { nodeId: betaId },
          data: null,
        });
      });
      const view = kernel.read();
      const ports: PortSnapshot = { documentRevision: view.snapshot.revision, generation: 0, nodes: [] };
      renderer.updateDocument({ type: 'reset', view, ports });
      renderer.updateSession({
        selection: { nodeIds: [alphaId], edgeIds: [] },
        viewport: { x: 0, y: 0, zoom: 1 },
      });

      renderer.updateInteraction({
        type: 'node-resize',
        nodeId: alphaId,
        basePosition: { x: 40, y: 50 },
        baseSize: { width: 100, height: 60 },
        position: { x: 40, y: 50 },
        size: { width: 150, height: 90 },
      });

      const nodeEl = target.querySelector(`[data-nodebraid-node-id="${alphaId}"]`)!;
      check(nodeEl.getAttribute('width') === '150', `Expected width 150, got ${nodeEl.getAttribute('width')}`);
      check(nodeEl.getAttribute('height') === '90', `Expected height 90, got ${nodeEl.getAttribute('height')}`);
      const sourceAnchor = target.querySelector(
        `[data-nodebraid-connection-anchor-node-id="${alphaId}"][data-nodebraid-connection-anchor-role="source"]`,
      )!;
      check(
        sourceAnchor.getAttribute('cx') === '190',
        `Expected source anchor cx=190, got ${sourceAnchor.getAttribute('cx')}`,
      );
      check(
        sourceAnchor.getAttribute('cy') === '95',
        `Expected source anchor cy=95, got ${sourceAnchor.getAttribute('cy')}`,
      );
      const seHandle = target.querySelector('[data-nodebraid-resize-handle="se"]')!;
      check(seHandle.getAttribute('x') === '186', `Expected SE handle x=186, got ${seHandle.getAttribute('x')}`);

      // Invalid stale node-resize rejects without disturbing live DOM.
      let threw = false;
      try {
        renderer.updateInteraction({
          type: 'node-resize',
          nodeId: alphaId,
          basePosition: { x: 999, y: 50 },
          baseSize: { width: 100, height: 60 },
          position: { x: 40, y: 50 },
          size: { width: 200, height: 100 },
        });
      } catch (error) {
        threw = error instanceof RendererError && error.code === 'INTERACTION_OUT_OF_SYNC';
      }
      check(threw, 'Expected INTERACTION_OUT_OF_SYNC on stale node-resize');
      check(nodeEl.getAttribute('width') === '150', 'Expected rollback/preservation of previous preview width');

      // Clearing interaction restores baseline rect size.
      renderer.updateInteraction(null);
      check(nodeEl.getAttribute('width') === '100', `Expected restored width 100, got ${nodeEl.getAttribute('width')}`);
      check(
        nodeEl.getAttribute('height') === '60',
        `Expected restored height 60, got ${nodeEl.getAttribute('height')}`,
      );
      passed.push('live-preview-and-rollback');
    } finally {
      await renderer.dispose();
      target.remove();
    }
  }

  // 3. Custom createNodeContent shows lightweight preview outline during resize and invokes createNodeContent once on commit (ADR-0086).
  {
    const target = createTarget();
    let contentCalls = 0;
    const renderer = createSvgRenderer({
      target,
      createNodeContent({ nodeId: id, size, document: doc }) {
        contentCalls += 1;
        const rect = doc.createElementNS(namespace, 'rect');
        rect.setAttribute('data-custom-id', id);
        rect.setAttribute('width', String(size.width));
        rect.setAttribute('height', String(size.height));
        return rect;
      },
    });
    try {
      const kernel = createCanvasKernel();
      kernel.transact((tx) => {
        tx.nodes.add({
          id: alphaId,
          type: 'task',
          position: { x: 40, y: 50 },
          size: { width: 100, height: 60 },
          data: null,
        });
      });
      const view = kernel.read();
      const ports: PortSnapshot = { documentRevision: view.snapshot.revision, generation: 0, nodes: [] };
      renderer.updateDocument({ type: 'reset', view, ports });
      renderer.updateSession({
        selection: { nodeIds: [alphaId], edgeIds: [] },
        viewport: { x: 0, y: 0, zoom: 1 },
      });
      check(contentCalls === 1, `Expected 1 initial createNodeContent call, got ${contentCalls}`);

      // Multiple resize preview frames must NOT invoke createNodeContent.
      renderer.updateInteraction({
        type: 'node-resize',
        nodeId: alphaId,
        basePosition: { x: 40, y: 50 },
        baseSize: { width: 100, height: 60 },
        position: { x: 30, y: 40 },
        size: { width: 120, height: 80 },
      });
      renderer.updateInteraction({
        type: 'node-resize',
        nodeId: alphaId,
        basePosition: { x: 40, y: 50 },
        baseSize: { width: 100, height: 60 },
        position: { x: 20, y: 30 },
        size: { width: 140, height: 100 },
      });
      check(contentCalls === 1, `Expected createNodeContent NOT called during resize preview, got ${contentCalls}`);
      const previewEl = target.querySelector('[data-nodebraid-resize-preview]');
      check(previewEl !== null, 'Expected lightweight resize preview outline for custom createNodeContent node');
      check(
        previewEl.getAttribute('width') === '140',
        `Expected preview width 140, got ${previewEl.getAttribute('width')}`,
      );
      check(
        previewEl.getAttribute('height') === '100',
        `Expected preview height 100, got ${previewEl.getAttribute('height')}`,
      );

      // Concurrent same-node data-only commit during active resize must rebuild custom content at BASELINE size (ADR-0086) while keeping preview outline.
      const dataCommit = kernel.transact((tx) => {
        const current = tx.query.getNode(alphaId)!;
        tx.nodes.replace(alphaId, { ...current, data: { label: 'updated' } });
      });
      check(dataCommit !== null, 'Expected data-only commit');
      renderer.updateDocument({
        type: 'commit',
        commit: dataCommit,
        ports: { documentRevision: dataCommit.after.snapshot.revision, generation: 0, nodes: [] },
      });
      const callsAfterData: number = contentCalls;
      check(callsAfterData === 2, `Expected 1 rebuild for data-only commit, got ${callsAfterData}`);
      const customRectAfterData = target.querySelector(`[data-custom-id="${alphaId}"]`);
      check(
        customRectAfterData?.getAttribute('width') === '100' && customRectAfterData?.getAttribute('height') === '60',
        `Expected custom content kept at baseline 100x60 during resize, got ${customRectAfterData?.getAttribute('width')}x${customRectAfterData?.getAttribute('height')}`,
      );
      const nodeGroupAfterData = target.querySelector(`[data-nodebraid-node-id="${alphaId}"]`);
      check(
        nodeGroupAfterData?.getAttribute('transform') === 'translate(40 50)',
        `Expected custom outer <g> kept at baseline translate(40 50), got ${nodeGroupAfterData?.getAttribute('transform')}`,
      );
      check(
        target.querySelector('[data-nodebraid-resize-preview]')?.getAttribute('width') === '140',
        'Expected resize preview outline preserved at candidate width 140 after data-only commit',
      );

      // Commit resized node -> clears preview outline and calls createNodeContent exactly once.
      const commit = kernel.transact((tx) => {
        const current = tx.query.getNode(alphaId)!;
        tx.nodes.replace(alphaId, { ...current, position: { x: 20, y: 30 }, size: { width: 140, height: 100 } });
      });
      check(commit !== null, 'Expected resize commit');
      renderer.updateDocument({
        type: 'commit',
        commit,
        ports: { documentRevision: commit.after.snapshot.revision, generation: 0, nodes: [] },
      });
      const finalCalls: number = contentCalls;
      check(finalCalls === 3, `Expected exactly 1 additional createNodeContent call on commit, got ${finalCalls}`);
      const customRectAfterCommit = target.querySelector(`[data-custom-id="${alphaId}"]`);
      check(
        customRectAfterCommit?.getAttribute('width') === '140' &&
          customRectAfterCommit?.getAttribute('height') === '100',
        `Expected committed custom content 140x100, got ${customRectAfterCommit?.getAttribute('width')}x${customRectAfterCommit?.getAttribute('height')}`,
      );
      check(
        target.querySelector('[data-nodebraid-resize-preview]') === null,
        'Expected resize preview cleared after commit',
      );
      passed.push('custom-node-content-adr-0086');
    } finally {
      await renderer.dispose();
      target.remove();
    }
  }

  return passed;
}
