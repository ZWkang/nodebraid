import {
  arrangeNodesCommand,
  createCanvasKernel,
  planNodeArrangement,
  type CanvasNode,
  type CommandService,
  type KernelService,
  type MoveNodeInput,
  type MoveNodesResult,
  type NodeArrangeOperation,
  type SessionService,
} from '@nodebraid/core';

export type SelectionArrangeOperation = Extract<
  NodeArrangeOperation,
  'align-left' | 'align-top' | 'distribute-horizontal' | 'distribute-vertical'
>;

export interface SelectionArrangeServices {
  readonly commands: CommandService;
  readonly kernel: KernelService;
  readonly session: SessionService;
}

const minNodesByOperation: Readonly<Record<SelectionArrangeOperation, number>> = {
  'align-left': 2,
  'align-top': 2,
  'distribute-horizontal': 3,
  'distribute-vertical': 3,
};

export function canArrangeSelection(selectedNodeCount: number, operation: SelectionArrangeOperation): boolean {
  return selectedNodeCount >= minNodesByOperation[operation];
}

export function planSelectionArrange(
  nodes: readonly CanvasNode[],
  operation: SelectionArrangeOperation,
): readonly MoveNodeInput[] {
  if (!canArrangeSelection(nodes.length, operation)) return [];
  const kernel = createCanvasKernel();
  kernel.transact((transaction) => {
    for (const node of nodes) transaction.nodes.add(node);
  });
  return planNodeArrangement(
    kernel.read(),
    nodes.map((node) => node.id),
    operation,
  );
}

export function arrangeSelectedNodes(
  runtime: SelectionArrangeServices,
  operation: SelectionArrangeOperation,
): Promise<MoveNodesResult> {
  return runtime.commands.execute(arrangeNodesCommand, { operation });
}
