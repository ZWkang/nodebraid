import { runBoundaryCaptureCases } from './boundary-capture.entry';
import { runLifecycleHardeningCases } from './lifecycle-hardening.entry';
import { runNodeContentCases } from './node-content.entry';
import { runNodeResizeCases } from './node-resize.entry';
import { runEdgeWaypointsCases } from './edge-waypoints.entry';
import { runEdgePresentationCases } from './edge-presentation.entry';
import { runLargeGraphIndexingCases } from './large-graph-indexing.entry';
import { runOverlayProjectionCases } from './overlay-projection.entry';
import { runPortPlacementCases } from './port-placement.entry';
import { runTransientOverlayCases } from './transient-overlay.entry';
import { runSemanticInputCursorCases } from './semantic-input-cursor.entry';
import { runViewportCullingCases } from './viewport-culling.entry';
import { runDecorationsBackgroundEdgeStyleCases } from './decorations-background-edge-style.entry';
import { runOffscreenExportCases } from './offscreen-export.entry';
import { runAccessibilityCases } from './accessibility.entry';
import { runWorkflowDragConnectCases } from './workflow-drag-connect.entry';
import {
  readLiveNestedInteraction,
  redoLiveNestedInteraction,
  runNestedHierarchyCases,
  setupLiveNestedInteraction,
  teardownLiveNestedInteraction,
  undoLiveNestedInteraction,
} from './nested-hierarchy.entry';
import {
  cleanupSelectAllBrowserScenario,
  readSelectAllBrowserScenario,
  registerCustomSelectAllShortcut,
  resetSelectAllBrowserScenario,
  setupSelectAllBrowserScenario,
} from './select-all.entry';
import {
  cleanupKeyboardShortcutsBrowserScenario,
  focusKeyboardShortcutsCanvas,
  focusKeyboardShortcutsNativeInput,
  readKeyboardShortcutsBrowserScenario,
  registerCustomBackspaceOverride,
  selectKeyboardShortcutsNode,
  setKeyboardShortcutsMode,
  setupKeyboardShortcutsBrowserScenario,
} from './keyboard-shortcuts.entry';
import {
  setupTouchAndWheelScenario,
  readTouchAndWheelScenario,
  selectTouchAndWheelEdge,
  disposeTouchAndWheelInteraction,
  teardownTouchAndWheelScenario,
} from './touch-and-wheel.entry';
import {
  setupAutoPanAxisLockBoxSelectionScenario,
  readAutoPanAxisLockBoxSelectionScenario,
  setAutoPanScenarioMode,
  waitForAutoPanViewportX,
  waitAnimationFrames,
  teardownAutoPanAxisLockBoxSelectionScenario,
} from './auto-pan-axis-lock-box-selection.entry';
import {
  runInteractionGeometryValueCases,
  runInteractionGeometryArrayCases,
  runInteractionGeometryMetadataCases,
} from './interaction-geometry-values.entry';
import {
  setupPolicyCase,
  readPolicyCase,
  cleanupPolicyCase,
  policyConstructorFailure,
} from './dom-policy-capture.entry';

declare global {
  var __nodebraidRendererSvgBoundaryCaptureCases: typeof runBoundaryCaptureCases;
  var __nodebraidRendererSvgLifecycleHardeningCases: typeof runLifecycleHardeningCases;
  var __nodebraidRendererSvgNodeContentCases: typeof runNodeContentCases;
  var __nodebraidRendererSvgNodeResizeCases: typeof runNodeResizeCases;
  var __nodebraidRendererSvgEdgeWaypointsCases: typeof runEdgeWaypointsCases;
  var __nodebraidRendererSvgEdgePresentationCases: typeof runEdgePresentationCases;
  var __nodebraidRendererSvgLargeGraphIndexingCases: typeof runLargeGraphIndexingCases;
  var __nodebraidRendererSvgOverlayProjectionCases: typeof runOverlayProjectionCases;
  var __nodebraidRendererSvgPortPlacementCases: typeof runPortPlacementCases;
  var __nodebraidRendererSvgTransientOverlayCases: typeof runTransientOverlayCases;
  var __nodebraidRendererSvgSemanticInputCursorCases: typeof runSemanticInputCursorCases;
  var __nodebraidRendererSvgViewportCullingCases: typeof runViewportCullingCases;
  var __nodebraidRendererSvgDecorationsBackgroundEdgeStyleCases: typeof runDecorationsBackgroundEdgeStyleCases;
  var __nodebraidRendererSvgOffscreenExportCases: typeof runOffscreenExportCases;
  var __nodebraidRendererSvgAccessibilityCases: typeof runAccessibilityCases;
  var __nodebraidRendererSvgWorkflowDragConnectCases: typeof runWorkflowDragConnectCases;
  var __nodebraidRendererSvgNestedHierarchyCases: typeof runNestedHierarchyCases;
  var __nodebraidNestedLiveSetup: typeof setupLiveNestedInteraction;
  var __nodebraidNestedLiveRead: typeof readLiveNestedInteraction;
  var __nodebraidNestedLiveUndo: typeof undoLiveNestedInteraction;
  var __nodebraidNestedLiveRedo: typeof redoLiveNestedInteraction;
  var __nodebraidNestedLiveTeardown: typeof teardownLiveNestedInteraction;
  var __nodebraidSelectAllSetup: typeof setupSelectAllBrowserScenario;
  var __nodebraidSelectAllReset: typeof resetSelectAllBrowserScenario;
  var __nodebraidSelectAllRegisterCustom: typeof registerCustomSelectAllShortcut;
  var __nodebraidSelectAllRead: typeof readSelectAllBrowserScenario;
  var __nodebraidSelectAllCleanup: typeof cleanupSelectAllBrowserScenario;
  var __nodebraidKbShortcutsSetup: typeof setupKeyboardShortcutsBrowserScenario;
  var __nodebraidKbShortcutsSelectNode: typeof selectKeyboardShortcutsNode;
  var __nodebraidKbShortcutsSetMode: typeof setKeyboardShortcutsMode;
  var __nodebraidKbShortcutsFocusInput: typeof focusKeyboardShortcutsNativeInput;
  var __nodebraidKbShortcutsFocusCanvas: typeof focusKeyboardShortcutsCanvas;
  var __nodebraidKbShortcutsRegisterCustomBackspace: typeof registerCustomBackspaceOverride;
  var __nodebraidKbShortcutsRead: typeof readKeyboardShortcutsBrowserScenario;
  var __nodebraidKbShortcutsCleanup: typeof cleanupKeyboardShortcutsBrowserScenario;
  var __nodebraidTouchWheelSetup: typeof setupTouchAndWheelScenario;
  var __nodebraidTouchWheelRead: typeof readTouchAndWheelScenario;
  var __nodebraidTouchWheelSelectEdge: typeof selectTouchAndWheelEdge;
  var __nodebraidTouchWheelDisposeInteraction: typeof disposeTouchAndWheelInteraction;
  var __nodebraidTouchWheelTeardown: typeof teardownTouchAndWheelScenario;
  var __nodebraidAutoPanSetup: typeof setupAutoPanAxisLockBoxSelectionScenario;
  var __nodebraidAutoPanRead: typeof readAutoPanAxisLockBoxSelectionScenario;
  var __nodebraidAutoPanSetMode: typeof setAutoPanScenarioMode;
  var __nodebraidAutoPanWait: typeof waitForAutoPanViewportX;
  var __nodebraidAutoPanWaitFrames: typeof waitAnimationFrames;
  var __nodebraidAutoPanTeardown: typeof teardownAutoPanAxisLockBoxSelectionScenario;
}
globalThis.__nodebraidRendererSvgBoundaryCaptureCases = runBoundaryCaptureCases;
globalThis.__nodebraidRendererSvgLifecycleHardeningCases = runLifecycleHardeningCases;
globalThis.__nodebraidRendererSvgNodeContentCases = runNodeContentCases;
globalThis.__nodebraidRendererSvgNodeResizeCases = runNodeResizeCases;
globalThis.__nodebraidRendererSvgEdgeWaypointsCases = runEdgeWaypointsCases;
globalThis.__nodebraidRendererSvgEdgePresentationCases = runEdgePresentationCases;
globalThis.__nodebraidRendererSvgLargeGraphIndexingCases = runLargeGraphIndexingCases;
globalThis.__nodebraidRendererSvgOverlayProjectionCases = runOverlayProjectionCases;
globalThis.__nodebraidRendererSvgPortPlacementCases = runPortPlacementCases;
globalThis.__nodebraidRendererSvgTransientOverlayCases = runTransientOverlayCases;
globalThis.__nodebraidRendererSvgSemanticInputCursorCases = runSemanticInputCursorCases;
globalThis.__nodebraidRendererSvgViewportCullingCases = runViewportCullingCases;
globalThis.__nodebraidRendererSvgDecorationsBackgroundEdgeStyleCases = runDecorationsBackgroundEdgeStyleCases;
globalThis.__nodebraidRendererSvgOffscreenExportCases = runOffscreenExportCases;
globalThis.__nodebraidRendererSvgAccessibilityCases = runAccessibilityCases;
globalThis.__nodebraidRendererSvgWorkflowDragConnectCases = runWorkflowDragConnectCases;
globalThis.__nodebraidRendererSvgNestedHierarchyCases = runNestedHierarchyCases;
globalThis.__nodebraidNestedLiveSetup = setupLiveNestedInteraction;
globalThis.__nodebraidNestedLiveRead = readLiveNestedInteraction;
globalThis.__nodebraidNestedLiveUndo = undoLiveNestedInteraction;
globalThis.__nodebraidNestedLiveRedo = redoLiveNestedInteraction;
globalThis.__nodebraidNestedLiveTeardown = teardownLiveNestedInteraction;
globalThis.__nodebraidSelectAllSetup = setupSelectAllBrowserScenario;
globalThis.__nodebraidSelectAllReset = resetSelectAllBrowserScenario;
globalThis.__nodebraidSelectAllRegisterCustom = registerCustomSelectAllShortcut;
globalThis.__nodebraidSelectAllRead = readSelectAllBrowserScenario;
globalThis.__nodebraidSelectAllCleanup = cleanupSelectAllBrowserScenario;
globalThis.__nodebraidKbShortcutsSetup = setupKeyboardShortcutsBrowserScenario;
globalThis.__nodebraidKbShortcutsSelectNode = selectKeyboardShortcutsNode;
globalThis.__nodebraidKbShortcutsSetMode = setKeyboardShortcutsMode;
globalThis.__nodebraidKbShortcutsFocusInput = focusKeyboardShortcutsNativeInput;
globalThis.__nodebraidKbShortcutsFocusCanvas = focusKeyboardShortcutsCanvas;
globalThis.__nodebraidKbShortcutsRegisterCustomBackspace = registerCustomBackspaceOverride;
globalThis.__nodebraidKbShortcutsRead = readKeyboardShortcutsBrowserScenario;
globalThis.__nodebraidKbShortcutsCleanup = cleanupKeyboardShortcutsBrowserScenario;
globalThis.__nodebraidTouchWheelSetup = setupTouchAndWheelScenario;
globalThis.__nodebraidTouchWheelRead = readTouchAndWheelScenario;
globalThis.__nodebraidTouchWheelSelectEdge = selectTouchAndWheelEdge;
globalThis.__nodebraidTouchWheelDisposeInteraction = disposeTouchAndWheelInteraction;
globalThis.__nodebraidTouchWheelTeardown = teardownTouchAndWheelScenario;
globalThis.__nodebraidAutoPanSetup = setupAutoPanAxisLockBoxSelectionScenario;
globalThis.__nodebraidAutoPanRead = readAutoPanAxisLockBoxSelectionScenario;
globalThis.__nodebraidAutoPanSetMode = setAutoPanScenarioMode;
globalThis.__nodebraidAutoPanWait = waitForAutoPanViewportX;
globalThis.__nodebraidAutoPanWaitFrames = waitAnimationFrames;
globalThis.__nodebraidAutoPanTeardown = teardownAutoPanAxisLockBoxSelectionScenario;
// Public-seam browser scenarios for the complete SVG Renderer contract.
import { createCanvasKernel, edgeId, nodeId, type EdgeEndpoint } from '@nodebraid/kernel';
import type { DiagnosticEvent, DiagnosticFault } from '@nodebraid/diagnostics';
import { interactionPlugin } from '@nodebraid/plugin-interaction';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import { historyPlugin, redoCommand, undoCommand } from '@nodebraid/plugin-history';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPortContributionPlugin, portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin, rendererService, type RendererService } from '@nodebraid/plugin-renderer';
import { sessionPlugin, sessionService, type SessionService } from '@nodebraid/plugin-session';
import { RendererError, type CanvasRenderer, type RendererInput } from '@nodebraid/renderer-api';
import { createPluginHost, definePlugin, type PluginInstallation } from '@nodebraid/runtime-cordis';

import { createSvgRenderer, type SvgRendererConfig } from '../src';

interface FirstNodeResult {
  readonly callerContentPreserved: boolean;
  readonly targetChildOrder: readonly string[];
  readonly projectionClass: string | null;
  readonly layerClasses: readonly (string | null)[];
  readonly node: Readonly<{
    tagName: string;
    id: string | null;
    x: string | null;
    y: string | null;
    width: string | null;
    height: string | null;
  }>;
}

interface ConnectionAnchorResult {
  readonly layerClasses: readonly (string | null)[];
  readonly anchors: readonly Readonly<{
    nodeId: string | null;
    role: string | null;
    cx: string | null;
    cy: string | null;
  }>[];
  readonly sourceHit: unknown;
}

interface PortProjectionResult {
  readonly ports: readonly Readonly<{
    nodeId: string | null;
    portId: string | null;
    role: string | null;
    cx: string | null;
    cy: string | null;
  }>[];
  readonly nodeAnchorCount: number;
  readonly edge: Readonly<{
    x1: string | null;
    y1: string | null;
    x2: string | null;
    y2: string | null;
  }>;
  readonly sourceHit: unknown;
}

interface ConnectionProjectionRollbackResult {
  readonly sameErrorIdentity: boolean;
  readonly receivedName: string | null;
  readonly receivedMessage: string | null;
  readonly aggregateErrorCount: number;
  readonly x2: string | null;
  readonly y2: string | null;
}

interface ConnectionProjectionEvidenceResult {
  readonly copiedX2: string | null;
  readonly baselineError: GeometryErrorResult['error'];
}

interface ConnectionAnchorLinearCommitResult {
  readonly boundedIdentityReads: boolean;
  readonly anchorCount: number;
  readonly edgeCount: number;
}

interface FirstInteractionProjectionResult {
  readonly previewPosition: Readonly<{ x: string | null; y: string | null }>;
  readonly documentPosition: Readonly<{ x: number; y: number }>;
}

interface InteractionProjectionClearResult {
  readonly previewX: string | null;
  readonly restoredX: string | null;
  readonly preservedNodeIdentity: boolean;
}

interface InteractionProjectionReplacementResult {
  readonly afterNodeReplacement: Readonly<{
    nodeAX: string | null;
    nodeBX: string | null;
    formerNodeAHit: unknown;
  }>;
  readonly afterViewportReplacement: Readonly<{
    nodeAX: string | null;
    nodeBX: string | null;
    transform: string | null;
  }>;
  readonly afterNodeFromViewport: Readonly<{
    nodeAX: string | null;
    nodeBX: string | null;
    transform: string | null;
  }>;
}

interface InteractionProjectionResetResult {
  readonly nodeX: string | null;
  readonly stableHit: unknown;
  readonly formerPreviewHit: unknown;
}

interface InteractionProjectionEdgeResult {
  readonly sourceX: string | null;
  readonly sourceY: string | null;
  readonly targetX: string | null;
  readonly targetY: string | null;
}

interface ViewportInteractionProjectionResult {
  readonly previewTransform: string | null;
  readonly sessionViewport: Readonly<{ x: number; y: number; zoom: number }>;
}

interface ViewportInteractionInvalidationResult {
  readonly transform: string | null;
  readonly hit: unknown;
}

interface InteractionProjectionHitResult {
  readonly hit: unknown;
}

interface InteractionProjectionIsolationResult {
  readonly nodeX: string | null;
  readonly hit: unknown;
}

interface RuntimeInteractionProjectionResult {
  readonly previewX: string | null;
  readonly restoredX: string | null;
}

interface SelectionInteractionResult {
  readonly nodeIds: readonly string[];
  readonly edgeIds: readonly string[];
}

interface BoxSelectionInteractionResult {
  readonly revision: number;
  readonly selection: SelectionInteractionResult;
  readonly marquee: Readonly<{
    x: string | null;
    y: string | null;
    width: string | null;
    height: string | null;
  }> | null;
}

interface BoxSelectionLifecycleResult {
  readonly installationStatus: string;
  readonly rootPresent: boolean;
  readonly marqueePresent: boolean;
  readonly pointerCaptured: boolean;
}

interface NodeDragInteractionResult {
  readonly previewPosition: Readonly<{ x: string | null; y: string | null }>;
  readonly documentPosition: Readonly<{ x: number; y: number }>;
}

interface ConnectionInteractionResult {
  readonly revision: number;
  readonly edgeIds: readonly string[];
  readonly preview: Readonly<{
    x1: string | null;
    y1: string | null;
    x2: string | null;
    y2: string | null;
    target: string | null;
  }> | null;
}

interface MultiNodeDragInteractionResult {
  readonly previewPositions: readonly Readonly<{ id: string; x: string | null; y: string | null }>[];
  readonly documentPositions: readonly Readonly<{ id: string; x: number; y: number }>[];
}

interface CompatibleNodeDragInteractionResult {
  readonly previewNode: Readonly<{
    x: string | null;
    y: string | null;
    width: string | null;
    height: string | null;
  }>;
  readonly documentNode: Readonly<{
    position: Readonly<{ x: number; y: number }>;
    size: Readonly<{ width: number; height: number }> | null;
    data: unknown;
  }>;
}

interface ViewportPanInteractionResult {
  readonly transform: string | null;
  readonly viewport: Readonly<{ x: number; y: number; zoom: number }>;
}

interface FirstEdgeResult {
  readonly layerClasses: readonly (string | null)[];
  readonly edgeIds: readonly (string | null)[];
  readonly nodeIds: readonly (string | null)[];
  readonly edge: Readonly<{
    tagName: string;
    id: string | null;
    x1: string | null;
    y1: string | null;
    x2: string | null;
    y2: string | null;
  }>;
}

interface GeometryErrorResult {
  readonly error: Readonly<{
    name: string;
    domain: string;
    code: string;
    details: unknown;
  }> | null;
  readonly projectionUnchanged: boolean;
}

interface FirstCommitResult {
  readonly preservedNodeIdentity: boolean;
  readonly node: Readonly<{
    x: string | null;
    y: string | null;
    width: string | null;
    height: string | null;
  }>;
}

interface AddRemoveCommitResult {
  readonly nodeIds: readonly (string | null)[];
  readonly edgeIds: readonly (string | null)[];
  readonly preservedNodeIdentity: boolean;
  readonly preservedEdgeIdentity: boolean;
}

interface EdgeReplaceResult {
  readonly preservedEdgeIdentity: boolean;
  readonly x2: string | null;
  readonly y2: string | null;
}

interface ContinuityResult {
  readonly withoutBaseline: GeometryErrorResult['error'];
  readonly duplicate: GeometryErrorResult['error'];
  readonly gap: GeometryErrorResult['error'];
  readonly resetReplacedNodeIdentity: boolean;
  readonly resetX: string | null;
}

interface DerivedEdgeResult {
  readonly preservedEdgeIdentity: boolean;
  readonly x1: string | null;
  readonly y1: string | null;
}

interface EvidenceErrorResult {
  readonly error: GeometryErrorResult['error'];
  readonly projectionUnchanged: boolean;
  readonly nodeX: string | null;
}

interface MalformedInteractionProjectionResult {
  readonly errors: readonly GeometryErrorResult['error'][];
  readonly nodeX: string | null;
}

interface InteractionProjectionRollbackResult {
  readonly sameErrorIdentity: boolean;
  readonly rollbackX: string | null;
  readonly rollbackTransform: string | null;
  readonly hit: unknown;
  readonly clearedX: string | null;
}

interface ChangeSetMismatchResult extends EvidenceErrorResult {
  readonly recoveredX: string | null;
}

interface SnapshotErrorResult extends EvidenceErrorResult {
  readonly recoveredNodeIds: readonly (string | null)[];
}

interface BaselineIsolationResult {
  readonly mutableShellWasIsolated: boolean;
  readonly dataOnlyPreservedIdentity: boolean;
  readonly dataOnlyPreservedDom: boolean;
  readonly nextCommitX: string | null;
}

interface SnapshotGraphResult {
  readonly duplicate: GeometryErrorResult['error'];
  readonly missingEndpoint: GeometryErrorResult['error'];
  readonly parentCycle: GeometryErrorResult['error'];
  readonly projectionUnchanged: boolean;
  readonly recoveredNodeIds: readonly (string | null)[];
}

interface RollbackSuccessResult {
  readonly sameErrorIdentity: boolean;
  readonly errorName: string | null;
  readonly errorMessage: string | null;
  readonly rollbackX: string | null;
  readonly recoveredX: string | null;
}

interface RollbackFailureResult {
  readonly aggregateName: string | null;
  readonly aggregateMessage: string | null;
  readonly aggregateErrorCount: number;
  readonly includesPrimaryError: boolean;
  readonly includesRollbackYError: boolean;
  readonly includesRollbackXError: boolean;
  readonly blockedCommit: GeometryErrorResult['error'];
  readonly blockedSession: GeometryErrorResult['error'];
  readonly blockedInput: GeometryErrorResult['error'];
  readonly inputCount: number;
  readonly resetX: string | null;
}

interface LayerRollbackResult {
  readonly sameErrorIdentity: boolean;
  readonly rollbackNodeIds: readonly (string | null)[];
  readonly restoredBIdentity: boolean;
  readonly restoredCIdentity: boolean;
  readonly recoveredNodeIds: readonly (string | null)[];
}

interface SessionProjectionResult {
  readonly transform: string | null;
  readonly selected: string | null;
}

interface SessionErrorResult {
  readonly error: GeometryErrorResult['error'];
  readonly transform: string | null;
}

interface SessionValidationResult {
  readonly dangling: GeometryErrorResult['error'];
  readonly nonCanonical: GeometryErrorResult['error'];
  readonly duplicate: GeometryErrorResult['error'];
  readonly invalidZoom: GeometryErrorResult['error'];
  readonly transform: string | null;
  readonly selectedA: string | null;
  readonly selectedB: string | null;
}

interface ResizeProjectionResult {
  readonly before: string | null;
  readonly after: string | null;
}

interface SessionCoherenceResult {
  readonly error: GeometryErrorResult['error'];
  readonly nodeRemainedAfterRejection: boolean;
  readonly nodeRemovedAfterSessionUpdate: boolean;
}

interface TargetUnavailableResult {
  readonly detached: GeometryErrorResult['error'];
  readonly zeroSize: GeometryErrorResult['error'];
  readonly singular: GeometryErrorResult['error'];
  readonly selectedAfterFailures: string | null;
  readonly recoveredTransform: string | null;
}

interface HitTestResult {
  readonly node: unknown;
  readonly edge: unknown;
  readonly canvas: unknown;
  readonly outside: unknown;
}

interface HitToleranceResult {
  readonly defaultNear: unknown;
  readonly configuredNear: unknown;
  readonly reverseOrder: unknown;
  readonly invalidPoint: GeometryErrorResult['error'];
}

interface WheelKeyboardPolicyResult {
  readonly inputs: readonly RendererInput[];
  readonly wheelDispatchResults: readonly boolean[];
  readonly keyboardDispatchResults: readonly boolean[];
  readonly contextMenuDispatchResult: boolean;
  readonly bubbled: Readonly<{ wheel: number; keyboard: number; contextMenu: number }>;
  readonly touchAction: string;
}

interface InputOrderResult {
  readonly order: readonly string[];
}

interface FocusResult {
  readonly addedTabIndex: string | null;
  readonly active: boolean;
  readonly scrollY: number;
  readonly restoredTabIndex: string | null;
}

interface FocusInputResult {
  readonly inputTypes: readonly string[];
}

interface PointerCaptureResult {
  readonly unknownBefore: GeometryErrorResult['error'];
  readonly sawDown: boolean;
  readonly sawOutsideMove: boolean;
  readonly sawUp: boolean;
  readonly capturedDuringDown: boolean;
  readonly capturedDuringUp: boolean;
  readonly capturedAfterUp: boolean;
  readonly afterUpError: GeometryErrorResult['error'];
}

interface PointerCleanupFailureResult {
  readonly nativeError: GeometryErrorResult['error'];
  readonly capturedAfterFailedUp: boolean;
  readonly captureAfterFailedUp: GeometryErrorResult['error'];
  readonly releaseAfterFailedUp: GeometryErrorResult['error'];
  readonly recapturedOnNextDown: boolean;
  readonly capturedAfterNextUp: boolean;
  readonly captureAfterNextUp: GeometryErrorResult['error'];
}

interface PointerDoubleFailureResult {
  readonly aggregateName: string | null;
  readonly aggregateMessage: string | null;
  readonly aggregateErrorCount: number;
  readonly handlingError: GeometryErrorResult['error'];
  readonly includesCleanupError: boolean;
  readonly captureAfterFailedUp: GeometryErrorResult['error'];
  readonly releaseAfterFailedUp: GeometryErrorResult['error'];
  readonly reservationReusable: boolean;
}

interface InputFaultResult {
  readonly order: readonly string[];
  readonly dispatchResult: boolean;
  readonly reentrantDispatchResult: boolean;
  readonly errorEventCount: number;
  readonly aggregateName: string | null;
  readonly aggregateErrorCount: number;
  readonly includesFirstError: boolean;
  readonly includesSecondError: boolean;
  readonly includesDispositionError: boolean;
}

interface DisposeLifecycleResult {
  readonly activeDuplicate: GeometryErrorResult['error'];
  readonly cleanupWindowDuplicate: GeometryErrorResult['error'];
  readonly sameDisposePromise: boolean;
  readonly staleUpdate: GeometryErrorResult['error'];
  readonly staleFocus: GeometryErrorResult['error'];
  readonly staleSubscribe: GeometryErrorResult['error'];
  readonly inputsAfterDisposeCall: number;
  readonly callerContentPreserved: boolean;
  readonly projectionRemoved: boolean;
  readonly tabIndexPreserved: string | null;
  readonly targetReusable: boolean;
}

