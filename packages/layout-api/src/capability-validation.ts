import type { LayoutCapabilities, LayoutInput } from './contracts';
import { describeValueType, LayoutError } from './layout-error';

export function assertLayoutCapabilities(
  providerId: string,
  capabilities: LayoutCapabilities,
  input: LayoutInput,
): void {
  if (input.mode === 'incremental' && !capabilities.incremental) {
    throwUnsupportedFeature(providerId, 'incremental');
  }
  if (input.nodes.some((node) => node.fixed) && !capabilities.fixedNodes) {
    throwUnsupportedFeature(providerId, 'fixedNodes');
  }
  if (input.edges.some((edge) => edge.sourceNodeId === edge.targetNodeId) && !capabilities.selfLoops) {
    throwUnsupportedFeature(providerId, 'selfLoops');
  }
  if (input.nodes.some((node) => node.parentId !== undefined) && capabilities.nested !== true) {
    throwUnsupportedFeature(providerId, 'nested');
  }
  if (input.isSubset === true && capabilities.subset !== true) {
    throwUnsupportedFeature(providerId, 'subset');
  }
  if (
    (input.nodes.some((node) => node.ports !== undefined && node.ports.length > 0) ||
      input.edges.some((edge) => edge.sourcePortId !== undefined || edge.targetPortId !== undefined)) &&
    capabilities.ports !== true
  ) {
    throwUnsupportedFeature(providerId, 'ports');
  }
}

function throwUnsupportedFeature(providerId: string, feature: string): never {
  if (typeof providerId !== 'string') {
    throw new LayoutError(
      'UNSUPPORTED_FEATURE',
      `Layout Provider does not support ${feature}.`,
      Object.freeze({ feature, receivedType: describeValueType(providerId) }),
    );
  }
  throw new LayoutError(
    'UNSUPPORTED_FEATURE',
    `Layout Provider "${providerId}" does not support ${feature}.`,
    Object.freeze({ feature, providerId }),
  );
}
