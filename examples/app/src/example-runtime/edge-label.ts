import { updateEdgeDataCommand, type CanvasEdge, type CommandService } from '@nodebraid/core';
import { acceptExampleData } from './example-data-codec';

export async function applyEdgeLabel(
  commands: Pick<CommandService, 'execute'>,
  expectedEdge: CanvasEdge,
  label: string,
) {
  const data = acceptExampleData(expectedEdge.data);
  const nextData = label === (data?.label ?? '') ? expectedEdge.data : { label, tags: data?.tags ?? [] };
  return commands.execute(updateEdgeDataCommand, { expectedEdge, data: nextData });
}