interface DisposeFailureResult {
  readonly aggregateName: string | null;
  readonly aggregateMessage: string | null;
  readonly aggregateErrorCount: number;
  readonly includesListenerError: boolean;
  readonly includesProjectionError: boolean;
  readonly tabIndexRestored: boolean;
  readonly projectionRetained: boolean;
  readonly reservationError: GeometryErrorResult['error'];
}

interface RuntimeIntegrationResult {
  readonly initialNodeCount: number;
  readonly node: Readonly<{
    x: string | null;
    selected: string | null;
  }>;
  readonly transform: string | null;
  readonly hit: unknown;
  readonly activeAfterFocus: boolean;
  readonly forwardedInput: unknown;
  readonly resyncedNodeIds: readonly (string | null)[];
  readonly syncFaultCodes: readonly unknown[];
  readonly projectionRemoved: boolean;
  readonly staleService: GeometryErrorResult['error'];
}

interface RuntimeCaptureResult {
  readonly capturedThroughService: boolean;
  readonly sawOutsideMove: boolean;
  readonly capturedDuringUp: boolean;
  readonly releasedThroughService: boolean;
  readonly capturedAfterUp: boolean;
}

interface TargetAtomicCommitResult {
  readonly error: GeometryErrorResult['error'];
  readonly xAfterRejection: string | null;
  readonly recoveredX: string | null;
}

interface OperationRefreshResult {
  readonly before: string | null;
  readonly afterHitTest: string | null;
  readonly afterInput: string | null;
}

interface OwnerRealmResult {
  readonly nodeId: string | null;
  readonly projectionClass: string | null;
}

interface UnknownConfigResult {
  readonly root: GeometryErrorResult['error'];
  readonly input: GeometryErrorResult['error'];
  readonly policy: GeometryErrorResult['error'];
  readonly targetUnchanged: boolean;
}

interface MalformedUpdateResult {
  readonly nullUpdate: GeometryErrorResult['error'];
  readonly invalidQuery: GeometryErrorResult['error'];
  readonly nullCommit: GeometryErrorResult['error'];
  readonly projectionUnchanged: boolean;
}

interface MalformedCommitAttemptResult {
  readonly error: GeometryErrorResult['error'];
  readonly projectionUnchanged: boolean;
  readonly recoveredX: string | null;
}

interface MalformedChangeEvidenceResult {
  readonly nodePosition: MalformedCommitAttemptResult;
  readonly edgeSource: MalformedCommitAttemptResult;
  readonly missingNodeData: MalformedCommitAttemptResult;
  readonly missingEdgeData: MalformedCommitAttemptResult;
  readonly emptyChanges: MalformedCommitAttemptResult;
}

interface CommitSessionRollbackResult {
  readonly sameErrorIdentity: boolean;
  readonly rollbackX: string | null;
  readonly rollbackTransform: string | null;
  readonly recoveredX: string | null;
  readonly recoveredTransform: string | null;
}

interface ResetAtomicityResult {
  readonly layerSameErrorIdentity: boolean;
  readonly layerNodeIdentityRestored: boolean;
  readonly layerEdgeIdentityRestored: boolean;
  readonly layerRollbackX: string | null;
  readonly layerRecoveredX: string | null;
  readonly sessionSameErrorIdentity: boolean;
  readonly sessionNodeIdentityRestored: boolean;
  readonly sessionRollbackX: string | null;
  readonly sessionRollbackTransform: string | null;
  readonly sessionRecoveredX: string | null;
  readonly sessionRecoveredTransform: string | null;
}

interface ResizeObserverErrorResult {
  readonly sameErrorIdentity: boolean;
  readonly rollbackTransform: string | null;
  readonly successfulResizeTransform: string | null;
  readonly recoveredTransform: string | null;
}

interface ResizeObserverRollbackFailureResult {
  readonly aggregateName: string | null;
  readonly aggregateMessage: string | null;
  readonly aggregateErrorCount: number;
  readonly includesPrimaryError: boolean;
  readonly includesRollbackError: boolean;
  readonly blockedSession: GeometryErrorResult['error'];
  readonly recoveredTransform: string | null;
}

interface ResizeObserverMultipleErrorsResult {
  readonly aggregateName: string | null;
  readonly aggregateMessage: string | null;
  readonly aggregateErrorCount: number;
  readonly includesFirstError: boolean;
  readonly includesSecondError: boolean;
  readonly recoveredTransform: string | null;
}

declare global {
  var __nodebraidPolicySetup: typeof setupPolicyCase;
  var __nodebraidPolicyRead: typeof readPolicyCase;
  var __nodebraidPolicyCleanup: typeof cleanupPolicyCase;
  var __nodebraidPolicyFailure: typeof policyConstructorFailure;
  var __nodebraidRendererSvgToleranceCapture: typeof runToleranceCapture;
  var __nodebraidRendererSvgTicket01: () => Promise<FirstNodeResult>;
  var __nodebraidRendererSvgConnectionAnchors: () => Promise<ConnectionAnchorResult>;
  var __nodebraidRendererSvgConnectionProjectionRollback: () => Promise<ConnectionProjectionRollbackResult>;
  var __nodebraidRendererSvgConnectionProjectionEvidence: () => Promise<ConnectionProjectionEvidenceResult>;
  var __nodebraidRendererSvgConnectionAnchorLinearCommit: () => Promise<ConnectionAnchorLinearCommitResult>;
  var __nodebraidRendererSvgInteractionProjectionFirstNode: () => Promise<FirstInteractionProjectionResult>;
  var __nodebraidRendererSvgInteractionProjectionClear: () => Promise<InteractionProjectionClearResult>;
  var __nodebraidRendererSvgInteractionProjectionReplacement: () => Promise<InteractionProjectionReplacementResult>;
  var __nodebraidRendererSvgInteractionProjectionReset: () => Promise<InteractionProjectionResetResult>;
  var __nodebraidRendererSvgInteractionProjectionEdge: () => Promise<InteractionProjectionEdgeResult>;
  var __nodebraidRendererSvgViewportInteractionProjection: () => Promise<ViewportInteractionProjectionResult>;
  var __nodebraidRendererSvgViewportInteractionInvalidation: () => Promise<ViewportInteractionInvalidationResult>;
  var __nodebraidRendererSvgInteractionProjectionHit: () => Promise<InteractionProjectionHitResult>;
  var __nodebraidRendererSvgInteractionProjectionIsolation: () => Promise<InteractionProjectionIsolationResult>;
  var __nodebraidRendererSvgInteractionProjectionBaselineMismatch: () => Promise<EvidenceErrorResult>;
  var __nodebraidRendererSvgInteractionProjectionDuplicateNode: () => Promise<EvidenceErrorResult>;
  var __nodebraidRendererSvgInteractionProjectionInvalidPosition: () => Promise<EvidenceErrorResult>;
  var __nodebraidRendererSvgInteractionProjectionOrder: () => Promise<EvidenceErrorResult>;
  var __nodebraidRendererSvgInteractionProjectionEmpty: () => Promise<GeometryErrorResult>;
  var __nodebraidRendererSvgInteractionProjectionUnknownType: () => Promise<GeometryErrorResult>;
  var __nodebraidRendererSvgInteractionProjectionInvalidViewport: () => Promise<GeometryErrorResult>;
  var __nodebraidRendererSvgInteractionProjectionInvalidBoxSelection: () => Promise<GeometryErrorResult>;
  var __nodebraidRendererSvgInteractionProjectionMalformedShape: () => Promise<MalformedInteractionProjectionResult>;
  var __nodebraidRendererSvgInteractionProjectionRollback: () => Promise<InteractionProjectionRollbackResult>;
  var __nodebraidRendererSvgRuntimeInteractionProjection: () => Promise<RuntimeInteractionProjectionResult>;
  var __nodebraidRendererSvgSetupSelectionInteraction: () => Promise<void>;
  var __nodebraidRendererSvgReadSelectionInteraction: () => SelectionInteractionResult;
  var __nodebraidRendererSvgReadBoxSelectionInteraction: () => BoxSelectionInteractionResult;
  var __nodebraidRendererSvgMoveSelectionTarget: (x: number, y: number) => void;
  var __nodebraidRendererSvgDeleteSelectionNode: (id: string) => void;
  var __nodebraidRendererSvgSetSelectionViewport: (x: number, y: number, zoom: number) => void;
  var __nodebraidRendererSvgDisposeSelectionInteraction: () => Promise<BoxSelectionLifecycleResult>;
  var __nodebraidRendererSvgLoseSelectionRenderer: () => Promise<BoxSelectionLifecycleResult>;
  var __nodebraidRendererSvgTeardownSelectionInteraction: () => Promise<void>;
  var __nodebraidRendererSvgSetupNodeDragInteraction: () => Promise<void>;
  var __nodebraidRendererSvgReadNodeDragInteraction: () => NodeDragInteractionResult;
  var __nodebraidRendererSvgUndoNodeDragInteraction: () => Promise<void>;
  var __nodebraidRendererSvgRedoNodeDragInteraction: () => Promise<void>;
  var __nodebraidRendererSvgPrepareMultiNodeDragInteraction: () => void;
  var __nodebraidRendererSvgReadMultiNodeDragInteraction: () => MultiNodeDragInteractionResult;
  var __nodebraidRendererSvgUpdateNodeDragDataExternally: () => void;
  var __nodebraidRendererSvgReadCompatibleNodeDragInteraction: () => CompatibleNodeDragInteractionResult;
  var __nodebraidRendererSvgReadNodeDragInteractionEvents: () => readonly Readonly<{
    name: string;
    level: string;
    attributes: unknown;
  }>[];
  var __nodebraidRendererSvgMoveNodeDragExternally: () => void;
  var __nodebraidRendererSvgTeardownNodeDragInteraction: () => Promise<void>;
  var __nodebraidRendererSvgSetupConnectionInteraction: (enabled?: boolean, portAware?: boolean) => Promise<void>;
  var __nodebraidRendererSvgReadConnectionInteraction: () => ConnectionInteractionResult;
  var __nodebraidRendererSvgReadConnectionSelection: () => readonly string[];
  var __nodebraidRendererSvgReadConnectionViewport: () => Readonly<{ x: number; y: number; zoom: number }>;
  var __nodebraidRendererSvgUndoConnectionInteraction: () => Promise<void>;
  var __nodebraidRendererSvgRedoConnectionInteraction: () => Promise<void>;
  var __nodebraidRendererSvgDeleteConnectionSource: () => void;
  var __nodebraidRendererSvgDeleteConnectionTarget: () => void;
  var __nodebraidRendererSvgRemoveConnectionTargetPort: () => Promise<void>;
  var __nodebraidRendererSvgUpdateConnectionGeometry: () => void;
  var __nodebraidRendererSvgTeardownConnectionInteraction: () => Promise<void>;
  var __nodebraidRendererSvgSetupViewportPanInteraction: (configured?: boolean) => Promise<void>;
  var __nodebraidRendererSvgReadViewportPanInteraction: () => ViewportPanInteractionResult;
  var __nodebraidRendererSvgReadViewportPanInteractionEvents: () => readonly Readonly<{
    name: string;
    level: string;
    attributes: unknown;
  }>[];
  var __nodebraidRendererSvgResetViewportPanInteraction: () => void;
  var __nodebraidRendererSvgSetViewportPanExternally: () => void;
  var __nodebraidRendererSvgDisposeViewportPanInteraction: () => Promise<void>;
  var __nodebraidRendererSvgHasViewportPanPointerCapture: () => boolean;
  var __nodebraidRendererSvgTeardownViewportPanInteraction: () => Promise<void>;
  var __nodebraidRendererSvgSetupInteractionProjectionInput: () => Promise<void>;
  var __nodebraidRendererSvgReadInteractionProjectionInput: () => RendererInput | undefined;
  var __nodebraidRendererSvgTeardownInteractionProjectionInput: () => Promise<void>;
  var __nodebraidRendererSvgTicket02FirstEdge: () => Promise<FirstEdgeResult>;
  var __nodebraidRendererSvgPortProjection: () => Promise<PortProjectionResult>;
  var __nodebraidRendererSvgTicket02PortError: () => Promise<GeometryErrorResult>;
  var __nodebraidRendererSvgTicket02SelfLoopRouting: () => Promise<
    Readonly<{
      tagName: string;
      hasPath: boolean;
      hitEdgeId: string | null;
    }>
  >;
  var __nodebraidRendererSvgTicket02MissingSizeError: () => Promise<GeometryErrorResult>;
  var __nodebraidRendererSvgTicket03FirstCommit: () => Promise<FirstCommitResult>;
  var __nodebraidRendererSvgTicket03AddRemove: () => Promise<AddRemoveCommitResult>;
  var __nodebraidRendererSvgTicket03EdgeReplace: () => Promise<EdgeReplaceResult>;
  var __nodebraidRendererSvgTicket03Continuity: () => Promise<ContinuityResult>;
  var __nodebraidRendererSvgTicket04DerivedEdge: () => Promise<DerivedEdgeResult>;
  var __nodebraidRendererSvgTicket04BeforeMismatch: () => Promise<EvidenceErrorResult>;
  var __nodebraidRendererSvgTicket04ChangeSetMismatch: () => Promise<ChangeSetMismatchResult>;
  var __nodebraidRendererSvgTicket04SnapshotOrder: () => Promise<SnapshotErrorResult>;
  var __nodebraidRendererSvgTicket04BaselineIsolation: () => Promise<BaselineIsolationResult>;
  var __nodebraidRendererSvgTicket04SnapshotGraph: () => Promise<SnapshotGraphResult>;
  var __nodebraidRendererSvgTicket05RollbackSuccess: () => Promise<RollbackSuccessResult>;
  var __nodebraidRendererSvgTicket05RollbackFailure: () => Promise<RollbackFailureResult>;
  var __nodebraidRendererSvgTicket05LayerRollback: () => Promise<LayerRollbackResult>;
  var __nodebraidRendererSvgTicket06SessionProjection: () => Promise<SessionProjectionResult>;
  var __nodebraidRendererSvgTicket06BeforeBaseline: () => Promise<SessionErrorResult>;
  var __nodebraidRendererSvgTicket06SessionValidation: () => Promise<SessionValidationResult>;
  var __nodebraidRendererSvgTicket06ResizeProjection: () => Promise<ResizeProjectionResult>;
  var __nodebraidRendererSvgTicket06SessionCoherence: () => Promise<SessionCoherenceResult>;
  var __nodebraidRendererSvgTicket06TargetUnavailable: () => Promise<TargetUnavailableResult>;
  var __nodebraidRendererSvgTicket07FirstHits: () => Promise<HitTestResult>;
  var __nodebraidRendererSvgTicket07Tolerance: () => Promise<HitToleranceResult>;
  var __nodebraidRendererSvgTicket08SetupPointer: () => Promise<Readonly<{ x: number; y: number }>>;
  var __nodebraidRendererSvgTicket08ReadPointer: () => readonly RendererInput[];
  var __nodebraidRendererSvgTicket08TeardownPointer: () => Promise<void>;
  var __nodebraidRendererSvgTicket08WheelKeyboardPolicy: () => Promise<WheelKeyboardPolicyResult>;
  var __nodebraidRendererSvgTicket09InputOrder: () => Promise<InputOrderResult>;
  var __nodebraidRendererSvgTicket09Focus: () => Promise<FocusResult>;
  var __nodebraidRendererSvgInteractionFocusInput: () => Promise<FocusInputResult>;
  var __nodebraidRendererSvgTicket09SetupCapture: () => Promise<void>;
  var __nodebraidRendererSvgTicket09ReadCapture: () => PointerCaptureResult;
  var __nodebraidRendererSvgTicket09TeardownCapture: () => Promise<void>;
  var __nodebraidRendererSvgReviewSetupPointerCleanup: (failNativeRelease?: boolean) => Promise<void>;
  var __nodebraidRendererSvgReviewMakePointerTargetSingular: () => void;
  var __nodebraidRendererSvgReviewFinishFaultedPointerUp: () => void;
  var __nodebraidRendererSvgReviewReadPointerCleanup: () => PointerCleanupFailureResult;
  var __nodebraidRendererSvgReviewFinishPointerDoubleFailure: () => Promise<PointerDoubleFailureResult>;
  var __nodebraidRendererSvgReviewTeardownPointerCleanup: () => Promise<void>;
  var __nodebraidRendererSvgTicket09InputFaults: () => Promise<InputFaultResult>;
  var __nodebraidRendererSvgTicket10DisposeLifecycle: () => Promise<DisposeLifecycleResult>;
  var __nodebraidRendererSvgTicket10DisposeFailure: () => Promise<DisposeFailureResult>;
  var __nodebraidRendererSvgTicket11RuntimeIntegration: () => Promise<RuntimeIntegrationResult>;
  var __nodebraidRendererSvgTicket11SetupRuntimeCapture: () => Promise<void>;
  var __nodebraidRendererSvgTicket11ReadRuntimeCapture: () => RuntimeCaptureResult;
  var __nodebraidRendererSvgTicket11TeardownRuntimeCapture: () => Promise<void>;
  var __nodebraidRendererSvgReviewTargetAtomicCommit: () => Promise<TargetAtomicCommitResult>;
  var __nodebraidRendererSvgReviewOperationRefresh: () => Promise<OperationRefreshResult>;
  var __nodebraidRendererSvgReviewOwnerRealm: () => Promise<OwnerRealmResult>;
  var __nodebraidRendererSvgReviewUnknownConfig: () => Promise<UnknownConfigResult>;
  var __nodebraidRendererSvgReviewMalformedUpdates: () => Promise<MalformedUpdateResult>;
  var __nodebraidRendererSvgReviewMalformedChangeEvidence: () => Promise<MalformedChangeEvidenceResult>;
  var __nodebraidRendererSvgReviewCommitSessionRollback: () => Promise<CommitSessionRollbackResult>;
  var __nodebraidRendererSvgReviewResetAtomicity: () => Promise<ResetAtomicityResult>;
  var __nodebraidRendererSvgReviewResizeObserverError: () => Promise<ResizeObserverErrorResult>;
  var __nodebraidRendererSvgReviewResizeObserverRollbackFailure: () => Promise<ResizeObserverRollbackFailureResult>;
  var __nodebraidRendererSvgReviewResizeObserverMultipleErrors: () => Promise<ResizeObserverMultipleErrorsResult>;
}

globalThis.__nodebraidPolicySetup = setupPolicyCase;
globalThis.__nodebraidPolicyRead = readPolicyCase;
globalThis.__nodebraidPolicyCleanup = cleanupPolicyCase;
globalThis.__nodebraidPolicyFailure = policyConstructorFailure;

type ToleranceField = 'edgeHitTolerance' | 'connectionAnchorHitTolerance';
type TolerancePropertyKind = 'own' | 'inherited' | 'non-enumerable';
type ToleranceScenario = 'infinite' | 'nan' | 'negative' | 'absent' | 'zero' | 'six' | `throw-${number}`;

interface ToleranceCaptureResult {
  readonly case: string;
  readonly code: string | null;
  readonly reads: number;
  readonly receiverCorrect: boolean;
  readonly targetUnchanged: boolean;
  readonly originalError: boolean;
  readonly reusable: boolean;
  readonly hitTypes: readonly string[];
}

async function runToleranceCapture(
  field: ToleranceField,
  kind: TolerancePropertyKind,
  scenario: ToleranceScenario,
): Promise<ToleranceCaptureResult> {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  const callerContent = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
  target.append(callerContent);
  document.body.append(target);
  const before = target.outerHTML;
  const config: SvgRendererConfig = { target };
  let reads = 0;
  let receiverCorrect = true;
  const markers: readonly unknown[] = [undefined, null, false, 0, '', Symbol('first read')];
  const throws = scenario.startsWith('throw-');
  const marker = markers[Number(scenario.slice('throw-'.length))];
  const first =
    scenario === 'absent'
      ? undefined
      : scenario === 'zero'
        ? 0
        : scenario === 'six'
          ? 6
          : scenario === 'negative'
            ? -1
            : scenario === 'infinite'
              ? Infinity
              : NaN;
  const holder = kind === 'inherited' ? Object.create(Object.prototype) : config;
  Object.defineProperty(holder, field, {
    enumerable: kind !== 'non-enumerable',
    get() {
      receiverCorrect &&= this === config;
      reads += 1;
      if (throws) throw marker;
      if (reads > 1) throw new Error('Tolerance was read after its first value.');
      return first;
    },
  });
  if (kind === 'inherited') Object.setPrototypeOf(config, holder);
  let renderer: CanvasRenderer | undefined;
  let received: unknown;
  let didThrow = false;
  let hitTypes: string[] = [];
  try {
    renderer = createSvgRenderer(config);
    const kernel = createCanvasKernel();
    kernel.transact((transaction) => {
      transaction.nodes.add({
        id: nodeId('capture-a'),
        type: 'task',
        position: { x: 10, y: 20 },
        size: { width: 80, height: 40 },
        data: null,
      });
      transaction.nodes.add({
        id: nodeId('capture-b'),
        type: 'task',
        position: { x: 200, y: 20 },
        size: { width: 80, height: 40 },
        data: null,
      });
      if (field === 'edgeHitTolerance') {
        transaction.edges.add({
          id: edgeId('capture-edge'),
          type: 'flow',
          source: { nodeId: nodeId('capture-a') },
          target: { nodeId: nodeId('capture-b') },
          data: null,
        });
      }
    });
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession({
      selection: { nodeIds: [], edgeIds: [] },
      viewport: { x: 0, y: 0, zoom: 1 },
    });
    const points =
      field === 'edgeHitTolerance'
        ? [
            { x: 140, y: 43 },
            { x: 140, y: 45 },
          ]
        : [
            { x: 94, y: 43 },
            { x: 95, y: 45 },
          ];
    hitTypes = points.map((point) => renderer!.hitTest(point)?.type ?? 'outside');
  } catch (error) {
    didThrow = true;
    received = error;
  }
  const targetUnchanged = target.outerHTML === before;
  const result: ToleranceCaptureResult = {
    case: [field, kind, scenario].join(':'),
    code: typeof received === 'object' && received !== null && 'code' in received ? String(received.code) : null,
    reads,
    receiverCorrect,
    targetUnchanged,
    originalError: throws && didThrow && Object.is(received, marker),
    reusable: false,
    hitTypes,
  };
  await renderer?.dispose();
  const replacement = createSvgRenderer({ target });
  await replacement.dispose();
  const reusable = target.contains(callerContent) && target.outerHTML === before;
  target.remove();
  return { ...result, reusable };
}

globalThis.__nodebraidRendererSvgToleranceCapture = runToleranceCapture;

globalThis.__nodebraidRendererSvgTicket01 = async (): Promise<FirstNodeResult> => {
  const target = document.querySelector<SVGSVGElement>('#target');
  if (!target) throw new Error('Expected the browser fixture to contain an SVG Target.');

  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });

  const firstNodeId = nodeId('node-a');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: firstNodeId,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });

  const projection = target.querySelector<SVGGElement>(':scope > .nodebraid-renderer-svg');
  const node = projection?.querySelector<SVGRectElement>('[data-nodebraid-node-id="node-a"]');
  if (!projection || !node) throw new Error('Expected the SVG Projection to contain the first Node.');

  return {
    callerContentPreserved: target.querySelector(':scope > defs[data-caller-owned]') !== null,
    targetChildOrder: Array.from(target.children, (child) => child.tagName),
    projectionClass: projection.getAttribute('class'),
    layerClasses: Array.from(projection.children, (child) => child.getAttribute('class')),
    node: {
      tagName: node.tagName,
      id: node.getAttribute('data-nodebraid-node-id'),
      x: node.getAttribute('x'),
      y: node.getAttribute('y'),
      width: node.getAttribute('width'),
      height: node.getAttribute('height'),
    },
  };
};

