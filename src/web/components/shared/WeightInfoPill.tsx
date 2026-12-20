import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import type { CandidateMatch, Locale, VerificationReport } from "../../../core/types.js";
import { IconInfo } from "./BrandIcons.js";

export type DescribedWeightCandidate = Pick<
  CandidateMatch,
  "modelId" | "displayName" | "displayNameZh" | "sourceLabel" | "description"
>;

export function resolveCandidateDescription(
  candidate: Pick<CandidateMatch, "description"> | null | undefined,
  locale: Locale
): string {
  if (!candidate?.description) return "";
  return (
    candidate.description[locale]?.trim() ||
    candidate.description["zh-CN"]?.trim() ||
    candidate.description["en-US"]?.trim() ||
    ""
  );
}

/**
 * Resolve the primary detected weight that carries a curated description
 * (such as `anthropic/claude-unknown-1`).
 */
export function resolveDescribedWeight(
  report: VerificationReport | null | undefined,
  locale: Locale = "zh-CN"
): DescribedWeightCandidate | null {
  if (!report) return null;
  if (
    report.verdict === "match" &&
    resolveCandidateDescription(report.claimedModelResolved, locale)
  ) {
    return report.claimedModelResolved ?? null;
  }
  if (resolveCandidateDescription(report.topCandidate, locale)) {
    return report.topCandidate ?? null;
  }
  return null;
}

function supportsPopoverApi(): boolean {
  return typeof HTMLElement !== "undefined" && Object.hasOwn(HTMLElement.prototype, "popover");
}

function supportsHintPopover(): boolean {
  if (typeof document === "undefined" || !supportsPopoverApi()) return false;
  const probe = document.createElement("div") as HTMLElement & { popover?: string };
  probe.popover = "hint";
  return probe.popover === "hint";
}

function supportsAnchorPositionArea(): boolean {
  return (
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("position-area: block-end")
  );
}

export interface WeightInfoPillProps {
  candidate: DescribedWeightCandidate;
  locale: Locale;
  /** Optional custom pill label override (defaults to "关于该权重的说明" / "About this weight"). */
  label?: string;
}

