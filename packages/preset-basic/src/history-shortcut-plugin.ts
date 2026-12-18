import { redoCommand, undoCommand } from '@nodebraid/plugin-history';
import {
  defineInteractionShortcut,
  interactionShortcutService,
  type InteractionKeyboardShortcut,
} from '@nodebraid/plugin-interaction';
import { definePlugin } from '@nodebraid/runtime-cordis';

export interface CreateHistoryShortcutPluginOptions {
  readonly undoShortcut?: InteractionKeyboardShortcut;
  readonly redoShortcut?: InteractionKeyboardShortcut;
  readonly secondaryRedoShortcut?: InteractionKeyboardShortcut | null;
}

const defaultUndoShortcut: InteractionKeyboardShortcut = defineInteractionShortcut({
  code: 'KeyZ',
  modifierAlternatives: [
    { alt: false, control: true, meta: false, shift: false },
    { alt: false, control: false, meta: true, shift: false },
  ],
});

const defaultRedoShortcut: InteractionKeyboardShortcut = defineInteractionShortcut({
  code: 'KeyZ',
  modifierAlternatives: [
    { alt: false, control: true, meta: false, shift: true },
    { alt: false, control: false, meta: true, shift: true },
  ],
});

const defaultSecondaryRedoShortcut: InteractionKeyboardShortcut = defineInteractionShortcut({
  code: 'KeyY',
  modifierAlternatives: [
    { alt: false, control: true, meta: false, shift: false },
    { alt: false, control: false, meta: true, shift: false },
  ],
});

export function createHistoryShortcutPlugin(options: CreateHistoryShortcutPluginOptions = {}) {
  const accepted = acceptOptions(options);
  return definePlugin({
    name: '@nodebraid/preset-basic:history-shortcuts',
    requires: { shortcuts: interactionShortcutService },
    setup(context) {
      const undoRegistration = context.services.shortcuts.register({
        shortcut: accepted.undoShortcut,
        command: undoCommand,
        allowInReadOnly: false,
      });
      context.own(() => undoRegistration.dispose());
      const redoRegistration = context.services.shortcuts.register({
        shortcut: accepted.redoShortcut,
        command: redoCommand,
        allowInReadOnly: false,
      });
      context.own(() => redoRegistration.dispose());
      if (accepted.secondaryRedoShortcut !== null) {
        const secondaryRedoRegistration = context.services.shortcuts.register({
          shortcut: accepted.secondaryRedoShortcut,
          command: redoCommand,
          allowInReadOnly: false,
        });
        context.own(() => secondaryRedoRegistration.dispose());
      }
    },
  });
}

function acceptOptions(options: CreateHistoryShortcutPluginOptions): Readonly<{
  undoShortcut: InteractionKeyboardShortcut;
  redoShortcut: InteractionKeyboardShortcut;
  secondaryRedoShortcut: InteractionKeyboardShortcut | null;
}> {
  if (typeof options !== 'object' || options === null || Array.isArray(options)) {
    throw new TypeError('History Shortcut Plugin options must be an object.');
  }
  for (const key of Reflect.ownKeys(options)) {
    if (key !== 'undoShortcut' && key !== 'redoShortcut' && key !== 'secondaryRedoShortcut') {
      throw new TypeError('History Shortcut Plugin options contain an unknown field.');
    }
  }
  const undoShortcut = acceptShortcut(options.undoShortcut, defaultUndoShortcut);
  const redoShortcut = acceptShortcut(options.redoShortcut, defaultRedoShortcut);
  const secondaryRedoInput = options.secondaryRedoShortcut;
  const secondaryRedoShortcut =
    secondaryRedoInput === undefined
      ? defaultSecondaryRedoShortcut
      : secondaryRedoInput === null
        ? null
        : defineInteractionShortcut(secondaryRedoInput);
  return Object.freeze({
    undoShortcut,
    redoShortcut,
    secondaryRedoShortcut,
  });
}

function acceptShortcut(
  value: InteractionKeyboardShortcut | undefined,
  fallback: InteractionKeyboardShortcut,
): InteractionKeyboardShortcut {
  if (value === undefined) return fallback;
  return defineInteractionShortcut(value);
}