globalThis.__nodebraidRendererSvgConnectionAnchors = async (): Promise<ConnectionAnchorResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const renderer = createSvgRenderer({ target, connectionAnchorHitTolerance: 8 });
  const kernel = createCanvasKernel();
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: nodeId('anchor-node'),
      type: 'task',
      position: { x: 20, y: 30 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
  const root = target.querySelector<SVGGElement>('[data-nodebraid-renderer-svg-root]');
  const anchors = Array.from(
    target.querySelectorAll<SVGCircleElement>('[data-nodebraid-connection-anchor-node-id="anchor-node"]'),
    (anchor) => ({
      nodeId: anchor.getAttribute('data-nodebraid-connection-anchor-node-id'),
      role: anchor.getAttribute('data-nodebraid-connection-anchor-role'),
      cx: anchor.getAttribute('cx'),
      cy: anchor.getAttribute('cy'),
    }),
  );
  const result: ConnectionAnchorResult = {
    layerClasses: root ? Array.from(root.children, (child) => child.getAttribute('class')) : [],
    anchors,
    sourceHit: renderer.hitTest({ x: 100, y: 50 }),
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgConnectionProjectionRollback =
  async (): Promise<ConnectionProjectionRollbackResult> => {
    const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    target.setAttribute('width', '400');
    target.setAttribute('height', '300');
    document.body.append(target);
    const renderer = createSvgRenderer({ target });
    const kernel = createCanvasKernel();
    const sourceNodeId = nodeId('rollback-source');
    kernel.transact((transaction) => {
      transaction.nodes.add({
        id: sourceNodeId,
        type: 'task',
        position: { x: 40, y: 100 },
        size: { width: 80, height: 40 },
        data: null,
      });
    });
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
    renderer.updateInteraction({
      type: 'connection-preview',
      source: { nodeId: sourceNodeId, role: 'source' },
      pointerWorldPoint: { x: 150, y: 140 },
      target: { type: 'none' },
    });
    const preview = target.querySelector<SVGLineElement>('[data-nodebraid-connection-preview]');
    if (!preview) throw new Error('Expected Connection Preview before rollback injection.');
    const injected = new Error('injected Connection Preview update failure');
    const originalSetAttribute = preview.setAttribute.bind(preview);
    let rejectNextY2 = true;
    preview.setAttribute = (name: string, value: string): void => {
      if (name === 'y2' && rejectNextY2) {
        rejectNextY2 = false;
        throw injected;
      }
      originalSetAttribute(name, value);
    };
    let received: unknown;
    try {
      renderer.updateInteraction({
        type: 'connection-preview',
        source: { nodeId: sourceNodeId, role: 'source' },
        pointerWorldPoint: { x: 180, y: 170 },
        target: { type: 'none' },
      });
    } catch (error) {
      received = error;
    }
    const result = {
      sameErrorIdentity: received === injected,
      receivedName: received instanceof Error ? received.name : null,
      receivedMessage: received instanceof Error ? received.message : null,
      aggregateErrorCount: received instanceof AggregateError ? received.errors.length : 0,
      x2: preview.getAttribute('x2'),
      y2: preview.getAttribute('y2'),
    };
    await renderer.dispose();
    target.remove();
    return result;
  };

globalThis.__nodebraidRendererSvgConnectionProjectionEvidence =
  async (): Promise<ConnectionProjectionEvidenceResult> => {
    const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    target.setAttribute('width', '400');
    target.setAttribute('height', '300');
    document.body.append(target);
    const renderer = createSvgRenderer({ target });
    const kernel = createCanvasKernel();
    const sourceNodeId = nodeId('evidence-source');
    kernel.transact((transaction) => {
      transaction.nodes.add({
        id: sourceNodeId,
        type: 'task',
        position: { x: 40, y: 100 },
        size: { width: 80, height: 40 },
        data: null,
      });
    });
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
    const projection = {
      type: 'connection-preview' as const,
      source: { nodeId: sourceNodeId, role: 'source' as const },
      pointerWorldPoint: { x: 150, y: 140 },
      target: { type: 'none' as const },
    };
    renderer.updateInteraction(projection);
    projection.pointerWorldPoint.x = 999;
    const copiedX2 = target.querySelector('[data-nodebraid-connection-preview]')?.getAttribute('x2') ?? null;
    const baselineError = captureRendererError(() =>
      renderer.updateInteraction({
        type: 'connection-preview',
        source: { nodeId: nodeId('missing-source'), role: 'source' },
        pointerWorldPoint: { x: 200, y: 140 },
        target: { type: 'none' },
      }),
    );
    await renderer.dispose();
    target.remove();
    return { copiedX2, baselineError };
  };

globalThis.__nodebraidRendererSvgConnectionAnchorLinearCommit =
  async (): Promise<ConnectionAnchorLinearCommitResult> => {
    const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    target.setAttribute('width', '1200');
    target.setAttribute('height', '800');
    document.body.append(target);
    const renderer = createSvgRenderer({ target });
    const kernel = createCanvasKernel();
    kernel.transact((transaction) => {
      for (let index = 0; index < 100; index += 1) {
        transaction.nodes.add({
          id: nodeId(`linear-node-${String(index).padStart(3, '0')}`),
          type: 'task',
          position: { x: (index % 10) * 100, y: Math.floor(index / 10) * 60 },
          size: { width: 80, height: 40 },
          data: null,
        });
      }
    });
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
    let identityReads = 0;
    for (const anchor of target.querySelectorAll<SVGCircleElement>('[data-nodebraid-connection-anchor-node-id]')) {
      const originalGetAttribute = anchor.getAttribute.bind(anchor);
      anchor.getAttribute = (name: string): string | null => {
        if (name === 'data-nodebraid-connection-anchor-node-id' || name === 'data-nodebraid-connection-anchor-role') {
          identityReads += 1;
        }
        return originalGetAttribute(name);
      };
    }
    const commit = kernel.transact((transaction) => {
      transaction.edges.add({
        id: edgeId('linear-edge'),
        type: 'flow',
        source: { nodeId: nodeId('linear-node-000') },
        target: { nodeId: nodeId('linear-node-001') },
        data: null,
      });
    });
    if (!commit) throw new Error('Expected the Anchor linearity Edge Commit.');
    renderer.updateDocument({ type: 'commit', commit });
    const result = {
      boundedIdentityReads: identityReads <= 800,
      anchorCount: target.querySelectorAll('[data-nodebraid-connection-anchor-node-id]').length,
      edgeCount: target.querySelectorAll('[data-nodebraid-edge-id]').length,
    };
    await renderer.dispose();
    target.remove();
    return result;
  };

globalThis.__nodebraidRendererSvgInteractionProjectionFirstNode =
  async (): Promise<FirstInteractionProjectionResult> => {
    const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    target.setAttribute('width', '400');
    target.setAttribute('height', '300');
    document.body.append(target);

    const renderer = createSvgRenderer({ target });
    const kernel = createCanvasKernel();
    const previewedNodeId = nodeId('interaction-node');
    kernel.transact((transaction) => {
      transaction.nodes.add({
        id: previewedNodeId,
        type: 'task',
        position: { x: 10, y: 20 },
        size: { width: 80, height: 40 },
        data: null,
      });
    });
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession({
      selection: { nodeIds: [previewedNodeId], edgeIds: [] },
      viewport: { x: 0, y: 0, zoom: 1 },
    });

    renderer.updateInteraction({
      type: 'node-drag',
      nodes: [
        {
          nodeId: previewedNodeId,
          basePosition: { x: 10, y: 20 },
          position: { x: 80, y: 90 },
        },
      ],
    });

    const node = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="interaction-node"]');
    const documentNode = kernel.read().query.getNode(previewedNodeId);
    if (!node || !documentNode) throw new Error('Expected the Interaction Projection Node and Document Node.');
    const result: FirstInteractionProjectionResult = {
      previewPosition: { x: node.getAttribute('x'), y: node.getAttribute('y') },
      documentPosition: documentNode.position,
    };
    await renderer.dispose();
    target.remove();
    return result;
  };

globalThis.__nodebraidRendererSvgInteractionProjectionClear = async (): Promise<InteractionProjectionClearResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);

  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const previewedNodeId = nodeId('clear-node');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: previewedNodeId,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [previewedNodeId], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  const nodeBeforePreview = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="clear-node"]');
  if (!nodeBeforePreview) throw new Error('Expected the committed Node before Interaction Projection.');

  renderer.updateInteraction({
    type: 'node-drag',
    nodes: [
      {
        nodeId: previewedNodeId,
        basePosition: { x: 10, y: 20 },
        position: { x: 80, y: 90 },
      },
    ],
  });
  const previewX = nodeBeforePreview.getAttribute('x');
  renderer.updateInteraction(null);

  const nodeAfterClear = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="clear-node"]');
  const result: InteractionProjectionClearResult = {
    previewX,
    restoredX: nodeAfterClear?.getAttribute('x') ?? null,
    preservedNodeIdentity: nodeBeforePreview === nodeAfterClear,
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgInteractionProjectionReplacement =
  async (): Promise<InteractionProjectionReplacementResult> => {
    const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    target.setAttribute('width', '500');
    target.setAttribute('height', '300');
    document.body.append(target);

    const renderer = createSvgRenderer({ target });
    const kernel = createCanvasKernel();
    const nodeA = nodeId('replacement-node-a');
    const nodeB = nodeId('replacement-node-b');
    kernel.transact((transaction) => {
      transaction.nodes.add({
        id: nodeA,
        type: 'task',
        position: { x: 10, y: 20 },
        size: { width: 80, height: 40 },
        data: null,
      });
      transaction.nodes.add({
        id: nodeB,
        type: 'task',
        position: { x: 200, y: 20 },
        size: { width: 80, height: 40 },
        data: null,
      });
    });
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession({
      selection: { nodeIds: [], edgeIds: [] },
      viewport: { x: 10, y: 20, zoom: 2 },
    });
    renderer.updateInteraction({
      type: 'node-drag',
      nodes: [{ nodeId: nodeA, basePosition: { x: 10, y: 20 }, position: { x: 80, y: 90 } }],
    });
    renderer.updateInteraction({
      type: 'node-drag',
      nodes: [{ nodeId: nodeB, basePosition: { x: 200, y: 20 }, position: { x: 260, y: 90 } }],
    });
    const nodeAElement = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="replacement-node-a"]');
    const nodeBElement = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="replacement-node-b"]');
    const root = target.querySelector<SVGGElement>('[data-nodebraid-renderer-svg-root]');
    if (!nodeAElement || !nodeBElement || !root) throw new Error('Expected replacement Projection geometry.');
    const afterNodeReplacement = {
      nodeAX: nodeAElement.getAttribute('x'),
      nodeBX: nodeBElement.getAttribute('x'),
      formerNodeAHit: renderer.hitTest({ x: 210, y: 220 }),
    };

    renderer.updateInteraction({
      type: 'viewport-pan',
      baseViewport: { x: 10, y: 20, zoom: 2 },
      viewport: { x: 40, y: 50, zoom: 2 },
    });
    const afterViewportReplacement = {
      nodeAX: nodeAElement.getAttribute('x'),
      nodeBX: nodeBElement.getAttribute('x'),
      transform: root.getAttribute('transform'),
    };

    renderer.updateInteraction({
      type: 'node-drag',
      nodes: [{ nodeId: nodeA, basePosition: { x: 10, y: 20 }, position: { x: 90, y: 100 } }],
    });
    const afterNodeFromViewport = {
      nodeAX: nodeAElement.getAttribute('x'),
      nodeBX: nodeBElement.getAttribute('x'),
      transform: root.getAttribute('transform'),
    };

    await renderer.dispose();
    target.remove();
    return { afterNodeReplacement, afterViewportReplacement, afterNodeFromViewport };
  };