export const WeightInfoPill: React.FC<WeightInfoPillProps> = ({
  candidate,
  locale,
  label,
}) => {
  const description = resolveCandidateDescription(candidate, locale);
  const rawId = useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  const popId = `wi-pop-${safeId}`;
  const anchorName = `--wi-${safeId}`;

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const [open, setOpen] = useState(false);
  const [fallbackPos, setFallbackPos] = useState<{ top: number; left: number } | null>(null);

  const clearTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const positionFallbackIfNeeded = useCallback(() => {
    if (typeof window === "undefined" || supportsAnchorPositionArea()) {
      setFallbackPos(null);
      return;
    }
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const popWidth = Math.min(460, Math.max(260, window.innerWidth - 24));
    const estimatedHeight = Math.min(380, Math.round(window.innerHeight * 0.56));
    const gap = 8;
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const placeAbove = spaceBelow < Math.min(estimatedHeight, 220) && rect.top > spaceBelow;
    const top = placeAbove
      ? Math.max(12, rect.top - estimatedHeight - gap)
      : Math.min(window.innerHeight - 80, rect.bottom + gap);
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - popWidth - 12));
    const el = popRef.current;
    if (el) {
      el.style.position = "fixed";
      el.style.inset = "auto";
      el.style.margin = "0";
      el.style.top = `${top}px`;
      el.style.left = `${left}px`;
    }
    setFallbackPos({ top, left });
  }, []);

  const showCard = useCallback(() => {
    clearTimers();
    positionFallbackIfNeeded();
    const el = popRef.current as (HTMLDivElement & { showPopover?: () => void }) | null;
    if (el && supportsPopoverApi() && typeof el.showPopover === "function") {
      try {
        if (!el.matches(":popover-open")) {
          el.showPopover();
        }
      } catch {
        setOpen(true);
      }
    } else {
      setOpen(true);
    }
  }, [clearTimers, positionFallbackIfNeeded]);

  const hideCard = useCallback(() => {
    clearTimers();
    const el = popRef.current as (HTMLDivElement & { hidePopover?: () => void }) | null;
    if (el && supportsPopoverApi() && typeof el.hidePopover === "function") {
      try {
        if (el.matches(":popover-open")) {
          el.hidePopover();
        }
      } catch {
        setOpen(false);
      }
    } else {
      setOpen(false);
    }
  }, [clearTimers]);

  const scheduleOpen = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (open) return;
    if (openTimerRef.current !== null) window.clearTimeout(openTimerRef.current);
    openTimerRef.current = window.setTimeout(() => {
      openTimerRef.current = null;
      showCard();
    }, 90);
  }, [open, showCard]);

  const scheduleClose = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      hideCard();
    }, 180);
  }, [hideCard]);

  // Sync `aria-expanded` from native popover `toggle` event and downgrade `hint` -> `auto`
  // in `beforetoggle` on browsers where `popover="hint"` falls back to `manual` (e.g. Safari).
  useEffect(() => {
    const el = popRef.current as (HTMLDivElement & { popover?: string }) | null;
    if (!el || !supportsPopoverApi()) return;

    const hintSupported = supportsHintPopover();
    const onBeforeToggle = (ev: Event) => {
      const te = ev as Event & { newState?: string };
      if (!hintSupported && te.newState === "open" && el.getAttribute("popover") === "hint") {
        el.popover = "auto";
      }
      if (te.newState === "open") {
        positionFallbackIfNeeded();
      }
    };
    const onToggle = (ev: Event) => {
      const te = ev as Event & { newState?: string };
      setOpen(te.newState === "open");
    };

    el.addEventListener("beforetoggle", onBeforeToggle);
    el.addEventListener("toggle", onToggle);
    return () => {
      el.removeEventListener("beforetoggle", onBeforeToggle);
      el.removeEventListener("toggle", onToggle);
    };
  }, [positionFallbackIfNeeded]);

  // WCAG 1.4.13 Escape dismiss + fallback outside click for environments without native Popover API.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        hideCard();
      }
    };
    const onDocPointerDown = (ev: PointerEvent) => {
      if (supportsPopoverApi()) return;
      const target = ev.target as Node | null;
      if (
        target &&
        !triggerRef.current?.contains(target) &&
        !popRef.current?.contains(target)
      ) {
        hideCard();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onDocPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onDocPointerDown);
    };
  }, [open, hideCard]);

  useEffect(() => () => clearTimers(), [clearTimers]);

  if (!description) return null;

  const isZh = locale === "zh-CN";
  const pillLabel = label ?? (isZh ? "关于该权重的说明" : "About this weight");
  const titleText = candidate.displayNameZh
    ? isZh
      ? candidate.displayNameZh
      : candidate.displayName
    : candidate.displayName || candidate.modelId;
  const sourceBadge =
    candidate.sourceLabel?.[locale] ?? candidate.sourceLabel?.["en-US"] ?? null;
  const paragraphs = description
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const triggerNativeAttrs: Record<string, string> = {
    interestfor: popId,
  };
  const panelNativeAttrs: Record<string, string> = {
    popover: "hint",
  };

  const triggerStyle = {
    anchorName,
  } as React.CSSProperties;

  const panelStyle = {
    positionAnchor: anchorName,
    ...(fallbackPos
      ? {
          position: "fixed",
          inset: "auto",
          margin: 0,
          top: `${fallbackPos.top}px`,
          left: `${fallbackPos.left}px`,
        }
      : {}),
  } as React.CSSProperties;

  return (
    <span className="weight-info-wrap">
      <button
        ref={triggerRef}
        type="button"
        className="weight-info-pill"
        aria-expanded={open}
        aria-controls={popId}
        popoverTarget={popId}
        popoverTargetAction="show"
        style={triggerStyle}
        {...triggerNativeAttrs}
        onMouseEnter={scheduleOpen}
        onMouseLeave={scheduleClose}
        onFocus={showCard}
        onBlur={(ev) => {
          const next = ev.relatedTarget as Node | null;
          if (!next || !popRef.current?.contains(next)) {
            scheduleClose();
          }
        }}
        onClick={(ev) => {
          ev.stopPropagation();
          const isCoarse = Boolean(window.matchMedia?.("(pointer: coarse)").matches);
          if (isCoarse && open) {
            hideCard();
          } else {
            showCard();
          }
        }}
      >
        <IconInfo size={13} />
        <span>{pillLabel}</span>
      </button>

      <div
        ref={popRef}
        id={popId}
        role="tooltip"
        className={`weight-info-pop${open ? " is-open" : ""}${
          fallbackPos ? " is-fallback-pos" : ""
        }`}
        style={panelStyle}
        {...panelNativeAttrs}
        onMouseEnter={clearTimers}
        onMouseLeave={scheduleClose}
      >
        <div className="weight-info-pop-head">
          <strong className="weight-info-pop-title">{titleText}</strong>
          {sourceBadge && <span className="weight-info-pop-badge">{sourceBadge}</span>}
        </div>
        <code className="weight-info-pop-id">{candidate.modelId}</code>
        <div className="weight-info-pop-body">
          {paragraphs.map((para, idx) => {
            const isNote = /^(?:注[:：]|Note:)/i.test(para);
            return (
              <p key={idx} className={isNote ? "is-note" : undefined}>
                {para}
              </p>
            );
          })}
        </div>
      </div>
    </span>
  );
};
