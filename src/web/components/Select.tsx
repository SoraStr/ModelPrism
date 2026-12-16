import React, {
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";

export interface SelectOption {
  value: string;
  label: string;
  aliases?: readonly string[];
  disabled?: boolean;
}

export interface SelectProps {
  /** id of the trigger button, so a <label htmlFor> keeps working */
  id?: string;
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  /** extra classes for the trigger, e.g. "mono" */
  className?: string;
  wrapClassName?: string;
  wrapStyle?: CSSProperties;
  disabled?: boolean;
  /** show the filter box once the list reaches this many options */
  searchThreshold?: number;
  searchLabel: string;
  emptyLabel: string;
}

const DEFAULT_SEARCH_THRESHOLD = 9;
const GAP = 6;
const EDGE = 8;
const MAX_POP_HEIGHT = 340;
const MIN_POP_HEIGHT = 120;

/* A styled replacement for <select>: a button trigger plus a popover listbox.
   The list lives in the top layer, so no scroll container (.rail-scroll,
   .dialog-body) can clip it, and long lists get a filter box. */
export function Select({
  id,
  value,
  options,
  onChange,
  ariaLabel,
  className,
  wrapClassName,
  wrapStyle,
  disabled,
  searchThreshold = DEFAULT_SEARCH_THRESHOLD,
  searchLabel,
  emptyLabel,
}: SelectProps) {
  const [open, setOpen] = useState(false);
  const [host, setHost] = useState<Element | null>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const optRefs = useRef<Array<HTMLLIElement | null>>([]);
  const returnFocus = useRef(false);
  const openOnPointerDown = useRef(false);
  const uid = useId();
  const listId = uid + "-list";
  const optionId = (i: number) => uid + "-opt-" + i;

  const searchable = options.length >= searchThreshold;
  const isMono = !!className && /(^|\s)mono(\s|$)/.test(className);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q) ||
        o.aliases?.some((a) => a.toLowerCase().includes(q)),
    );
  }, [options, query]);

  const currentLabel = useMemo(() => {
    const hit = options.find((o) => o.value === value);
    return hit ? hit.label : value;
  }, [options, value]);

  const reveal = (i: number) => {
    const list = listRef.current;
    const el = optRefs.current[i];
    if (!list || !el) return;
    const top = el.offsetTop;
    const bottom = top + el.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  };

  const close = useCallback((focusTrigger: boolean) => {
    returnFocus.current = focusTrigger;
    setOpen(false);
  }, []);

  const openList = (at: "selected" | "first" | "last" = "selected") => {
    const trig = triggerRef.current;
    /* Inside a modal <dialog> the popover must stay a descendant of it, or the
       rest of the document (this list included) is inert. */
    setHost(trig ? trig.closest("dialog") ?? document.body : document.body);
    setQuery("");
    setActive(
      at === "first"
        ? 0
        : at === "last"
          ? Math.max(0, options.length - 1)
          : Math.max(0, options.findIndex((o) => o.value === value)),
    );
    setOpen(true);
  };

  const commit = (opt: SelectOption | undefined) => {
    if (!opt || opt.disabled) return;
    if (opt.value !== value) onChange(opt.value);
    close(true);
  };

  useLayoutEffect(() => {
    if (!open) {
      if (returnFocus.current) {
        returnFocus.current = false;
        triggerRef.current?.focus();
      }
      return;
    }
    const pop = popRef.current;
    const trig = triggerRef.current;
    if (!pop || !trig) return;

    const place = () => {
      const r = trig.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const vh = document.documentElement.clientHeight;
      const width = Math.max(Math.min(Math.max(r.width, 200), vw - EDGE * 2), 0);
      const below = vh - r.bottom - GAP - EDGE;
      const above = r.top - GAP - EDGE;
      const flip = below < 200 && above > below;
      pop.style.width = Math.round(width) + "px";
      pop.style.maxHeight =
        Math.round(Math.max(MIN_POP_HEIGHT, Math.min(MAX_POP_HEIGHT, flip ? above : below))) + "px";
      pop.style.left = Math.round(Math.max(EDGE, Math.min(r.left, vw - width - EDGE))) + "px";
      if (flip) {
        pop.style.top = "auto";
        pop.style.bottom = Math.round(vh - r.top + GAP) + "px";
      } else {
        pop.style.bottom = "auto";
        pop.style.top = Math.round(r.bottom + GAP) + "px";
      }
    };

    const onToggle = (e: Event) => {
      if ((e as Event & { newState?: string }).newState === "closed") {
        returnFocus.current = false;
        setOpen(false);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (!t || pop.contains(t) || trig.contains(t)) return;
      returnFocus.current = false;
      setOpen(false);
    };

    place();
    const supportsPopover = typeof pop.showPopover === "function";
    if (supportsPopover) {
      try {
        pop.showPopover();
      } catch {
        /* already shown */
      }
      pop.addEventListener("toggle", onToggle);
    } else {
      document.addEventListener("pointerdown", onPointerDown, true);
    }
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    (searchable ? searchRef.current : listRef.current)?.focus({ preventScroll: true });

    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
      pop.removeEventListener("toggle", onToggle);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (open) reveal(active);
  }, [open, active, filtered]);

  const onTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      openList("selected");
    } else if (e.key === "Home") {
      e.preventDefault();
      openList("first");
    } else if (e.key === "End") {
      e.preventDefault();
      openList("last");
    }
  };

  const onPopKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const n = filtered.length;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive(n ? (active + 1) % n : 0);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive(n ? (active - 1 + n) % n : 0);
    } else if (e.key === "Home") {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActive(Math.max(0, n - 1));
    } else if (e.key === "Enter" || (e.key === " " && !searchable)) {
      e.preventDefault();
      commit(filtered[active]);
    } else if (e.key === "Escape") {
      /* preventDefault keeps the UA close request from also closing a modal
         <dialog> that sits underneath this popover */
      e.preventDefault();
      e.stopPropagation();
      close(true);
    } else if (e.key === "Tab") {
      e.preventDefault();
      close(true);
    }
  };

  const activeId = filtered.length > 0 ? optionId(Math.min(active, filtered.length - 1)) : undefined;

  const popup = (
    <div className="sel-pop" popover="auto" ref={popRef} onKeyDown={onPopKeyDown}>
      {searchable && (
        <div className="sel-search">
          <input
            ref={searchRef}
            className="in sel-search-in"
            type="text"
            value={query}
            placeholder={searchLabel}
            aria-label={searchLabel}
            aria-controls={listId}
            aria-activedescendant={activeId}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
          />
        </div>
      )}
      <ul
        className={"sel-list" + (isMono ? " is-mono" : "")}
        id={listId}
        role="listbox"
        ref={listRef}
        tabIndex={-1}
        aria-label={ariaLabel}
        aria-activedescendant={activeId}
      >
        {filtered.map((o, i) => (
          <li
            key={o.value}
            id={optionId(i)}
            role="option"
            className="sel-opt"
            aria-selected={o.value === value}
            aria-disabled={o.disabled || undefined}
            data-active={i === active ? "true" : undefined}
            title={o.label}
            ref={(el) => {
              optRefs.current[i] = el;
            }}
            onMouseMove={() => setActive(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => commit(o)}
          >
            <span className="sel-opt-label">{o.label}</span>
          </li>
        ))}
        {filtered.length === 0 && (
          <li className="sel-empty" role="presentation">
            {emptyLabel}
          </li>
        )}
      </ul>
    </div>
  );

  return (
    <span className={(wrapClassName ?? "select-wrap") + (open ? " is-open" : "")} style={wrapStyle}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className={"in sel-trigger" + (className ? " " + className : "")}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        title={currentLabel}
        disabled={disabled}
        onPointerDown={() => {
          openOnPointerDown.current = open;
        }}
        onClick={() => {
          /* light dismiss already hid the popover on pointerdown, so never
             reopen it from the click that follows */
          if (openOnPointerDown.current) close(false);
          else openList();
          openOnPointerDown.current = false;
        }}
        onKeyDown={onTriggerKeyDown}
      >
        <span className="sel-val">{currentLabel}</span>
      </button>
      {open && host ? createPortal(popup, host) : null}
    </span>
  );
}
