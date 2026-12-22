'use client';

import { Popover, PopoverContent, PopoverTrigger } from 'fumadocs-ui/components/ui/popover';
import { CodeXml } from 'lucide-react';
import { type CSSProperties, type ReactNode, useState } from 'react';

interface SignatureProps {
  kind?: string;
  tokens: (readonly [offset: number, text: string, light?: string, dark?: string])[];
}

export function TypeSignature({ kind, tokens }: SignatureProps) {
  return (
    <div className="shiki px-4 py-2.5">
      <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-bm-accent">
        <CodeXml size={14} />
        <span className="first-letter:uppercase">{kind ?? 'TypeScript'}</span>
      </div>
      <code className="block bg-transparent! p-0! whitespace-pre-wrap [overflow-wrap:anywhere] font-mono text-[13px] leading-relaxed">
        {tokens.map(([offset, content, light, dark]) => (
          <span
            key={offset}
            style={{ '--shiki-light': light, '--shiki-dark': dark } as CSSProperties}
          >
            {content}
          </span>
        ))}
      </code>
    </div>
  );
}

export interface TypeHintProps {
  docs?: string;
  queried?: boolean;
  children: ReactNode;
}

export function TypeHover({
  docs,
  queried,
  children,
  ...signature
}: TypeHintProps & SignatureProps) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <span
        onPointerLeave={(event) => {
          if (event.pointerType === 'mouse') {
            setOpen(false);
          }
        }}
      >
        <PopoverTrigger
          data-query={queried || undefined}
          className="twoslash-hover cursor-help rounded-sm data-query:bg-bm-accent/15 data-query:underline data-query:decoration-bm-accent data-query:underline-offset-4 data-[state=open]:bg-bm-accent/20 data-[state=open]:ring-2 data-[state=open]:ring-bm-accent/30"
          onPointerEnter={(event) => setOpen(event.pointerType === 'mouse')}
          onFocus={(event) => setOpen(event.currentTarget.matches(':focus-visible'))}
          onBlur={() => setOpen(false)}
        >
          {children}
        </PopoverTrigger>
        <PopoverContent
          role="tooltip"
          side="top"
          align="start"
          sideOffset={0}
          collisionPadding={12}
          className="animate-none! max-w-[min(38rem,90vw)] border-bm-accent/30 bg-fd-popover p-0"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          <TypeSignature {...signature} />
          {docs && (
            <div className="border-t px-4 py-2 text-xs leading-relaxed text-bm-ink-soft">
              {docs}
            </div>
          )}
        </PopoverContent>
      </span>
    </Popover>
  );
}
