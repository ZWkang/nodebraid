import { createArrowNudgePlugin } from '@nodebraid/core';

export const arrowNudgeStep = 8;
export const arrowNudgeShiftStep = 16;

export const arrowNudgePlugin = createArrowNudgePlugin({
  step: arrowNudgeStep,
  shiftStep: arrowNudgeShiftStep,
});
