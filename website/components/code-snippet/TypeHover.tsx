'use client';

import { CodeBlock, Pre } from 'fumadocs-ui/components/codeblock';
import { ChevronRight, CodeXml } from 'lucide-react';
import {
  type CSSProperties,
  Fragment,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { GraphQLIcon } from '../icons/GraphQLIcon';

export type ColorPalette = readonly (readonly [light?: string, dark?: string])[];
export type TokenRun = string | readonly [text: string, color: number, italic?: 1];
export type HintEntry = readonly [tokens: readonly TokenRun[], kind?: string, docs?: string];

function TokenRuns({ tokens, palette }: { tokens: readonly TokenRun[]; palette: ColorPalette }) {
  let offset = 0;
  return (
    <>
      {tokens.map((token) => {
        const key = offset;
        if (typeof token === 'string') {
          offset += token.length;
          return <Fragment key={key}>{token}</Fragment>;
        }
        const [content, colorIndex, italic] = token;
        offset += content.length;
        const [light, dark] = palette[colorIndex] ?? [];
        const style: Record<string, string | undefined> = {
          '--shiki-light': light,
          '--shiki-dark': dark,
        };
        if (italic) {
          style['--shiki-light-font-style'] = 'italic';
          style['--shiki-dark-font-style'] = 'italic';
        }
        return (
          <span key={key} style={style as CSSProperties}>
            {content}
          </span>
        );
      })}
    </>
  );
}

export function TypeSignature({
  kind,
  tokens,
  palette,
}: {
  kind?: string;
  tokens: readonly TokenRun[];
  palette: ColorPalette;
}) {
  const [defaultLight, defaultDark] = palette[0] ?? [];
  return (
    <div className="shiki px-4 py-2.5">
      <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-bm-accent">
        <CodeXml size={14} />
        <span className="first-letter:uppercase">{kind ?? 'TypeScript'}</span>
      </div>
      <code
        className="block bg-transparent! p-0! whitespace-pre-wrap [overflow-wrap:anywhere] font-mono text-[13px] leading-relaxed"
        style={
          {
            '--shiki-light': defaultLight,
            '--shiki-dark': defaultDark,
          } as CSSProperties
        }
      >
        <span>
          <TokenRuns tokens={tokens} palette={palette} />
        </span>
      </code>
    </div>
  );
}

interface ActiveHint {
  anchor: HTMLButtonElement;
  hint: HintEntry;
  trigger: 'mouse' | 'focus' | 'click';
}

const VIEWPORT_PADDING = 12;

export function TypeHintBoundary({
  hints,
  palette,
  children,
}: {
  hints: readonly HintEntry[];
  palette: ColorPalette;
  children: ReactNode;
}) {
  const [active, setActive] = useState<ActiveHint | null>(null);
  const tooltipId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<ActiveHint | null>(null);
  activeRef.current = active;

  const positionTooltip = useCallback((anchor: HTMLButtonElement) => {
    const tip = tooltipRef.current;
    if (!tip) {
      return;
    }
    const rect = anchor.getBoundingClientRect();
    const scrollBox = (
      anchor.closest('.fd-scroll-container') ?? containerRef.current
    )?.getBoundingClientRect();
    const visibleLeft = Math.max(0, scrollBox?.left ?? 0);
    const visibleRight = Math.min(window.innerWidth, scrollBox?.right ?? window.innerWidth);
    if (
      rect.bottom < 0 ||
      rect.top > window.innerHeight ||
      rect.right < visibleLeft ||
      rect.left > visibleRight
    ) {
      setActive(null);
      return;
    }
    const availAbove = Math.max(80, rect.top - VIEWPORT_PADDING);
    const availBelow = Math.max(80, window.innerHeight - rect.bottom - VIEWPORT_PADDING);
    const tipHeight = tip.scrollHeight;
    const placeAbove = tipHeight <= availAbove || availAbove >= availBelow;
    const maxHeight = placeAbove ? availAbove : availBelow;
    const renderedHeight = Math.min(tipHeight, maxHeight);
    const top = placeAbove ? Math.max(VIEWPORT_PADDING, rect.top - renderedHeight) : rect.bottom;
    const left = Math.max(
      VIEWPORT_PADDING,
      Math.min(rect.left, window.innerWidth - tip.offsetWidth - VIEWPORT_PADDING),
    );
    tip.style.top = `${top}px`;
    tip.style.left = `${left}px`;
    tip.style.maxHeight = `${maxHeight}px`;
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const lookup = (target: EventTarget | null) => {
      if (!(target instanceof Element)) {
        return null;
      }
      const button = target.closest<HTMLButtonElement>('button.twoslash-hover[data-h]');
      if (!button || !container.contains(button)) {
        return null;
      }
      const hint = hints[Number(button.dataset.h)];
      return hint ? { anchor: button, hint } : null;
    };

    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') {
        return;
      }
      const match = lookup(event.target);
      if (match && activeRef.current?.anchor !== match.anchor) {
        setActive({ ...match, trigger: 'mouse' });
      }
    };
    const onPointerOut = (event: PointerEvent) => {
      const current = activeRef.current;
      if (event.pointerType !== 'mouse' || !current || current.trigger === 'click') {
        return;
      }
      const related = event.relatedTarget as Node | null;
      if (current.anchor.contains(related) || tooltipRef.current?.contains(related)) {
        return;
      }
      setActive(null);
    };
    const onFocusIn = (event: FocusEvent) => {
      const match = lookup(event.target);
      if (match?.anchor.matches(':focus-visible')) {
        setActive({ ...match, trigger: 'focus' });
      }
    };
    const onFocusOut = (event: FocusEvent) => {
      const related = event.relatedTarget as Node | null;
      if (tooltipRef.current?.contains(related)) {
        return;
      }
      setActive(null);
    };
    const onClick = (event: MouseEvent) => {
      const match = lookup(event.target);
      if (!match) {
        return;
      }
      setActive((prev) =>
        prev?.anchor === match.anchor && prev.trigger === 'click'
          ? null
          : { ...match, trigger: 'click' },
      );
    };

    container.addEventListener('pointerover', onPointerOver);
    container.addEventListener('pointerout', onPointerOut);
    container.addEventListener('focusin', onFocusIn);
    container.addEventListener('focusout', onFocusOut);
    container.addEventListener('click', onClick);
    return () => {
      container.removeEventListener('pointerover', onPointerOver);
      container.removeEventListener('pointerout', onPointerOut);
      container.removeEventListener('focusin', onFocusIn);
      container.removeEventListener('focusout', onFocusOut);
      container.removeEventListener('click', onClick);
    };
  }, [hints]);

  useLayoutEffect(() => {
    if (!active) {
      return;
    }
    const { anchor } = active;
    anchor.dataset.state = 'open';
    anchor.setAttribute('aria-describedby', tooltipId);
    positionTooltip(anchor);
    return () => {
      delete anchor.dataset.state;
      anchor.removeAttribute('aria-describedby');
    };
  }, [active, positionTooltip, tooltipId]);

  useEffect(() => {
    if (!active) {
      return;
    }
    const { anchor } = active;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setActive(null);
      }
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (anchor.contains(target) || tooltipRef.current?.contains(target)) {
        return;
      }
      setActive(null);
    };
    const onViewportChange = (event: Event) => {
      if (event.target instanceof Node && tooltipRef.current?.contains(event.target)) {
        return;
      }
      positionTooltip(anchor);
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('scroll', onViewportChange, { capture: true, passive: true });
    window.addEventListener('resize', onViewportChange, { passive: true });
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('scroll', onViewportChange, true);
      window.removeEventListener('resize', onViewportChange);
    };
  }, [active, positionTooltip]);

  return (
    <div ref={containerRef}>
      {children}
      {active &&
        createPortal(
          <div
            ref={tooltipRef}
            id={tooltipId}
            role="tooltip"
            className="fixed z-50 min-w-[240px] max-w-[min(38rem,90vw)] overflow-y-auto rounded-xl border border-bm-accent/30 bg-fd-popover p-0 text-sm text-fd-popover-foreground shadow-lg"
            onPointerLeave={(event) => {
              if (event.pointerType !== 'mouse' || active.trigger === 'click') {
                return;
              }
              const related = event.relatedTarget as Node | null;
              if (active.anchor.contains(related)) {
                return;
              }
              setActive(null);
            }}
          >
            <TypeSignature kind={active.hint[1]} tokens={active.hint[0]} palette={palette} />
            {active.hint[2] && (
              <div className="border-t px-4 py-2 text-xs leading-relaxed text-bm-ink-soft">
                {active.hint[2]}
              </div>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}

export function GeneratedSchema({
  lines,
  palette,
}: {
  lines: readonly (readonly TokenRun[])[];
  palette: ColorPalette;
}) {
  const [open, setOpen] = useState(false);
  const [defaultLight, defaultDark] = palette[0] ?? [];
  let lineOffset = 0;
  return (
    <details className="group border-t" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2.5 text-fd-muted-foreground text-xs font-medium hover:text-fd-foreground">
        <GraphQLIcon />
        Generated schema
        <ChevronRight className="ml-auto group-open:rotate-90" size={14} />
      </summary>
      {open && (
        <CodeBlock
          className="shiki my-0"
          style={
            {
              '--shiki-light': defaultLight,
              '--shiki-dark': defaultDark,
            } as CSSProperties
          }
        >
          <Pre>
            <code>
              {lines.map((line) => {
                const key = lineOffset;
                for (const run of line) {
                  lineOffset += typeof run === 'string' ? run.length : run[0].length;
                }
                lineOffset += 1;
                return (
                  <Fragment key={key}>
                    {key > 0 && '\n'}
                    <span className="line">
                      <TokenRuns tokens={line} palette={palette} />
                    </span>
                  </Fragment>
                );
              })}
            </code>
          </Pre>
        </CodeBlock>
      )}
    </details>
  );
}
