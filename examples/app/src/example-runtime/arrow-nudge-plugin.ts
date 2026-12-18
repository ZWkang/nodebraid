import {
  commandService,
  defineCommand,
  defineInteractionShortcut,
  definePlugin,
  interactionShortcutService,
  kernelService,
  moveNodesCommand,
  sessionService,
  type Command,
  type InteractionKeyboardShortcut,
  type MoveNodeInput,
  type MoveNodesResult,
  type Point,
} from '@nodebraid/core';

export const arrowNudgeStep = 8;
export const arrowNudgeShiftStep = 16;

interface ArrowNudgeBinding {
  readonly command: Command<void, MoveNodesResult>;
  readonly shortcut: InteractionKeyboardShortcut;
  readonly delta: Readonly<Point>;
}

const arrowNudgeBindings: readonly ArrowNudgeBinding[] = [
  createBinding('up', 'ArrowUp', false, { x: 0, y: -arrowNudgeStep }),
  createBinding('down', 'ArrowDown', false, { x: 0, y: arrowNudgeStep }),
  createBinding('left', 'ArrowLeft', false, { x: -arrowNudgeStep, y: 0 }),
  createBinding('right', 'ArrowRight', false, { x: arrowNudgeStep, y: 0 }),
  createBinding('shift-up', 'ArrowUp', true, { x: 0, y: -arrowNudgeShiftStep }),
  createBinding('shift-down', 'ArrowDown', true, { x: 0, y: arrowNudgeShiftStep }),
  createBinding('shift-left', 'ArrowLeft', true, { x: -arrowNudgeShiftStep, y: 0 }),
  createBinding('shift-right', 'ArrowRight', true, { x: arrowNudgeShiftStep, y: 0 }),
];

export const arrowNudgePlugin = definePlugin({
  name: 'nodebraid.examples.arrow-nudge',
  requires: {
    commands: commandService,
    kernel: kernelService,
    session: sessionService,
    shortcuts: interactionShortcutService,
  },
  setup(context) {
    const { commands, kernel, session, shortcuts } = context.services;
    for (const binding of arrowNudgeBindings) {
      const registration = commands.register(binding.command, (_input, execution) => {
        execution.signal.throwIfAborted();
        const view = kernel.read();
        const moves: MoveNodeInput[] = [];
        for (const id of session.getSnapshot().selection.nodeIds) {
          const node = view.query.getNode(id);
          if (!node) continue;
          moves.push({
            nodeId: id,
            basePosition: node.position,
            position: {
              x: normalizeZero(node.position.x + binding.delta.x),
              y: normalizeZero(node.position.y + binding.delta.y),
            },
          });
        }
        if (moves.length === 0) return null;
        return commands.execute(moveNodesCommand, { moves }, { signal: execution.signal });
      });
      context.own(() => registration.dispose());
    }
    for (const binding of arrowNudgeBindings) {
      const registration = shortcuts.register({
        shortcut: binding.shortcut,
        command: binding.command,
        allowRepeat: true,
      });
      context.own(() => registration.dispose());
    }
  },
});

function createBinding(name: string, code: string, shift: boolean, delta: Readonly<Point>): ArrowNudgeBinding {
  return Object.freeze({
    command: defineCommand<void, MoveNodesResult>(`nodebraid.examples.arrow-nudge.${name}`),
    shortcut: defineInteractionShortcut({
      code,
      modifierAlternatives: [{ alt: false, control: false, meta: false, shift }],
    }),
    delta: Object.freeze(delta),
  });
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}
