'use client';

import { CodeBlock, Pre } from 'fumadocs-ui/components/codeblock';
import { ChevronRight, CodeXml } from 'lucide-react';
import {
  type CSSProperties,
  Fragment,
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { GraphQLIcon } from '../icons/GraphQLIcon';

export type ColorPalette = readonly (readonly [light?: string, dark?: string])[];
export type TokenRun = string | readonly [text: string, color: number, italic?: 1 | 2 | 3];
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
          if (italic & 1) {
            style['--shiki-light-font-style'] = 'italic';
          }
          if (italic & 2) {
            style['--shiki-dark-font-style'] = 'italic';
          }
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
    <div className="shiki px-4 py-3">
      <div className="mb-1.5 flex items-center gap-2 text-sm font-bold text-bm-accent">
        <CodeXml size={16} />
        <span className="first-letter:uppercase">{kind ?? 'TypeScript'}</span>
      </div>
      <code
        className="block whitespace-pre-wrap [overflow-wrap:anywhere] font-mono text-sm leading-[1.6]"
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
  anchor: HTMLSpanElement;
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

  const lookup = (target: EventTarget | null) => {
    if (!(target instanceof Element)) {
      return null;
    }
    const token = target.closest<HTMLSpanElement>('span.twoslash-hover[data-h]');
    if (!token || !containerRef.current?.contains(token)) {
      return null;
    }
    const hint = hints[Number(token.dataset.h)];
    return hint ? { anchor: token, hint } : null;
  };

  useLayoutEffect(() => {
    if (!active) {
      return;
    }
    const { anchor } = active;
    const position = () => {
      const tip = tooltipRef.current;
      if (!tip) {
        return;
      }
      const rect = anchor.getBoundingClientRect();
      const scrollBox = (
        anchor.closest('.fd-scroll-container') ?? containerRef.current
      )?.getBoundingClientRect();
      const topBound = Math.max(
        0,
        document.querySelector('header.bm-site-header')?.getBoundingClientRect().bottom ?? 0,
      );
      const visibleLeft = Math.max(0, scrollBox?.left ?? 0);
      const visibleRight = Math.min(window.innerWidth, scrollBox?.right ?? window.innerWidth);
      if (
        rect.bottom < topBound ||
        rect.top > window.innerHeight ||
        rect.right < visibleLeft ||
        rect.left > visibleRight
      ) {
        setActive(null);
        return;
      }
      const spaceAbove = rect.top - topBound - VIEWPORT_PADDING;
      const spaceBelow = window.innerHeight - rect.bottom - VIEWPORT_PADDING;
      const tipHeight = tip.scrollHeight;
      const placeAbove = spaceAbove >= 80 && (tipHeight <= spaceAbove || spaceAbove >= spaceBelow);
      const maxHeight = Math.max(80, placeAbove ? spaceAbove : spaceBelow);
      const renderedHeight = Math.min(tipHeight, maxHeight);
      const top = placeAbove
        ? Math.max(topBound + VIEWPORT_PADDING, rect.top - renderedHeight)
        : rect.bottom;
      const left = Math.max(
        VIEWPORT_PADDING,
        Math.min(rect.left, window.innerWidth - tip.offsetWidth - VIEWPORT_PADDING),
      );
      tip.style.top = `${top}px`;
      tip.style.left = `${left}px`;
      tip.style.maxHeight = `${maxHeight}px`;
    };

    anchor.dataset.state = 'open';
    anchor.setAttribute('aria-describedby', tooltipId);
    position();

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
      position();
    };
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('scroll', onViewportChange, { capture: true, passive: true });
    window.addEventListener('resize', onViewportChange, { passive: true });
    return () => {
      delete anchor.dataset.state;
      anchor.removeAttribute('aria-describedby');
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('scroll', onViewportChange, true);
      window.removeEventListener('resize', onViewportChange);
    };
  }, [active, tooltipId]);

  const togglePinned = (match: { anchor: HTMLSpanElement; hint: HintEntry }) => {
    setActive((prev) =>
      prev?.anchor === match.anchor && prev.trigger === 'click'
        ? null
        : { ...match, trigger: 'click' },
    );
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: delegates hover, click, and keyboard interactions from token spans inside the code block
    <div
      ref={containerRef}
      onPointerOver={(event) => {
        if (event.pointerType !== 'mouse' || active?.trigger === 'click') {
          return;
        }
        const match = lookup(event.target);
        if (match && active?.anchor !== match.anchor) {
          setActive({ ...match, trigger: 'mouse' });
        }
      }}
      onPointerOut={(event) => {
        if (event.pointerType !== 'mouse' || active?.trigger !== 'mouse') {
          return;
        }
        const related = event.relatedTarget as Node | null;
        if (active.anchor.contains(related) || tooltipRef.current?.contains(related)) {
          return;
        }
        setActive(null);
      }}
      onFocus={(event) => {
        const match = lookup(event.target);
        if (match?.anchor.matches(':focus-visible')) {
          setActive({ ...match, trigger: 'focus' });
        }
      }}
      onBlur={(event) => {
        if (active?.trigger === 'click') {
          return;
        }
        const related = event.relatedTarget as Node | null;
        if (tooltipRef.current?.contains(related)) {
          return;
        }
        setActive(null);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') {
          return;
        }
        const match = lookup(event.target);
        if (!match) {
          return;
        }
        event.preventDefault();
        togglePinned(match);
      }}
      onClick={(event) => {
        if (window.getSelection()?.toString().length) {
          return;
        }
        const match = lookup(event.target);
        if (!match) {
          return;
        }
        togglePinned(match);
      }}
    >
      {children}
      {active &&
        createPortal(
          <div
            ref={tooltipRef}
            id={tooltipId}
            role="tooltip"
            tabIndex={-1}
            className="fixed z-50 min-w-[240px] max-w-[min(38rem,90vw)] overflow-y-auto rounded-xl border border-bm-accent/30 bg-fd-popover p-0 text-sm text-fd-popover-foreground shadow-lg outline-none"
            onPointerLeave={(event) => {
              if (event.pointerType !== 'mouse' || active.trigger !== 'mouse') {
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
    <details
      className="group/schema relative border-t bg-bm-surface/50"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="flex h-11 cursor-pointer list-none items-center gap-2 pr-12 pl-4 text-sm font-bold text-bm-ink-soft transition-colors hover:text-bm-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-bm-accent [&::-webkit-details-marker]:hidden">
        <GraphQLIcon />
        Generated schema
        <ChevronRight
          className="group-open/schema:rotate-90 motion-safe:transition-transform"
          size={16}
        />
      </summary>
      {open && (
        <CodeBlock
          className="static"
          viewportProps={{ className: 'pt-0' }}
          Actions={({ children }) => (
            <div className="snippet-actions absolute top-1.5 right-2 flex">{children}</div>
          )}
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