globalThis.__nodebraidRendererSvgInteractionProjectionReset = async (): Promise<InteractionProjectionResetResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);

  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const id = nodeId('reset-interaction-node');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  renderer.updateInteraction({
    type: 'node-drag',
    nodes: [{ nodeId: id, basePosition: { x: 10, y: 20 }, position: { x: 80, y: 90 } }],
  });
  kernel.transact((transaction) => {
    const node = transaction.query.getNode(id);
    if (!node) throw new Error('Expected reset Interaction Node.');
    transaction.nodes.replace(id, { ...node, position: { x: 30, y: 20 } });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });

  const node = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="reset-interaction-node"]');
  const result: InteractionProjectionResetResult = {
    nodeX: node?.getAttribute('x') ?? null,
    stableHit: renderer.hitTest({ x: 40, y: 30 }),
    formerPreviewHit: renderer.hitTest({ x: 100, y: 100 }),
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgInteractionProjectionEdge = async (): Promise<InteractionProjectionEdgeResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);

  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const sourceId = nodeId('interaction-source');
  const targetId = nodeId('interaction-target');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: sourceId,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.nodes.add({
      id: targetId,
      type: 'task',
      position: { x: 200, y: 100 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.edges.add({
      id: edgeId('interaction-edge'),
      type: 'flow',
      source: { nodeId: sourceId },
      target: { nodeId: targetId },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [sourceId], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  renderer.updateInteraction({
    type: 'node-drag',
    nodes: [{ nodeId: sourceId, basePosition: { x: 10, y: 20 }, position: { x: 80, y: 90 } }],
  });

  const edge = target.querySelector<SVGLineElement>('[data-nodebraid-edge-id="interaction-edge"]');
  if (!edge) throw new Error('Expected the Interaction Projection incident Edge.');
  const result: InteractionProjectionEdgeResult = {
    sourceX: edge.getAttribute('x1'),
    sourceY: edge.getAttribute('y1'),
    targetX: edge.getAttribute('x2'),
    targetY: edge.getAttribute('y2'),
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgViewportInteractionProjection =
  async (): Promise<ViewportInteractionProjectionResult> => {
    const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    target.setAttribute('width', '400');
    target.setAttribute('height', '300');
    document.body.append(target);

    const renderer = createSvgRenderer({ target });
    const kernel = createCanvasKernel();
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    const session = {
      selection: { nodeIds: [], edgeIds: [] },
      viewport: { x: 10, y: 20, zoom: 2 },
    } as const;
    renderer.updateSession(session);
    renderer.updateInteraction({
      type: 'viewport-pan',
      baseViewport: session.viewport,
      viewport: { x: 40, y: 50, zoom: 2 },
    });

    const projection = target.querySelector<SVGGElement>('[data-nodebraid-renderer-svg-root]');
    if (!projection) throw new Error('Expected the Viewport Interaction Projection root.');
    const result: ViewportInteractionProjectionResult = {
      previewTransform: projection.getAttribute('transform'),
      sessionViewport: session.viewport,
    };
    await renderer.dispose();
    target.remove();
    return result;
  };

globalThis.__nodebraidRendererSvgViewportInteractionInvalidation =
  async (): Promise<ViewportInteractionInvalidationResult> => {
    const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    target.setAttribute('width', '400');
    target.setAttribute('height', '300');
    document.body.append(target);

    const renderer = createSvgRenderer({ target });
    const kernel = createCanvasKernel();
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession({
      selection: { nodeIds: [], edgeIds: [] },
      viewport: { x: 10, y: 20, zoom: 2 },
    });
    renderer.updateInteraction({
      type: 'viewport-pan',
      baseViewport: { x: 10, y: 20, zoom: 2 },
      viewport: { x: 40, y: 50, zoom: 2 },
    });
    renderer.updateSession({
      selection: { nodeIds: [], edgeIds: [] },
      viewport: { x: 200, y: 100, zoom: 2 },
    });

    const projection = target.querySelector<SVGGElement>('[data-nodebraid-renderer-svg-root]');
    const result: ViewportInteractionInvalidationResult = {
      transform: projection?.getAttribute('transform') ?? null,
      hit: renderer.hitTest({ x: 200, y: 100 }),
    };
    await renderer.dispose();
    target.remove();
    return result;
  };

globalThis.__nodebraidRendererSvgInteractionProjectionHit = async (): Promise<InteractionProjectionHitResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);

  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const previewedNodeId = nodeId('interaction-hit-node');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: previewedNodeId,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [previewedNodeId], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  renderer.updateInteraction({
    type: 'node-drag',
    nodes: [
      {
        nodeId: previewedNodeId,
        basePosition: { x: 10, y: 20 },
        position: { x: 80, y: 90 },
      },
    ],
  });
  const result: InteractionProjectionHitResult = { hit: renderer.hitTest({ x: 100, y: 100 }) };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgInteractionProjectionIsolation =
  async (): Promise<InteractionProjectionIsolationResult> => {
    const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    target.setAttribute('width', '400');
    target.setAttribute('height', '300');
    document.body.append(target);

    const renderer = createSvgRenderer({ target });
    const kernel = createCanvasKernel();
    const previewedNodeId = nodeId('interaction-isolation-node');
    kernel.transact((transaction) => {
      transaction.nodes.add({
        id: previewedNodeId,
        type: 'task',
        position: { x: 10, y: 20 },
        size: { width: 80, height: 40 },
        data: null,
      });
    });
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession({
      selection: { nodeIds: [previewedNodeId], edgeIds: [] },
      viewport: { x: 0, y: 0, zoom: 1 },
    });
    const projection = {
      type: 'node-drag',
      nodes: [
        {
          nodeId: previewedNodeId,
          basePosition: { x: 10, y: 20 },
          position: { x: 80, y: 90 },
        },
      ],
    } as const;
    renderer.updateInteraction(projection);
    (projection.nodes[0].position as { x: number }).x = 200;

    const node = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="interaction-isolation-node"]');
    const result: InteractionProjectionIsolationResult = {
      nodeX: node?.getAttribute('x') ?? null,
      hit: renderer.hitTest({ x: 100, y: 100 }),
    };
    await renderer.dispose();
    target.remove();
    return result;
  };

globalThis.__nodebraidRendererSvgInteractionProjectionBaselineMismatch = async (): Promise<EvidenceErrorResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);

  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const previewedNodeId = nodeId('interaction-baseline-node');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: previewedNodeId,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [previewedNodeId], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  const node = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="interaction-baseline-node"]');
  if (!node) throw new Error('Expected the Interaction Projection baseline Node.');
  const beforeX = node.getAttribute('x');
  const error = captureRendererError(() =>
    renderer.updateInteraction({
      type: 'node-drag',
      nodes: [
        {
          nodeId: previewedNodeId,
          basePosition: { x: 11, y: 20 },
          position: { x: 80, y: 90 },
        },
      ],
    }),
  );
  const result: EvidenceErrorResult = {
    error,
    projectionUnchanged: node.getAttribute('x') === beforeX,
    nodeX: node.getAttribute('x'),
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgInteractionProjectionDuplicateNode = async (): Promise<EvidenceErrorResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);

  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const previewedNodeId = nodeId('interaction-duplicate-node');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: previewedNodeId,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [previewedNodeId], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  const node = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="interaction-duplicate-node"]');
  if (!node) throw new Error('Expected the duplicate Interaction Projection Node.');
  const beforeX = node.getAttribute('x');
  const error = captureRendererError(() =>
    renderer.updateInteraction({
      type: 'node-drag',
      nodes: [
        {
          nodeId: previewedNodeId,
          basePosition: { x: 10, y: 20 },
          position: { x: 80, y: 90 },
        },
        {
          nodeId: previewedNodeId,
          basePosition: { x: 10, y: 20 },
          position: { x: 100, y: 110 },
        },
      ],
    }),
  );
  const result: EvidenceErrorResult = {
    error,
    projectionUnchanged: node.getAttribute('x') === beforeX,
    nodeX: node.getAttribute('x'),
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgInteractionProjectionInvalidPosition = async (): Promise<EvidenceErrorResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const previewedNodeId = nodeId('interaction-invalid-position');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: previewedNodeId,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [previewedNodeId], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  const node = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="interaction-invalid-position"]');
  if (!node) throw new Error('Expected the invalid-position Interaction Projection Node.');
  const beforeX = node.getAttribute('x');
  const error = captureRendererError(() =>
    renderer.updateInteraction({
      type: 'node-drag',
      nodes: [
        {
          nodeId: previewedNodeId,
          basePosition: { x: 10, y: 20 },
          position: { x: Number.POSITIVE_INFINITY, y: 90 },
        },
      ],
    }),
  );
  const result: EvidenceErrorResult = {
    error,
    projectionUnchanged: node.getAttribute('x') === beforeX,
    nodeX: node.getAttribute('x'),
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgInteractionProjectionOrder = async (): Promise<EvidenceErrorResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const firstId = nodeId('interaction-order-a');
  const secondId = nodeId('interaction-order-b');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: firstId,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.nodes.add({
      id: secondId,
      type: 'task',
      position: { x: 200, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [firstId, secondId], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  const firstNode = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="interaction-order-a"]');
  if (!firstNode) throw new Error('Expected the ordered Interaction Projection Node.');
  const beforeX = firstNode.getAttribute('x');
  const error = captureRendererError(() =>
    renderer.updateInteraction({
      type: 'node-drag',
      nodes: [
        {
          nodeId: secondId,
          basePosition: { x: 200, y: 20 },
          position: { x: 220, y: 40 },
        },
        {
          nodeId: firstId,
          basePosition: { x: 10, y: 20 },
          position: { x: 30, y: 40 },
        },
      ],
    }),
  );
  const result: EvidenceErrorResult = {
    error,
    projectionUnchanged: firstNode.getAttribute('x') === beforeX,
    nodeX: firstNode.getAttribute('x'),
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgInteractionProjectionEmpty = async (): Promise<GeometryErrorResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  const projection = target.querySelector<SVGGElement>('[data-nodebraid-renderer-svg-root]');
  const beforeTransform = projection?.getAttribute('transform') ?? null;
  const error = captureRendererError(() => renderer.updateInteraction({ type: 'node-drag', nodes: [] }));
  const result: GeometryErrorResult = {
    error,
    projectionUnchanged: projection?.getAttribute('transform') === beforeTransform,
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgInteractionProjectionUnknownType = async (): Promise<GeometryErrorResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  const projection = target.querySelector<SVGGElement>('[data-nodebraid-renderer-svg-root]');
  const beforeTransform = projection?.getAttribute('transform') ?? null;
  const error = captureRendererError(() => renderer.updateInteraction({ type: 'unknown-interaction' } as never));
  const result: GeometryErrorResult = {
    error,
    projectionUnchanged: projection?.getAttribute('transform') === beforeTransform,
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgInteractionProjectionInvalidViewport = async (): Promise<GeometryErrorResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 10, y: 20, zoom: 2 },
  });
  const projection = target.querySelector<SVGGElement>('[data-nodebraid-renderer-svg-root]');
  const beforeTransform = projection?.getAttribute('transform') ?? null;
  const error = captureRendererError(() =>
    renderer.updateInteraction({
      type: 'viewport-pan',
      baseViewport: { x: 10, y: 20, zoom: 2 },
      viewport: { x: Number.POSITIVE_INFINITY, y: 50, zoom: 2 },
    }),
  );
  const result: GeometryErrorResult = {
    error,
    projectionUnchanged: projection?.getAttribute('transform') === beforeTransform,
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgInteractionProjectionInvalidBoxSelection = async (): Promise<GeometryErrorResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  const root = target.querySelector<SVGGElement>('[data-nodebraid-renderer-svg-root]');
  const beforeChildren = root?.innerHTML ?? null;
  const error = captureRendererError(() =>
    renderer.updateInteraction({ type: 'box-selection', rect: { x: 10, y: 20, width: -1, height: 40 } }),
  );
  const result: GeometryErrorResult = {
    error,
    projectionUnchanged: root?.innerHTML === beforeChildren,
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgInteractionProjectionMalformedShape =
  async (): Promise<MalformedInteractionProjectionResult> => {
    const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    target.setAttribute('width', '400');
    target.setAttribute('height', '300');
    document.body.append(target);
    const renderer = createSvgRenderer({ target });
    const kernel = createCanvasKernel();
    const id = nodeId('malformed-projection-node');
    kernel.transact((transaction) => {
      transaction.nodes.add({
        id,
        type: 'task',
        position: { x: 10, y: 20 },
        size: { width: 80, height: 40 },
        data: null,
      });
    });
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession({
      selection: { nodeIds: [], edgeIds: [] },
      viewport: { x: 0, y: 0, zoom: 1 },
    });
    renderer.updateInteraction({
      type: 'node-drag',
      nodes: [{ nodeId: id, basePosition: { x: 10, y: 20 }, position: { x: 30, y: 40 } }],
    });
    const malformed = [
      { type: 'node-drag' },
      { type: 'node-drag', nodes: [{}] },
      {
        type: 'node-drag',
        nodes: [{ nodeId: '', basePosition: { x: 10, y: 20 }, position: { x: 30, y: 40 } }],
      },
      { type: 'viewport-pan', viewport: { x: 0, y: 0, zoom: 1 } },
    ];
    const errors = malformed.map((projection) =>
      captureRendererError(() => renderer.updateInteraction(projection as never)),
    );
    const result: MalformedInteractionProjectionResult = {
      errors,
      nodeX:
        target
          .querySelector<SVGRectElement>('[data-nodebraid-node-id="malformed-projection-node"]')
          ?.getAttribute('x') ?? null,
    };
    await renderer.dispose();
    target.remove();
    return result;
  };

globalThis.__nodebraidRendererSvgInteractionProjectionRollback =
  async (): Promise<InteractionProjectionRollbackResult> => {
    const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    target.setAttribute('width', '400');
    target.setAttribute('height', '300');
    document.body.append(target);
    const renderer = createSvgRenderer({ target });
    const kernel = createCanvasKernel();
    const id = nodeId('interaction-rollback-node');
    kernel.transact((transaction) => {
      transaction.nodes.add({
        id,
        type: 'task',
        position: { x: 10, y: 20 },
        size: { width: 80, height: 40 },
        data: null,
      });
    });
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession({
      selection: { nodeIds: [], edgeIds: [] },
      viewport: { x: 10, y: 20, zoom: 2 },
    });
    renderer.updateInteraction({
      type: 'node-drag',
      nodes: [{ nodeId: id, basePosition: { x: 10, y: 20 }, position: { x: 80, y: 90 } }],
    });
    const node = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="interaction-rollback-node"]');
    const root = target.querySelector<SVGGElement>('[data-nodebraid-renderer-svg-root]');
    if (!node || !root) throw new Error('Expected Interaction rollback geometry.');
    const injectedError = new Error('injected Interaction Projection transform failure');
    const originalSetAttribute = root.setAttribute;
    root.setAttribute = function setAttribute(name: string, value: string): void {
      if (name === 'transform' && value === 'matrix(2 0 0 2 40 50)') throw injectedError;
      originalSetAttribute.call(this, name, value);
    };
    let thrown: unknown;
    try {
      renderer.updateInteraction({
        type: 'viewport-pan',
        baseViewport: { x: 10, y: 20, zoom: 2 },
        viewport: { x: 40, y: 50, zoom: 2 },
      });
    } catch (error) {
      thrown = error;
    } finally {
      root.setAttribute = originalSetAttribute;
    }
    const rollbackX = node.getAttribute('x');
    const rollbackTransform = root.getAttribute('transform');
    const hit = renderer.hitTest({ x: 170, y: 200 });
    renderer.updateInteraction(null);
    const result: InteractionProjectionRollbackResult = {
      sameErrorIdentity: thrown === injectedError,
      rollbackX,
      rollbackTransform,
      hit,
      clearedX: node.getAttribute('x'),
    };
    await renderer.dispose();
    target.remove();
    return result;
  };

globalThis.__nodebraidRendererSvgRuntimeInteractionProjection =
  async (): Promise<RuntimeInteractionProjectionResult> => {
    const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    target.setAttribute('width', '400');
    target.setAttribute('height', '300');
    document.body.append(target);
    const host = createPluginHost();
    const rendererPlugin = createRendererPlugin(createSvgRenderer);
    let kernel: KernelService | undefined;
    let session: SessionService | undefined;
    let renderer: RendererService | undefined;
    const consumer = definePlugin({
      requires: { kernel: kernelService, session: sessionService, renderer: rendererService },
      setup(context) {
        kernel = context.services.kernel;
        session = context.services.session;
        renderer = context.services.renderer;
      },
    });
    const installations = [
      host.install(kernelPlugin),
      host.install(portPlugin),
      host.install(sessionPlugin),
      host.install(rendererPlugin, { target }),
      host.install(consumer),
    ];
    await Promise.all(installations.map((installation) => installation.whenActive()));
    if (!kernel || !session || !renderer) throw new Error('Expected the real Renderer Runtime Services.');
    const previewedNodeId = nodeId('runtime-interaction-node');
    kernel.transact((transaction) => {
      transaction.nodes.add({
        id: previewedNodeId,
        type: 'task',
        position: { x: 10, y: 20 },
        size: { width: 80, height: 40 },
        data: null,
      });
    });
    session.setSelection({ nodeIds: [previewedNodeId], edgeIds: [] });
    const binding = renderer.bindInteractionProjection();
    binding.update({
      type: 'node-drag',
      nodes: [
        {
          nodeId: previewedNodeId,
          basePosition: { x: 10, y: 20 },
          position: { x: 80, y: 90 },
        },
      ],
    });
    const node = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="runtime-interaction-node"]');
    if (!node) throw new Error('Expected the Runtime Interaction Projection Node.');
    const previewX = node.getAttribute('x');
    binding.dispose();
    const result: RuntimeInteractionProjectionResult = {
      previewX,
      restoredX: node.getAttribute('x'),
    };
    await host.dispose();
    target.remove();
    return result;
  };

globalThis.__nodebraidRendererSvgTicket02FirstEdge = async (): Promise<FirstEdgeResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);

  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const sourceId = nodeId('node-a');
  const targetId = nodeId('node-b');
  const thirdId = nodeId('node-c');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: thirdId,
      type: 'task',
      position: { x: 340, y: 180 },
      size: { width: 40, height: 30 },
      data: null,
    });
    transaction.nodes.add({
      id: sourceId,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.nodes.add({
      id: targetId,
      type: 'task',
      position: { x: 200, y: 100 },
      size: { width: 100, height: 60 },
      data: null,
    });
    transaction.edges.add({
      id: edgeId('edge-b'),
      type: 'straight',
      source: { nodeId: targetId },
      target: { nodeId: thirdId },
      data: null,
    });
    transaction.edges.add({
      id: edgeId('edge-a'),
      type: 'straight',
      source: { nodeId: sourceId },
      target: { nodeId: targetId },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });

  const projection = target.querySelector<SVGGElement>(':scope > .nodebraid-renderer-svg');
  const edge = projection?.querySelector<SVGLineElement>('[data-nodebraid-edge-id="edge-a"]');
  if (!projection || !edge) throw new Error('Expected the SVG Projection to contain the first Edge.');
  const result: FirstEdgeResult = {
    layerClasses: Array.from(projection.children, (child) => child.getAttribute('class')),
    edgeIds: Array.from(projection.querySelectorAll('[data-nodebraid-edge-id]'), (element) =>
      element.getAttribute('data-nodebraid-edge-id'),
    ),
    nodeIds: Array.from(projection.querySelectorAll('[data-nodebraid-node-id]'), (element) =>
      element.getAttribute('data-nodebraid-node-id'),
    ),
    edge: {
      tagName: edge.tagName,
      id: edge.getAttribute('data-nodebraid-edge-id'),
      x1: edge.getAttribute('x1'),
      y1: edge.getAttribute('y1'),
      x2: edge.getAttribute('x2'),
      y2: edge.getAttribute('y2'),
    },
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket02PortError = async (): Promise<GeometryErrorResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const sourceId = nodeId('port-source');
  const targetId = nodeId('port-target');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: sourceId,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.nodes.add({
      id: targetId,
      type: 'task',
      position: { x: 200, y: 100 },
      size: { width: 100, height: 60 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  const projectionBefore = target.querySelector('.nodebraid-renderer-svg')?.innerHTML;
  kernel.transact((transaction) => {
    transaction.edges.add({
      id: edgeId('port-edge'),
      type: 'straight',
      source: { nodeId: sourceId, portId: 'out' },
      target: { nodeId: targetId },
      data: null,
    });
  });

  let errorResult: GeometryErrorResult['error'] = null;
  try {
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
  } catch (error) {
    const structured = error as Readonly<{
      name: string;
      domain: string;
      code: string;
      details: unknown;
    }>;
    errorResult = {
      name: structured.name,
      domain: structured.domain,
      code: structured.code,
      details: structured.details,
    };
  }
  const result: GeometryErrorResult = {
    error: errorResult,
    projectionUnchanged: target.querySelector('.nodebraid-renderer-svg')?.innerHTML === projectionBefore,
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgPortProjection = async (): Promise<PortProjectionResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const sourceId = nodeId('port-a-source');
  const targetId = nodeId('port-b-target');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: sourceId,
      type: 'producer',
      position: { x: 0, y: 0 },
      size: { width: 80, height: 90 },
      data: null,
    });
    transaction.nodes.add({
      id: targetId,
      type: 'consumer',
      position: { x: 200, y: 0 },
      size: { width: 100, height: 90 },
      data: null,
    });
    transaction.edges.add({
      id: edgeId('port-aware-edge'),
      type: 'flow',
      source: { nodeId: sourceId, portId: 'out-b' },
      target: { nodeId: targetId, portId: 'in-a' },
      data: null,
    });
  });
  const view = kernel.read();
  renderer.updateDocument({
    type: 'reset',
    view,
    ports: {
      documentRevision: view.snapshot.revision,
      generation: 1,
      nodes: [
        {
          nodeId: sourceId,
          ports: [
            { id: 'out-a', role: 'source' },
            { id: 'out-b', role: 'source' },
          ],
        },
        {
          nodeId: targetId,
          ports: [
            { id: 'in-a', role: 'target' },
            { id: 'in-b', role: 'target' },
          ],
        },
      ],
    },
  });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  const portElements = Array.from(target.querySelectorAll<SVGCircleElement>('[data-nodebraid-port-id]'));
  const edge = target.querySelector<SVGLineElement>('[data-nodebraid-edge-id="port-aware-edge"]');
  if (!edge) throw new Error('Expected port-qualified Edge projection.');
  const result: PortProjectionResult = {
    ports: portElements.map((element) => ({
      nodeId: element.getAttribute('data-nodebraid-port-node-id'),
      portId: element.getAttribute('data-nodebraid-port-id'),
      role: element.getAttribute('data-nodebraid-port-role'),
      cx: element.getAttribute('cx'),
      cy: element.getAttribute('cy'),
    })),
    nodeAnchorCount: target.querySelectorAll('[data-nodebraid-connection-anchor-node-id]').length,
    edge: {
      x1: edge.getAttribute('x1'),
      y1: edge.getAttribute('y1'),
      x2: edge.getAttribute('x2'),
      y2: edge.getAttribute('y2'),
    },
    sourceHit: renderer.hitTest({ x: 80, y: 60 }),
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket02SelfLoopRouting = async () => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const node = nodeId('loop-node');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: node,
      type: 'task',
      position: { x: 100, y: 120 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.edges.add({
      id: edgeId('loop-edge'),
      type: 'straight',
      source: { nodeId: node },
      target: { nodeId: node },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
  const edge = target.querySelector<SVGPathElement>('[data-nodebraid-edge-id="loop-edge"]');
  const midpoint = edge ? edge.getPointAtLength(edge.getTotalLength() / 2) : { x: 0, y: 0 };
  const hit = renderer.hitTest({ x: midpoint.x, y: midpoint.y });
  const result = {
    tagName: edge?.localName ?? '',
    hasPath: Boolean(edge && edge.getTotalLength() > 0),
    hitEdgeId: hit?.type === 'edge' ? hit.edgeId : null,
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket02MissingSizeError = async (): Promise<GeometryErrorResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  const projectionBefore = target.querySelector('.nodebraid-renderer-svg')?.innerHTML;
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: nodeId('unsized-node'),
      type: 'task',
      position: { x: 20, y: 30 },
      data: null,
    });
  });

  let errorResult: GeometryErrorResult['error'] = null;
  try {
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
  } catch (error) {
    const structured = error as Readonly<{
      name: string;
      domain: string;
      code: string;
      details: unknown;
    }>;
    errorResult = {
      name: structured.name,
      domain: structured.domain,
      code: structured.code,
      details: structured.details,
    };
  }
  const result: GeometryErrorResult = {
    error: errorResult,
    projectionUnchanged: target.querySelector('.nodebraid-renderer-svg')?.innerHTML === projectionBefore,
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket03FirstCommit = async (): Promise<FirstCommitResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const id = nodeId('moving-node');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  const before = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="moving-node"]');
  if (!before) throw new Error('Expected the initial keyed Node element.');

  const commit = kernel.transact((transaction) => {
    transaction.nodes.replace(id, {
      id,
      type: 'task',
      position: { x: 30, y: 50 },
      size: { width: 120, height: 70 },
      data: null,
    });
  });
  if (!commit) throw new Error('Expected a net-changing Node Commit.');
  renderer.updateDocument({ type: 'commit', commit });
  const after = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="moving-node"]');
  if (!after) throw new Error('Expected the keyed Node after Commit.');

  const result: FirstCommitResult = {
    preservedNodeIdentity: before === after,
    node: {
      x: after.getAttribute('x'),
      y: after.getAttribute('y'),
      width: after.getAttribute('width'),
      height: after.getAttribute('height'),
    },
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket03AddRemove = async (): Promise<AddRemoveCommitResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '500');
  target.setAttribute('height', '400');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const nodeB = nodeId('node-b');
  const nodeC = nodeId('node-c');
  const nodeD = nodeId('node-d');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: nodeD,
      type: 'task',
      position: { x: 300, y: 200 },
      size: { width: 60, height: 50 },
      data: null,
    });
    transaction.nodes.add({
      id: nodeB,
      type: 'task',
      position: { x: 20, y: 30 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.nodes.add({
      id: nodeC,
      type: 'task',
      position: { x: 160, y: 100 },
      size: { width: 100, height: 60 },
      data: null,
    });
    transaction.edges.add({
      id: edgeId('edge-d'),
      type: 'straight',
      source: { nodeId: nodeC },
      target: { nodeId: nodeD },
      data: null,
    });
    transaction.edges.add({
      id: edgeId('edge-b'),
      type: 'straight',
      source: { nodeId: nodeB },
      target: { nodeId: nodeC },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  const existingNode = target.querySelector('[data-nodebraid-node-id="node-c"]');
  const existingEdge = target.querySelector('[data-nodebraid-edge-id="edge-d"]');
  if (!existingNode || !existingEdge) throw new Error('Expected initial keyed entities.');

  const nodeA = nodeId('node-a');
  const commit = kernel.transact((transaction) => {
    transaction.edges.remove(edgeId('edge-b'));
    transaction.nodes.remove(nodeB);
    transaction.nodes.add({
      id: nodeA,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 40, height: 30 },
      data: null,
    });
    transaction.edges.add({
      id: edgeId('edge-a'),
      type: 'straight',
      source: { nodeId: nodeA },
      target: { nodeId: nodeC },
      data: null,
    });
  });
  if (!commit) throw new Error('Expected an add/remove Commit.');
  renderer.updateDocument({ type: 'commit', commit });
  const result: AddRemoveCommitResult = {
    nodeIds: Array.from(target.querySelectorAll('[data-nodebraid-node-id]'), (element) =>
      element.getAttribute('data-nodebraid-node-id'),
    ),
    edgeIds: Array.from(target.querySelectorAll('[data-nodebraid-edge-id]'), (element) =>
      element.getAttribute('data-nodebraid-edge-id'),
    ),
    preservedNodeIdentity: existingNode === target.querySelector('[data-nodebraid-node-id="node-c"]'),
    preservedEdgeIdentity: existingEdge === target.querySelector('[data-nodebraid-edge-id="edge-d"]'),
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket03EdgeReplace = async (): Promise<EdgeReplaceResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '500');
  target.setAttribute('height', '400');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const nodeA = nodeId('edge-node-a');
  const nodeB = nodeId('edge-node-b');
  const nodeC = nodeId('edge-node-c');
  const id = edgeId('moving-edge');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: nodeA,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 40, height: 20 },
      data: null,
    });
    transaction.nodes.add({
      id: nodeB,
      type: 'task',
      position: { x: 100, y: 60 },
      size: { width: 60, height: 40 },
      data: null,
    });
    transaction.nodes.add({
      id: nodeC,
      type: 'task',
      position: { x: 300, y: 200 },
      size: { width: 40, height: 30 },
      data: null,
    });
    transaction.edges.add({
      id,
      type: 'straight',
      source: { nodeId: nodeA },
      target: { nodeId: nodeB },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  const before = target.querySelector<SVGLineElement>('[data-nodebraid-edge-id="moving-edge"]');
  if (!before) throw new Error('Expected the initial keyed Edge.');
  const commit = kernel.transact((transaction) => {
    transaction.edges.replace(id, {
      id,
      type: 'straight',
      source: { nodeId: nodeA },
      target: { nodeId: nodeC },
      data: null,
    });
  });
  if (!commit) throw new Error('Expected an Edge replace Commit.');
  renderer.updateDocument({ type: 'commit', commit });
  const after = target.querySelector<SVGLineElement>('[data-nodebraid-edge-id="moving-edge"]');
  if (!after) throw new Error('Expected the keyed Edge after Commit.');
  const result: EdgeReplaceResult = {
    preservedEdgeIdentity: before === after,
    x2: after.getAttribute('x2'),
    y2: after.getAttribute('y2'),
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket03Continuity = async (): Promise<ContinuityResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '500');
  target.setAttribute('height', '400');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const id = nodeId('continuity-node');
  const firstCommit = kernel.transact((transaction) => {
    transaction.nodes.add({
      id,
      type: 'task',
      position: { x: 10, y: 0 },
      size: { width: 40, height: 20 },
      data: null,
    });
  });
  if (!firstCommit) throw new Error('Expected the first continuity Commit.');
  const withoutBaseline = captureRendererError(() => renderer.updateDocument({ type: 'commit', commit: firstCommit }));
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  const secondCommit = replaceContinuityNode(kernel, id, 20);
  renderer.updateDocument({ type: 'commit', commit: secondCommit });
  const duplicate = captureRendererError(() => renderer.updateDocument({ type: 'commit', commit: secondCommit }));
  replaceContinuityNode(kernel, id, 30);
  const fourthCommit = replaceContinuityNode(kernel, id, 40);
  const gap = captureRendererError(() => renderer.updateDocument({ type: 'commit', commit: fourthCommit }));
  const beforeReset = target.querySelector('[data-nodebraid-node-id="continuity-node"]');
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  const afterReset = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="continuity-node"]');
  if (!beforeReset || !afterReset) throw new Error('Expected continuity Node around reset.');
  const result: ContinuityResult = {
    withoutBaseline,
    duplicate,
    gap,
    resetReplacedNodeIdentity: beforeReset !== afterReset,
    resetX: afterReset.getAttribute('x'),
  };
  await renderer.dispose();
  target.remove();
  return result;
};

function captureRendererError(callback: () => void): GeometryErrorResult['error'] {
  try {
    callback();
    return null;
  } catch (error) {
    const structured = error as Readonly<{
      name: string;
      domain: string;
      code: string;
      details: unknown;
    }>;
    return {
      name: structured.name,
      domain: structured.domain,
      code: structured.code,
      details: structured.details,
    };
  }
}

function describeCapturedRendererError(error: unknown): GeometryErrorResult['error'] {
  if (error === undefined) return null;
  const structured = error as Readonly<{
    name: string;
    domain: string;
    code: string;
    details: unknown;
  }>;
  return {
    name: structured.name,
    domain: structured.domain,
    code: structured.code,
    details: structured.details,
  };
}

function replaceContinuityNode(
  kernel: ReturnType<typeof createCanvasKernel>,
  id: ReturnType<typeof nodeId>,
  x: number,
) {
  const commit = kernel.transact((transaction) => {
    transaction.nodes.replace(id, {
      id,
      type: 'task',
      position: { x, y: 0 },
      size: { width: 40, height: 20 },
      data: null,
    });
  });
  if (!commit) throw new Error('Expected a continuity Node Commit.');
  return commit;
}

globalThis.__nodebraidRendererSvgTicket04DerivedEdge = async (): Promise<DerivedEdgeResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '500');
  target.setAttribute('height', '400');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const sourceId = nodeId('derived-source');
  const targetId = nodeId('derived-target');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: sourceId,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 40, height: 20 },
      data: null,
    });
    transaction.nodes.add({
      id: targetId,
      type: 'task',
      position: { x: 300, y: 200 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.edges.add({
      id: edgeId('derived-edge'),
      type: 'straight',
      source: { nodeId: sourceId },
      target: { nodeId: targetId },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  const before = target.querySelector<SVGLineElement>('[data-nodebraid-edge-id="derived-edge"]');
  if (!before) throw new Error('Expected the initial derived Edge.');
  const commit = kernel.transact((transaction) => {
    transaction.nodes.replace(sourceId, {
      id: sourceId,
      type: 'task',
      position: { x: 100, y: 50 },
      size: { width: 100, height: 60 },
      data: null,
    });
  });
  if (!commit) throw new Error('Expected a Node Geometry Commit.');
  renderer.updateDocument({ type: 'commit', commit });
  const after = target.querySelector<SVGLineElement>('[data-nodebraid-edge-id="derived-edge"]');
  if (!after) throw new Error('Expected the derived Edge after Commit.');
  const result: DerivedEdgeResult = {
    preservedEdgeIdentity: before === after,
    x1: after.getAttribute('x1'),
    y1: after.getAttribute('y1'),
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket04BeforeMismatch = async (): Promise<EvidenceErrorResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '500');
  target.setAttribute('height', '400');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const id = nodeId('evidence-node');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  const projectionBefore = target.querySelector('.nodebraid-renderer-svg')?.innerHTML;
  const commit = kernel.transact((transaction) => {
    transaction.nodes.replace(id, {
      id,
      type: 'task',
      position: { x: 30, y: 40 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  if (!commit) throw new Error('Expected an evidence Commit.');
  const beforeNode = commit.before.snapshot.nodes[0];
  if (!beforeNode) throw new Error('Expected the evidence Commit before Node.');
  const forgedCommit = {
    ...commit,
    before: {
      snapshot: {
        ...commit.before.snapshot,
        nodes: [{ ...beforeNode, position: { x: 999, y: beforeNode.position.y } }],
      },
      query: commit.before.query,
    },
  };
  const error = captureRendererError(() => renderer.updateDocument({ type: 'commit', commit: forgedCommit }));
  const result: EvidenceErrorResult = {
    error,
    projectionUnchanged: target.querySelector('.nodebraid-renderer-svg')?.innerHTML === projectionBefore,
    nodeX: target.querySelector('[data-nodebraid-node-id="evidence-node"]')?.getAttribute('x') ?? null,
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket04ChangeSetMismatch = async (): Promise<ChangeSetMismatchResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '500');
  target.setAttribute('height', '400');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const id = nodeId('change-set-node');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  const projectionBefore = target.querySelector('.nodebraid-renderer-svg')?.innerHTML;
  const commit = kernel.transact((transaction) => {
    transaction.nodes.replace(id, {
      id,
      type: 'task',
      position: { x: 30, y: 40 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  if (!commit) throw new Error('Expected a Change Set Commit.');
  const forgedCommit = {
    ...commit,
    changeSet: { ...commit.changeSet, changes: [] },
  };
  const error = captureRendererError(() => renderer.updateDocument({ type: 'commit', commit: forgedCommit }));
  const projectionUnchanged = target.querySelector('.nodebraid-renderer-svg')?.innerHTML === projectionBefore;
  renderer.updateDocument({ type: 'commit', commit });
  const result: ChangeSetMismatchResult = {
    error,
    projectionUnchanged,
    nodeX: projectionUnchanged ? '10' : null,
    recoveredX: target.querySelector('[data-nodebraid-node-id="change-set-node"]')?.getAttribute('x') ?? null,
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket04SnapshotOrder = async (): Promise<SnapshotErrorResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '500');
  target.setAttribute('height', '400');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: nodeId('node-b'),
      type: 'task',
      position: { x: 100, y: 0 },
      size: { width: 40, height: 20 },
      data: null,
    });
    transaction.nodes.add({
      id: nodeId('node-a'),
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 40, height: 20 },
      data: null,
    });
  });
  const view = kernel.read();
  const projectionBefore = target.querySelector('.nodebraid-renderer-svg')?.innerHTML;
  const forgedView = {
    snapshot: { ...view.snapshot, nodes: [...view.snapshot.nodes].reverse() },
    query: view.query,
  };
  const error = captureRendererError(() => renderer.updateDocument({ type: 'reset', view: forgedView }));
  const projectionUnchanged = target.querySelector('.nodebraid-renderer-svg')?.innerHTML === projectionBefore;
  renderer.updateDocument({ type: 'reset', view });
  const result: SnapshotErrorResult = {
    error,
    projectionUnchanged,
    nodeX: projectionUnchanged ? null : 'changed',
    recoveredNodeIds: Array.from(target.querySelectorAll('[data-nodebraid-node-id]'), (element) =>
      element.getAttribute('data-nodebraid-node-id'),
    ),
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket04BaselineIsolation = async (): Promise<BaselineIsolationResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '500');
  target.setAttribute('height', '400');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const id = nodeId('isolated-node');
  const firstData = { version: 1 };
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: firstData,
    });
  });
  const realView = kernel.read();
  const realNode = realView.snapshot.nodes[0];
  if (!realNode?.size) throw new Error('Expected a sized isolation Node.');
  const mutableNode = {
    ...realNode,
    position: { ...realNode.position },
    size: { ...realNode.size },
  };
  renderer.updateDocument({
    type: 'reset',
    view: {
      snapshot: { revision: realView.snapshot.revision, nodes: [mutableNode], edges: [] },
      query: realView.query,
    },
  });
  mutableNode.position.x = 999;
  const geometryCommit = kernel.transact((transaction) => {
    transaction.nodes.replace(id, {
      id,
      type: 'task',
      position: { x: 30, y: 20 },
      size: { width: 80, height: 40 },
      data: firstData,
    });
  });
  if (!geometryCommit) throw new Error('Expected an isolation Geometry Commit.');
  renderer.updateDocument({ type: 'commit', commit: geometryCommit });
  const elementAfterGeometry = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="isolated-node"]');
  if (!elementAfterGeometry) throw new Error('Expected the isolated Node after Geometry Commit.');
  const mutableShellWasIsolated = elementAfterGeometry.getAttribute('x') === '30';
  const domBeforeData = elementAfterGeometry.outerHTML;
  const secondData = { version: 2 };
  const dataCommit = kernel.transact((transaction) => {
    transaction.nodes.replace(id, {
      id,
      type: 'task',
      position: { x: 30, y: 20 },
      size: { width: 80, height: 40 },
      data: secondData,
    });
  });
  if (!dataCommit) throw new Error('Expected a data-only Commit.');
  renderer.updateDocument({ type: 'commit', commit: dataCommit });
  const elementAfterData = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="isolated-node"]');
  if (!elementAfterData) throw new Error('Expected the isolated Node after data-only Commit.');
  const dataOnlyPreservedDom = domBeforeData === elementAfterData.outerHTML;
  const finalCommit = kernel.transact((transaction) => {
    transaction.nodes.replace(id, {
      id,
      type: 'task',
      position: { x: 50, y: 20 },
      size: { width: 80, height: 40 },
      data: secondData,
    });
  });
  if (!finalCommit) throw new Error('Expected the post-data Commit.');
  renderer.updateDocument({ type: 'commit', commit: finalCommit });
  const result: BaselineIsolationResult = {
    mutableShellWasIsolated,
    dataOnlyPreservedIdentity: elementAfterGeometry === elementAfterData,
    dataOnlyPreservedDom,
    nextCommitX: elementAfterData.getAttribute('x'),
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket04SnapshotGraph = async (): Promise<SnapshotGraphResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '500');
  target.setAttribute('height', '400');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: nodeId('graph-a'),
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 40, height: 20 },
      data: null,
    });
    transaction.nodes.add({
      id: nodeId('graph-b'),
      type: 'task',
      position: { x: 100, y: 0 },
      size: { width: 40, height: 20 },
      data: null,
    });
  });
  const view = kernel.read();
  const nodeA = view.snapshot.nodes[0];
  const nodeB = view.snapshot.nodes[1];
  if (!nodeA || !nodeB) throw new Error('Expected graph validation Nodes.');
  const projectionBefore = target.querySelector('.nodebraid-renderer-svg')?.innerHTML;
  const duplicate = captureRendererError(() =>
    renderer.updateDocument({
      type: 'reset',
      view: {
        snapshot: { revision: view.snapshot.revision, nodes: [nodeA, nodeA], edges: [] },
        query: view.query,
      },
    }),
  );
  const missingEndpoint = captureRendererError(() =>
    renderer.updateDocument({
      type: 'reset',
      view: {
        snapshot: {
          revision: view.snapshot.revision,
          nodes: view.snapshot.nodes,
          edges: [
            {
              id: edgeId('graph-edge'),
              type: 'straight',
              source: { nodeId: nodeA.id },
              target: { nodeId: nodeId('missing-node') },
              data: null,
            },
          ],
        },
        query: view.query,
      },
    }),
  );
  const parentCycle = captureRendererError(() =>
    renderer.updateDocument({
      type: 'reset',
      view: {
        snapshot: {
          revision: view.snapshot.revision,
          nodes: [
            { ...nodeA, parentId: nodeB.id },
            { ...nodeB, parentId: nodeA.id },
          ],
          edges: [],
        },
        query: view.query,
      },
    }),
  );
  const projectionUnchanged = target.querySelector('.nodebraid-renderer-svg')?.innerHTML === projectionBefore;
  renderer.updateDocument({ type: 'reset', view });
  const result: SnapshotGraphResult = {
    duplicate,
    missingEndpoint,
    parentCycle,
    projectionUnchanged,
    recoveredNodeIds: Array.from(target.querySelectorAll('[data-nodebraid-node-id]'), (element) =>
      element.getAttribute('data-nodebraid-node-id'),
    ),
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket05RollbackSuccess = async (): Promise<RollbackSuccessResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '500');
  target.setAttribute('height', '400');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const id = nodeId('rollback-node');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  const element = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="rollback-node"]');
  if (!element) throw new Error('Expected rollback Node.');
  const commit = kernel.transact((transaction) => {
    transaction.nodes.replace(id, {
      id,
      type: 'task',
      position: { x: 30, y: 40 },
      size: { width: 100, height: 60 },
      data: null,
    });
  });
  if (!commit) throw new Error('Expected rollback Commit.');
  const injected = new Error('injected attribute failure');
  const originalSetAttribute = element.setAttribute;
  let throwOnce = true;
  element.setAttribute = function setAttribute(name: string, value: string): void {
    if (name === 'y' && throwOnce) {
      throwOnce = false;
      throw injected;
    }
    originalSetAttribute.call(this, name, value);
  };
  let caught: unknown;
  try {
    renderer.updateDocument({ type: 'commit', commit });
  } catch (error) {
    caught = error;
  } finally {
    element.setAttribute = originalSetAttribute;
  }
  const rollbackX = element.getAttribute('x');
  renderer.updateDocument({ type: 'commit', commit });
  const result: RollbackSuccessResult = {
    sameErrorIdentity: caught === injected,
    errorName: caught instanceof Error ? caught.name : null,
    errorMessage: caught instanceof Error ? caught.message : null,
    rollbackX,
    recoveredX: element.getAttribute('x'),
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket05RollbackFailure = async (): Promise<RollbackFailureResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '500');
  target.setAttribute('height', '400');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const id = nodeId('rollback-failure-node');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  const session = {
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  } as const;
  renderer.updateSession(session);
  let inputCount = 0;
  const unsubscribeInput = renderer.subscribeInput(() => {
    inputCount += 1;
  });
  const element = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="rollback-failure-node"]');
  if (!element) throw new Error('Expected rollback-failure Node.');
  const commit = kernel.transact((transaction) => {
    transaction.nodes.replace(id, {
      id,
      type: 'task',
      position: { x: 30, y: 40 },
      size: { width: 100, height: 60 },
      data: null,
    });
  });
  if (!commit) throw new Error('Expected rollback-failure Commit.');
  const primaryError = new Error('primary DOM mutation failed');
  const rollbackYError = new Error('rollback y failed');
  const rollbackXError = new Error('rollback x failed');
  const originalSetAttribute = element.setAttribute;
  element.setAttribute = function setAttribute(name: string, value: string): void {
    if (name === 'y' && value === '40') throw primaryError;
    if (name === 'y' && value === '20') throw rollbackYError;
    if (name === 'x' && value === '10') throw rollbackXError;
    originalSetAttribute.call(this, name, value);
  };
  let caught: unknown;
  try {
    renderer.updateDocument({ type: 'commit', commit });
  } catch (error) {
    caught = error;
  } finally {
    element.setAttribute = originalSetAttribute;
  }
  const aggregateErrors = caught instanceof AggregateError ? caught.errors : [];
  const blockedCommit = captureRendererError(() => renderer.updateDocument({ type: 'commit', commit }));
  const blockedSession = captureRendererError(() => renderer.updateSession(session));
  let nativeInputError: unknown;
  const captureNativeInputError = (event: ErrorEvent): void => {
    nativeInputError = event.error;
    event.preventDefault();
  };
  window.addEventListener('error', captureNativeInputError);
  target.dispatchEvent(
    new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      clientX: 10,
      clientY: 10,
      deltaY: 1,
    }),
  );
  await new Promise<void>((resolve) => setTimeout(resolve));
  window.removeEventListener('error', captureNativeInputError);
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  const result: RollbackFailureResult = {
    aggregateName: caught instanceof Error ? caught.name : null,
    aggregateMessage: caught instanceof Error ? caught.message : null,
    aggregateErrorCount: aggregateErrors.length,
    includesPrimaryError: aggregateErrors.includes(primaryError),
    includesRollbackYError: aggregateErrors.includes(rollbackYError),
    includesRollbackXError: aggregateErrors.includes(rollbackXError),
    blockedCommit,
    blockedSession,
    blockedInput: describeCapturedRendererError(nativeInputError),
    inputCount,
    resetX: target.querySelector('[data-nodebraid-node-id="rollback-failure-node"]')?.getAttribute('x') ?? null,
  };
  unsubscribeInput();
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket05LayerRollback = async (): Promise<LayerRollbackResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '500');
  target.setAttribute('height', '400');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const nodeB = nodeId('layer-b');
  const nodeC = nodeId('layer-c');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: nodeB,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.nodes.add({
      id: nodeC,
      type: 'task',
      position: { x: 120, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  const elementB = target.querySelector('[data-nodebraid-node-id="layer-b"]');
  const elementC = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="layer-c"]');
  if (!elementB || !elementC) throw new Error('Expected initial layer rollback Nodes.');
  const nodeA = nodeId('layer-a');
  const commit = kernel.transact((transaction) => {
    transaction.nodes.remove(nodeB);
    transaction.nodes.add({
      id: nodeA,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 40, height: 20 },
      data: null,
    });
    transaction.nodes.replace(nodeC, {
      id: nodeC,
      type: 'task',
      position: { x: 160, y: 80 },
      size: { width: 100, height: 60 },
      data: null,
    });
  });
  if (!commit) throw new Error('Expected a layer rollback Commit.');
  const injected = new Error('layer mutation failed');
  const originalSetAttribute = elementC.setAttribute;
  let throwOnce = true;
  elementC.setAttribute = function setAttribute(name: string, value: string): void {
    if (name === 'y' && throwOnce) {
      throwOnce = false;
      throw injected;
    }
    originalSetAttribute.call(this, name, value);
  };
  let caught: unknown;
  try {
    renderer.updateDocument({ type: 'commit', commit });
  } catch (error) {
    caught = error;
  } finally {
    elementC.setAttribute = originalSetAttribute;
  }
  const rollbackNodeIds = Array.from(target.querySelectorAll('[data-nodebraid-node-id]'), (element) =>
    element.getAttribute('data-nodebraid-node-id'),
  );
  const restoredBIdentity = elementB === target.querySelector('[data-nodebraid-node-id="layer-b"]');
  const restoredCIdentity = elementC === target.querySelector('[data-nodebraid-node-id="layer-c"]');
  renderer.updateDocument({ type: 'commit', commit });
  const result: LayerRollbackResult = {
    sameErrorIdentity: caught === injected,
    rollbackNodeIds,
    restoredBIdentity,
    restoredCIdentity,
    recoveredNodeIds: Array.from(target.querySelectorAll('[data-nodebraid-node-id]'), (element) =>
      element.getAttribute('data-nodebraid-node-id'),
    ),
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket06SessionProjection = async (): Promise<SessionProjectionResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '200');
  target.setAttribute('viewBox', '0 0 200 100');
  target.setAttribute('preserveAspectRatio', 'none');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const id = nodeId('session-node');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [id], edgeIds: [] },
    viewport: { x: 20, y: 10, zoom: 2 },
  });
  const result: SessionProjectionResult = {
    transform: target.querySelector('.nodebraid-renderer-svg')?.getAttribute('transform') ?? null,
    selected:
      target.querySelector('[data-nodebraid-node-id="session-node"]')?.getAttribute('data-nodebraid-selected') ?? null,
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket06BeforeBaseline = async (): Promise<SessionErrorResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '200');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const error = captureRendererError(() =>
    renderer.updateSession({
      selection: { nodeIds: [], edgeIds: [] },
      viewport: { x: 20, y: 10, zoom: 2 },
    }),
  );
  const result: SessionErrorResult = {
    error,
    transform: target.querySelector('.nodebraid-renderer-svg')?.getAttribute('transform') ?? null,
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket06SessionValidation = async (): Promise<SessionValidationResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '200');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const nodeA = nodeId('session-a');
  const nodeB = nodeId('session-b');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: nodeA,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 40, height: 20 },
      data: null,
    });
    transaction.nodes.add({
      id: nodeB,
      type: 'task',
      position: { x: 100, y: 0 },
      size: { width: 40, height: 20 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [nodeA], edgeIds: [] },
    viewport: { x: 10, y: 20, zoom: 2 },
  });
  const dangling = captureRendererError(() =>
    renderer.updateSession({
      selection: { nodeIds: [nodeId('missing-node')], edgeIds: [] },
      viewport: { x: 0, y: 0, zoom: 1 },
    }),
  );
  const nonCanonical = captureRendererError(() =>
    renderer.updateSession({
      selection: { nodeIds: [nodeB, nodeA], edgeIds: [] },
      viewport: { x: 0, y: 0, zoom: 1 },
    }),
  );
  const duplicate = captureRendererError(() =>
    renderer.updateSession({
      selection: { nodeIds: [nodeA, nodeA], edgeIds: [] },
      viewport: { x: 0, y: 0, zoom: 1 },
    }),
  );
  const invalidZoom = captureRendererError(() =>
    renderer.updateSession({
      selection: { nodeIds: [], edgeIds: [] },
      viewport: { x: 0, y: 0, zoom: 0 },
    }),
  );
  const result: SessionValidationResult = {
    dangling,
    nonCanonical,
    duplicate,
    invalidZoom,
    transform: target.querySelector('.nodebraid-renderer-svg')?.getAttribute('transform') ?? null,
    selectedA:
      target.querySelector('[data-nodebraid-node-id="session-a"]')?.getAttribute('data-nodebraid-selected') ?? null,
    selectedB:
      target.querySelector('[data-nodebraid-node-id="session-b"]')?.getAttribute('data-nodebraid-selected') ?? null,
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket06ResizeProjection = async (): Promise<ResizeProjectionResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '200');
  target.setAttribute('viewBox', '0 0 200 100');
  target.setAttribute('preserveAspectRatio', 'none');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  const projection = target.querySelector('.nodebraid-renderer-svg');
  const before = projection?.getAttribute('transform') ?? null;
  target.setAttribute('width', '200');
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  const result: ResizeProjectionResult = {
    before,
    after: projection?.getAttribute('transform') ?? null,
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket06SessionCoherence = async (): Promise<SessionCoherenceResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '200');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const id = nodeId('selected-delete-node');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [id], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  const commit = kernel.transact((transaction) => transaction.nodes.remove(id));
  if (!commit) throw new Error('Expected a selected Node deletion Commit.');
  const error = captureRendererError(() => renderer.updateDocument({ type: 'commit', commit }));
  const nodeRemainedAfterRejection = target.querySelector('[data-nodebraid-node-id="selected-delete-node"]') !== null;
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  renderer.updateDocument({ type: 'commit', commit });
  const result: SessionCoherenceResult = {
    error,
    nodeRemainedAfterRejection,
    nodeRemovedAfterSessionUpdate: target.querySelector('[data-nodebraid-node-id="selected-delete-node"]') === null,
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket06TargetUnavailable = async (): Promise<TargetUnavailableResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '200');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const id = nodeId('availability-node');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  const session = {
    selection: { nodeIds: [id], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  } as const;
  renderer.updateSession(session);
  target.remove();
  const detached = captureRendererError(() => renderer.updateSession(session));
  document.body.append(target);
  target.setAttribute('width', '0');
  await nextRenderFrames();
  const zeroSize = captureRendererError(() => renderer.updateSession(session));
  target.setAttribute('width', '400');
  target.style.transform = 'matrix(0, 0, 0, 1, 0, 0)';
  await nextRenderFrames();
  const singular = captureRendererError(() => renderer.updateSession(session));
  const selectedAfterFailures = target
    .querySelector('[data-nodebraid-node-id="availability-node"]')
    ?.getAttribute('data-nodebraid-selected');
  target.style.transform = '';
  await nextRenderFrames();
  renderer.updateSession({
    selection: { nodeIds: [id], edgeIds: [] },
    viewport: { x: 5, y: 6, zoom: 2 },
  });
  const result: TargetUnavailableResult = {
    detached,
    zeroSize,
    singular,
    selectedAfterFailures: selectedAfterFailures ?? null,
    recoveredTransform: target.querySelector('.nodebraid-renderer-svg')?.getAttribute('transform') ?? null,
  };
  await renderer.dispose();
  target.remove();
  return result;
};

