import { kernelService } from '@nodebraid/plugin-kernel';
import { portService } from '@nodebraid/plugin-port';
import { definePlugin, defineService } from '@nodebraid/runtime-cordis';

import type { ValidationRuleContribution, ValidationService } from './contracts';
import { acceptRuleContribution } from './validation-input';
import { createValidationRuntime } from './validation-runtime';

export const validationService = defineService<ValidationService>('validation');

export const validationPlugin = definePlugin({
  name: '@nodebraid/plugin-validation',
  requires: { kernel: kernelService, ports: portService },
  provides: { validation: validationService },
  setup(context) {
    const runtime = createValidationRuntime(context.services.kernel, context.services.ports, context.diagnostics);
    context.signal.addEventListener('abort', runtime.close, { once: true });
    context.own(() => {
      context.signal.removeEventListener('abort', runtime.close);
      runtime.dispose();
    });
    return { validation: runtime.service };
  },
});

export function createValidationRulePlugin(contribution: ValidationRuleContribution) {
  const captured = acceptRuleContribution(contribution);
  return definePlugin({
    name: '@nodebraid/plugin-validation/rule',
    requires: { validation: validationService },
    setup(context) {
      const registration = context.services.validation.register(captured);
      context.own(() => registration.dispose());
    },
  });
}
