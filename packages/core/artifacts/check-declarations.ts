import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectDeclarations } from '../../../scripts/collect-declarations';

const forbiddenCordisImport = /(?:from\s+|import\()["']cordis["']/;
const forbiddenCordisType = /\b(?:Context|CordisError|Effect|Fiber|FiberState)\b/;

const coreDist = fileURLToPath(new URL('../dist/', import.meta.url));
const canvasFragmentDist = fileURLToPath(new URL('../../canvas-fragment/dist/', import.meta.url));
const documentDist = fileURLToPath(new URL('../../document/dist/', import.meta.url));
const diagnosticsDist = fileURLToPath(new URL('../../diagnostics/dist/', import.meta.url));
const edgeRoutingDist = fileURLToPath(new URL('../../edge-routing/dist/', import.meta.url));
const interactionApiDist = fileURLToPath(new URL('../../interaction-api/dist/', import.meta.url));
const kernelDist = fileURLToPath(new URL('../../kernel/dist/', import.meta.url));
const layoutApiDist = fileURLToPath(new URL('../../layout-api/dist/', import.meta.url));
const pluginArrangeDist = fileURLToPath(new URL('../../plugin-arrange/dist/', import.meta.url));
const pluginCommandDist = fileURLToPath(new URL('../../plugin-command/dist/', import.meta.url));
const pluginClipboardDist = fileURLToPath(new URL('../../plugin-clipboard/dist/', import.meta.url));
const pluginDuplicateSelectionDist = fileURLToPath(new URL('../../plugin-duplicate-selection/dist/', import.meta.url));
const pluginGroupingDist = fileURLToPath(new URL('../../plugin-grouping/dist/', import.meta.url));
const pluginHistoryDist = fileURLToPath(new URL('../../plugin-history/dist/', import.meta.url));
const pluginInteractionDist = fileURLToPath(new URL('../../plugin-interaction/dist/', import.meta.url));
const pluginKernelDist = fileURLToPath(new URL('../../plugin-kernel/dist/', import.meta.url));
const pluginNodeEditingDist = fileURLToPath(new URL('../../plugin-node-editing/dist/', import.meta.url));
const pluginPortDist = fileURLToPath(new URL('../../plugin-port/dist/', import.meta.url));
const pluginRendererDist = fileURLToPath(new URL('../../plugin-renderer/dist/', import.meta.url));
const pluginSessionDist = fileURLToPath(new URL('../../plugin-session/dist/', import.meta.url));
const pluginLayoutDist = fileURLToPath(new URL('../../plugin-layout/dist/', import.meta.url));
const pluginValidationDist = fileURLToPath(new URL('../../plugin-validation/dist/', import.meta.url));
const presetBasicDist = fileURLToPath(new URL('../../preset-basic/dist/', import.meta.url));
const portApiDist = fileURLToPath(new URL('../../port-api/dist/', import.meta.url));
const rendererApiDist = fileURLToPath(new URL('../../renderer-api/dist/', import.meta.url));
const rendererSvgDist = fileURLToPath(new URL('../../renderer-svg/dist/', import.meta.url));
const runtimeDist = fileURLToPath(new URL('../../runtime-cordis/dist/', import.meta.url));
const sessionApiDist = fileURLToPath(new URL('../../session-api/dist/', import.meta.url));
const spatialIndexDist = fileURLToPath(new URL('../../spatial-index/dist/', import.meta.url));
const validationApiDist = fileURLToPath(new URL('../../validation-api/dist/', import.meta.url));
const coreDeclaration = await readFile(join(coreDist, 'index.d.ts'), 'utf8');
const declarationFiles = await Promise.all([
  collectDeclarations(coreDist),
  collectDeclarations(canvasFragmentDist),
  collectDeclarations(diagnosticsDist),
  collectDeclarations(documentDist),
  collectDeclarations(edgeRoutingDist),
  collectDeclarations(interactionApiDist),
  collectDeclarations(kernelDist),
  collectDeclarations(layoutApiDist),
  collectDeclarations(pluginArrangeDist),
  collectDeclarations(pluginCommandDist),
  collectDeclarations(pluginClipboardDist),
  collectDeclarations(pluginDuplicateSelectionDist),
  collectDeclarations(pluginGroupingDist),
  collectDeclarations(pluginHistoryDist),
  collectDeclarations(pluginInteractionDist),
  collectDeclarations(pluginKernelDist),
  collectDeclarations(pluginNodeEditingDist),
  collectDeclarations(pluginPortDist),
  collectDeclarations(pluginRendererDist),
  collectDeclarations(pluginSessionDist),
  collectDeclarations(pluginLayoutDist),
  collectDeclarations(pluginValidationDist),
  collectDeclarations(presetBasicDist),
  collectDeclarations(portApiDist),
  collectDeclarations(rendererApiDist),
  collectDeclarations(rendererSvgDist),
  collectDeclarations(runtimeDist),
  collectDeclarations(sessionApiDist),
  collectDeclarations(spatialIndexDist),
  collectDeclarations(validationApiDist),
]);

assert.match(coreDeclaration, /export \* from '@nodebraid\/canvas-fragment';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/diagnostics';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/edge-routing';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/interaction-api';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/kernel';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/layout-api';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/plugin-arrange';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/plugin-command';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/plugin-clipboard';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/plugin-duplicate-selection';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/plugin-grouping';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/plugin-history';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/plugin-interaction';/);
const pluginInteractionDeclaration = await readFile(join(pluginInteractionDist, 'index.d.ts'), 'utf8');
assert.match(pluginInteractionDeclaration, /AutoPanConfig/);
assert.match(pluginInteractionDeclaration, /BoxSelectionMode/);
assert.match(pluginInteractionDeclaration, /BoxSelectionConfig/);
assert.match(pluginInteractionDeclaration, /DEFAULT_MIN_NODE_SIZE/);
assert.match(pluginInteractionDeclaration, /resizeNodeCommand/);
assert.match(pluginInteractionDeclaration, /ResizeNodeInput/);
assert.match(pluginInteractionDeclaration, /ResizeNodeResult/);
assert.match(pluginInteractionDeclaration, /updateEdgeWaypointsCommand/);
assert.match(pluginInteractionDeclaration, /UpdateEdgeWaypointsInput/);
assert.match(pluginInteractionDeclaration, /UpdateEdgeWaypointsResult/);
const interactionApiDeclaration = await readFile(join(interactionApiDist, 'index.d.ts'), 'utf8');
assert.match(interactionApiDeclaration, /NodeResizeInteractionProjection/);
assert.match(interactionApiDeclaration, /EdgeWaypointDragInteractionProjection/);
const rendererApiDeclaration = await readFile(join(rendererApiDist, 'index.d.ts'), 'utf8');
assert.match(rendererApiDeclaration, /ResizeHandle/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/plugin-kernel';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/plugin-port';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/plugin-renderer';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/plugin-session';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/plugin-layout';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/plugin-validation';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/preset-basic';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/port-api';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/renderer-api';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/runtime-cordis';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/session-api';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/spatial-index';/);
assert.match(coreDeclaration, /export \* from '@nodebraid\/validation-api';/);
assert.doesNotMatch(coreDeclaration, /@nodebraid\/layout-(?:dagre|elk)/);
assert.doesNotMatch(coreDeclaration, /export \* from '@nodebraid\/renderer-svg'/);
assert.doesNotMatch(coreDeclaration, /\bcreateSvgRenderer\b/);
assert.match(coreDeclaration, /exportSvgSnapshot/);
assert.match(coreDeclaration, /exportPngSnapshot/);
assert.doesNotMatch(coreDeclaration, /@nodebraid\/renderer-canvas2d/);
for (const declaration of declarationFiles.flat()) {
  assert.doesNotMatch(declaration.contents, forbiddenCordisImport, declaration.path);
  assert.doesNotMatch(declaration.contents, forbiddenCordisType, declaration.path);
}

// Use the package name only after build output exists; source-relative tests cover behavior earlier in `bun run check`.
const corePackageName = '@nodebraid/core';
const corePackage = (await import(corePackageName)) as typeof import('../src/index');
const kernel = corePackage.createCanvasKernel();
assert.equal(kernel.read().snapshot.revision, 0);
assert.equal(typeof corePackage.canvasNodesEqual, 'function');
assert.equal(typeof corePackage.canvasEdgesEqual, 'function');
assert.equal(typeof corePackage.getNodeParent, 'function');
assert.equal(typeof corePackage.getNodeAncestors, 'function');
assert.equal(typeof corePackage.getNodeDescendants, 'function');
assert.equal(typeof corePackage.getRootNodes, 'function');
assert.equal(typeof corePackage.getPredecessors, 'function');
assert.equal(typeof corePackage.getSuccessors, 'function');
assert.equal(typeof corePackage.getEdgesByPort, 'function');
assert.equal(typeof corePackage.getEdgesBetween, 'function');
assert.equal(typeof corePackage.topologicalSort, 'function');
assert.equal(typeof corePackage.findDirectedCycles, 'function');
assert.equal(typeof corePackage.getConnectedComponents, 'function');
assert.deepEqual(corePackage.topologicalSort(kernel.read()), { order: [], hasCycle: false, remaining: [] });
assert.ok(corePackage.NodeBraidError);
const documentCodec = { format: 'artifact/null-v1', encode: () => 'null', decode: () => null };
const documentText = corePackage.serializeCanvasDocument(kernel.read().snapshot, documentCodec);
assert.deepEqual(corePackage.deserializeCanvasDocument(documentText, documentCodec), { nodes: [], edges: [] });
assert.deepEqual(
  corePackage.deserializeCanvasDocument(JSON.stringify({ ...JSON.parse(documentText), version: 0 }), documentCodec, {
    migrations: { 0: (envelope) => ({ ...envelope, version: 1 }) },
  }),
  { nodes: [], edges: [] },
);
assert.equal(corePackage.establishHistoryBaselineCommand.id, 'history.establish-baseline');
assert.equal(corePackage.diagnosticEvents.sinkFault, 'nodebraid.diagnostics.sink.fault');
assert.ok(corePackage.nodeEditingPlugin);
assert.equal(corePackage.createNodeCommand.id, 'node.create');
assert.equal(corePackage.updateNodeDataCommand.id, 'node.data.update');
assert.equal(corePackage.updateEdgeDataCommand.id, 'edge.data.update');
assert.ok(corePackage.groupingPlugin);
assert.equal(typeof corePackage.computeGroupBounds, 'function');
assert.equal(corePackage.groupNodesCommand.id, 'grouping.group');
assert.equal(corePackage.ungroupNodeCommand.id, 'grouping.ungroup');
assert.equal(corePackage.reparentNodesCommand.id, 'grouping.reparent');
assert.equal(typeof corePackage.GroupingError, 'function');
assert.ok(corePackage.kernelPlugin);
assert.ok(corePackage.kernelService);
assert.ok(corePackage.portPlugin);
assert.ok(corePackage.portService);
assert.equal(typeof corePackage.createPortContributionPlugin, 'function');
assert.ok(corePackage.validationPlugin);
assert.ok(corePackage.validationService);
assert.equal(typeof corePackage.createValidationRulePlugin, 'function');
assert.equal(typeof corePackage.ValidationError, 'function');
assert.equal(typeof corePackage.getNodeValidationIssues, 'function');
assert.equal(typeof corePackage.getEdgeValidationIssues, 'function');
assert.equal(typeof corePackage.hasValidationErrors, 'function');
assert.ok(corePackage.commandPlugin);
assert.ok(corePackage.commandService);
assert.equal(corePackage.copySelectionToClipboardCommand.id, 'clipboard.copy');
assert.equal(corePackage.cutSelectionCommand.id, 'clipboard.cut');
assert.equal(corePackage.pasteClipboardCommand.id, 'clipboard.paste');
assert.equal(typeof corePackage.createClipboardPlugin, 'function');
assert.equal(typeof corePackage.createClipboardShortcutPlugin, 'function');
assert.equal(corePackage.duplicateSelectionCommand.id, 'selection.duplicate');
assert.equal(typeof corePackage.createDuplicateSelectionPlugin, 'function');
assert.equal(typeof corePackage.createDuplicateSelectionShortcutPlugin, 'function');
assert.ok(corePackage.sessionPlugin);
assert.ok(corePackage.sessionService);
assert.equal(typeof corePackage.createWorldRect, 'function');
assert.equal(typeof corePackage.worldToScreen, 'function');
assert.equal(typeof corePackage.screenToWorld, 'function');
assert.equal(typeof corePackage.getVisibleWorldRect, 'function');
assert.equal(typeof corePackage.getNodesBounds, 'function');
assert.equal(typeof corePackage.zoomViewportAtPoint, 'function');
assert.equal(typeof corePackage.zoomViewportAtCenter, 'function');
assert.equal(typeof corePackage.centerViewportOnPoint, 'function');
assert.equal(typeof corePackage.clampViewport, 'function');
assert.equal(typeof corePackage.fitViewportToRect, 'function');
assert.equal(typeof corePackage.fitViewport, 'function');
assert.equal(typeof corePackage.RendererError, 'function');
assert.equal(typeof corePackage.createRendererPlugin, 'function');
assert.ok(corePackage.rendererService);
assert.equal(
  corePackage.rendererDiagnosticEvents.projectionListenerFault,
  'nodebraid.plugin.renderer.projection-listener.fault',
);
assert.equal(corePackage.defineCommand('artifact.command').id, 'artifact.command');
assert.ok(corePackage.historyGroupService);
assert.ok(corePackage.historyPlugin);
assert.ok(corePackage.historySavepointService);
assert.ok(corePackage.historyService);
assert.equal(corePackage.historyDiagnosticEvents.recordFilterFault, 'nodebraid.plugin.history.record-filter.fault');
assert.ok(corePackage.interactionPlugin);
assert.ok(corePackage.gridSnapService);
assert.ok(corePackage.interactionHoverService);
assert.ok(corePackage.interactionModeService);
assert.ok(corePackage.interactionToolService);
assert.equal(typeof corePackage.createBasicCanvasPlugin, 'function');
assert.equal(typeof corePackage.createHistoryShortcutPlugin, 'function');
assert.equal(corePackage.moveNodesCommand.id, 'interaction.nodes.move');
assert.equal(corePackage.resizeNodeCommand.id, 'interaction.node.resize');
assert.equal(corePackage.updateEdgeWaypointsCommand.id, 'interaction.edge.waypoints.update');
assert.deepEqual(corePackage.DEFAULT_MIN_NODE_SIZE, { width: 24, height: 24 });
assert.equal(corePackage.reconnectEdgeCommand.id, 'interaction.edge.reconnect');
assert.equal(corePackage.selectAllCommand.id, 'interaction.selection.select-all');
assert.equal(corePackage.interactionDiagnosticEvents.inputRejected, 'nodebraid.plugin.interaction.input.rejected');
assert.equal(corePackage.interactionDiagnosticEvents.entityActivated, 'nodebraid.plugin.interaction.entity.activated');
assert.equal(
  corePackage.interactionDiagnosticEvents.keyboardNavigationFault,
  'nodebraid.plugin.interaction.keyboard-navigation.fault',
);
assert.equal(corePackage.interactionDiagnosticEvents.modeFault, 'nodebraid.plugin.interaction.mode.fault');
assert.equal(corePackage.undoCommand.id, 'history.undo');
assert.equal(corePackage.redoCommand.id, 'history.redo');
assert.equal(typeof corePackage.assertLayoutCapabilities, 'function');
assert.equal(typeof corePackage.createLayoutInput, 'function');
assert.equal(typeof corePackage.defineLayoutEngine, 'function');
assert.equal(typeof corePackage.validateLayoutProposal, 'function');
assert.equal(typeof corePackage.LayoutError, 'function');
assert.equal(typeof corePackage.createLayoutPlugin, 'function');
assert.equal('dagreLayoutEngine' in corePackage, false);
assert.equal('elkLayoutEngine' in corePackage, false);
assert.equal('createElkLayoutEngine' in corePackage, false);
assert.equal('createSvgRenderer' in corePackage, false);
assert.equal('createCanvas2dRenderer' in corePackage, false);
assert.equal(typeof corePackage.planNodeArrangement, 'function');
assert.equal(corePackage.arrangeNodesCommand.id, 'arrange.nodes');
assert.ok(corePackage.arrangePlugin);
assert.equal(typeof corePackage.createArrowNudgePlugin, 'function');
assert.equal(typeof corePackage.ArrangeError, 'function');
assert.equal(typeof corePackage.exportSvgSnapshot, 'function');
assert.equal(typeof corePackage.exportPngSnapshot, 'function');
assert.equal(typeof corePackage.SvgRendererError, 'function');
const spatialIndex = corePackage.createSpatialIndex<string>();
spatialIndex.insert({ id: 'node-a', bounds: { minX: 0, minY: 0, maxX: 10, maxY: 10 } });
assert.deepEqual(spatialIndex.queryPoint({ x: 5, y: 5 }), ['node-a']);
assert.equal(typeof corePackage.routeEdge, 'function');
assert.equal(typeof corePackage.distanceToEdgeRoute, 'function');
assert.equal(typeof corePackage.EdgeRoutingError, 'function');
