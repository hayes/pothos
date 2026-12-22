'use client';

import { Popover, PopoverContent, PopoverTrigger } from 'fumadocs-ui/components/ui/popover';
import { type ReactNode, useState } from 'react';

export function TypeHover({ info, children }: { info: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        className="twoslash-hover cursor-help rounded-sm hover:bg-fd-primary/10 focus-visible:bg-fd-primary/10"
        onPointerEnter={(event) => setOpen(event.pointerType === 'mouse')}
        onPointerLeave={(event) => {
          if (event.pointerType === 'mouse') {
            setOpen(false);
          }
        }}
        onFocus={(event) => setOpen(event.currentTarget.matches(':focus-visible'))}
        onBlur={() => setOpen(false)}
      >
        {children}
      </PopoverTrigger>
      <PopoverContent
        role="tooltip"
        side="top"
        collisionPadding={12}
        className="pointer-events-none animate-none! max-w-[min(36rem,90vw)] whitespace-pre-wrap break-words bg-fd-popover px-3 py-2 font-mono text-xs leading-relaxed"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        {info}
      </PopoverContent>
    </Popover>
  );
}
