'use client';

import { CodeBlock, Pre } from 'fumadocs-ui/components/codeblock';
import { ChevronRight, CodeXml } from 'lucide-react';
import {
  type CSSProperties,
  Fragment,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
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
  const anchorName = `--twoslash-${tooltipId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const containerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | undefined>(undefined);
  const dismissedAnchorRef = useRef<HTMLSpanElement | null>(null);

  const cancelClose = () => {
    window.clearTimeout(closeTimerRef.current);
  };

  const scheduleClose = () => {
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => {
      setActive((prev) => (prev?.trigger === 'mouse' ? null : prev));
    }, 120);
  };

  useEffect(() => () => window.clearTimeout(closeTimerRef.current), []);

  const lookup = (target: EventTarget | null) => {
    if (
      !(target instanceof Element) ||
      !popoverRef.current ||
      !('showPopover' in popoverRef.current)
    ) {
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
    const popover = popoverRef.current;
    if (!popover || !('showPopover' in popover)) {
      return;
    }
    if (!active) {
      if (popover.matches(':popover-open')) {
        popover.hidePopover();
      }
      return;
    }
    const { anchor } = active;
    anchor.dataset.state = 'open';
    anchor.setAttribute('aria-describedby', tooltipId);
    anchor.style.setProperty('anchor-name', anchorName);
    if (!popover.matches(':popover-open')) {
      popover.showPopover();
    }
    return () => {
      delete anchor.dataset.state;
      anchor.removeAttribute('aria-describedby');
      anchor.style.removeProperty('anchor-name');
    };
  }, [active, anchorName, tooltipId]);

  const togglePinned = (match: { anchor: HTMLSpanElement; hint: HintEntry }) => {
    cancelClose();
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
      onPointerDown={(event) => {
        const match = lookup(event.target);
        dismissedAnchorRef.current =
          active?.trigger === 'click' && match?.anchor === active.anchor ? active.anchor : null;
      }}
      onPointerOver={(event) => {
        if (event.pointerType !== 'mouse' || active?.trigger === 'click') {
          return;
        }
        const match = lookup(event.target);
        if (!match) {
          return;
        }
        cancelClose();
        if (active?.anchor !== match.anchor) {
          setActive({ ...match, trigger: 'mouse' });
        }
      }}
      onPointerOut={(event) => {
        if (event.pointerType !== 'mouse' || active?.trigger !== 'mouse') {
          return;
        }
        const related = event.relatedTarget as Node | null;
        if (active.anchor.contains(related) || popoverRef.current?.contains(related)) {
          return;
        }
        scheduleClose();
      }}
      onFocus={(event) => {
        const match = lookup(event.target);
        if (match?.anchor.matches(':focus-visible')) {
          cancelClose();
          setActive({ ...match, trigger: 'focus' });
        }
      }}
      onBlur={(event) => {
        if (active?.trigger === 'click') {
          return;
        }
        const related = event.relatedTarget as Node | null;
        if (popoverRef.current?.contains(related)) {
          return;
        }
        cancelClose();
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
        const dismissed = dismissedAnchorRef.current;
        dismissedAnchorRef.current = null;
        if (window.getSelection()?.toString().length) {
          return;
        }
        const match = lookup(event.target);
        if (!match || dismissed === match.anchor) {
          return;
        }
        togglePinned(match);
      }}
    >
      {children}
      <div
        ref={popoverRef}
        id={tooltipId}
        role="tooltip"
        popover="auto"
        hidden={!active}
        style={{ positionAnchor: anchorName } as CSSProperties}
        className="twoslash-popover rounded-xl border border-bm-accent/30 bg-fd-popover p-0 text-sm text-fd-popover-foreground shadow-lg outline-none"
        onToggle={(event) => {
          if (!event.currentTarget.matches(':popover-open')) {
            cancelClose();
            setActive(null);
          }
        }}
        onPointerEnter={(event) => {
          if (event.pointerType === 'mouse') {
            cancelClose();
          }
        }}
        onPointerLeave={(event) => {
          if (event.pointerType !== 'mouse' || active?.trigger !== 'mouse') {
            return;
          }
          const related = event.relatedTarget as Node | null;
          if (active.anchor.contains(related)) {
            return;
          }
          scheduleClose();
        }}
      >
        {active && (
          <>
            <TypeSignature kind={active.hint[1]} tokens={active.hint[0]} palette={palette} />
            {active.hint[2] && (
              <div className="border-t px-4 py-2 text-xs leading-relaxed text-bm-ink-soft">
                {active.hint[2]}
              </div>
            )}
          </>
        )}
      </div>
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
