import type { LucideIcon } from 'lucide-react';
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';
import { cn } from './lib/cn';
import { popoverSide } from './lib/popover-side';
import { OverlayContext } from './Overlay';

interface PopoverProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  /** Horizontal alignment to the (relative) parent that wraps the anchor. */
  align?: 'start' | 'end';
  className?: string;
}

/** Gap between the anchor and the popover (DESIGN.md: 4 px). */
const GAP = 4;

interface Placement {
  up: boolean;
  room: number;
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  theme: string | null;
}

/**
 * Glass popover anchored to its parent element: below it, or above when it would run off the
 * bottom of the window. Closes on outside click and Escape. Long lists limit themselves to
 * `--popover-room`, the space there is on that side; `--anchor-width` is the anchor's width.
 * The panel is rendered in the window overlay host with fixed positioning, so a parent that clips
 * (overflow, `content-visibility` on table rows, a scrolling drawer) never cuts it off.
 * Scale 0.96 -> 1 with a fade (design: spring 400 / 32, approximated with an overshoot curve).
 */
export function Popover({ open, ...panel }: PopoverProps) {
  return open ? <PopoverPanel {...panel} /> : null;
}

function PopoverPanel({
  onClose,
  children,
  align = 'start',
  className,
}: Omit<PopoverProps, 'open'>) {
  const { window: host } = useContext(OverlayContext);
  const markerRef = useRef<HTMLSpanElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Placement | null>(null);

  // Measured before the first paint, so it never shows on the wrong side. The side is chosen once;
  // scrolling and resizing only move the panel with its anchor.
  useLayoutEffect(() => {
    const anchor = markerRef.current?.parentElement;
    const el = ref.current;
    if (!anchor || !el) return;
    const height = el.offsetHeight;
    // A theme pinned on a part of the page (Components gallery) must follow the panel out of it.
    const pinned = anchor.closest('[data-theme]');
    const theme =
      pinned && pinned !== document.documentElement ? pinned.getAttribute('data-theme') : null;
    const area = anchor.closest('main')?.getBoundingClientRect();
    const side = popoverSide(height, anchor.getBoundingClientRect(), {
      top: Math.max(0, area?.top ?? 0),
      bottom: Math.min(window.innerHeight, area?.bottom ?? window.innerHeight),
    });
    const measure = () => {
      const rect = anchor.getBoundingClientRect();
      setPlace({
        ...side,
        top: rect.bottom + GAP,
        bottom: window.innerHeight - rect.top + GAP,
        left: rect.left,
        right: window.innerWidth - rect.right,
        width: rect.width,
        theme,
      });
    };
    measure();
    const onScroll = (e: Event) => {
      if (!(e.target instanceof Node && el.contains(e.target))) measure();
    };
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', measure);
    };
  }, []);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      const anchor = markerRef.current?.parentElement;
      if (anchor?.contains(target) || ref.current?.contains(target)) return;
      onClose();
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [onClose]);

  const up = place?.up ?? false;
  const style: CSSProperties = place
    ? {
        ...({
          '--popover-room': `${place.room}px`,
          '--anchor-width': `${place.width}px`,
        } as CSSProperties),
        ...(up ? { bottom: place.bottom } : { top: place.top }),
        ...(align === 'end' ? { right: place.right } : { left: place.left }),
      }
    : { top: 0, left: 0, visibility: 'hidden' };

  return (
    <>
      <span ref={markerRef} hidden />
      {createPortal(
        <div
          ref={ref}
          data-theme={place?.theme ?? undefined}
          style={style}
          className={cn(
            'app-no-drag fixed z-30 rounded-xl bg-glass backdrop-glass hairline border-glass-border p-1.25 shadow-pop',
            'animate-pop-in',
            align === 'end'
              ? up
                ? 'origin-bottom-right'
                : 'origin-top-right'
              : up
                ? 'origin-bottom-left'
                : 'origin-top-left',
            className,
          )}
        >
          {children}
        </div>,
        host ?? document.body,
      )}
    </>
  );
}

export interface MenuItemDef {
  id: string;
  label: string;
  icon?: LucideIcon;
  shortcut?: string;
  destructive?: boolean;
  separatorBefore?: boolean;
  onSelect: () => void;
}

interface MenuProps {
  items: readonly MenuItemDef[];
  label: string;
  /** Index highlighted initially (the design shows one highlighted item). */
  initialActive?: number;
  autoFocus?: boolean;
}

/** Menu list for a Popover: 28 px items, highlighted item is accent-filled. Arrow keys + Enter. */
export function Menu({ items, label, initialActive = -1, autoFocus }: MenuProps) {
  const [active, setActive] = useState(initialActive);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const d = e.key === 'ArrowDown' ? 1 : -1;
      setActive((a) => (a + d + items.length) % items.length);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      items[active]?.onSelect();
    }
  }

  return (
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      tabIndex={0}
      onKeyDown={onKeyDown}
      aria-activedescendant={items[active] ? `menu-${items[active].id}` : undefined}
      className="w-(--popover-width) outline-none"
    >
      {items.map((item, i) => (
        <div key={item.id}>
          {item.separatorBefore && <div className="mx-2 my-1 hairline-t border-line" />}
          <div
            id={`menu-${item.id}`}
            role="menuitem"
            onMouseEnter={() => setActive(i)}
            onClick={item.onSelect}
            className={cn(
              'flex h-7 items-center gap-2 rounded-xs px-2.5 text-body',
              i === active ? 'bg-accent text-on-accent' : item.destructive ? 'text-red' : 'text-fg',
            )}
          >
            {item.icon && <Icon icon={item.icon} size={14} />}
            {item.label}
            {item.shortcut && (
              <span className="ml-auto text-caption opacity-70">{item.shortcut}</span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
