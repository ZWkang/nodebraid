import { expect, test } from 'bun:test';

import { interactionDiagnosticEvents } from '../src';

test('publishes the stable Interaction diagnostic event catalog', () => {
  expect(interactionDiagnosticEvents).toEqual({
    pointerRejected: 'nodebraid.plugin.interaction.pointer.rejected',
    inputRejected: 'nodebraid.plugin.interaction.input.rejected',
    gestureCancelled: 'nodebraid.plugin.interaction.gesture.cancelled',
    entityActivated: 'nodebraid.plugin.interaction.entity.activated',
    connectionFeedbackFault: 'nodebraid.plugin.interaction.connection-feedback.fault',
    connectionMaterializerFault: 'nodebraid.plugin.interaction.connection-materializer.fault',
    gridSnapFault: 'nodebraid.plugin.interaction.grid-snap.fault',
    alignmentSnapFault: 'nodebraid.plugin.interaction.alignment-snap.fault',
    hoverFault: 'nodebraid.plugin.interaction.hover.fault',
    keyboardNavigationFault: 'nodebraid.plugin.interaction.keyboard-navigation.fault',
    modeFault: 'nodebraid.plugin.interaction.mode.fault',
    nodePlacementFault: 'nodebraid.plugin.interaction.node-placement.fault',
    toolFault: 'nodebraid.plugin.interaction.tool.fault',
    commandFault: 'nodebraid.plugin.interaction.command.fault',
  });
});
