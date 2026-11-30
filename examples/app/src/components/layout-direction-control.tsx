import { ArrowDown, ArrowRight } from 'lucide-react';

import type { ExampleLayoutDirection } from '../example-runtime/create-example-runtime';
import { Button } from './ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip';

interface LayoutDirectionControlProps {
  readonly value: ExampleLayoutDirection;
  readonly onChange: (direction: ExampleLayoutDirection) => void;
  readonly lang: 'en' | 'zh';
}

const options = [
  { value: 'LR', icon: ArrowRight },
  { value: 'TB', icon: ArrowDown },
] as const satisfies readonly Readonly<{ value: ExampleLayoutDirection; icon: typeof ArrowRight }>[];

const translations = {
  en: {
    group: 'Layout direction',
    LR: 'Left to right',
    TB: 'Top to bottom',
  },
  zh: {
    group: '布局方向',
    LR: '从左到右',
    TB: '从上到下',
  },
} as const;

export function LayoutDirectionControl({ value, onChange, lang }: LayoutDirectionControlProps) {
  const copy = translations[lang];

  return (
    <div className="inline-flex items-center gap-1" role="group" aria-label={copy.group} data-layout-direction={value}>
      {options.map(({ value: direction, icon: Icon }) => {
        const active = value === direction;
        const label = copy[direction];
        return (
          <Tooltip key={direction}>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant={active ? 'default' : 'outline'}
                  size="default"
                  className="gap-1 px-2 text-xs"
                  aria-label={label}
                  aria-pressed={active}
                  data-layout-direction-option={direction}
                  onClick={() => onChange(direction)}
                >
                  <Icon aria-hidden="true" />
                  <span aria-hidden="true">{direction}</span>
                </Button>
              }
            />
            <TooltipContent>{label}</TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}
