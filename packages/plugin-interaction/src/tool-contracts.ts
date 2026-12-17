import type { PluginDiagnostics } from '@nodebraid/diagnostics';
import type { InteractionProjection } from '@nodebraid/interaction-api';
import type { CommandService } from '@nodebraid/plugin-command';
import type { KernelService } from '@nodebraid/plugin-kernel';
import type { PortService } from '@nodebraid/plugin-port';
import type { SessionService } from '@nodebraid/plugin-session';
import type { HitResult, InputDisposition, RendererInput, ScreenPoint } from '@nodebraid/renderer-api';

export type InteractionToolCancelReason = 'switch' | 'escape' | 'reset' | 'dispose';

export interface InteractionToolContext {
  readonly kernel: KernelService;
  readonly session: SessionService;
  readonly commands: CommandService;
  readonly ports: PortService;
  readonly diagnostics: PluginDiagnostics;
  setProjection(projection: InteractionProjection | null): void;
  capturePointer(pointerId: number): void;
  releasePointer(pointerId: number): void;
  hitTest(point: ScreenPoint): HitResult | null;
  focus(): void;
}

export interface InteractionTool {
  readonly id: string;
  readonly onActivate?: (context: InteractionToolContext) => void;
  readonly onDeactivate?: () => void;
  readonly onInput?: (input: RendererInput, context: InteractionToolContext) => void | InputDisposition;
  readonly decideDisposition?: (input: RendererInput) => void | InputDisposition;
  readonly onCancel?: (reason: InteractionToolCancelReason) => void;
}

export interface InteractionToolRegistration {
  dispose(): void;
}

export interface InteractionToolSnapshot {
  readonly activeToolId: string;
  readonly toolIds: readonly string[];
}

export interface InteractionToolService {
  register(tool: InteractionTool): InteractionToolRegistration;
  setActiveTool(toolId: string): void;
  getSnapshot(): InteractionToolSnapshot;
  subscribe(listener: () => void): () => void;
}
