import { createCanvasKernel, edgeId, nodeId, type CanvasSnapshot, type NodeId } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import { historyPlugin, redoCommand, undoCommand } from '@nodebraid/plugin-history';
import { interactionPlugin } from '@nodebraid/plugin-interaction';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPortContributionPlugin, portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import type { PortSnapshot } from '@nodebraid/port-api';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { createSvgRenderer } from '../src';

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

function checkEqual(actual: unknown, expected: unknown, message: string): void {
  const actualJson = JSON.stringify(actual);
  const expectedJson = JSON.stringify(expected);
  if (actualJson !== expectedJson) {
    throw new Error(`${message}: expected ${expectedJson}, got ${actualJson}`);
  }
}

function createTarget(width = 480, height = 340, id?: string): SVGSVGElement {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  if (id) target.setAttribute('id', id);
  target.setAttribute('width', String(width));
  target.setAttribute('height', String(height));
  target.style.position = 'fixed';
  target.style.left = '0';
  target.style.top = '0';
  target.style.display = 'block';
  document.body.append(target);
  return target;
}

function getLayerClasses(target: SVGSVGElement): (string | null)[] {
  const projection = target.querySelector<SVGGElement>(':scope > [data-nodebraid-renderer-svg-root]');
  return projection ? Array.from(projection.children, (child) => child.getAttribute('class')) : [];
}

function getLayerIds(target: SVGSVGElement, layerSelector: string, attr: string): string[] {
  return Array.from(target.querySelectorAll(`${layerSelector} > [${attr}]`), (el) => el.getAttribute(attr) ?? '');
}

function emptyPorts(snapshot: CanvasSnapshot): PortSnapshot {
  return { documentRevision: snapshot.revision, generation: 0, nodes: [] };
}

