import { createFileRoute } from '@tanstack/react-router';

import { ExampleCanvasPage, type ExampleLanguage } from '@/components/example-canvas-page';

export const Route = createFileRoute('/canvas2d')({
  validateSearch(search): Readonly<{ lang: ExampleLanguage }> {
    return { lang: search.lang === 'zh' ? 'zh' : 'en' };
  },
  component: Canvas2dExample,
});

function Canvas2dExample() {
  const { lang } = Route.useSearch();
  return <ExampleCanvasPage backend="canvas2d" lang={lang} />;
}
