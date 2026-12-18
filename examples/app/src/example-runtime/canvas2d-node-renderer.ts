import type { Canvas2dNodeRenderer } from '@nodebraid/renderer-canvas2d';

import { acceptExampleData } from './example-data-codec';

const LABEL_FONT =
  "600 14px Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";

/** Paints Example step (rounded rectangle) and note (ellipse) nodes on Canvas 2D with identical visual semantics to SVG. */
export const renderExampleCanvas2dNode: Canvas2dNodeRenderer = ({ ctx, type, size, data, selected }) => {
  const value = acceptExampleData(data);
  const label = value === null ? type : value.label;

  ctx.fillStyle = selected ? '#dfe7ff' : '#f8faff';
  ctx.strokeStyle = selected ? '#2448c6' : '#4263eb';
  ctx.lineWidth = selected ? 3 : 2;

  ctx.beginPath();
  if (type === 'note') {
    ctx.ellipse(size.width / 2, size.height / 2, size.width / 2, size.height / 2, 0, 0, Math.PI * 2);
  } else {
    const r = Math.min(12, size.width / 2, size.height / 2);
    ctx.moveTo(r, 0);
    ctx.lineTo(size.width - r, 0);
    ctx.quadraticCurveTo(size.width, 0, size.width, r);
    ctx.lineTo(size.width, size.height - r);
    ctx.quadraticCurveTo(size.width, size.height, size.width - r, size.height);
    ctx.lineTo(r, size.height);
    ctx.quadraticCurveTo(0, size.height, 0, size.height - r);
    ctx.lineTo(0, r);
    ctx.quadraticCurveTo(0, 0, r, 0);
    ctx.closePath();
  }
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#14213d';
  ctx.font = LABEL_FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, size.width / 2, size.height / 2, Math.max(0, size.width - 20));
};