function nextRenderFrames(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

globalThis.__nodebraidRendererSvgTicket07FirstHits = async (): Promise<HitTestResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const nodeA = nodeId('node-a');
  const nodeB = nodeId('node-b');
  const nodeC = nodeId('node-c');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: nodeA,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 40, height: 40 },
      data: null,
    });
    transaction.nodes.add({
      id: nodeB,
      type: 'task',
      position: { x: 200, y: 0 },
      size: { width: 40, height: 40 },
      data: null,
    });
    transaction.nodes.add({
      id: nodeC,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 40, height: 40 },
      data: null,
    });
    transaction.edges.add({
      id: edgeId('edge-a'),
      type: 'straight',
      source: { nodeId: nodeA },
      target: { nodeId: nodeB },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 20, y: 10, zoom: 2 },
  });
  const decoration = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  decoration.setAttribute('x', '90');
  decoration.setAttribute('y', '90');
  decoration.setAttribute('width', '30');
  decoration.setAttribute('height', '30');
  decoration.setAttribute('data-caller-decoration', '');
  target.append(decoration);
  const result: HitTestResult = {
    node: renderer.hitTest({ x: 40, y: 30 }),
    edge: renderer.hitTest({ x: 220, y: 50 }),
    canvas: renderer.hitTest({ x: 220, y: 210 }),
    outside: renderer.hitTest({ x: 401, y: 10 }),
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket07Tolerance = async (): Promise<HitToleranceResult> => {
  const kernel = createCanvasKernel();
  const nodeA = nodeId('tolerance-a');
  const nodeB = nodeId('tolerance-b');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: nodeA,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 40, height: 40 },
      data: null,
    });
    transaction.nodes.add({
      id: nodeB,
      type: 'task',
      position: { x: 200, y: 0 },
      size: { width: 40, height: 40 },
      data: null,
    });
    for (const id of [edgeId('edge-b'), edgeId('edge-a')]) {
      transaction.edges.add({
        id,
        type: 'straight',
        source: { nodeId: nodeA },
        target: { nodeId: nodeB },
        data: null,
      });
    }
  });
  const createTarget = (): SVGSVGElement => {
    const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    target.setAttribute('width', '400');
    target.setAttribute('height', '300');
    document.body.append(target);
    return target;
  };
  const defaultTarget = createTarget();
  const defaultRenderer = createSvgRenderer({ target: defaultTarget });
  defaultRenderer.updateDocument({ type: 'reset', view: kernel.read() });
  defaultRenderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  for (const edge of defaultTarget.querySelectorAll<SVGLineElement>('[data-nodebraid-edge-id]')) {
    edge.style.strokeWidth = '100px';
  }
  const defaultNear = defaultRenderer.hitTest({ x: 100, y: 25 });

  const configuredTarget = createTarget();
  const configuredRenderer = createSvgRenderer({ target: configuredTarget, edgeHitTolerance: 6 });
  configuredRenderer.updateDocument({ type: 'reset', view: kernel.read() });
  configuredRenderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  const configuredNear = configuredRenderer.hitTest({ x: 100, y: 25 });
  const reverseOrder = configuredRenderer.hitTest({ x: 100, y: 20 });
  const invalidPoint = captureRendererError(() => configuredRenderer.hitTest({ x: Number.NaN, y: 20 }));
  const result: HitToleranceResult = {
    defaultNear,
    configuredNear,
    reverseOrder,
    invalidPoint,
  };
  await Promise.all([defaultRenderer.dispose(), configuredRenderer.dispose()]);
  defaultTarget.remove();
  configuredTarget.remove();
  return result;
};

let ticket08Renderer: CanvasRenderer | undefined;
let ticket08Target: SVGSVGElement | undefined;
let stopTicket08Input: (() => void) | undefined;
const ticket08Inputs: RendererInput[] = [];
let interactionProjectionInputRenderer: CanvasRenderer | undefined;
let interactionProjectionInputTarget: SVGSVGElement | undefined;
let stopInteractionProjectionInput: (() => void) | undefined;
const interactionProjectionInputs: RendererInput[] = [];
let selectionInteractionHost: ReturnType<typeof createPluginHost> | undefined;
let selectionInteractionTarget: SVGSVGElement | undefined;
let selectionInteractionKernel: KernelService | undefined;
let selectionInteractionSession: SessionService | undefined;
let selectionInteractionInstallation: PluginInstallation | undefined;
let selectionInteractionRendererInstallation: PluginInstallation | undefined;
let nodeDragInteractionHost: ReturnType<typeof createPluginHost> | undefined;
let nodeDragInteractionTarget: SVGSVGElement | undefined;
let nodeDragInteractionKernel: KernelService | undefined;
let nodeDragInteractionCommands: CommandService | undefined;
let nodeDragInteractionSession: SessionService | undefined;
const nodeDragInteractionEvents: DiagnosticEvent[] = [];
let connectionInteractionHost: ReturnType<typeof createPluginHost> | undefined;
let connectionInteractionTarget: SVGSVGElement | undefined;
let connectionInteractionKernel: KernelService | undefined;
let connectionInteractionCommands: CommandService | undefined;
let connectionInteractionSession: SessionService | undefined;
let connectionTargetPortInstallation: PluginInstallation | undefined;
let viewportPanInteractionHost: ReturnType<typeof createPluginHost> | undefined;
let viewportPanInteractionTarget: SVGSVGElement | undefined;
let viewportPanInteractionSession: SessionService | undefined;
let viewportPanInteractionInstallation: PluginInstallation | undefined;
const viewportPanInteractionEvents: DiagnosticEvent[] = [];

globalThis.__nodebraidRendererSvgSetupViewportPanInteraction = async (configured = false): Promise<void> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.id = 'viewport-pan-interaction-target';
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  target.style.position = 'fixed';
  target.style.left = '0';
  target.style.top = '0';
  target.style.zIndex = '1004';
  document.body.append(target);
  viewportPanInteractionEvents.length = 0;
  const host = createPluginHost({
    diagnostics: { sink: (event) => viewportPanInteractionEvents.push(event) },
  });
  const rendererPlugin = createRendererPlugin(createSvgRenderer);
  let session: SessionService | undefined;
  let kernel: KernelService | undefined;
  const consumer = definePlugin({
    requires: { session: sessionService, kernel: kernelService },
    setup(context) {
      session = context.services.session;
      kernel = context.services.kernel;
    },
  });
  const interactionConfig = configured
    ? { dragThreshold: 20, wheelZoomSensitivity: 0.01, minZoom: 0.5, maxZoom: 2 }
    : undefined;
  const interactionInstallation = host.install(interactionPlugin, interactionConfig);
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(rendererPlugin, { target }),
    interactionInstallation,
    host.install(consumer),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  if (interactionConfig) {
    interactionConfig.dragThreshold = 100;
    interactionConfig.wheelZoomSensitivity = 0.000001;
    interactionConfig.minZoom = 0.9;
    interactionConfig.maxZoom = 1.1;
  }
  if (!session || !kernel) throw new Error('Expected the Viewport Pan Runtime Services.');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: nodeId('pan-node'),
      type: 'task',
      position: { x: 120, y: 100 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  viewportPanInteractionHost = host;
  viewportPanInteractionTarget = target;
  viewportPanInteractionSession = session;
  viewportPanInteractionInstallation = interactionInstallation;
};

globalThis.__nodebraidRendererSvgResetViewportPanInteraction = (): void => {
  if (!viewportPanInteractionSession) throw new Error('Expected Viewport Pan Session before reset.');
  viewportPanInteractionEvents.length = 0;
  viewportPanInteractionSession.setViewport({ x: 0, y: 0, zoom: 1 });
};

globalThis.__nodebraidRendererSvgSetViewportPanExternally = (): void => {
  if (!viewportPanInteractionSession) throw new Error('Expected Viewport Pan Session before external update.');
  viewportPanInteractionSession.setViewport({ x: 200, y: 100, zoom: 2 });
};

globalThis.__nodebraidRendererSvgDisposeViewportPanInteraction = async (): Promise<void> => {
  await viewportPanInteractionInstallation?.dispose();
  viewportPanInteractionInstallation = undefined;
};

globalThis.__nodebraidRendererSvgHasViewportPanPointerCapture = (): boolean => {
  if (!viewportPanInteractionTarget) throw new Error('Expected Viewport Pan Target before Capture read.');
  return viewportPanInteractionTarget.hasPointerCapture(1);
};

globalThis.__nodebraidRendererSvgReadViewportPanInteraction = (): ViewportPanInteractionResult => {
  const target = viewportPanInteractionTarget;
  const session = viewportPanInteractionSession;
  if (!target || !session) throw new Error('Expected the active Viewport Pan Runtime.');
  const viewport = session.getSnapshot().viewport;
  return {
    transform: target.querySelector('[data-nodebraid-renderer-svg-root]')?.getAttribute('transform') ?? null,
    viewport: {
      x: roundSix(viewport.x),
      y: roundSix(viewport.y),
      zoom: roundSix(viewport.zoom),
    },
  };
};

globalThis.__nodebraidRendererSvgReadViewportPanInteractionEvents = () =>
  viewportPanInteractionEvents
    .filter((event) => event.name.startsWith('nodebraid.plugin.interaction.'))
    .map((event) => ({
      name: event.name,
      level: event.level,
      attributes: event.attributes,
    }));

