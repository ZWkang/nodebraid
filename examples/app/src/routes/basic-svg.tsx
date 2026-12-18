import { createFileRoute } from '@tanstack/react-router';

import { ExampleCanvasPage, type ExampleLanguage } from '@/components/example-canvas-page';

export const Route = createFileRoute('/basic-svg')({
  validateSearch(search): Readonly<{ lang: ExampleLanguage }> {
    return { lang: search.lang === 'zh' ? 'zh' : 'en' };
  },
  component: BasicSvgExample,
});

function BasicSvgExample() {
  const { lang } = Route.useSearch();
  return <ExampleCanvasPage backend="svg" lang={lang} />;
}
