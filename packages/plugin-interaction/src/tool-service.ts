import { defineService } from '@nodebraid/runtime-cordis';

import type { InteractionToolService } from './tool-contracts';

export const interactionToolService = defineService<InteractionToolService>('interaction.tools');
