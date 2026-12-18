import type { CanvasEdge, CanvasNode, CanvasView } from '@nodebraid/kernel';
import type { PortDefinition, PortSnapshot } from '@nodebraid/port-api';
import type { ValidationSeverity, ValidationSnapshot, ValidationTarget } from '@nodebraid/validation-api';

export interface ValidationFinding {
  readonly code: string;
  readonly severity: ValidationSeverity;
  readonly message: string;
  readonly target?: ValidationTarget;
}

export interface NodeValidationContext {
  readonly node: CanvasNode;
  readonly ports: readonly PortDefinition[];
}

export interface EdgeValidationContext {
  readonly edge: CanvasEdge;
  readonly sourceNode: CanvasNode;
  readonly targetNode: CanvasNode;
  readonly sourcePorts: readonly PortDefinition[];
  readonly targetPorts: readonly PortDefinition[];
}

export interface GraphValidationContext {
  readonly view: CanvasView;
  readonly ports: PortSnapshot;
}

export interface NodeValidationRuleContribution {
  readonly id: string;
  readonly scope: 'node';
  readonly validate: (context: NodeValidationContext) => readonly ValidationFinding[];
}

export interface EdgeValidationRuleContribution {
  readonly id: string;
  readonly scope: 'edge';
  readonly validate: (context: EdgeValidationContext) => readonly ValidationFinding[];
}

export interface GraphValidationRuleContribution {
  readonly id: string;
  readonly scope: 'graph';
  readonly validate: (context: GraphValidationContext) => readonly ValidationFinding[];
}

export type ValidationRuleContribution =
  NodeValidationRuleContribution | EdgeValidationRuleContribution | GraphValidationRuleContribution;

export interface ValidationRuleRegistration {
  dispose(): void;
}

export interface ValidationService {
  register(contribution: ValidationRuleContribution): ValidationRuleRegistration;
  getSnapshot(): ValidationSnapshot;
  subscribe(listener: () => void): () => void;
}
