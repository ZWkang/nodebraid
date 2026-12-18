import type { NodeId } from '@nodebraid/kernel';

export type PortRole = 'source' | 'target';

export type PortSide = 'top' | 'right' | 'bottom' | 'left';

export interface PortDefinition {
  readonly id: string;
  readonly role: PortRole;
  readonly side?: PortSide;
  readonly offset?: number;
  readonly order?: number;
  readonly label?: string;
}

export interface ConnectionTargetReference {
  readonly nodeId: NodeId;
  readonly portId?: string;
  readonly role: PortRole;
}

export interface NodePortSnapshot {
  readonly nodeId: NodeId;
  readonly ports: readonly PortDefinition[];
}

export interface PortSnapshot {
  readonly documentRevision: number;
  readonly generation: number;
  readonly nodes: readonly NodePortSnapshot[];
}
