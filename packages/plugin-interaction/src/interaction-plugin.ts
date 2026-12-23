import { connectionFeedbackService } from './connection-feedback';
import { commandService } from '@nodebraid/plugin-command';
import { kernelService } from '@nodebraid/plugin-kernel';
import { portService } from '@nodebraid/plugin-port';
import { rendererService } from '@nodebraid/plugin-renderer';
import { sessionService } from '@nodebraid/plugin-session';
import { definePlugin } from '@nodebraid/runtime-cordis';

import { alignmentSnapService } from './alignment-snap';
import type { InteractionConfig } from './contracts';
import { gridSnapService } from './grid-snap';
import { interactionHoverService } from './hover-service';
import { isValidInteractionConfigObject, resolveInteractionConfig } from './interaction-config';
import { interactionModeService } from './interaction-mode';
import { activateInteractionRuntime } from './interaction-runtime';
import { interactionShortcutService } from './shortcut-service';
import { nodePlacementService } from './node-placement';
import { interactionToolService } from './tool-service';

// Existing fields are validated on every Activation. Only the rule has Installation lifetime.
class InstallationConfig implements InteractionConfig {
  readonly connectionRule: InteractionConfig['connectionRule'];
  constructor(readonly original: InteractionConfig | undefined) {
    this.connectionRule = isValidInteractionConfigObject(original) ? original.connectionRule : undefined;
  }
}

export const interactionPlugin = definePlugin({
  name: '@nodebraid/plugin-interaction',
  requires: {
    renderer: rendererService,
    session: sessionService,
    commands: commandService,
    kernel: kernelService,
    ports: portService,
  },
  provides: {
    feedback: connectionFeedbackService,
    shortcuts: interactionShortcutService,
    placement: nodePlacementService,
    gridSnap: gridSnapService,
    alignmentSnap: alignmentSnapService,
    hover: interactionHoverService,
    mode: interactionModeService,
    tools: interactionToolService,
  },
  captureConfig(config: InteractionConfig | undefined): InteractionConfig {
    return new InstallationConfig(config);
  },
  setup(context, providedConfig: InteractionConfig | undefined) {
    if (!(providedConfig instanceof InstallationConfig)) throw new Error('Missing Installation configuration.');
    return activateInteractionRuntime(
      context,
      resolveInteractionConfig(providedConfig.original, providedConfig.connectionRule),
    );
  },
});
