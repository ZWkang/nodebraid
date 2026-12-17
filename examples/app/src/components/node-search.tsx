import { useState } from 'react';

import { useKernelView } from '@nodebraid/adapter-react';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import type { ExampleRuntime } from '../example-runtime/create-example-runtime';
import { locateNode, searchNodesByTitle } from '../example-runtime/node-search';
import { hasPositiveTargetSize } from '../example-runtime/viewport';

type Language = 'en' | 'zh';

export function NodeSearch({
  runtime,
  target,
  lang,
  onError,
}: Readonly<{ runtime: ExampleRuntime; target: SVGSVGElement; lang: Language; onError?: (error: unknown) => void }>) {
  const copy = translations[lang];
  const [query, setQuery] = useState('');
  const view = useKernelView(runtime.kernel);
  const hasQuery = query.trim().length > 0;
  const matches = hasQuery ? searchNodesByTitle(view.snapshot.nodes, query) : [];

  return (
    <Card className="node-search" data-example-node-search="">
      <CardHeader>
        <CardTitle>{copy.title}</CardTitle>
        <CardDescription>{copy.description}</CardDescription>
      </CardHeader>
      <CardContent className="node-search-content">
        <label>
          {copy.inputLabel}
          <input
            type="search"
            aria-label={copy.inputLabel}
            placeholder={copy.placeholder}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        {hasQuery ? (
          matches.length > 0 ? (
            <ul className="node-search-results" aria-label={copy.resultsLabel} data-search-status="results">
              {matches.map((match) => (
                <li key={match.id}>
                  <button
                    type="button"
                    className="node-search-result"
                    data-search-result-node-id={match.id}
                    onClick={() => {
                      const bounds = target.getBoundingClientRect();
                      if (!hasPositiveTargetSize(bounds)) return;
                      try {
                        locateNode(runtime, bounds, match.id);
                      } catch (error) {
                        onError?.(error);
                      }
                    }}
                  >
                    <span className="node-search-result-title" data-search-result-title="">
                      {match.title}
                    </span>
                    <span className="node-search-result-id" data-search-result-id="">
                      {match.id}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="node-search-empty" role="status" data-search-status="empty">
              {copy.empty}
            </p>
          )
        ) : null}
      </CardContent>
    </Card>
  );
}

const translations = {
  en: {
    title: 'Search nodes',
    description: 'Match display titles, then select and center a node.',
    inputLabel: 'Search nodes by title',
    placeholder: 'Filter by title…',
    resultsLabel: 'Matching nodes',
    empty: 'No matching nodes.',
  },
  zh: {
    title: '搜索节点',
    description: '按展示标题匹配节点，点击后选中并居中定位。',
    inputLabel: '按节点标题搜索',
    placeholder: '输入标题关键字…',
    resultsLabel: '匹配的节点',
    empty: '没有匹配的节点。',
  },
} as const;