export async function runNestedHierarchyCases(): Promise<string[]> {
  const passed: string[] = [];

  // 1. Layered order & attributes (flat vs nested)
  {
    const target = createTarget();
    const renderer = createSvgRenderer({
      target,
      edges: {
        previewPath: 'straight',
        resolve: () => ({ path: 'straight' }),
      },
    });
    const kernel = createCanvasKernel();

    // Flat graph must preserve exact 3-layer DOM and canonical ID order
    const flatZ = nodeId('flat-z');
    const flatA = nodeId('flat-a');
    kernel.transact((tx) => {
      tx.nodes.add({
        id: flatZ,
        type: 'task',
        position: { x: 10, y: 10 },
        size: { width: 80, height: 40 },
        data: null,
      });
      tx.nodes.add({
        id: flatA,
        type: 'task',
        position: { x: 120, y: 10 },
        size: { width: 80, height: 40 },
        data: null,
      });
    });
    renderer.updateDocument({ type: 'reset', view: kernel.read(), ports: emptyPorts(kernel.read().snapshot) });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

    checkEqual(
      getLayerClasses(target),
      ['nodebraid-renderer-svg__edges', 'nodebraid-renderer-svg__nodes', 'nodebraid-renderer-svg__interaction'],
      'Flat graph must keep 3 layers without containersLayer',
    );
    checkEqual(
      getLayerIds(target, '.nodebraid-renderer-svg__nodes', 'data-nodebraid-node-id'),
      ['flat-a', 'flat-z'],
      'Flat graph nodes must remain in canonical ID order',
    );
    const flatAEl = target.querySelector('[data-nodebraid-node-id="flat-a"]')!;
    checkEqual(flatAEl.getAttribute('data-nodebraid-depth'), '0', 'Flat node depth should be 0');
    checkEqual(flatAEl.getAttribute('data-nodebraid-parent-id'), null, 'Flat node should have no parent-id attribute');

    // Nested graph with group-z -> sub-m -> child-a, child-b + child-c + root-leaf-a + internal edge
    const nestedKernel = createCanvasKernel();
    const groupZ = nodeId('group-z');
    const subM = nodeId('sub-m');
    const childA = nodeId('child-a');
    const childB = nodeId('child-b');
    const childC = nodeId('child-c');
    const rootLeafA = nodeId('root-leaf-a');
    const edgeAB = edgeId('edge-ab');

    nestedKernel.transact((tx) => {
      tx.nodes.add({
        id: groupZ,
        type: 'group',
        position: { x: 10, y: 10 },
        size: { width: 420, height: 280 },
        data: null,
      });
      tx.nodes.add({
        id: subM,
        type: 'group',
        position: { x: 30, y: 30 },
        size: { width: 320, height: 180 },
        parentId: groupZ,
        data: null,
      });
      tx.nodes.add({
        id: childA,
        type: 'task',
        position: { x: 50, y: 70 },
        size: { width: 80, height: 50 },
        parentId: subM,
        data: null,
      });
      tx.nodes.add({
        id: childB,
        type: 'task',
        position: { x: 230, y: 70 },
        size: { width: 80, height: 50 },
        parentId: subM,
        data: null,
      });
      tx.nodes.add({
        id: childC,
        type: 'task',
        position: { x: 50, y: 225 },
        size: { width: 80, height: 40 },
        parentId: groupZ,
        data: null,
      });
      tx.nodes.add({
        id: rootLeafA,
        type: 'task',
        position: { x: 440, y: 10 },
        size: { width: 30, height: 30 },
        data: null,
      });
      tx.edges.add({ id: edgeAB, type: 'flow', source: { nodeId: childA }, target: { nodeId: childB }, data: null });
    });
    renderer.updateDocument({
      type: 'reset',
      view: nestedKernel.read(),
      ports: emptyPorts(nestedKernel.read().snapshot),
    });

    checkEqual(
      getLayerClasses(target),
      [
        'nodebraid-renderer-svg__containers',
        'nodebraid-renderer-svg__edges',
        'nodebraid-renderer-svg__nodes',
        'nodebraid-renderer-svg__interaction',
      ],
      'Nested graph must render containersLayer before edgesLayer',
    );
    checkEqual(
      getLayerIds(target, '.nodebraid-renderer-svg__containers', 'data-nodebraid-node-id'),
      ['group-z', 'sub-m'],
      'Containers must be ordered by (depth asc, id asc)',
    );
    checkEqual(
      getLayerIds(target, '.nodebraid-renderer-svg__nodes', 'data-nodebraid-node-id'),
      ['root-leaf-a', 'child-c', 'child-a', 'child-b'],
      'Leaf nodes must be ordered by (depth asc, id asc)',
    );

    const groupZEl = target.querySelector('[data-nodebraid-node-id="group-z"]')!;
    const subMEl = target.querySelector('[data-nodebraid-node-id="sub-m"]')!;
    const childAEl = target.querySelector('[data-nodebraid-node-id="child-a"]')!;
    const edgeEl = target.querySelector('[data-nodebraid-edge-id="edge-ab"]')!;

    checkEqual(groupZEl.getAttribute('data-nodebraid-depth'), '0', 'group-z depth');
    checkEqual(groupZEl.getAttribute('data-nodebraid-parent-id'), null, 'group-z parentId');
    checkEqual(subMEl.getAttribute('data-nodebraid-depth'), '1', 'sub-m depth');
    checkEqual(subMEl.getAttribute('data-nodebraid-parent-id'), 'group-z', 'sub-m parentId');
    checkEqual(childAEl.getAttribute('data-nodebraid-depth'), '2', 'child-a depth');
    checkEqual(childAEl.getAttribute('data-nodebraid-parent-id'), 'sub-m', 'child-a parentId');

    // Document painter order: group-z -> sub-m -> edge-ab -> child-a
    check(
      Boolean(groupZEl.compareDocumentPosition(subMEl) & Node.DOCUMENT_POSITION_FOLLOWING),
      'group-z must precede sub-m in SVG document order',
    );
    check(
      Boolean(subMEl.compareDocumentPosition(edgeEl) & Node.DOCUMENT_POSITION_FOLLOWING),
      'sub-m must precede internal edge-ab in SVG document order',
    );
    check(
      Boolean(edgeEl.compareDocumentPosition(childAEl) & Node.DOCUMENT_POSITION_FOLLOWING),
      'internal edge-ab must precede leaf child-a in SVG document order',
    );

    await renderer.dispose();
    target.remove();
    passed.push('layered-order-and-attributes');
  }

  // 2. Depth-aware hit testing (both straight and routed edges, ports, handles, overlapping depths)
  for (const useRoutedEdges of [false, true]) {
    const target = createTarget();
    const renderer = createSvgRenderer({
      target,
      edgeHitTolerance: 6,
      connectionAnchorHitTolerance: 8,
      ...(useRoutedEdges ? { edges: { previewPath: 'straight', resolve: () => ({ path: 'straight' }) } } : {}),
    });
    const kernel = createCanvasKernel();
    const groupZ = nodeId('group-z');
    const subM = nodeId('sub-m');
    const tieContainerZ = nodeId('tie-container-z');
    const tieChild = nodeId('tie-child');
    const childA = nodeId('child-a');
    const childB = nodeId('child-b');
    const rootLeafZ = nodeId('root-leaf-z');
    const edgeAB = edgeId('edge-ab');

    kernel.transact((tx) => {
      tx.nodes.add({
        id: groupZ,
        type: 'group',
        position: { x: 0, y: 0 },
        size: { width: 420, height: 280 },
        data: null,
      });
      tx.nodes.add({
        id: subM,
        type: 'group',
        position: { x: 20, y: 20 },
        size: { width: 340, height: 200 },
        parentId: groupZ,
        data: null,
      });
      // tie-container-z shares depth 2 with child-a, has a larger canonical ID, and places its source anchor at (120, 85)
      tx.nodes.add({
        id: tieContainerZ,
        type: 'group',
        position: { x: 20, y: 60 },
        size: { width: 100, height: 50 },
        parentId: subM,
        data: null,
      });
      tx.nodes.add({
        id: tieChild,
        type: 'task',
        position: { x: 220, y: 150 },
        size: { width: 40, height: 30 },
        parentId: tieContainerZ,
        data: null,
      });
      // root-leaf-z overlaps child-a with a larger canonical ID, but sits at depth 0 vs depth 2
      tx.nodes.add({
        id: rootLeafZ,
        type: 'task',
        position: { x: 40, y: 60 },
        size: { width: 80, height: 50 },
        data: null,
      });
      tx.nodes.add({
        id: childA,
        type: 'task',
        position: { x: 40, y: 60 },
        size: { width: 80, height: 50 },
        parentId: subM,
        data: null,
      });
      tx.nodes.add({
        id: childB,
        type: 'task',
        position: { x: 240, y: 60 },
        size: { width: 80, height: 50 },
        parentId: subM,
        data: null,
      });
      tx.edges.add({
        id: edgeAB,
        type: 'flow',
        source: { nodeId: childA, portId: 'out' },
        target: { nodeId: childB, portId: 'in' },
        data: null,
      });
    });

    const ports: PortSnapshot = {
      documentRevision: kernel.read().snapshot.revision,
      generation: 1,
      nodes: [
        {
          nodeId: childA,
          ports: [
            { id: 'in', role: 'target', side: 'left', offset: 0.5 },
            { id: 'out', role: 'source', side: 'right', offset: 0.5 },
          ],
        },
        {
          nodeId: childB,
          ports: [
            { id: 'in', role: 'target', side: 'left', offset: 0.5 },
            { id: 'out', role: 'source', side: 'right', offset: 0.5 },
          ],
        },
      ],
    };

    renderer.updateDocument({ type: 'reset', view: kernel.read(), ports });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

    // Port of child-a at (120, 85) ties at distance 0 with both same-depth container tie-container-z and depth-0 leaf root-leaf-z
    checkEqual(
      renderer.hitTest({ x: 120, y: 85 }),
      { type: 'port', nodeId: childA, portId: 'out', role: 'source', worldPoint: { x: 120, y: 85 } },
      `child-a port must win over same-depth container and shallower leaf anchor ties (routed=${useRoutedEdges})`,
    );

    // Margin of depth-2 container tie-container-z at (30, 85) must beat depth-1 sub-m and depth-0 group-z
    checkEqual(
      renderer.hitTest({ x: 30, y: 85 }),
      { type: 'node', nodeId: tieContainerZ, worldPoint: { x: 30, y: 85 } },
      `depth-2 container tie-container-z must win over depth-1 sub-m and depth-0 group-z (routed=${useRoutedEdges})`,
    );

    // resolveOverlayGeometry must remain accurate across containers, nested leaves, ports, and internal edges
    checkEqual(
      renderer.resolveOverlayGeometry({ type: 'node', nodeId: groupZ })?.worldRect,
      { x: 0, y: 0, width: 420, height: 280 },
      `resolveOverlayGeometry container worldRect (routed=${useRoutedEdges})`,
    );
    checkEqual(
      renderer.resolveOverlayGeometry({ type: 'node', nodeId: childA })?.worldRect,
      { x: 40, y: 60, width: 80, height: 50 },
      `resolveOverlayGeometry nested leaf worldRect (routed=${useRoutedEdges})`,
    );
    checkEqual(
      renderer.resolveOverlayGeometry({ type: 'port', nodeId: childA, portId: 'out' })?.worldPoint,
      { x: 120, y: 85 },
      `resolveOverlayGeometry nested child port worldPoint (routed=${useRoutedEdges})`,
    );
    checkEqual(
      renderer.resolveOverlayGeometry({ type: 'edge-label', edgeId: edgeAB })?.worldPoint,
      { x: 180, y: 85 },
      `resolveOverlayGeometry internal edge label worldPoint (routed=${useRoutedEdges})`,
    );

    // Body of child-a at (80, 85): deeper leaf child-a (depth 2) must win over root-leaf-z (depth 0), sub-m (depth 1), and group-z (depth 0)
    checkEqual(
      renderer.hitTest({ x: 80, y: 85 }),
      { type: 'node', nodeId: childA, worldPoint: { x: 80, y: 85 } },
      `child-a body must win over shallower leaf and ancestor containers (routed=${useRoutedEdges})`,
    );

    // Internal edge midpoint at (180, 85), directly over sub-m and group-z background
    checkEqual(
      renderer.hitTest({ x: 180, y: 85 }),
      { type: 'edge', edgeId: edgeAB, worldPoint: { x: 180, y: 85 } },
      `internal edge-ab must hit over container backgrounds (routed=${useRoutedEdges})`,
    );

    // Empty interior of sub-m at (180, 180): deeper container sub-m (depth 1) must win over group-z (depth 0)
    checkEqual(
      renderer.hitTest({ x: 180, y: 180 }),
      { type: 'node', nodeId: subM, worldPoint: { x: 180, y: 180 } },
      `deeper container sub-m must win over outer group-z (routed=${useRoutedEdges})`,
    );

    // Margin of group-z outside sub-m at (10, 10)
    checkEqual(
      renderer.hitTest({ x: 10, y: 10 }),
      { type: 'node', nodeId: groupZ, worldPoint: { x: 10, y: 10 } },
      `outer group-z margin must hit group-z (routed=${useRoutedEdges})`,
    );

    // Outside group-z at (450, 300)
    checkEqual(
      renderer.hitTest({ x: 450, y: 300 }),
      { type: 'canvas', worldPoint: { x: 450, y: 300 } },
      `outside container must hit canvas (routed=${useRoutedEdges})`,
    );

    // Selected internal edge endpoint handle must hit over container backgrounds
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [edgeAB] }, viewport: { x: 0, y: 0, zoom: 1 } });
    const endpointCircle = target.querySelector<SVGCircleElement>(
      `[data-nodebraid-edge-endpoint-edge-id="${edgeAB}"][data-nodebraid-edge-endpoint="source"]`,
    );
    check(endpointCircle !== null, 'Expected selected internal edge source endpoint handle');
    const handleX = Number(endpointCircle!.getAttribute('cx'));
    const handleY = Number(endpointCircle!.getAttribute('cy'));
    checkEqual(
      renderer.hitTest({ x: handleX, y: handleY }),
      { type: 'edge-endpoint', edgeId: edgeAB, endpoint: 'source', worldPoint: { x: handleX, y: handleY } },
      `selected internal edge endpoint handle must hit (routed=${useRoutedEdges})`,
    );

    await renderer.dispose();
    target.remove();
  }
  passed.push('depth-aware-hit-testing');

  // 3. Incremental leaf<->container transitions, cascading reparent depth updates, DOM identity & rollback
  {
    const target = createTarget();
    let contentBuildCount = 0;
    let failOnNodeId: NodeId | null = null;
    const renderer = createSvgRenderer({
      target,
      createNodeContent: ({ nodeId: id, size, document: doc }) => {
        contentBuildCount += 1;
        if (id === failOnNodeId) throw new Error('injected nested content failure');
        const rect = doc.createElementNS('http://www.w3.org/2000/svg', 'rect');
        rect.setAttribute('width', String(size.width));
        rect.setAttribute('height', String(size.height));
        return rect;
      },
    });
    const kernel = createCanvasKernel();
    const groupZ = nodeId('group-z');
    const childA = nodeId('child-a');
    const grandchildX = nodeId('grandchild-x');

    kernel.transact((tx) => {
      tx.nodes.add({
        id: groupZ,
        type: 'group',
        position: { x: 0, y: 0 },
        size: { width: 300, height: 220 },
        data: null,
      });
    });
    renderer.updateDocument({ type: 'reset', view: kernel.read(), ports: emptyPorts(kernel.read().snapshot) });
    renderer.updateSession({ selection: { nodeIds: [groupZ], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

    const groupZEl = target.querySelector('[data-nodebraid-node-id="group-z"]')!;
    const groupZContentChild = groupZEl.firstElementChild!;
    const buildsAfterReset = contentBuildCount;
    checkEqual(
      getLayerClasses(target),
      ['nodebraid-renderer-svg__edges', 'nodebraid-renderer-svg__nodes', 'nodebraid-renderer-svg__interaction'],
      'Initially flat with 3 layers',
    );

    // Commit 1: add child-a under group-z -> group-z moves to containersLayer keeping DOM + content identity & selection!
    const commit1 = kernel.transact((tx) => {
      tx.nodes.add({
        id: childA,
        type: 'task',
        position: { x: 20, y: 20 },
        size: { width: 140, height: 100 },
        parentId: groupZ,
        data: null,
      });
    })!;
    renderer.updateDocument({ type: 'commit', commit: commit1, ports: emptyPorts(commit1.after.snapshot) });

    checkEqual(
      getLayerClasses(target),
      [
        'nodebraid-renderer-svg__containers',
        'nodebraid-renderer-svg__edges',
        'nodebraid-renderer-svg__nodes',
        'nodebraid-renderer-svg__interaction',
      ],
      'Adding child must mount containersLayer',
    );
    check(
      target.querySelector('.nodebraid-renderer-svg__containers > [data-nodebraid-node-id="group-z"]') === groupZEl,
      'group-z must preserve DOM identity across leaf->container transition',
    );
    check(
      groupZEl.firstElementChild === groupZContentChild,
      'group-z custom content must not rebuild on leaf->container transition',
    );
    checkEqual(contentBuildCount, buildsAfterReset + 1, 'Only newly added child-a should build content');
    checkEqual(groupZEl.getAttribute('data-nodebraid-selected'), 'true', 'group-z selection attribute preserved');

    const childAEl = target.querySelector('[data-nodebraid-node-id="child-a"]')!;
    checkEqual(childAEl.getAttribute('data-nodebraid-depth'), '1', 'child-a depth 1');
    checkEqual(childAEl.getAttribute('data-nodebraid-parent-id'), 'group-z', 'child-a parentId group-z');

    // Commit 2: add grandchild-x under child-a -> child-a transitions leaf->container preserving identity
    const commit2 = kernel.transact((tx) => {
      tx.nodes.add({
        id: grandchildX,
        type: 'task',
        position: { x: 40, y: 40 },
        size: { width: 60, height: 40 },
        parentId: childA,
        data: null,
      });
    })!;
    renderer.updateDocument({ type: 'commit', commit: commit2, ports: emptyPorts(commit2.after.snapshot) });
    checkEqual(
      getLayerIds(target, '.nodebraid-renderer-svg__containers', 'data-nodebraid-node-id'),
      ['group-z', 'child-a'],
      'child-a should move into containersLayer after group-z',
    );
    check(target.querySelector('[data-nodebraid-node-id="child-a"]') === childAEl, 'child-a DOM identity preserved');
    const grandchildEl = target.querySelector('[data-nodebraid-node-id="grandchild-x"]')!;
    checkEqual(grandchildEl.getAttribute('data-nodebraid-depth'), '2', 'grandchild depth 2');

    // Commit 3: reparent child-a to root WITHOUT modifying grandchild-x
    const commit3 = kernel.transact((tx) => {
      const current = tx.query.getNode(childA)!;
      tx.nodes.replace(childA, {
        id: current.id,
        type: current.type,
        position: current.position,
        size: current.size,
        data: current.data,
      });
    })!;
    renderer.updateDocument({ type: 'commit', commit: commit3, ports: emptyPorts(commit3.after.snapshot) });
    checkEqual(
      getLayerIds(target, '.nodebraid-renderer-svg__containers', 'data-nodebraid-node-id'),
      ['child-a'],
      'Only child-a remains a container',
    );
    checkEqual(
      getLayerIds(target, '.nodebraid-renderer-svg__nodes', 'data-nodebraid-node-id'),
      ['group-z', 'grandchild-x'],
      'group-z returns to nodesLayer at depth 0 before grandchild-x at depth 1',
    );
    check(
      target.querySelector('[data-nodebraid-node-id="group-z"]') === groupZEl,
      'group-z identity preserved on container->leaf',
    );
    check(
      target.querySelector('[data-nodebraid-node-id="grandchild-x"]') === grandchildEl,
      'grandchild identity preserved on ancestor reparent',
    );
    checkEqual(childAEl.getAttribute('data-nodebraid-parent-id'), null, 'child-a parentId attribute removed');
    checkEqual(childAEl.getAttribute('data-nodebraid-depth'), '0', 'child-a depth updated to 0');
    checkEqual(
      grandchildEl.getAttribute('data-nodebraid-depth'),
      '1',
      'untouched grandchild depth cascaded from 2 to 1',
    );

    // Commit 4a (preflight failure): createNodeContent failure preserves DOM before any live mutation
    const htmlBeforeFailure = target.innerHTML;
    const badNodeId = nodeId('bad-node');
    const commitPreflightFail = kernel.transact((tx) => {
      tx.nodes.remove(grandchildX);
      tx.nodes.add({
        id: badNodeId,
        type: 'task',
        position: { x: 200, y: 200 },
        size: { width: 40, height: 40 },
        data: null,
      });
    })!;
    failOnNodeId = badNodeId;
    let preflightFailed = false;
    try {
      renderer.updateDocument({
        type: 'commit',
        commit: commitPreflightFail,
        ports: emptyPorts(commitPreflightFail.after.snapshot),
      });
    } catch (error) {
      preflightFailed = error instanceof Error && error.message === 'injected nested content failure';
    }
    failOnNodeId = null;
    check(preflightFailed, 'Expected injected createNodeContent failure during nested transition');
    checkEqual(target.innerHTML, htmlBeforeFailure, 'Preflight failure must leave nested DOM untouched');

    // Commit 4b (live DOM mutation failure AFTER reconcileMountedNodeLayers + syncContainersLayerMount):
    // Removing grandchild-x detaches containersLayer and moves child-a into nodesLayer; adding badNodeId then fails
    // inside interactionLayer.insertBefore, exercising DomMutationJournal.rollback() across all affected layers.
    const interactionLayer = target.querySelector<SVGGElement>('.nodebraid-renderer-svg__interaction')!;
    const origInteractionInsertBefore = interactionLayer.insertBefore.bind(interactionLayer);
    const domFailure = new Error('injected post-reconcile interactionLayer failure');
    let observedDetachedContainersBeforeThrow = false;
    interactionLayer.insertBefore = () => {
      observedDetachedContainersBeforeThrow =
        target.querySelector('.nodebraid-renderer-svg__containers') === null &&
        target.querySelector('.nodebraid-renderer-svg__nodes > [data-nodebraid-node-id="child-a"]') === childAEl;
      throw domFailure;
    };
    let caughtDomFailure: unknown;
    try {
      renderer.updateDocument({
        type: 'commit',
        commit: commitPreflightFail,
        ports: emptyPorts(commitPreflightFail.after.snapshot),
      });
    } catch (error) {
      caughtDomFailure = error;
    } finally {
      interactionLayer.insertBefore = origInteractionInsertBefore;
    }
    check(
      observedDetachedContainersBeforeThrow,
      'Injected failure must fire after reconcileMountedNodeLayers mutated projection and node layers',
    );
    check(caughtDomFailure === domFailure, 'Post-reconcile DOM failure must propagate original error identity');
    checkEqual(
      target.innerHTML,
      htmlBeforeFailure,
      'DomMutationJournal rollback must restore containersLayer mount, node order, and hierarchy attributes',
    );
    checkEqual(
      getLayerClasses(target),
      [
        'nodebraid-renderer-svg__containers',
        'nodebraid-renderer-svg__edges',
        'nodebraid-renderer-svg__nodes',
        'nodebraid-renderer-svg__interaction',
      ],
      'Rollback must re-mount containersLayer before edgesLayer',
    );
    check(
      target.querySelector('.nodebraid-renderer-svg__containers > [data-nodebraid-node-id="child-a"]') === childAEl,
      'Rollback must restore child-a identity into containersLayer',
    );
    check(
      target.querySelector('.nodebraid-renderer-svg__nodes > [data-nodebraid-node-id="grandchild-x"]') === grandchildEl,
      'Rollback must restore grandchild-x identity into nodesLayer',
    );
    checkEqual(
      grandchildEl.getAttribute('data-nodebraid-parent-id'),
      'child-a',
      'Rollback must preserve grandchild parent-id attribute',
    );
    checkEqual(grandchildEl.getAttribute('data-nodebraid-depth'), '1', 'Rollback must preserve grandchild depth');

    // Retrying the exact same commit after the fault clears must succeed and transition cleanly to flat 3-layer DOM
    renderer.updateDocument({
      type: 'commit',
      commit: commitPreflightFail,
      ports: emptyPorts(commitPreflightFail.after.snapshot),
    });
    checkEqual(
      getLayerClasses(target),
      ['nodebraid-renderer-svg__edges', 'nodebraid-renderer-svg__nodes', 'nodebraid-renderer-svg__interaction'],
      'Retrying rolled-back nested->flat commit must detach containersLayer cleanly',
    );
    check(
      target.querySelector('.nodebraid-renderer-svg__nodes > [data-nodebraid-node-id="child-a"]') === childAEl,
      'child-a preserved DOM identity when transitioning to flat 3-layer DOM',
    );
    checkEqual(
      getLayerIds(target, '.nodebraid-renderer-svg__nodes', 'data-nodebraid-node-id'),
      ['bad-node', 'child-a', 'group-z'],
      'Flat graph nodes return to canonical ID order',
    );

    // Commit 5 (fresh kernel reset then delete grandchild-x -> back to flat 3 layers)
    const flatBackKernel = createCanvasKernel();
    flatBackKernel.transact((tx) => {
      tx.nodes.add({
        id: groupZ,
        type: 'group',
        position: { x: 0, y: 0 },
        size: { width: 300, height: 220 },
        data: null,
      });
      tx.nodes.add({
        id: childA,
        type: 'task',
        position: { x: 20, y: 20 },
        size: { width: 140, height: 100 },
        data: null,
      });
      tx.nodes.add({
        id: grandchildX,
        type: 'task',
        position: { x: 40, y: 40 },
        size: { width: 60, height: 40 },
        parentId: childA,
        data: null,
      });
    });
    renderer.updateDocument({
      type: 'reset',
      view: flatBackKernel.read(),
      ports: emptyPorts(flatBackKernel.read().snapshot),
    });
    const childABeforeFlat = target.querySelector('[data-nodebraid-node-id="child-a"]')!;
    const commitToFlat = flatBackKernel.transact((tx) => {
      tx.nodes.remove(grandchildX);
    })!;
    renderer.updateDocument({ type: 'commit', commit: commitToFlat, ports: emptyPorts(commitToFlat.after.snapshot) });
    checkEqual(
      getLayerClasses(target),
      ['nodebraid-renderer-svg__edges', 'nodebraid-renderer-svg__nodes', 'nodebraid-renderer-svg__interaction'],
      'Removing last nested child must detach containersLayer back to flat 3-layer DOM',
    );
    check(
      target.querySelector('.nodebraid-renderer-svg__nodes > [data-nodebraid-node-id="child-a"]') === childABeforeFlat,
      'child-a preserved identity returning to flat graph',
    );

    await renderer.dispose();
    target.remove();
    passed.push('commit-transitions-identity-and-rollback');
  }

  // 4. Viewport culling with nested layers, offscreen child turning visible node into container, pan & drag
  {
    const target = createTarget(400, 300);
    const renderer = createSvgRenderer({
      target,
      viewportCulling: { enabled: true, overscan: 0 },
    });
    const kernel = createCanvasKernel();
    const groupZ = nodeId('group-z');
    const childA = nodeId('child-a');
    const childFar = nodeId('child-far');
    const groupFar = nodeId('group-far');
    const leafFar = nodeId('leaf-far');
    const visibleLeaf = nodeId('leaf-b');

    kernel.transact((tx) => {
      tx.nodes.add({
        id: groupZ,
        type: 'group',
        position: { x: 10, y: 10 },
        size: { width: 240, height: 180 },
        data: null,
      });
      tx.nodes.add({
        id: childA,
        type: 'task',
        position: { x: 30, y: 40 },
        size: { width: 80, height: 50 },
        parentId: groupZ,
        data: null,
      });
      tx.nodes.add({
        id: childFar,
        type: 'task',
        position: { x: 900, y: 40 },
        size: { width: 80, height: 50 },
        parentId: groupZ,
        data: null,
      });
      tx.nodes.add({
        id: visibleLeaf,
        type: 'task',
        position: { x: 280, y: 40 },
        size: { width: 80, height: 50 },
        data: null,
      });
      tx.nodes.add({
        id: groupFar,
        type: 'group',
        position: { x: 850, y: 10 },
        size: { width: 220, height: 180 },
        data: null,
      });
      tx.nodes.add({
        id: leafFar,
        type: 'task',
        position: { x: 880, y: 120 },
        size: { width: 80, height: 50 },
        parentId: groupFar,
        data: null,
      });
    });

    renderer.updateDocument({ type: 'reset', view: kernel.read(), ports: emptyPorts(kernel.read().snapshot) });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });

    checkEqual(
      getLayerIds(target, '.nodebraid-renderer-svg__containers', 'data-nodebraid-node-id'),
      ['group-z'],
      'Culled reset mounts only visible container group-z',
    );
    checkEqual(
      getLayerIds(target, '.nodebraid-renderer-svg__nodes', 'data-nodebraid-node-id'),
      ['leaf-b', 'child-a'],
      'Culled reset mounts visible leaves sorted by (depth asc, id asc)',
    );
    checkEqual(
      renderer.resolveOverlayGeometry({ type: 'node', nodeId: childFar }),
      {
        worldRect: { x: 900, y: 40, width: 80, height: 50 },
        screenRect: { x: 900, y: 40, width: 80, height: 50 },
        worldPoint: { x: 940, y: 65 },
        screenPoint: { x: 940, y: 65 },
        visible: false,
      },
      'resolveOverlayGeometry reports offscreen culled nested child accurately',
    );

    // Add an OFFSCREEN child under visible leaf-b -> leaf-b transitions into containersLayer preserving identity
    const visibleLeafEl = target.querySelector('[data-nodebraid-node-id="leaf-b"]')!;
    const commitOffscreenChild = kernel.transact((tx) => {
      tx.nodes.add({
        id: nodeId('offscreen-under-b'),
        type: 'task',
        position: { x: 1500, y: 40 },
        size: { width: 60, height: 40 },
        parentId: visibleLeaf,
        data: null,
      });
    })!;
    renderer.updateDocument({
      type: 'commit',
      commit: commitOffscreenChild,
      ports: emptyPorts(commitOffscreenChild.after.snapshot),
    });
    checkEqual(
      getLayerIds(target, '.nodebraid-renderer-svg__containers', 'data-nodebraid-node-id'),
      ['group-z', 'leaf-b'],
      'Visible leaf gaining an offscreen child must move into containersLayer',
    );
    check(
      target.querySelector('[data-nodebraid-node-id="leaf-b"]') === visibleLeafEl,
      'leaf-b DOM identity preserved in culled commit',
    );
    checkEqual(
      getLayerIds(target, '.nodebraid-renderer-svg__nodes', 'data-nodebraid-node-id'),
      ['child-a'],
      'Only child-a remains in nodesLayer',
    );

    // Pan to x=-800 -> group-z/child-a/leaf-b leave, group-far & child-far & leaf-far enter
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: -800, y: 0, zoom: 1 } });
    checkEqual(
      getLayerIds(target, '.nodebraid-renderer-svg__containers', 'data-nodebraid-node-id'),
      ['group-far'],
      'Panned viewport mounts group-far in containersLayer',
    );
    checkEqual(
      getLayerIds(target, '.nodebraid-renderer-svg__nodes', 'data-nodebraid-node-id'),
      ['child-far', 'leaf-far'],
      'Panned viewport mounts child-far and leaf-far in nodesLayer',
    );

    // Live drag preview moves group-far + leaf-far cleanly
    renderer.updateInteraction({
      type: 'node-drag',
      nodes: [
        { nodeId: groupFar, basePosition: { x: 850, y: 10 }, position: { x: 870, y: 30 } },
        { nodeId: leafFar, basePosition: { x: 880, y: 120 }, position: { x: 900, y: 140 } },
      ],
    });
    checkEqual(
      target.querySelector('[data-nodebraid-node-id="group-far"]')?.getAttribute('x'),
      '870',
      'Culled container drag preview x',
    );
    checkEqual(
      target.querySelector('[data-nodebraid-node-id="leaf-far"]')?.getAttribute('x'),
      '900',
      'Culled child drag preview x',
    );
    renderer.updateInteraction(null);
    checkEqual(
      target.querySelector('[data-nodebraid-node-id="group-far"]')?.getAttribute('x'),
      '850',
      'Culled container restored x',
    );

    await renderer.dispose();
    target.remove();
    passed.push('viewport-culling-nested-layers');
  }

  return passed;
}

