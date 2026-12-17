import {
  AlignHorizontalSpaceBetween,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceBetween,
} from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';

import { useSessionSnapshot } from '@nodebraid/adapter-react';

import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  arrangeSelectedNodes,
  canArrangeSelection,
  type SelectionArrangeOperation,
} from '@/example-runtime/align-distribute';
import type { ExampleRuntime } from '@/example-runtime/create-example-runtime';

type Language = 'en' | 'zh';

interface SelectionArrangeProps {
  readonly runtime: ExampleRuntime;
  readonly lang: Language;
  readonly onError: (error: unknown) => void;
}

const operations: readonly Readonly<{ operation: SelectionArrangeOperation; icon: ReactNode }>[] = [
  { operation: 'align-left', icon: <AlignStartVertical /> },
  { operation: 'align-top', icon: <AlignStartHorizontal /> },
  { operation: 'distribute-horizontal', icon: <AlignHorizontalSpaceBetween /> },
  { operation: 'distribute-vertical', icon: <AlignVerticalSpaceBetween /> },
];

const labels: Readonly<Record<Language, Readonly<Record<SelectionArrangeOperation, string>>>> = {
  en: {
    'align-left': 'Align left',
    'align-top': 'Align top',
    'distribute-horizontal': 'Distribute horizontally',
    'distribute-vertical': 'Distribute vertically',
  },
  zh: {
    'align-left': '左对齐',
    'align-top': '顶对齐',
    'distribute-horizontal': '水平等距分布',
    'distribute-vertical': '垂直等距分布',
  },
};

export function SelectionArrange({ runtime, lang, onError }: SelectionArrangeProps) {
  const { selection } = useSessionSnapshot(runtime.session);
  const selectedNodeCount = selection.nodeIds.length;
  const copy = labels[lang];
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  return (
    <>
      {operations.map(({ operation, icon }) => {
        const label = copy[operation];
        return (
          <Tooltip key={operation}>
            <TooltipTrigger
              render={
                <Button
                  aria-label={label}
                  data-example-control
                  variant="outline"
                  size="icon"
                  disabled={!canArrangeSelection(selectedNodeCount, operation)}
                  onClick={() =>
                    void arrangeSelectedNodes(runtime, operation).catch((error: unknown) => {
                      if (mounted.current) onError(error);
                    })
                  }
                >
                  {icon}
                </Button>
              }
            />
            <TooltipContent>{label}</TooltipContent>
          </Tooltip>
        );
      })}
    </>
  );
}