function roundSix(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

globalThis.__nodebraidRendererSvgTeardownViewportPanInteraction = async (): Promise<void> => {
  await viewportPanInteractionHost?.dispose();
  viewportPanInteractionHost = undefined;
  viewportPanInteractionSession = undefined;
  viewportPanInteractionInstallation = undefined;
  viewportPanInteractionTarget?.remove();
  viewportPanInteractionTarget = undefined;
};

globalThis.__nodebraidRendererSvgSetupNodeDragInteraction = async (): Promise<void> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.id = 'node-drag-interaction-target';
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  target.style.position = 'fixed';
  target.style.left = '0';
  target.style.top = '0';
  target.style.zIndex = '1003';
  document.body.append(target);
  nodeDragInteractionEvents.length = 0;
  const host = createPluginHost({
    diagnostics: { sink: (event) => nodeDragInteractionEvents.push(event) },
  });
  const rendererPlugin = createRendererPlugin(createSvgRenderer);
  let kernel: KernelService | undefined;
  let commands: CommandService | undefined;
  let session: SessionService | undefined;
  const consumer = definePlugin({
    requires: { kernel: kernelService, commands: commandService, session: sessionService },
    setup(context) {
      kernel = context.services.kernel;
      commands = context.services.commands;
      session = context.services.session;
    },
  });
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(rendererPlugin, { target }),
    host.install(interactionPlugin),
    host.install(historyPlugin),
    host.install(consumer),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  if (!kernel || !commands || !session) throw new Error('Expected the Node Drag Runtime Services.');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: nodeId('drag-node'),
      type: 'task',
      position: { x: 120, y: 100 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.nodes.add({
      id: nodeId('drag-node-b'),
      type: 'task',
      position: { x: 300, y: 100 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  nodeDragInteractionHost = host;
  nodeDragInteractionTarget = target;
  nodeDragInteractionKernel = kernel;
  nodeDragInteractionCommands = commands;
  nodeDragInteractionSession = session;
};

globalThis.__nodebraidRendererSvgSetupConnectionInteraction = async (
  enabled = true,
  portAware = false,
): Promise<void> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.id = 'connection-interaction-target';
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  target.style.position = 'fixed';
  target.style.left = '0';
  target.style.top = '0';
  target.style.zIndex = '1005';
  document.body.append(target);
  const host = createPluginHost();
  let kernel: KernelService | undefined;
  let commands: CommandService | undefined;
  let session: SessionService | undefined;
  const consumer = definePlugin({
    requires: { kernel: kernelService, commands: commandService, session: sessionService },
    setup(context) {
      kernel = context.services.kernel;
      commands = context.services.commands;
      session = context.services.session;
    },
  });
  const interactionConfig = enabled
    ? {
        connection: {
          materializeEdge({ source, target: targetEndpoint }: { source: EdgeEndpoint; target: EdgeEndpoint }) {
            return { id: edgeId('connected-edge'), type: 'flow', source, target: targetEndpoint, data: null };
          },
        },
      }
    : undefined;
  const portInstallations = portAware
    ? [
        host.install(
          createPortContributionPlugin({
            id: 'browser.connection-source-port',
            definePorts(node) {
              return node.id === nodeId('connection-source') ? [{ id: 'output', role: 'source' }] : [];
            },
          }),
        ),
        host.install(
          createPortContributionPlugin({
            id: 'browser.connection-target-port',
            definePorts(node) {
              return node.id === nodeId('connection-target') ? [{ id: 'input', role: 'target' }] : [];
            },
          }),
        ),
      ]
    : [];
  const installations = [
    ...portInstallations,
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    host.install(createRendererPlugin(createSvgRenderer), { target }),
    host.install(interactionPlugin, interactionConfig),
    host.install(historyPlugin),
    host.install(consumer),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  if (!kernel || !commands || !session) throw new Error('Expected Connection Runtime Services.');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: nodeId('connection-source'),
      type: 'task',
      position: { x: 40, y: 100 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.nodes.add({
      id: nodeId('connection-target'),
      type: 'task',
      position: { x: 240, y: 100 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  connectionInteractionHost = host;
  connectionInteractionTarget = target;
  connectionInteractionKernel = kernel;
  connectionInteractionCommands = commands;
  connectionInteractionSession = session;
  connectionTargetPortInstallation = portInstallations[1];
};

globalThis.__nodebraidRendererSvgReadConnectionSelection = (): readonly string[] => {
  if (!connectionInteractionSession) throw new Error('Expected Connection Session.');
  return connectionInteractionSession.getSnapshot().selection.nodeIds;
};

globalThis.__nodebraidRendererSvgReadConnectionViewport = () => {
  if (!connectionInteractionSession) throw new Error('Expected Connection Session.');
  return connectionInteractionSession.getSnapshot().viewport;
};

globalThis.__nodebraidRendererSvgReadConnectionInteraction = (): ConnectionInteractionResult => {
  const target = connectionInteractionTarget;
  const kernel = connectionInteractionKernel;
  if (!target || !kernel) throw new Error('Expected the active Connection Runtime.');
  const preview = target.querySelector<SVGLineElement>('[data-nodebraid-connection-preview]');
  return {
    revision: kernel.read().snapshot.revision,
    edgeIds: kernel.read().snapshot.edges.map((edge) => edge.id),
    preview: preview
      ? {
          x1: preview.getAttribute('x1'),
          y1: preview.getAttribute('y1'),
          x2: preview.getAttribute('x2'),
          y2: preview.getAttribute('y2'),
          target: preview.getAttribute('data-nodebraid-connection-target'),
        }
      : null,
  };
};

globalThis.__nodebraidRendererSvgUndoConnectionInteraction = async (): Promise<void> => {
  if (!connectionInteractionCommands) throw new Error('Expected Connection Commands before Undo.');
  await connectionInteractionCommands.execute(undoCommand, undefined);
};

globalThis.__nodebraidRendererSvgRedoConnectionInteraction = async (): Promise<void> => {
  if (!connectionInteractionCommands) throw new Error('Expected Connection Commands before Redo.');
  await connectionInteractionCommands.execute(redoCommand, undefined);
};

globalThis.__nodebraidRendererSvgDeleteConnectionSource = (): void => {
  if (!connectionInteractionKernel) throw new Error('Expected Connection Kernel before source deletion.');
  connectionInteractionKernel.transact((transaction) => transaction.nodes.remove(nodeId('connection-source')));
};

globalThis.__nodebraidRendererSvgDeleteConnectionTarget = (): void => {
  if (!connectionInteractionKernel) throw new Error('Expected Connection Kernel before target deletion.');
  connectionInteractionKernel.transact((transaction) => transaction.nodes.remove(nodeId('connection-target')));
};

globalThis.__nodebraidRendererSvgRemoveConnectionTargetPort = async (): Promise<void> => {
  await connectionTargetPortInstallation?.dispose();
  connectionTargetPortInstallation = undefined;
};

globalThis.__nodebraidRendererSvgUpdateConnectionGeometry = (): void => {
  if (!connectionInteractionKernel) throw new Error('Expected Connection Kernel before Geometry update.');
  connectionInteractionKernel.transact((transaction) => {
    const sourceId = nodeId('connection-source');
    const source = transaction.query.getNode(sourceId);
    if (!source) throw new Error('Expected Connection source before Geometry update.');
    transaction.nodes.replace(sourceId, {
      ...source,
      position: { x: 60, y: 120 },
      size: { width: 100, height: 60 },
      data: { label: 'updated' },
    });
    transaction.nodes.add({
      id: nodeId('connection-unrelated'),
      type: 'task',
      position: { x: 40, y: 240 },
      size: { width: 40, height: 40 },
      data: null,
    });
  });
};

globalThis.__nodebraidRendererSvgTeardownConnectionInteraction = async (): Promise<void> => {
  await connectionInteractionHost?.dispose();
  connectionInteractionHost = undefined;
  connectionInteractionKernel = undefined;
  connectionInteractionCommands = undefined;
  connectionInteractionSession = undefined;
  connectionTargetPortInstallation = undefined;
  connectionInteractionTarget?.remove();
  connectionInteractionTarget = undefined;
};

globalThis.__nodebraidRendererSvgReadNodeDragInteraction = (): NodeDragInteractionResult => {
  const target = nodeDragInteractionTarget;
  const kernel = nodeDragInteractionKernel;
  if (!target || !kernel) throw new Error('Expected the active Node Drag Interaction Runtime.');
  const node = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="drag-node"]');
  const documentNode = kernel.read().query.getNode(nodeId('drag-node'));
  if (!node || !documentNode) throw new Error('Expected the Node Drag preview and Document Node.');
  return {
    previewPosition: { x: node.getAttribute('x'), y: node.getAttribute('y') },
    documentPosition: documentNode.position,
  };
};

globalThis.__nodebraidRendererSvgUndoNodeDragInteraction = async (): Promise<void> => {
  if (!nodeDragInteractionCommands) throw new Error('Expected Node Drag Commands before Undo.');
  await nodeDragInteractionCommands.execute(undoCommand, undefined);
};

globalThis.__nodebraidRendererSvgRedoNodeDragInteraction = async (): Promise<void> => {
  if (!nodeDragInteractionCommands) throw new Error('Expected Node Drag Commands before Redo.');
  await nodeDragInteractionCommands.execute(redoCommand, undefined);
};

globalThis.__nodebraidRendererSvgPrepareMultiNodeDragInteraction = (): void => {
  if (!nodeDragInteractionSession) throw new Error('Expected Node Drag Session before group selection.');
  nodeDragInteractionSession.setSelection({
    nodeIds: [nodeId('drag-node'), nodeId('drag-node-b')],
    edgeIds: [],
  });
};

globalThis.__nodebraidRendererSvgReadMultiNodeDragInteraction = (): MultiNodeDragInteractionResult => {
  const target = nodeDragInteractionTarget;
  const kernel = nodeDragInteractionKernel;
  if (!target || !kernel) throw new Error('Expected the active multi-Node Drag Runtime.');
  const ids = [nodeId('drag-node'), nodeId('drag-node-b')];
  return {
    previewPositions: ids.map((id) => {
      const node = target.querySelector<SVGRectElement>(`[data-nodebraid-node-id="${id}"]`);
      if (!node) throw new Error('Expected each multi-Node Drag SVG Node.');
      return { id, x: node.getAttribute('x'), y: node.getAttribute('y') };
    }),
    documentPositions: ids.map((id) => {
      const node = kernel.read().query.getNode(id);
      if (!node) throw new Error('Expected each multi-Node Drag Document Node.');
      return { id, x: node.position.x, y: node.position.y };
    }),
  };
};

globalThis.__nodebraidRendererSvgUpdateNodeDragDataExternally = (): void => {
  if (!nodeDragInteractionKernel) throw new Error('Expected Node Drag Kernel before compatible update.');
  nodeDragInteractionKernel.transact((transaction) => {
    const id = nodeId('drag-node');
    const node = transaction.query.getNode(id);
    if (!node) throw new Error('Expected the compatibly updated Node.');
    transaction.nodes.replace(id, {
      ...node,
      size: { width: 100, height: 60 },
      data: { label: 'updated' },
    });
  });
};

globalThis.__nodebraidRendererSvgReadCompatibleNodeDragInteraction = (): CompatibleNodeDragInteractionResult => {
  const target = nodeDragInteractionTarget;
  const kernel = nodeDragInteractionKernel;
  if (!target || !kernel) throw new Error('Expected the active compatible Node Drag Runtime.');
  const element = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="drag-node"]');
  const node = kernel.read().query.getNode(nodeId('drag-node'));
  if (!element || !node) throw new Error('Expected the compatible Node Drag Node.');
  return {
    previewNode: {
      x: element.getAttribute('x'),
      y: element.getAttribute('y'),
      width: element.getAttribute('width'),
      height: element.getAttribute('height'),
    },
    documentNode: {
      position: node.position,
      size: node.size ?? null,
      data: node.data,
    },
  };
};

globalThis.__nodebraidRendererSvgReadNodeDragInteractionEvents = () =>
  nodeDragInteractionEvents
    .filter((event) => event.name.startsWith('nodebraid.plugin.interaction.'))
    .map((event) => ({
      name: event.name,
      level: event.level,
      attributes: event.attributes,
    }));

globalThis.__nodebraidRendererSvgMoveNodeDragExternally = (): void => {
  if (!nodeDragInteractionKernel) throw new Error('Expected Node Drag Kernel before external movement.');
  nodeDragInteractionKernel.transact((transaction) => {
    const id = nodeId('drag-node');
    const node = transaction.query.getNode(id);
    if (!node) throw new Error('Expected the externally moved Node.');
    transaction.nodes.replace(id, { ...node, position: { x: 260, y: 180 } });
  });
};

globalThis.__nodebraidRendererSvgTeardownNodeDragInteraction = async (): Promise<void> => {
  await nodeDragInteractionHost?.dispose();
  nodeDragInteractionHost = undefined;
  nodeDragInteractionKernel = undefined;
  nodeDragInteractionCommands = undefined;
  nodeDragInteractionSession = undefined;
  nodeDragInteractionTarget?.remove();
  nodeDragInteractionTarget = undefined;
};

globalThis.__nodebraidRendererSvgSetupSelectionInteraction = async (): Promise<void> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.id = 'selection-interaction-target';
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  target.style.position = 'fixed';
  target.style.left = '0';
  target.style.top = '0';
  target.style.zIndex = '1002';
  document.body.append(target);
  const host = createPluginHost();
  const rendererPlugin = createRendererPlugin(createSvgRenderer);
  let kernel: KernelService | undefined;
  let session: SessionService | undefined;
  const consumer = definePlugin({
    requires: { kernel: kernelService, session: sessionService },
    setup(context) {
      kernel = context.services.kernel;
      session = context.services.session;
    },
  });
  const rendererInstallation = host.install(rendererPlugin, { target });
  const interactionInstallation = host.install(interactionPlugin);
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(commandPlugin),
    host.install(sessionPlugin),
    rendererInstallation,
    interactionInstallation,
    host.install(consumer),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  if (!kernel || !session) throw new Error('Expected the real Interaction Runtime Services.');
  kernel.transact((transaction) => {
    const selectedNodeId = nodeId('selection-node');
    const targetNodeId = nodeId('selection-target-node');
    transaction.nodes.add({
      id: selectedNodeId,
      type: 'task',
      position: { x: 120, y: 100 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.nodes.add({
      id: targetNodeId,
      type: 'task',
      position: { x: 300, y: 100 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.edges.add({
      id: edgeId('selection-edge'),
      type: 'flow',
      source: { nodeId: selectedNodeId },
      target: { nodeId: targetNodeId },
      data: null,
    });
  });
  selectionInteractionHost = host;
  selectionInteractionTarget = target;
  selectionInteractionKernel = kernel;
  selectionInteractionSession = session;
  selectionInteractionInstallation = interactionInstallation;
  selectionInteractionRendererInstallation = rendererInstallation;
};

globalThis.__nodebraidRendererSvgReadSelectionInteraction = (): SelectionInteractionResult => {
  const selection = selectionInteractionSession?.getSnapshot().selection;
  if (!selection) throw new Error('Expected the Selection Interaction Session.');
  return selection;
};

globalThis.__nodebraidRendererSvgReadBoxSelectionInteraction = (): BoxSelectionInteractionResult => {
  const target = selectionInteractionTarget;
  const kernel = selectionInteractionKernel;
  const selection = selectionInteractionSession?.getSnapshot().selection;
  if (!target || !kernel || !selection) throw new Error('Expected the Box Selection Interaction Runtime.');
  const marquee = target.querySelector<SVGRectElement>('[data-nodebraid-box-selection]');
  return {
    revision: kernel.read().snapshot.revision,
    selection,
    marquee: marquee
      ? {
          x: marquee.getAttribute('x'),
          y: marquee.getAttribute('y'),
          width: marquee.getAttribute('width'),
          height: marquee.getAttribute('height'),
        }
      : null,
  };
};

globalThis.__nodebraidRendererSvgMoveSelectionTarget = (x: number, y: number): void => {
  if (!selectionInteractionKernel) throw new Error('Expected the Selection Kernel before moving a Node.');
  selectionInteractionKernel.transact((transaction) => {
    const id = nodeId('selection-target-node');
    const node = transaction.query.getNode(id);
    if (!node) throw new Error('Expected the Selection target Node before moving it.');
    transaction.nodes.replace(id, { ...node, position: { x, y } });
  });
};

globalThis.__nodebraidRendererSvgDeleteSelectionNode = (id: string): void => {
  if (!selectionInteractionKernel) throw new Error('Expected the Selection Kernel before deleting a Node.');
  selectionInteractionKernel.transact((transaction) => {
    const targetId = nodeId(id);
    for (const edge of transaction.query.getIncidentEdges(targetId)) transaction.edges.remove(edge.id);
    transaction.nodes.remove(targetId);
  });
};

globalThis.__nodebraidRendererSvgSetSelectionViewport = (x: number, y: number, zoom: number): void => {
  if (!selectionInteractionSession) throw new Error('Expected the Selection Session before changing Viewport.');
  selectionInteractionSession.setViewport({ x, y, zoom });
};

globalThis.__nodebraidRendererSvgDisposeSelectionInteraction = async (): Promise<BoxSelectionLifecycleResult> => {
  const target = selectionInteractionTarget;
  const installation = selectionInteractionInstallation;
  if (!target || !installation) throw new Error('Expected the Selection Interaction before disposal.');
  await installation.dispose();
  return {
    installationStatus: installation.getSnapshot().status,
    rootPresent: target.querySelector('[data-nodebraid-renderer-svg-root]') !== null,
    marqueePresent: target.querySelector('[data-nodebraid-box-selection]') !== null,
    pointerCaptured: target.hasPointerCapture(1),
  };
};

globalThis.__nodebraidRendererSvgLoseSelectionRenderer = async (): Promise<BoxSelectionLifecycleResult> => {
  const target = selectionInteractionTarget;
  const interaction = selectionInteractionInstallation;
  const renderer = selectionInteractionRendererInstallation;
  if (!target || !interaction || !renderer) throw new Error('Expected the Selection dependencies before loss.');
  await renderer.dispose();
  return {
    installationStatus: interaction.getSnapshot().status,
    rootPresent: target.querySelector('[data-nodebraid-renderer-svg-root]') !== null,
    marqueePresent: target.querySelector('[data-nodebraid-box-selection]') !== null,
    pointerCaptured: target.hasPointerCapture(1),
  };
};

globalThis.__nodebraidRendererSvgTeardownSelectionInteraction = async (): Promise<void> => {
  await selectionInteractionHost?.dispose();
  selectionInteractionHost = undefined;
  selectionInteractionKernel = undefined;
  selectionInteractionSession = undefined;
  selectionInteractionInstallation = undefined;
  selectionInteractionRendererInstallation = undefined;
  selectionInteractionTarget?.remove();
  selectionInteractionTarget = undefined;
};

globalThis.__nodebraidRendererSvgSetupInteractionProjectionInput = async (): Promise<void> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.id = 'interaction-projection-input-target';
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  target.style.position = 'fixed';
  target.style.left = '0';
  target.style.top = '0';
  target.style.zIndex = '1001';
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 10, y: 20, zoom: 2 },
  });
  renderer.updateInteraction({
    type: 'viewport-pan',
    baseViewport: { x: 10, y: 20, zoom: 2 },
    viewport: { x: 40, y: 50, zoom: 2 },
  });
  interactionProjectionInputs.length = 0;
  stopInteractionProjectionInput = renderer.subscribeInput((input) => {
    interactionProjectionInputs.push(input);
  });
  interactionProjectionInputRenderer = renderer;
  interactionProjectionInputTarget = target;
};

globalThis.__nodebraidRendererSvgReadInteractionProjectionInput = (): RendererInput | undefined =>
  interactionProjectionInputs.find((input) => input.type === 'pointer.down');

globalThis.__nodebraidRendererSvgTeardownInteractionProjectionInput = async (): Promise<void> => {
  stopInteractionProjectionInput?.();
  stopInteractionProjectionInput = undefined;
  await interactionProjectionInputRenderer?.dispose();
  interactionProjectionInputRenderer = undefined;
  interactionProjectionInputTarget?.remove();
  interactionProjectionInputTarget = undefined;
};

globalThis.__nodebraidRendererSvgTicket08SetupPointer = async (): Promise<Readonly<{ x: number; y: number }>> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.id = 'ticket-08-pointer-target';
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  target.style.position = 'fixed';
  target.style.left = '0';
  target.style.top = '0';
  target.style.zIndex = '1000';
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 10, y: 20, zoom: 2 },
  });
  ticket08Inputs.length = 0;
  stopTicket08Input = renderer.subscribeInput((input) => {
    ticket08Inputs.push(input);
  });
  ticket08Renderer = renderer;
  ticket08Target = target;
  const bounds = target.getBoundingClientRect();
  return { x: bounds.left, y: bounds.top };
};

globalThis.__nodebraidRendererSvgTicket08ReadPointer = (): readonly RendererInput[] => ticket08Inputs;

globalThis.__nodebraidRendererSvgTicket08TeardownPointer = async (): Promise<void> => {
  stopTicket08Input?.();
  stopTicket08Input = undefined;
  await ticket08Renderer?.dispose();
  ticket08Renderer = undefined;
  ticket08Target?.remove();
  ticket08Target = undefined;
};

globalThis.__nodebraidRendererSvgTicket08WheelKeyboardPolicy = async (): Promise<WheelKeyboardPolicyResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  target.setAttribute('tabindex', '-1');
  target.style.position = 'fixed';
  target.style.left = '0';
  target.style.top = '0';
  target.style.touchAction = 'pan-x';
  document.body.append(target);
  const renderer = createSvgRenderer({
    target,
    input: {
      wheel: { preventDefault: true, stopPropagation: true },
      keyboard: { stopPropagation: true },
      contextMenu: { preventDefault: true, stopPropagation: true },
    },
  });
  const kernel = createCanvasKernel();
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 10, y: 20, zoom: 2 },
  });
  const inputs: RendererInput[] = [];
  const stop = renderer.subscribeInput((input) => {
    inputs.push(input);
    return input.type === 'key.down' ? { defaultAction: 'prevent' as const } : undefined;
  });
  const bubbled = { wheel: 0, keyboard: 0, contextMenu: 0 };
  const countWheel = (): void => {
    bubbled.wheel += 1;
  };
  const countKeyboard = (): void => {
    bubbled.keyboard += 1;
  };
  const countContextMenu = (): void => {
    bubbled.contextMenu += 1;
  };
  document.body.addEventListener('wheel', countWheel);
  document.body.addEventListener('keydown', countKeyboard);
  document.body.addEventListener('contextmenu', countContextMenu);
  const wheelDispatchResults = [
    target.dispatchEvent(
      new WheelEvent('wheel', {
        clientX: 50,
        clientY: 60,
        deltaX: 2,
        deltaY: 3,
        deltaMode: WheelEvent.DOM_DELTA_PIXEL,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    ),
    target.dispatchEvent(
      new WheelEvent('wheel', {
        clientX: 50,
        clientY: 60,
        deltaX: 1,
        deltaY: 2,
        deltaMode: WheelEvent.DOM_DELTA_LINE,
        bubbles: true,
        cancelable: true,
      }),
    ),
    target.dispatchEvent(
      new WheelEvent('wheel', {
        clientX: 50,
        clientY: 60,
        deltaY: 1,
        deltaMode: WheelEvent.DOM_DELTA_PAGE,
        bubbles: true,
        cancelable: true,
      }),
    ),
  ];
  target.focus();
  const keyboardDispatchResults = [
    target.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'a',
        code: 'KeyA',
        repeat: true,
        altKey: true,
        bubbles: true,
        cancelable: true,
      }),
    ),
    target.dispatchEvent(
      new KeyboardEvent('keyup', {
        key: 'a',
        code: 'KeyA',
        bubbles: true,
        cancelable: true,
      }),
    ),
  ];
  const contextMenuDispatchResult = target.dispatchEvent(
    new MouseEvent('contextmenu', { bubbles: true, cancelable: true }),
  );
  const result: WheelKeyboardPolicyResult = {
    inputs,
    wheelDispatchResults,
    keyboardDispatchResults,
    contextMenuDispatchResult,
    bubbled,
    touchAction: target.style.touchAction,
  };
  document.body.removeEventListener('wheel', countWheel);
  document.body.removeEventListener('keydown', countKeyboard);
  document.body.removeEventListener('contextmenu', countContextMenu);
  stop();
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket09InputOrder = async (): Promise<InputOrderResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  const order: string[] = [];
  let stopSecond = (): void => undefined;
  const stopFirst = renderer.subscribeInput((input) => {
    order.push(`first:${input.type}`);
    if (input.type !== 'pointer.down') return;
    renderer.subscribeInput((nested) => {
      order.push(`third:${nested.type}`);
    });
    stopSecond();
    target.dispatchEvent(
      new PointerEvent('pointermove', {
        pointerId: 7,
        pointerType: 'mouse',
        clientX: 30,
        clientY: 40,
        buttons: 1,
        bubbles: true,
      }),
    );
  });
  stopSecond = renderer.subscribeInput((input) => {
    order.push(`second:${input.type}`);
  });
  target.dispatchEvent(
    new PointerEvent('pointerdown', {
      pointerId: 7,
      pointerType: 'mouse',
      clientX: 20,
      clientY: 30,
      button: 0,
      buttons: 1,
      bubbles: true,
    }),
  );
  stopFirst();
  stopSecond();
  const result: InputOrderResult = { order };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket09Focus = async (): Promise<FocusResult> => {
  const previousMinHeight = document.body.style.minHeight;
  document.body.style.minHeight = '2200px';
  window.scrollTo(0, 0);
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  target.style.position = 'absolute';
  target.style.left = '0';
  target.style.top = '1500px';
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  const addedTabIndex = target.getAttribute('tabindex');
  renderer.focus();
  const active = document.activeElement === target;
  const scrollY = window.scrollY;
  await renderer.dispose();
  const restoredTabIndex = target.getAttribute('tabindex');
  target.remove();
  document.body.style.minHeight = previousMinHeight;
  return { addedTabIndex, active, scrollY, restoredTabIndex };
};

globalThis.__nodebraidRendererSvgInteractionFocusInput = async (): Promise<FocusInputResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  const inputs: RendererInput[] = [];
  const stop = renderer.subscribeInput((input) => {
    inputs.push(input);
  });
  renderer.focus();
  const nextFocus = document.createElement('button');
  document.body.append(nextFocus);
  nextFocus.focus();
  const result: FocusInputResult = { inputTypes: inputs.map((input) => input.type) };
  stop();
  await renderer.dispose();
  nextFocus.remove();
  target.remove();
  return result;
};

let captureRenderer: CanvasRenderer | undefined;
let captureTarget: SVGSVGElement | undefined;
let captureDestination: HTMLDivElement | undefined;
let stopCaptureInput: (() => void) | undefined;
let capturePointerId: number | undefined;
let captureUnknownBefore: GeometryErrorResult['error'] = null;
let captureSawDown = false;
let captureSawOutsideMove = false;
let captureSawUp = false;
let capturedDuringDown = false;
let capturedDuringUp = false;

globalThis.__nodebraidRendererSvgTicket09SetupCapture = async (): Promise<void> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.id = 'ticket-09-capture-target';
  target.setAttribute('width', '200');
  target.setAttribute('height', '200');
  target.style.position = 'fixed';
  target.style.left = '0';
  target.style.top = '0';
  target.style.zIndex = '1000';
  const surface = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  surface.setAttribute('width', '200');
  surface.setAttribute('height', '200');
  surface.setAttribute('fill', 'transparent');
  target.append(surface);
  const destination = document.createElement('div');
  destination.id = 'ticket-09-capture-destination';
  destination.textContent = 'destination';
  destination.style.position = 'fixed';
  destination.style.left = '320px';
  destination.style.top = '0';
  destination.style.width = '100px';
  destination.style.height = '100px';
  document.body.append(target, destination);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  captureUnknownBefore = captureRendererError(() => renderer.capturePointer(999));
  captureSawDown = false;
  captureSawOutsideMove = false;
  captureSawUp = false;
  capturedDuringDown = false;
  capturedDuringUp = false;
  capturePointerId = undefined;
  stopCaptureInput = renderer.subscribeInput((input) => {
    if (!input.type.startsWith('pointer.')) return;
    if (input.type === 'pointer.down') {
      captureSawDown = true;
      capturePointerId = input.pointerId;
      renderer.capturePointer(input.pointerId);
      renderer.capturePointer(input.pointerId);
      capturedDuringDown = target.hasPointerCapture(input.pointerId);
    } else if (input.type === 'pointer.move' && input.screenPoint.x > 200) {
      captureSawOutsideMove = true;
    } else if (input.type === 'pointer.up') {
      captureSawUp = true;
      capturedDuringUp = target.hasPointerCapture(input.pointerId);
    }
  });
  captureRenderer = renderer;
  captureTarget = target;
  captureDestination = destination;
};

globalThis.__nodebraidRendererSvgTicket09ReadCapture = (): PointerCaptureResult => {
  const pointerId = capturePointerId;
  return {
    unknownBefore: captureUnknownBefore,
    sawDown: captureSawDown,
    sawOutsideMove: captureSawOutsideMove,
    sawUp: captureSawUp,
    capturedDuringDown,
    capturedDuringUp,
    capturedAfterUp: pointerId === undefined ? false : captureTarget?.hasPointerCapture(pointerId) === true,
    afterUpError:
      pointerId === undefined || !captureRenderer
        ? null
        : captureRendererError(() => captureRenderer?.capturePointer(pointerId)),
  };
};

globalThis.__nodebraidRendererSvgTicket09TeardownCapture = async (): Promise<void> => {
  stopCaptureInput?.();
  stopCaptureInput = undefined;
  await captureRenderer?.dispose();
  captureRenderer = undefined;
  captureTarget?.remove();
  captureTarget = undefined;
  captureDestination?.remove();
  captureDestination = undefined;
};

let pointerCleanupRenderer: CanvasRenderer | undefined;
let pointerCleanupTarget: SVGSVGElement | undefined;
let stopPointerCleanupInput: (() => void) | undefined;
let pointerCleanupPointerId: number | undefined;
let pointerCleanupOriginalGetScreenCTM: SVGSVGElement['getScreenCTM'] | undefined;
let pointerCleanupOriginalReleasePointerCapture: SVGSVGElement['releasePointerCapture'] | undefined;
let pointerCleanupReleaseError: Error | undefined;
let pointerCleanupNativeError: unknown;
let pointerCleanupFirstResult:
  | Pick<
      PointerCleanupFailureResult,
      'nativeError' | 'capturedAfterFailedUp' | 'captureAfterFailedUp' | 'releaseAfterFailedUp'
    >
  | undefined;
let pointerCleanupDownCount = 0;
let pointerCleanupRecaptured = false;

const capturePointerCleanupNativeError = (event: ErrorEvent): void => {
  pointerCleanupNativeError = event.error;
  event.preventDefault();
};