interface LiveNestedState {
  readonly host: ReturnType<typeof createPluginHost>;
  readonly kernel: KernelService;
  readonly session: SessionService;
  readonly commands: CommandService;
  readonly target: SVGSVGElement;
}

let liveNestedState: LiveNestedState | undefined;

export async function setupLiveNestedInteraction(): Promise<{
  readonly layerClasses: (string | null)[];
  readonly containers: string[];
  readonly leaves: string[];
}> {
  if (liveNestedState) await teardownLiveNestedInteraction();
  const target = createTarget(480, 340, 'nested-interaction-target');
  let kernel: KernelService | undefined;
  let session: SessionService | undefined;
  let commands: CommandService | undefined;
  const consumer = definePlugin({
    requires: { kernel: kernelService, session: sessionService, commands: commandService },
    setup(context) {
      kernel = context.services.kernel;
      session = context.services.session;
      commands = context.services.commands;
    },
  });
  const portContribution = createPortContributionPlugin({
    id: 'nested-test-ports',
    definePorts(node) {
      if (node.type !== 'task') return [];
      return [
        { id: 'in', role: 'target', side: 'left', offset: 0.5 },
        { id: 'out', role: 'source', side: 'right', offset: 0.5 },
      ];
    },
  });
  const host = createPluginHost();
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(portContribution),
    host.install(commandPlugin),
    host.install(historyPlugin),
    host.install(sessionPlugin),
    host.install(
      createRendererPlugin(() =>
        createSvgRenderer({
          target,
          edgeHitTolerance: 6,
          connectionAnchorHitTolerance: 8,
        }),
      ),
    ),
    host.install(interactionPlugin),
    host.install(consumer),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  if (!kernel || !session || !commands) throw new Error('Expected live nested runtime services.');

  const groupZ = nodeId('group-z');
  const childA = nodeId('child-a');
  const childB = nodeId('child-b');
  const edgeAB = edgeId('edge-ab');

  kernel.transact((tx) => {
    tx.nodes.add({
      id: groupZ,
      type: 'group',
      position: { x: 20, y: 20 },
      size: { width: 400, height: 240 },
      data: null,
    });
    tx.nodes.add({
      id: childA,
      type: 'task',
      position: { x: 60, y: 80 },
      size: { width: 100, height: 60 },
      parentId: groupZ,
      data: null,
    });
    tx.nodes.add({
      id: childB,
      type: 'task',
      position: { x: 260, y: 80 },
      size: { width: 100, height: 60 },
      parentId: groupZ,
      data: null,
    });
    tx.edges.add({
      id: edgeAB,
      type: 'flow',
      source: { nodeId: childA, portId: 'out' },
      target: { nodeId: childB, portId: 'in' },
      data: null,
    });
  });

  liveNestedState = { host, kernel, session, commands, target };
  return {
    layerClasses: getLayerClasses(target),
    containers: getLayerIds(target, '.nodebraid-renderer-svg__containers', 'data-nodebraid-node-id'),
    leaves: getLayerIds(target, '.nodebraid-renderer-svg__nodes', 'data-nodebraid-node-id'),
  };
}

