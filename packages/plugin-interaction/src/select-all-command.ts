import { defineCommand, type CommandHandler } from '@nodebraid/plugin-command';
import type { KernelService } from '@nodebraid/plugin-kernel';
import type { SelectionSnapshot, SessionService } from '@nodebraid/plugin-session';

export const selectAllCommand = defineCommand<void, SelectionSnapshot>('interaction.selection.select-all');

/** @internal */
export function createSelectAllHandler(
  kernel: KernelService,
  session: SessionService,
): CommandHandler<void, SelectionSnapshot> {
  return (_input, execution) => {
    execution.signal.throwIfAborted();
    const nodeIds = kernel.read().snapshot.nodes.map((node) => node.id);
    session.setSelection({ nodeIds, edgeIds: [] });
    return session.getSnapshot().selection;
  };
}