globalThis.__nodebraidRendererSvgReviewSetupPointerCleanup = async (failNativeRelease = false): Promise<void> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.id = 'review-pointer-cleanup-target';
  target.setAttribute('width', '200');
  target.setAttribute('height', '200');
  target.style.position = 'fixed';
  target.style.left = '0';
  target.style.top = '0';
  target.style.zIndex = '1000';
  const surface = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  surface.setAttribute('width', '200');
  surface.setAttribute('height', '200');
  surface.setAttribute('fill', 'transparent');
  target.append(surface);
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  pointerCleanupPointerId = undefined;
  pointerCleanupNativeError = undefined;
  pointerCleanupFirstResult = undefined;
  pointerCleanupDownCount = 0;
  pointerCleanupRecaptured = false;
  pointerCleanupReleaseError = failNativeRelease
    ? new Error('injected native Pointer Capture release failure')
    : undefined;
  stopPointerCleanupInput = renderer.subscribeInput((input) => {
    if (input.type !== 'pointer.down') return;
    pointerCleanupDownCount += 1;
    pointerCleanupPointerId = input.pointerId;
    renderer.capturePointer(input.pointerId);
    if (pointerCleanupDownCount === 2) pointerCleanupRecaptured = target.hasPointerCapture(input.pointerId);
  });
  window.addEventListener('error', capturePointerCleanupNativeError);
  pointerCleanupRenderer = renderer;
  pointerCleanupTarget = target;
  pointerCleanupOriginalGetScreenCTM = target.getScreenCTM;
  pointerCleanupOriginalReleasePointerCapture = target.releasePointerCapture;
};

globalThis.__nodebraidRendererSvgReviewMakePointerTargetSingular = (): void => {
  if (!pointerCleanupTarget) throw new Error('Expected the Pointer cleanup Target.');
  pointerCleanupTarget.getScreenCTM = () => new DOMMatrix([0, 0, 0, 0, 0, 0]);
  const releaseError = pointerCleanupReleaseError;
  if (releaseError) {
    pointerCleanupTarget.releasePointerCapture = () => {
      throw releaseError;
    };
  }
};

globalThis.__nodebraidRendererSvgReviewFinishFaultedPointerUp = (): void => {
  const renderer = pointerCleanupRenderer;
  const target = pointerCleanupTarget;
  const pointerId = pointerCleanupPointerId;
  const originalGetScreenCTM = pointerCleanupOriginalGetScreenCTM;
  const originalReleasePointerCapture = pointerCleanupOriginalReleasePointerCapture;
  if (!renderer || !target || pointerId === undefined || !originalGetScreenCTM || !originalReleasePointerCapture) {
    throw new Error('Expected an active faulted Pointer cleanup scenario.');
  }
  target.getScreenCTM = originalGetScreenCTM;
  target.releasePointerCapture = originalReleasePointerCapture;
  pointerCleanupFirstResult = {
    nativeError: describeCapturedRendererError(pointerCleanupNativeError),
    capturedAfterFailedUp: target.hasPointerCapture(pointerId),
    captureAfterFailedUp: captureRendererError(() => renderer.capturePointer(pointerId)),
    releaseAfterFailedUp: captureRendererError(() => renderer.releasePointer(pointerId)),
  };
};

globalThis.__nodebraidRendererSvgReviewFinishPointerDoubleFailure = async (): Promise<PointerDoubleFailureResult> => {
  const renderer = pointerCleanupRenderer;
  const target = pointerCleanupTarget;
  const firstResult = pointerCleanupFirstResult;
  const cleanupError = pointerCleanupReleaseError;
  if (!renderer || !target || !firstResult || !cleanupError) {
    throw new Error('Expected a completed Pointer double-failure scenario.');
  }
  const aggregate = pointerCleanupNativeError;
  const aggregateErrors = aggregate instanceof AggregateError ? aggregate.errors : [];
  window.removeEventListener('error', capturePointerCleanupNativeError);
  stopPointerCleanupInput?.();
  stopPointerCleanupInput = undefined;
  await renderer.dispose();
  const replacement = createSvgRenderer({ target });
  await replacement.dispose();
  const result: PointerDoubleFailureResult = {
    aggregateName: aggregate instanceof Error ? aggregate.name : null,
    aggregateMessage: aggregate instanceof Error ? aggregate.message : null,
    aggregateErrorCount: aggregateErrors.length,
    handlingError: describeCapturedRendererError(aggregateErrors[0]),
    includesCleanupError: aggregateErrors.includes(cleanupError),
    captureAfterFailedUp: firstResult.captureAfterFailedUp,
    releaseAfterFailedUp: firstResult.releaseAfterFailedUp,
    reservationReusable: true,
  };
  target.remove();
  pointerCleanupRenderer = undefined;
  pointerCleanupTarget = undefined;
  pointerCleanupOriginalGetScreenCTM = undefined;
  pointerCleanupOriginalReleasePointerCapture = undefined;
  pointerCleanupReleaseError = undefined;
  return result;
};

globalThis.__nodebraidRendererSvgReviewReadPointerCleanup = (): PointerCleanupFailureResult => {
  const renderer = pointerCleanupRenderer;
  const target = pointerCleanupTarget;
  const pointerId = pointerCleanupPointerId;
  if (!renderer || !target || pointerId === undefined || !pointerCleanupFirstResult) {
    throw new Error('Expected a completed Pointer cleanup scenario.');
  }
  return {
    ...pointerCleanupFirstResult,
    recapturedOnNextDown: pointerCleanupRecaptured,
    capturedAfterNextUp: target.hasPointerCapture(pointerId),
    captureAfterNextUp: captureRendererError(() => renderer.capturePointer(pointerId)),
  };
};

globalThis.__nodebraidRendererSvgReviewTeardownPointerCleanup = async (): Promise<void> => {
  window.removeEventListener('error', capturePointerCleanupNativeError);
  stopPointerCleanupInput?.();
  stopPointerCleanupInput = undefined;
  await pointerCleanupRenderer?.dispose();
  pointerCleanupRenderer = undefined;
  pointerCleanupTarget?.remove();
  pointerCleanupTarget = undefined;
  pointerCleanupOriginalGetScreenCTM = undefined;
  pointerCleanupOriginalReleasePointerCapture = undefined;
  pointerCleanupReleaseError = undefined;
};

globalThis.__nodebraidRendererSvgTicket09InputFaults = async (): Promise<InputFaultResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  const firstError = new Error('first input listener failed');
  const secondError = new Error('second input listener failed');
  const order: string[] = [];
  let reentrantDispatchResult = true;
  let browserError: unknown;
  let errorEventCount = 0;
  const handleError = (event: ErrorEvent): void => {
    errorEventCount += 1;
    browserError = event.error;
    event.preventDefault();
  };
  window.addEventListener('error', handleError);
  const stops = [
    renderer.subscribeInput((input) => {
      order.push(`first:${input.type}`);
      if (input.type !== 'pointer.down') return;
      reentrantDispatchResult = target.dispatchEvent(
        new PointerEvent('pointermove', {
          pointerId: input.pointerId,
          pointerType: 'mouse',
          clientX: 20,
          clientY: 30,
          bubbles: true,
          cancelable: true,
        }),
      );
      throw firstError;
    }),
    renderer.subscribeInput((input) => {
      order.push(`second:${input.type}`);
      if (input.type === 'pointer.down') throw secondError;
    }),
    renderer.subscribeInput(
      (input) => {
        order.push(`third:${input.type}`);
      },
      (input) =>
        input.type === 'pointer.down' || input.type === 'pointer.move'
          ? { defaultAction: 'prevent' as const }
          : undefined,
    ),
    renderer.subscribeInput((input) => {
      order.push(`fourth:${input.type}`);
      return input.type === 'pointer.down' ? (42 as never) : undefined;
    }),
  ];
  const dispatchResult = target.dispatchEvent(
    new PointerEvent('pointerdown', {
      pointerId: 8,
      pointerType: 'mouse',
      clientX: 10,
      clientY: 20,
      button: 0,
      buttons: 1,
      bubbles: true,
      cancelable: true,
    }),
  );
  await Promise.resolve();
  window.removeEventListener('error', handleError);
  for (const stop of stops) {
    stop();
    stop();
  }
  const aggregateErrors = browserError instanceof AggregateError ? browserError.errors : [];
  const result: InputFaultResult = {
    order,
    dispatchResult,
    reentrantDispatchResult,
    errorEventCount,
    aggregateName: browserError instanceof Error ? browserError.name : null,
    aggregateErrorCount: aggregateErrors.length,
    includesFirstError: aggregateErrors.includes(firstError),
    includesSecondError: aggregateErrors.includes(secondError),
    includesDispositionError: aggregateErrors.some(
      (error) => error instanceof RendererError && error.code === 'INVALID_INPUT_DISPOSITION',
    ),
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket10DisposeLifecycle = async (): Promise<DisposeLifecycleResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  target.setAttribute('tabindex', '7');
  const callerDefs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
  callerDefs.setAttribute('data-caller-owned', '');
  target.append(callerDefs);
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  let inputCount = 0;
  renderer.subscribeInput(() => {
    inputCount += 1;
  });
  const activeDuplicate = captureRendererError(() => createSvgRenderer({ target }));
  const firstDispose = renderer.dispose();
  const secondDispose = renderer.dispose();
  const staleUpdate = captureRendererError(() => renderer.updateDocument({ type: 'reset', view: kernel.read() }));
  const staleFocus = captureRendererError(() => renderer.focus());
  const staleSubscribe = captureRendererError(() => renderer.subscribeInput(() => undefined));
  target.dispatchEvent(
    new PointerEvent('pointerdown', {
      pointerId: 50,
      pointerType: 'mouse',
      clientX: 10,
      clientY: 20,
      button: 0,
      buttons: 1,
      bubbles: true,
    }),
  );
  const cleanupWindowDuplicate = captureRendererError(() => createSvgRenderer({ target }));
  await firstDispose;
  let targetReusable = false;
  const replacement = createSvgRenderer({ target });
  targetReusable = true;
  await replacement.dispose();
  const result: DisposeLifecycleResult = {
    activeDuplicate,
    cleanupWindowDuplicate,
    sameDisposePromise: firstDispose === secondDispose,
    staleUpdate,
    staleFocus,
    staleSubscribe,
    inputsAfterDisposeCall: inputCount,
    callerContentPreserved: target.querySelector(':scope > defs[data-caller-owned]') === callerDefs,
    projectionRemoved: target.querySelector(':scope > [data-nodebraid-renderer-svg-root]') === null,
    tabIndexPreserved: target.getAttribute('tabindex'),
    targetReusable,
  };
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket10DisposeFailure = async (): Promise<DisposeFailureResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const projection = target.querySelector<SVGGElement>(':scope > [data-nodebraid-renderer-svg-root]');
  if (!projection) throw new Error('Expected Projection for cleanup failure.');
  const listenerError = new Error('listener cleanup failed');
  const projectionError = new Error('projection cleanup failed');
  const originalRemoveEventListener = target.removeEventListener;
  let rejectFirstListenerRemoval = true;
  target.removeEventListener = function removeEventListener(
    ...arguments_: Parameters<EventTarget['removeEventListener']>
  ): void {
    if (rejectFirstListenerRemoval) {
      rejectFirstListenerRemoval = false;
      throw listenerError;
    }
    originalRemoveEventListener.apply(this, arguments_);
  };
  const originalProjectionRemove = projection.remove;
  projection.remove = function remove(): void {
    throw projectionError;
  };
  let caught: unknown;
  try {
    await renderer.dispose();
  } catch (error) {
    caught = error;
  } finally {
    target.removeEventListener = originalRemoveEventListener;
    projection.remove = originalProjectionRemove;
  }
  const aggregateErrors = caught instanceof AggregateError ? caught.errors : [];
  const reservationError = captureRendererError(() => createSvgRenderer({ target }));
  const result: DisposeFailureResult = {
    aggregateName: caught instanceof Error ? caught.name : null,
    aggregateMessage: caught instanceof Error ? caught.message : null,
    aggregateErrorCount: aggregateErrors.length,
    includesListenerError: aggregateErrors.includes(listenerError),
    includesProjectionError: aggregateErrors.includes(projectionError),
    tabIndexRestored: !target.hasAttribute('tabindex'),
    projectionRetained: target.contains(projection),
    reservationError,
  };
  originalProjectionRemove.call(projection);
  target.removeAttribute('tabindex');
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgTicket11RuntimeIntegration = async (): Promise<RuntimeIntegrationResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  let kernel: KernelService | undefined;
  let session: SessionService | undefined;
  let runtimeRenderer: RendererService | undefined;
  let providerRenderer: CanvasRenderer | undefined;
  const consumer = definePlugin({
    requires: { kernel: kernelService, session: sessionService, renderer: rendererService },
    setup(context) {
      kernel = context.services.kernel;
      session = context.services.session;
      runtimeRenderer = context.services.renderer;
    },
  });
  const faults: DiagnosticFault[] = [];
  const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
  const rendererPlugin = createRendererPlugin((config: Readonly<SvgRendererConfig>) => {
    providerRenderer = createSvgRenderer(config);
    return providerRenderer;
  });
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(sessionPlugin),
    host.install(rendererPlugin, { target }),
    host.install(consumer),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  if (!kernel || !session || !runtimeRenderer || !providerRenderer) {
    throw new Error('Expected real Renderer Runtime Services.');
  }
  const initialNodeCount = target.querySelectorAll('[data-nodebraid-node-id]').length;
  const id = nodeId('runtime-node');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 40, height: 20 },
      data: null,
    });
  });
  session.setSelection({ nodeIds: [id], edgeIds: [] });
  session.setViewport({ x: 10, y: 20, zoom: 2 });
  const node = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="runtime-node"]');
  if (!node) throw new Error('Expected Runtime-projected Node.');
  runtimeRenderer.focus();
  const forwardedInputs: RendererInput[] = [];
  const stopInput = runtimeRenderer.subscribeInput((input) => {
    forwardedInputs.push(input);
  });
  const targetBounds = target.getBoundingClientRect();
  target.dispatchEvent(
    new WheelEvent('wheel', {
      clientX: targetBounds.left + 20,
      clientY: targetBounds.top + 30,
      deltaX: 1,
      deltaY: 2,
      deltaMode: WheelEvent.DOM_DELTA_LINE,
      bubbles: true,
      cancelable: true,
    }),
  );
  const resultBeforeDispose = {
    initialNodeCount,
    node: {
      x: node.getAttribute('x'),
      selected: node.getAttribute('data-nodebraid-selected'),
    },
    transform: target.querySelector('.nodebraid-renderer-svg')?.getAttribute('transform') ?? null,
    hit: runtimeRenderer.hitTest({ x: 20, y: 30 }),
    activeAfterFocus: document.activeElement === target,
    forwardedInput: forwardedInputs[0] ?? null,
  };
  session.setSelection({ nodeIds: [], edgeIds: [] });
  providerRenderer.updateDocument({ type: 'reset', view: createCanvasKernel().read() });
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: nodeId('runtime-second-node'),
      type: 'task',
      position: { x: 100, y: 50 },
      size: { width: 60, height: 30 },
      data: null,
    });
  });
  const resyncedNodeIds = Array.from(target.querySelectorAll('[data-nodebraid-node-id]'), (element) =>
    element.getAttribute('data-nodebraid-node-id'),
  );
  stopInput();
  await host.dispose();
  const result: RuntimeIntegrationResult = {
    ...resultBeforeDispose,
    resyncedNodeIds,
    syncFaultCodes: faults.map((fault) => (fault.error as Readonly<{ code?: unknown }>).code),
    projectionRemoved: target.querySelector('[data-nodebraid-renderer-svg-root]') === null,
    staleService: captureRendererError(() => runtimeRenderer?.focus()),
  };
  target.remove();
  return result;
};

let runtimeCaptureHost: ReturnType<typeof createPluginHost> | undefined;
let runtimeCaptureTarget: SVGSVGElement | undefined;
let runtimeCaptureDestination: HTMLDivElement | undefined;
let stopRuntimeCaptureInput: (() => void) | undefined;
let runtimeCapturePointerId: number | undefined;
let runtimeCapturedThroughService = false;
let runtimeSawOutsideMove = false;
let runtimeCapturedDuringUp = false;
let runtimeReleasedThroughService = false;

globalThis.__nodebraidRendererSvgTicket11SetupRuntimeCapture = async (): Promise<void> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.id = 'ticket-11-runtime-capture-target';
  target.setAttribute('width', '200');
  target.setAttribute('height', '200');
  target.style.position = 'fixed';
  target.style.left = '0';
  target.style.top = '0';
  target.style.zIndex = '1000';
  const surface = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  surface.setAttribute('width', '200');
  surface.setAttribute('height', '200');
  surface.setAttribute('fill', 'transparent');
  target.append(surface);
  const destination = document.createElement('div');
  destination.style.position = 'fixed';
  destination.style.left = '320px';
  destination.style.top = '0';
  destination.style.width = '100px';
  destination.style.height = '100px';
  document.body.append(target, destination);

  let runtimeRenderer: RendererService | undefined;
  const consumer = definePlugin({
    requires: { renderer: rendererService },
    setup(context) {
      runtimeRenderer = context.services.renderer;
    },
  });
  const host = createPluginHost();
  const rendererPlugin = createRendererPlugin((config: Readonly<SvgRendererConfig>) => createSvgRenderer(config));
  const installations = [
    host.install(kernelPlugin),
    host.install(portPlugin),
    host.install(sessionPlugin),
    host.install(rendererPlugin, { target }),
    host.install(consumer),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  if (!runtimeRenderer) throw new Error('Expected the Runtime Renderer Service for Pointer Capture.');
  const service = runtimeRenderer;

  runtimeCapturePointerId = undefined;
  runtimeCapturedThroughService = false;
  runtimeSawOutsideMove = false;
  runtimeCapturedDuringUp = false;
  runtimeReleasedThroughService = false;
  stopRuntimeCaptureInput = service.subscribeInput((input) => {
    if (input.type === 'pointer.down') {
      runtimeCapturePointerId = input.pointerId;
      service.capturePointer(input.pointerId);
      service.capturePointer(input.pointerId);
      runtimeCapturedThroughService = target.hasPointerCapture(input.pointerId);
    } else if (input.type === 'pointer.move' && input.screenPoint.x > 200) {
      runtimeSawOutsideMove = true;
    } else if (input.type === 'pointer.up') {
      runtimeCapturedDuringUp = target.hasPointerCapture(input.pointerId);
      service.releasePointer(input.pointerId);
      service.releasePointer(input.pointerId);
      runtimeReleasedThroughService = !target.hasPointerCapture(input.pointerId);
    }
  });
  runtimeCaptureHost = host;
  runtimeCaptureTarget = target;
  runtimeCaptureDestination = destination;
};

globalThis.__nodebraidRendererSvgTicket11ReadRuntimeCapture = (): RuntimeCaptureResult => ({
  capturedThroughService: runtimeCapturedThroughService,
  sawOutsideMove: runtimeSawOutsideMove,
  capturedDuringUp: runtimeCapturedDuringUp,
  releasedThroughService: runtimeReleasedThroughService,
  capturedAfterUp:
    runtimeCapturePointerId === undefined
      ? false
      : runtimeCaptureTarget?.hasPointerCapture(runtimeCapturePointerId) === true,
});

globalThis.__nodebraidRendererSvgTicket11TeardownRuntimeCapture = async (): Promise<void> => {
  stopRuntimeCaptureInput?.();
  stopRuntimeCaptureInput = undefined;
  await runtimeCaptureHost?.dispose();
  runtimeCaptureHost = undefined;
  runtimeCaptureDestination?.remove();
  runtimeCaptureDestination = undefined;
  runtimeCaptureTarget?.remove();
  runtimeCaptureTarget = undefined;
};