export function readLiveNestedInteraction(): {
  readonly selection: { readonly nodeIds: readonly string[]; readonly edgeIds: readonly string[] };
  readonly nodePositions: Record<string, { readonly x: number; readonly y: number }>;
  readonly domPositions: Record<string, { readonly x: string | null; readonly y: string | null }>;
  readonly edgeIds: readonly string[];
  readonly layerClasses: (string | null)[];
} {
  if (!liveNestedState) throw new Error('Live nested interaction state is not mounted.');
  const { kernel, session, target } = liveNestedState;
  const snapshot = kernel.read().snapshot;
  const nodePositions: Record<string, { readonly x: number; readonly y: number }> = {};
  const domPositions: Record<string, { readonly x: string | null; readonly y: string | null }> = {};
  for (const node of snapshot.nodes) {
    nodePositions[node.id] = { x: node.position.x, y: node.position.y };
    const el = target.querySelector(`[data-nodebraid-node-id="${node.id}"]`);
    domPositions[node.id] = { x: el?.getAttribute('x') ?? null, y: el?.getAttribute('y') ?? null };
  }
  return {
    selection: session.getSnapshot().selection,
    nodePositions,
    domPositions,
    edgeIds: snapshot.edges.map((edge) => edge.id),
    layerClasses: getLayerClasses(target),
  };
}

export async function undoLiveNestedInteraction(): Promise<void> {
  if (!liveNestedState) throw new Error('Live nested interaction state is not mounted.');
  await liveNestedState.commands.execute(undoCommand, undefined);
}

export async function redoLiveNestedInteraction(): Promise<void> {
  if (!liveNestedState) throw new Error('Live nested interaction state is not mounted.');
  await liveNestedState.commands.execute(redoCommand, undefined);
}

export async function teardownLiveNestedInteraction(): Promise<void> {
  const current = liveNestedState;
  liveNestedState = undefined;
  if (!current) return;
  await current.host.dispose();
  current.target.remove();
}
