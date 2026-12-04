import React from "react";
import type { Locale, ProbeSample, PromptsBatteryData } from "../../../core/types.js";
import type { WebStrings } from "../../i18n/webI18n.js";
import type { PointCloudMap, ThemePreference } from "../../types.js";
import { RgbCubeCanvas } from "../RgbCubeCanvas.js";
import { SwatchBook } from "../SwatchBook.js";
import { TechnicalDrawer, type TaggedSample } from "../TechnicalDrawer.js";

export type DeepInspectionTab = "space" | "book" | "log";

interface DeepInspectionPanelProps {
  sectionRef?: React.RefObject<HTMLElement | null>;
  idPrefix: string;
  activeTab: DeepInspectionTab;
  onTabChange: (tab: DeepInspectionTab) => void;
  title?: string;
  subtitle?: string;
  referencePointsByCell: PointCloudMap;
  queryPointsByCell: PointCloudMap;
  candidatePointsByCell?: PointCloudMap;
  refLabel: string;
  queryLabel: string;
  candidateLabel?: string;
  selectedCell: string | null;
  onSelectCell: (cell: string | null) => void;
  samples?: readonly ProbeSample[];
  taggedSamples?: readonly TaggedSample[];
  prompts: PromptsBatteryData | null;
  locale: Locale;
  theme: ThemePreference;
  strings: WebStrings;
  onExportJson: () => void;
}

export const DeepInspectionPanel: React.FC<DeepInspectionPanelProps> = ({
  sectionRef,
  idPrefix,
  activeTab,
  onTabChange,
  title,
  subtitle,
  referencePointsByCell,
  queryPointsByCell,
  candidatePointsByCell,
  refLabel,
  queryLabel,
  candidateLabel,
  selectedCell,
  onSelectCell,
  samples = [],
  taggedSamples,
  prompts,
  locale,
  theme,
  strings,
  onExportJson,
}) => {
  const tabs: readonly { id: DeepInspectionTab; label: string }[] = [
    { id: "space", label: strings.results.cubeTitle },
    { id: "book", label: locale === "zh-CN" ? "原始色卡" : "Swatches" },
    { id: "log", label: locale === "zh-CN" ? "答题明细" : "Records" },
  ];

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const order = tabs.map((t) => t.id);
    const i = order.indexOf(activeTab);
    let next = -1;
    if (e.key === "ArrowRight") next = (i + 1) % order.length;
    else if (e.key === "ArrowLeft") next = (i - 1 + order.length) % order.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = order.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const id = order[next];
    onTabChange(id);
    e.currentTarget.querySelector<HTMLButtonElement>(`#${idPrefix}-tab-${id}`)?.focus();
  };

  const tabHint =
    activeTab === "space"
      ? strings.results.cubeDragHint
      : activeTab === "book"
        ? locale === "zh-CN"
          ? "按回收顺序排列，悬停看色值"
          : "Ordered by arrival; hover to inspect"
        : locale === "zh-CN"
          ? "原始回答与单次耗时明细"
          : "Raw visible responses and per-call latency";

  return (
    <section className="sec" ref={sectionRef}>
      <div className="sec-h">
        {title ? (
          <div>
            <h2>{title}</h2>
            {subtitle && <p className="sec-sub">{subtitle}</p>}
          </div>
        ) : (
          <div
            className="tabs"
            role="tablist"
            aria-label={strings.compare.deepTitle}
            onKeyDown={handleTabKeyDown}
          >
            {tabs.map((t) => (
              <button
                key={t.id}
                id={`${idPrefix}-tab-${t.id}`}
                type="button"
                role="tab"
                aria-selected={activeTab === t.id}
                aria-controls={`${idPrefix}-panel-${t.id}`}
                tabIndex={activeTab === t.id ? 0 : -1}
                onClick={() => onTabChange(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}

        {title ? (
          <div
            className="tabs"
            role="tablist"
            aria-label={title}
            onKeyDown={handleTabKeyDown}
          >
            {tabs.map((t) => (
              <button
                key={t.id}
                id={`${idPrefix}-tab-${t.id}`}
                type="button"
                role="tab"
                aria-selected={activeTab === t.id}
                aria-controls={`${idPrefix}-panel-${t.id}`}
                tabIndex={activeTab === t.id ? 0 : -1}
                onClick={() => onTabChange(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
        ) : (
          <span className="cube-hint">{tabHint}</span>
        )}
      </div>

      <div
        id={`${idPrefix}-panel-space`}
        role="tabpanel"
        aria-labelledby={`${idPrefix}-tab-space`}
        tabIndex={0}
        hidden={activeTab !== "space"}
      >
        <RgbCubeCanvas
          referencePointsByCell={referencePointsByCell}
          queryPointsByCell={queryPointsByCell}
          candidatePointsByCell={candidatePointsByCell}
          refLabel={refLabel}
          queryLabel={queryLabel}
          candidateLabel={candidateLabel}
          selectedCell={selectedCell}
          onSelectCell={onSelectCell}
          prompts={prompts}
          locale={locale}
          theme={theme}
          strings={strings}
        />
      </div>

      <div
        id={`${idPrefix}-panel-book`}
        role="tabpanel"
        aria-labelledby={`${idPrefix}-tab-book`}
        tabIndex={0}
        hidden={activeTab !== "book"}
      >
        <SwatchBook
          samples={samples}
          taggedSamples={taggedSamples}
          prompts={prompts}
          locale={locale}
        />
      </div>

      <div
        id={`${idPrefix}-panel-log`}
        role="tabpanel"
        aria-labelledby={`${idPrefix}-tab-log`}
        tabIndex={0}
        hidden={activeTab !== "log"}
      >
        <TechnicalDrawer
          samples={samples}
          taggedSamples={taggedSamples}
          prompts={prompts}
          locale={locale}
          strings={strings}
          onExportJson={onExportJson}
        />
      </div>
    </section>
  );
};