globalThis.__nodebraidRendererSvgReviewTargetAtomicCommit = async (): Promise<TargetAtomicCommitResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const id = nodeId('target-atomic-node');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  const commit = kernel.transact((transaction) => {
    transaction.nodes.replace(id, {
      id,
      type: 'task',
      position: { x: 30, y: 40 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  if (!commit) throw new Error('Expected Target atomicity Commit.');
  target.setAttribute('width', '0');
  const error = captureRendererError(() => renderer.updateDocument({ type: 'commit', commit }));
  const xAfterRejection =
    target.querySelector('[data-nodebraid-node-id="target-atomic-node"]')?.getAttribute('x') ?? null;
  target.setAttribute('width', '400');
  renderer.updateDocument({ type: 'commit', commit });
  const result: TargetAtomicCommitResult = {
    error,
    xAfterRejection,
    recoveredX: target.querySelector('[data-nodebraid-node-id="target-atomic-node"]')?.getAttribute('x') ?? null,
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgReviewOperationRefresh = async (): Promise<OperationRefreshResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  target.style.transformOrigin = '0 0';
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  const projection = target.querySelector('.nodebraid-renderer-svg');
  const before = projection?.getAttribute('transform') ?? null;
  target.style.transform = 'scale(2)';
  renderer.hitTest({ x: 10, y: 10 });
  const afterHitTest = projection?.getAttribute('transform') ?? null;
  target.style.transform = 'scale(4)';
  target.dispatchEvent(
    new PointerEvent('pointermove', {
      pointerId: 71,
      pointerType: 'mouse',
      clientX: target.getBoundingClientRect().left + 10,
      clientY: target.getBoundingClientRect().top + 10,
      bubbles: true,
    }),
  );
  const result: OperationRefreshResult = {
    before,
    afterHitTest,
    afterInput: projection?.getAttribute('transform') ?? null,
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgReviewOwnerRealm = async (): Promise<OwnerRealmResult> => {
  const frame = document.createElement('iframe');
  document.body.append(frame);
  await new Promise<void>((resolve) => {
    frame.addEventListener('load', () => resolve(), { once: true });
    frame.srcdoc = '<!doctype html><html><body><svg id="target" width="200" height="100"></svg></body></html>';
  });
  const target = frame.contentDocument?.querySelector<SVGSVGElement>('#target');
  if (!target) throw new Error('Expected iframe SVG Target.');
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: nodeId('iframe-node'),
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  });
  const result: OwnerRealmResult = {
    nodeId: target.querySelector('[data-nodebraid-node-id]')?.getAttribute('data-nodebraid-node-id') ?? null,
    projectionClass: target.querySelector('[data-nodebraid-renderer-svg-root]')?.getAttribute('class') ?? null,
  };
  await renderer.dispose();
  frame.remove();
  return result;
};

globalThis.__nodebraidRendererSvgReviewUnknownConfig = async (): Promise<UnknownConfigResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const root = captureRendererError(() =>
    createSvgRenderer({ target, surprise: true } as unknown as SvgRendererConfig),
  );
  const input = captureRendererError(() =>
    createSvgRenderer({ target, input: { surprise: {} } } as unknown as SvgRendererConfig),
  );
  const policy = captureRendererError(() =>
    createSvgRenderer({
      target,
      input: { pointer: { preventDefault: false, surprise: true } },
    } as unknown as SvgRendererConfig),
  );
  const result: UnknownConfigResult = {
    root,
    input,
    policy,
    targetUnchanged:
      !target.hasAttribute('tabindex') && target.querySelector('[data-nodebraid-renderer-svg-root]') === null,
  };
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgReviewMalformedUpdates = async (): Promise<MalformedUpdateResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const projectionBefore = target.querySelector('[data-nodebraid-renderer-svg-root]')?.innerHTML;
  const update = renderer.updateDocument as unknown as (value: unknown) => void;
  const nullUpdate = captureRendererError(() => update(null));
  const invalidQuery = captureRendererError(() =>
    update({
      type: 'reset',
      view: {
        snapshot: { revision: 0, nodes: [], edges: [] },
        query: {},
      },
    }),
  );
  const nullCommit = captureRendererError(() => update({ type: 'commit', commit: null }));
  const result: MalformedUpdateResult = {
    nullUpdate,
    invalidQuery,
    nullCommit,
    projectionUnchanged: target.querySelector('[data-nodebraid-renderer-svg-root]')?.innerHTML === projectionBefore,
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgReviewMalformedChangeEvidence = async (): Promise<MalformedChangeEvidenceResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const sourceId = nodeId('malformed-source');
  const targetId = nodeId('malformed-target');
  const connectionId = edgeId('malformed-edge');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: sourceId,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: undefined,
    });
    transaction.nodes.add({
      id: targetId,
      type: 'task',
      position: { x: 200, y: 100 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.edges.add({
      id: connectionId,
      type: 'straight',
      source: { nodeId: sourceId },
      target: { nodeId: targetId },
      data: undefined,
    });
  });
  const commit = kernel.transact((transaction) => {
    transaction.nodes.replace(sourceId, {
      id: sourceId,
      type: 'task',
      position: { x: 30, y: 20 },
      size: { width: 80, height: 40 },
      data: undefined,
    });
    transaction.edges.replace(connectionId, {
      id: connectionId,
      type: 'updated-straight',
      source: { nodeId: sourceId },
      target: { nodeId: targetId },
      data: undefined,
    });
  });
  if (!commit) throw new Error('Expected a malformed-evidence baseline Commit.');
  const nodeChange = commit.changeSet.changes.find((change) => change.entity === 'node');
  const edgeChange = commit.changeSet.changes.find((change) => change.entity === 'edge');
  if (!nodeChange?.after || !edgeChange?.after) {
    throw new Error('Expected Node and Edge evidence in the malformed-evidence Commit.');
  }
  const update = renderer.updateDocument as unknown as (value: unknown) => void;
  const attempt = (forgedCommit: unknown): MalformedCommitAttemptResult => {
    renderer.updateDocument({ type: 'reset', view: commit.before });
    const projectionBefore = target.querySelector('[data-nodebraid-renderer-svg-root]')?.innerHTML;
    const error = captureRendererError(() => update({ type: 'commit', commit: forgedCommit }));
    const projectionUnchanged =
      target.querySelector('[data-nodebraid-renderer-svg-root]')?.innerHTML === projectionBefore;
    renderer.updateDocument({ type: 'commit', commit });
    return {
      error,
      projectionUnchanged,
      recoveredX: target.querySelector('[data-nodebraid-node-id="malformed-source"]')?.getAttribute('x') ?? null,
    };
  };
  const replaceChange = (original: typeof nodeChange | typeof edgeChange, replacement: unknown) =>
    commit.changeSet.changes.map((change) => (change === original ? replacement : change));
  const nodeWithoutData = { ...nodeChange.after } as Record<string, unknown>;
  delete nodeWithoutData.data;
  const edgeWithoutData = { ...edgeChange.after } as Record<string, unknown>;
  delete edgeWithoutData.data;
  const forgeChanges = (changes: readonly unknown[]) => ({
    ...commit,
    changeSet: { ...commit.changeSet, changes },
  });
  const result: MalformedChangeEvidenceResult = {
    nodePosition: attempt(
      forgeChanges(replaceChange(nodeChange, { ...nodeChange, after: { ...nodeChange.after, position: null } })),
    ),
    edgeSource: attempt(
      forgeChanges(replaceChange(edgeChange, { ...edgeChange, after: { ...edgeChange.after, source: null } })),
    ),
    missingNodeData: attempt(forgeChanges(replaceChange(nodeChange, { ...nodeChange, after: nodeWithoutData }))),
    missingEdgeData: attempt(forgeChanges(replaceChange(edgeChange, { ...edgeChange, after: edgeWithoutData }))),
    emptyChanges: attempt({
      ...commit,
      after: {
        snapshot: { ...commit.before.snapshot, revision: commit.after.snapshot.revision },
        query: commit.after.query,
      },
      changeSet: { ...commit.changeSet, changes: [] },
    }),
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgReviewCommitSessionRollback = async (): Promise<CommitSessionRollbackResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const id = nodeId('commit-session-rollback');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 10, y: 20, zoom: 2 },
  });
  const commit = kernel.transact((transaction) => {
    transaction.nodes.replace(id, {
      id,
      type: 'task',
      position: { x: 30, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
  });
  if (!commit) throw new Error('Expected a Commit for Session rollback.');
  const projection = target.querySelector<SVGGElement>('[data-nodebraid-renderer-svg-root]');
  const element = target.querySelector<SVGRectElement>('[data-nodebraid-node-id="commit-session-rollback"]');
  if (!projection || !element) throw new Error('Expected the Session rollback Projection.');
  const originalGetScreenCTM = target.getScreenCTM;
  const originalGetBoundingClientRect = target.getBoundingClientRect;
  target.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, x: 0, y: 0, toJSON() {} }) as DOMRect;
  target.getScreenCTM = () => ({ a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 }) as ReturnType<SVGSVGElement['getScreenCTM']>;
  const injected = new Error('injected Session projection failure');
  const originalSetAttribute = projection.setAttribute;
  let throwOnce = true;
  projection.setAttribute = function setAttribute(name: string, value: string): void {
    if (name === 'transform' && throwOnce) {
      throwOnce = false;
      throw injected;
    }
    originalSetAttribute.call(this, name, value);
  };
  let caught: unknown;
  try {
    renderer.updateDocument({ type: 'commit', commit });
  } catch (error) {
    caught = error;
  } finally {
    projection.setAttribute = originalSetAttribute;
  }
  const rollbackX = element.getAttribute('x');
  const rollbackTransform = projection.getAttribute('transform');
  renderer.updateDocument({ type: 'commit', commit });
  const result: CommitSessionRollbackResult = {
    sameErrorIdentity: caught === injected,
    rollbackX,
    rollbackTransform,
    recoveredX: element.getAttribute('x'),
    recoveredTransform: projection.getAttribute('transform'),
  };
  target.getScreenCTM = originalGetScreenCTM;
  target.getBoundingClientRect = originalGetBoundingClientRect;
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgReviewResetAtomicity = async (): Promise<ResetAtomicityResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const sourceId = nodeId('reset-source');
  const targetId = nodeId('reset-target');
  const connectionId = edgeId('reset-edge');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: sourceId,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.nodes.add({
      id: targetId,
      type: 'task',
      position: { x: 200, y: 100 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.edges.add({
      id: connectionId,
      type: 'straight',
      source: { nodeId: sourceId },
      target: { nodeId: targetId },
      data: null,
    });
  });
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  renderer.updateSession({
    selection: { nodeIds: [sourceId], edgeIds: [] },
    viewport: { x: 10, y: 20, zoom: 2 },
  });
  const commit = kernel.transact((transaction) => {
    transaction.nodes.replace(sourceId, {
      id: sourceId,
      type: 'task',
      position: { x: 30, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.edges.replace(connectionId, {
      id: connectionId,
      type: 'updated-straight',
      source: { nodeId: sourceId },
      target: { nodeId: targetId },
      data: null,
    });
  });
  if (!commit) throw new Error('Expected a Reset atomicity Commit.');
  const nodesLayer = target.querySelector<SVGGElement>('.nodebraid-renderer-svg__nodes');
  const projection = target.querySelector<SVGGElement>('[data-nodebraid-renderer-svg-root]');
  const initialNode = target.querySelector('[data-nodebraid-node-id="reset-source"]');
  const initialEdge = target.querySelector('[data-nodebraid-edge-id="reset-edge"]');
  if (!nodesLayer || !projection || !initialNode || !initialEdge) {
    throw new Error('Expected the initial Reset atomicity Projection.');
  }
  const layerError = new Error('injected Reset layer failure');
  const originalReplaceChildren = nodesLayer.replaceChildren;
  let failLayerOnce = true;
  nodesLayer.replaceChildren = function replaceChildren(...nodes: (Node | string)[]): void {
    if (failLayerOnce) {
      failLayerOnce = false;
      throw layerError;
    }
    originalReplaceChildren.call(this, ...nodes);
  };
  let caughtLayer: unknown;
  try {
    renderer.updateDocument({ type: 'reset', view: commit.after });
  } catch (error) {
    caughtLayer = error;
  } finally {
    nodesLayer.replaceChildren = originalReplaceChildren;
  }
  const layerNodeIdentityRestored = initialNode === target.querySelector('[data-nodebraid-node-id="reset-source"]');
  const layerEdgeIdentityRestored = initialEdge === target.querySelector('[data-nodebraid-edge-id="reset-edge"]');
  const layerRollbackX = initialNode.getAttribute('x');
  renderer.updateDocument({ type: 'commit', commit });
  const layerRecoveredX = initialNode.getAttribute('x');

  renderer.updateDocument({ type: 'reset', view: commit.before });
  const sessionBaselineNode = target.querySelector('[data-nodebraid-node-id="reset-source"]');
  if (!sessionBaselineNode) throw new Error('Expected the Session Reset baseline Node.');
  const originalGetScreenCTM = target.getScreenCTM;
  const originalGetBoundingClientRect = target.getBoundingClientRect;
  target.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, x: 0, y: 0, toJSON() {} }) as DOMRect;
  target.getScreenCTM = () => ({ a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 }) as ReturnType<SVGSVGElement['getScreenCTM']>;
  const sessionError = new Error('injected Reset Session failure');
  const originalProjectionSetAttribute = projection.setAttribute;
  let failSessionOnce = true;
  projection.setAttribute = function setAttribute(name: string, value: string): void {
    if (name === 'transform' && failSessionOnce) {
      failSessionOnce = false;
      throw sessionError;
    }
    originalProjectionSetAttribute.call(this, name, value);
  };
  let caughtSession: unknown;
  try {
    renderer.updateDocument({ type: 'reset', view: commit.after });
  } catch (error) {
    caughtSession = error;
  } finally {
    projection.setAttribute = originalProjectionSetAttribute;
  }
  const sessionNodeIdentityRestored =
    sessionBaselineNode === target.querySelector('[data-nodebraid-node-id="reset-source"]');
  const sessionRollbackX = sessionBaselineNode.getAttribute('x');
  const sessionRollbackTransform = projection.getAttribute('transform');
  renderer.updateDocument({ type: 'commit', commit });
  const result: ResetAtomicityResult = {
    layerSameErrorIdentity: caughtLayer === layerError,
    layerNodeIdentityRestored,
    layerEdgeIdentityRestored,
    layerRollbackX,
    layerRecoveredX,
    sessionSameErrorIdentity: caughtSession === sessionError,
    sessionNodeIdentityRestored,
    sessionRollbackX,
    sessionRollbackTransform,
    sessionRecoveredX: target.querySelector('[data-nodebraid-node-id="reset-source"]')?.getAttribute('x') ?? null,
    sessionRecoveredTransform: projection.getAttribute('transform'),
  };
  target.getScreenCTM = originalGetScreenCTM;
  target.getBoundingClientRect = originalGetBoundingClientRect;
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgReviewResizeObserverError = async (): Promise<ResizeObserverErrorResult> => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '200');
  target.setAttribute('viewBox', '0 0 200 100');
  target.setAttribute('preserveAspectRatio', 'none');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  renderer.updateDocument({ type: 'reset', view: kernel.read() });
  const session = {
    selection: { nodeIds: [], edgeIds: [] },
    viewport: { x: 0, y: 0, zoom: 1 },
  } as const;
  renderer.updateSession(session);
  const projection = target.querySelector<SVGGElement>('[data-nodebraid-renderer-svg-root]');
  if (!projection) throw new Error('Expected the ResizeObserver error Projection.');
  const injected = new Error('injected ResizeObserver DOM failure');
  const originalSetAttribute = projection.setAttribute;
  let throwOnce = true;
  projection.setAttribute = function setAttribute(name: string, value: string): void {
    if (name === 'transform' && throwOnce) {
      throwOnce = false;
      throw injected;
    }
    originalSetAttribute.call(this, name, value);
  };
  target.setAttribute('width', '200');
  await nextRenderFrames();
  projection.setAttribute = originalSetAttribute;
  const rollbackTransform = projection.getAttribute('transform');
  target.setAttribute('width', '300');
  await nextRenderFrames();
  const successfulResizeTransform = projection.getAttribute('transform');
  let caught: unknown;
  try {
    renderer.updateSession(session);
  } catch (error) {
    caught = error;
  }
  renderer.updateSession(session);
  const result: ResizeObserverErrorResult = {
    sameErrorIdentity: caught === injected,
    rollbackTransform,
    successfulResizeTransform,
    recoveredTransform: projection.getAttribute('transform'),
  };
  await renderer.dispose();
  target.remove();
  return result;
};

globalThis.__nodebraidRendererSvgReviewResizeObserverRollbackFailure =
  async (): Promise<ResizeObserverRollbackFailureResult> => {
    const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    target.setAttribute('width', '400');
    target.setAttribute('height', '200');
    target.setAttribute('viewBox', '0 0 200 100');
    target.setAttribute('preserveAspectRatio', 'none');
    document.body.append(target);
    const renderer = createSvgRenderer({ target });
    const kernel = createCanvasKernel();
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    const session = {
      selection: { nodeIds: [], edgeIds: [] },
      viewport: { x: 0, y: 0, zoom: 1 },
    } as const;
    renderer.updateSession(session);
    await nextRenderFrames();
    const projection = target.querySelector<SVGGElement>('[data-nodebraid-renderer-svg-root]');
    if (!projection) throw new Error('Expected the ResizeObserver rollback-failure Projection.');
    const primaryError = new Error('injected ResizeObserver primary failure');
    const rollbackError = new Error('injected ResizeObserver rollback failure');
    const originalSetAttribute = projection.setAttribute;
    let transformWriteCount = 0;
    projection.setAttribute = function setAttribute(name: string, value: string): void {
      if (name === 'transform') {
        transformWriteCount += 1;
        if (transformWriteCount === 1) throw primaryError;
        if (transformWriteCount === 2) throw rollbackError;
      }
      originalSetAttribute.call(this, name, value);
    };
    target.setAttribute('width', '200');
    await nextRenderFrames();
    projection.setAttribute = originalSetAttribute;

    let aggregate: unknown;
    try {
      renderer.updateSession(session);
    } catch (error) {
      aggregate = error;
    }
    const aggregateErrors = aggregate instanceof AggregateError ? aggregate.errors : [];
    const blockedSession = captureRendererError(() => renderer.updateSession(session));
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    renderer.updateSession(session);
    const result: ResizeObserverRollbackFailureResult = {
      aggregateName: aggregate instanceof Error ? aggregate.name : null,
      aggregateMessage: aggregate instanceof Error ? aggregate.message : null,
      aggregateErrorCount: aggregateErrors.length,
      includesPrimaryError: aggregateErrors.includes(primaryError),
      includesRollbackError: aggregateErrors.includes(rollbackError),
      blockedSession,
      recoveredTransform: projection.getAttribute('transform'),
    };
    await renderer.dispose();
    target.remove();
    return result;
  };

globalThis.__nodebraidRendererSvgReviewResizeObserverMultipleErrors =
  async (): Promise<ResizeObserverMultipleErrorsResult> => {
    const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    target.setAttribute('width', '400');
    target.setAttribute('height', '200');
    target.setAttribute('viewBox', '0 0 200 100');
    target.setAttribute('preserveAspectRatio', 'none');
    document.body.append(target);
    const renderer = createSvgRenderer({ target });
    const kernel = createCanvasKernel();
    renderer.updateDocument({ type: 'reset', view: kernel.read() });
    const session = {
      selection: { nodeIds: [], edgeIds: [] },
      viewport: { x: 0, y: 0, zoom: 1 },
    } as const;
    renderer.updateSession(session);
    await nextRenderFrames();
    const projection = target.querySelector<SVGGElement>('[data-nodebraid-renderer-svg-root]');
    if (!projection) throw new Error('Expected the multiple ResizeObserver error Projection.');
    const firstError = new Error('injected first ResizeObserver failure');
    const secondError = new Error('injected second ResizeObserver failure');
    const originalSetAttribute = projection.setAttribute;
    let failureIndex = 0;
    projection.setAttribute = function setAttribute(name: string, value: string): void {
      if (name === 'transform' && value !== 'matrix(0.5 0 0 0.5 0 0)' && failureIndex < 2) {
        const error = failureIndex === 0 ? firstError : secondError;
        failureIndex += 1;
        throw error;
      }
      originalSetAttribute.call(this, name, value);
    };
    target.setAttribute('width', '200');
    await nextRenderFrames();
    target.setAttribute('width', '300');
    await nextRenderFrames();
    projection.setAttribute = originalSetAttribute;

    let aggregate: unknown;
    try {
      renderer.updateSession(session);
    } catch (error) {
      aggregate = error;
    }
    const aggregateErrors = aggregate instanceof AggregateError ? aggregate.errors : [];
    renderer.updateSession(session);
    const result: ResizeObserverMultipleErrorsResult = {
      aggregateName: aggregate instanceof Error ? aggregate.name : null,
      aggregateMessage: aggregate instanceof Error ? aggregate.message : null,
      aggregateErrorCount: aggregateErrors.length,
      includesFirstError: aggregateErrors.includes(firstError),
      includesSecondError: aggregateErrors.includes(secondError),
      recoveredTransform: projection.getAttribute('transform'),
    };
    await renderer.dispose();
    target.remove();
    return result;
  };

declare global {
  var __nodebraidRendererSvgDeclaredGeometryTracer: () => Promise<{
    x: string | null;
    y: string | null;
    baselineUnchanged: boolean;
  }>;
}
globalThis.__nodebraidRendererSvgDeclaredGeometryTracer = async () => {
  class InheritedPosition {
    get x(): number {
      return 80;
    }
    get y(): number {
      return 90;
    }
  }
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  target.setAttribute('width', '400');
  target.setAttribute('height', '300');
  document.body.append(target);
  const renderer = createSvgRenderer({ target });
  const kernel = createCanvasKernel();
  const id = nodeId('declared-geometry-tracer');
  kernel.transact((tx) =>
    tx.nodes.add({
      id,
      type: 'task',
      position: { x: 10, y: 20 },
      size: { width: 80, height: 40 },
      data: null,
    }),
  );
  const baseline = kernel.read();
  try {
    renderer.updateDocument({ type: 'reset', view: baseline });
    renderer.updateSession({ selection: { nodeIds: [], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
    renderer.updateInteraction({
      type: 'node-drag',
      nodes: [{ nodeId: id, basePosition: { x: 10, y: 20 }, position: new InheritedPosition() }],
    });
    const node = target.querySelector('[data-nodebraid-node-id="declared-geometry-tracer"]');
    if (!node) throw new Error('Expected the public SVG Node.');
    return { x: node.getAttribute('x'), y: node.getAttribute('y'), baselineUnchanged: kernel.read() === baseline };
  } finally {
    await renderer.dispose();
    target.remove();
  }
};

declare global {
  var __nodebraidRendererSvgGeometryValueCases: typeof runInteractionGeometryValueCases;
}
globalThis.__nodebraidRendererSvgGeometryValueCases = runInteractionGeometryValueCases;

declare global {
  var __nodebraidRendererSvgGeometryArrayCases: typeof runInteractionGeometryArrayCases;
}
globalThis.__nodebraidRendererSvgGeometryArrayCases = runInteractionGeometryArrayCases;

declare global {
  var __nodebraidRendererSvgGeometryMetadataCases: typeof runInteractionGeometryMetadataCases;
}
globalThis.__nodebraidRendererSvgGeometryMetadataCases = runInteractionGeometryMetadataCases;

declare global {
  var __nodebraidRendererSvgNodeDragConnectionTargets: () => Promise<{
    anchorsDuringDrag: {
      sourceCx: string | null;
      sourceCy: string | null;
      targetCx: string | null;
      targetCy: string | null;
      hitDraggedSourceType: string | null;
    };
    anchorsAfterCompatibleCommit: {
      nodeAX: string | null;
      sourceCx: string | null;
      sourceCy: string | null;
    };
    anchorsAfterClear: {
      sourceCx: string | null;
      sourceCy: string | null;
      targetCx: string | null;
      targetCy: string | null;
    };
    portsDuringDrag: {
      edgeX1: string | null;
      edgeY1: string | null;
      portCx: string | null;
      portCy: string | null;
      hitDraggedPortId: string | null;
    };
    portsAfterClear: {
      portCx: string | null;
      portCy: string | null;
    };
    rollbackRestoredAnchor: {
      threwInjectedError: boolean;
      anchorCxBeforeThrow: string | null;
      sourceCx: string | null;
      sourceCy: string | null;
      nodeAX: string | null;
    };
  }>;
}
globalThis.__nodebraidRendererSvgNodeDragConnectionTargets = async () => {
  const createTarget = () => {
    const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    target.setAttribute('width', '400');
    target.setAttribute('height', '300');
    document.body.append(target);
    return target;
  };

  // 1. Connection anchors without config.edges: drag, compatible commit during drag, clear, and DOM rollback.
  const anchorTarget = createTarget();
  const anchorRenderer = createSvgRenderer({ target: anchorTarget });
  const anchorKernel = createCanvasKernel();
  const a = nodeId('drag-target-a');
  const b = nodeId('drag-target-b');
  const ab = edgeId('drag-target-ab');
  anchorKernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: 20, y: 30 }, size: { width: 80, height: 40 }, data: null });
    tx.nodes.add({ id: b, type: 'task', position: { x: 220, y: 30 }, size: { width: 80, height: 40 }, data: null });
    tx.edges.add({ id: ab, type: 'flow', source: { nodeId: a }, target: { nodeId: b }, data: null });
  });
  let anchorsDuringDrag: {
    sourceCx: string | null;
    sourceCy: string | null;
    targetCx: string | null;
    targetCy: string | null;
    hitDraggedSourceType: string | null;
  };
  let anchorsAfterCompatibleCommit: { nodeAX: string | null; sourceCx: string | null; sourceCy: string | null };
  let anchorsAfterClear: {
    sourceCx: string | null;
    sourceCy: string | null;
    targetCx: string | null;
    targetCy: string | null;
  };
  let rollbackRestoredAnchor: {
    threwInjectedError: boolean;
    anchorCxBeforeThrow: string | null;
    sourceCx: string | null;
    sourceCy: string | null;
    nodeAX: string | null;
  };
  try {
    anchorRenderer.updateDocument({ type: 'reset', view: anchorKernel.read() });
    anchorRenderer.updateSession({ selection: { nodeIds: [a], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
    anchorRenderer.updateInteraction({
      type: 'node-drag',
      nodes: [{ nodeId: a, basePosition: { x: 20, y: 30 }, position: { x: 70, y: 80 } }],
    });
    const sourceAnchor = anchorTarget.querySelector(
      '[data-nodebraid-connection-anchor-node-id="drag-target-a"][data-nodebraid-connection-anchor-role="source"]',
    );
    const targetAnchor = anchorTarget.querySelector(
      '[data-nodebraid-connection-anchor-node-id="drag-target-a"][data-nodebraid-connection-anchor-role="target"]',
    );
    const hitDraggedSource = anchorRenderer.hitTest({ x: 150, y: 100 });
    anchorsDuringDrag = {
      sourceCx: sourceAnchor?.getAttribute('cx') ?? null,
      sourceCy: sourceAnchor?.getAttribute('cy') ?? null,
      targetCx: targetAnchor?.getAttribute('cx') ?? null,
      targetCy: targetAnchor?.getAttribute('cy') ?? null,
      hitDraggedSourceType: hitDraggedSource?.type ?? null,
    };

    const compatibleCommit = anchorKernel.transact((tx) => {
      const nodeB = tx.query.getNode(b);
      if (!nodeB) throw new Error('Expected node b.');
      tx.nodes.replace(b, { ...nodeB, position: { x: 240, y: 40 } });
    });
    if (!compatibleCommit) throw new Error('Expected compatible commit.');
    anchorRenderer.updateDocument({ type: 'commit', commit: compatibleCommit });
    anchorsAfterCompatibleCommit = {
      nodeAX: anchorTarget.querySelector('[data-nodebraid-node-id="drag-target-a"]')?.getAttribute('x') ?? null,
      sourceCx: sourceAnchor?.getAttribute('cx') ?? null,
      sourceCy: sourceAnchor?.getAttribute('cy') ?? null,
    };

    anchorRenderer.updateInteraction(null);
    anchorsAfterClear = {
      sourceCx: sourceAnchor?.getAttribute('cx') ?? null,
      sourceCy: sourceAnchor?.getAttribute('cy') ?? null,
      targetCx: targetAnchor?.getAttribute('cx') ?? null,
      targetCy: targetAnchor?.getAttribute('cy') ?? null,
    };

    // Inject DOM failure on node element during node-drag after syncConnectionTargets mutates anchor cx/cy.
    const nodeAEl = anchorTarget.querySelector<SVGElement>('[data-nodebraid-node-id="drag-target-a"]');
    if (!nodeAEl) throw new Error('Expected node a element.');
    const originalSetAttribute = nodeAEl.setAttribute.bind(nodeAEl);
    const injectedError = new Error('injected drag DOM failure');
    let threwInjectedError = false;
    let anchorCxBeforeThrow: string | null = null;
    nodeAEl.setAttribute = ((name: string, value: string) => {
      if (name === 'x' && value === '90') {
        anchorCxBeforeThrow = sourceAnchor?.getAttribute('cx') ?? null;
        throw injectedError;
      }
      originalSetAttribute(name, value);
    }) as typeof nodeAEl.setAttribute;
    try {
      anchorRenderer.updateInteraction({
        type: 'node-drag',
        nodes: [{ nodeId: a, basePosition: { x: 20, y: 30 }, position: { x: 90, y: 100 } }],
      });
    } catch (error) {
      threwInjectedError = error === injectedError;
    } finally {
      nodeAEl.setAttribute = originalSetAttribute;
    }
    rollbackRestoredAnchor = {
      threwInjectedError,
      anchorCxBeforeThrow,
      sourceCx: sourceAnchor?.getAttribute('cx') ?? null,
      sourceCy: sourceAnchor?.getAttribute('cy') ?? null,
      nodeAX: nodeAEl.getAttribute('x'),
    };
  } finally {
    await anchorRenderer.dispose();
    anchorTarget.remove();
  }

  // 2. Explicit Ports without config.edges: drag and clear.
  const portTarget = createTarget();
  const portRenderer = createSvgRenderer({ target: portTarget });
  const portKernel = createCanvasKernel();
  portKernel.transact((tx) => {
    tx.nodes.add({ id: a, type: 'task', position: { x: 20, y: 30 }, size: { width: 80, height: 40 }, data: null });
    tx.nodes.add({ id: b, type: 'task', position: { x: 220, y: 30 }, size: { width: 80, height: 40 }, data: null });
    tx.edges.add({
      id: ab,
      type: 'flow',
      source: { nodeId: a, portId: 'out' },
      target: { nodeId: b, portId: 'in' },
      data: null,
    });
  });
  let portsDuringDrag: {
    edgeX1: string | null;
    edgeY1: string | null;
    portCx: string | null;
    portCy: string | null;
    hitDraggedPortId: string | null;
  };
  let portsAfterClear: { portCx: string | null; portCy: string | null };
  try {
    const view = portKernel.read();
    const ports = {
      documentRevision: view.snapshot.revision,
      generation: 1,
      nodes: [
        { nodeId: a, ports: [{ id: 'out', role: 'source' as const }] },
        { nodeId: b, ports: [{ id: 'in', role: 'target' as const }] },
      ],
    };
    portRenderer.updateDocument({ type: 'reset', view, ports });
    portRenderer.updateSession({ selection: { nodeIds: [a], edgeIds: [] }, viewport: { x: 0, y: 0, zoom: 1 } });
    portRenderer.updateInteraction({
      type: 'node-drag',
      nodes: [{ nodeId: a, basePosition: { x: 20, y: 30 }, position: { x: 70, y: 80 } }],
    });
    const portEl = portTarget.querySelector(
      '[data-nodebraid-port-node-id="drag-target-a"][data-nodebraid-port-id="out"]',
    );
    const edgeEl = portTarget.querySelector('[data-nodebraid-edge-id="drag-target-ab"]');
    const hitDraggedPort = portRenderer.hitTest({ x: 150, y: 100 });
    portsDuringDrag = {
      edgeX1: edgeEl?.getAttribute('x1') ?? null,
      edgeY1: edgeEl?.getAttribute('y1') ?? null,
      portCx: portEl?.getAttribute('cx') ?? null,
      portCy: portEl?.getAttribute('cy') ?? null,
      hitDraggedPortId: hitDraggedPort?.type === 'port' ? hitDraggedPort.portId : null,
    };
    portRenderer.updateInteraction(null);
    portsAfterClear = {
      portCx: portEl?.getAttribute('cx') ?? null,
      portCy: portEl?.getAttribute('cy') ?? null,
    };
  } finally {
    await portRenderer.dispose();
    portTarget.remove();
  }

  return {
    anchorsDuringDrag,
    anchorsAfterCompatibleCommit,
    anchorsAfterClear,
    portsDuringDrag,
    portsAfterClear,
    rollbackRestoredAnchor,
  };
};
