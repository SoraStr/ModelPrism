import React, { useMemo, useState } from "react";
import type { Locale } from "../../../core/types.js";
import type { WebStrings } from "../../i18n/webI18n.js";
import { MAX_EASY_BATCH_MODELS } from "../../easy/planBuilder.js";
import type { DiscoveredModelEntry } from "../../easy/types.js";

function shortModelName(id: string): string {
  return id.includes("/") ? id.split("/").pop()! : id;
}

export interface BatchModelPickerProps {
  discovered: readonly DiscoveredModelEntry[];
  manualModels: readonly DiscoveredModelEntry[];
  selectedModels: readonly string[];
  onToggleModel: (modelId: string) => void;
  onAddManualModels: (rawText: string) => void;
  onPickTop3: () => void;
  onClearSelected: () => void;
  onClose?: () => void;
  locale: Locale;
  strings: WebStrings;
}

/**
 * Compact endpoint model picker & batch multi-selector embedded inside Single Endpoint Check.
 * Supports picking 1 model (single check) or 2–6 models (automatic batch scan on the same endpoint).
 */
export const BatchModelPicker: React.FC<BatchModelPickerProps> = ({
  discovered,
  manualModels,
  selectedModels,
  onToggleModel,
  onAddManualModels,
  onPickTop3,
  onClearSelected,
  onClose,
  locale,
  strings,
}) => {
  const isZh = locale === "zh-CN";
  const [manualInput, setManualInput] = useState("");
  const [search, setSearch] = useState("");
  const [onlySupported, setOnlySupported] = useState(false);

  const allCandidates = useMemo(() => {
    const seen = new Set<string>();
    const out: DiscoveredModelEntry[] = [];
    for (const item of [...manualModels, ...discovered]) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
    }
    return out;
  }, [manualModels, discovered]);

  const filteredCandidates = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allCandidates.filter((item) => {
      if (onlySupported && item.tier === "blind") return false;
      if (!q) return true;
      return (
        item.id.toLowerCase().includes(q) ||
        (item.claimedModelId?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [allCandidates, search, onlySupported]);

  const atLimit = selectedModels.length >= MAX_EASY_BATCH_MODELS;

  const handleManualCommit = () => {
    if (!manualInput.trim()) return;
    onAddManualModels(manualInput);
    setManualInput("");
  };

  return (
    <div className="batch-picker-tray">
      <div className="batch-picker-head">
        <span className="batch-picker-title">
          {isZh
            ? `批量选模（选 1 个单测，选 2–${MAX_EASY_BATCH_MODELS} 个批量扫）`
            : `Select models (1 = single, 2–${MAX_EASY_BATCH_MODELS} = batch)`}
        </span>
        <span className="batch-label-actions">
          <span className="batch-sel-count mono">
            {selectedModels.length}/{MAX_EASY_BATCH_MODELS}
          </span>
          {discovered.length > 0 && (
            <button type="button" className="fl-link" onClick={onPickTop3}>
              {isZh ? "推荐前 3" : "Pick top 3"}
            </button>
          )}
          {selectedModels.length > 0 && (
            <button type="button" className="fl-link" onClick={onClearSelected}>
              {isZh ? "清空" : "Clear"}
            </button>
          )}
          {onClose && (
            <button type="button" className="fl-link" onClick={onClose}>
              {isZh ? "收起" : "Hide"}
            </button>
          )}
        </span>
      </div>

      <div className="batch-manual-row">
        <input
          type="text"
          className="in mono"
          value={manualInput}
          onChange={(e) => setManualInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              handleManualCommit();
            }
          }}
          placeholder={
            isZh
              ? "输入模型 ID 添加（逗号或空格分隔）"
              : "Add model IDs separated by comma or space"
          }
          aria-label={isZh ? "手动添加模型" : "Add model IDs"}
          autoComplete="off"
          spellCheck={false}
        />
        <button
          type="button"
          className="btn"
          disabled={!manualInput.trim()}
          onClick={handleManualCommit}
        >
          {strings.easy.manualAddBtn}
        </button>
      </div>

      {allCandidates.length > 0 && (
        <div className="batch-discovery-box">
          {allCandidates.length > 4 && (
            <div className="batch-discovery-bar">
              <input
                type="search"
                className="in"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={strings.easy.searchModelsPlaceholder}
                aria-label={strings.easy.searchModelsPlaceholder}
              />
              <label className="easy-check-inline">
                <input
                  type="checkbox"
                  checked={onlySupported}
                  onChange={(e) => setOnlySupported(e.target.checked)}
                />
                <span>{isZh ? "仅库内" : "In library"}</span>
              </label>
            </div>
          )}

          <div className="batch-model-list" role="listbox" aria-multiselectable="true">
            {filteredCandidates.map((item) => {
              const checked = selectedModels.includes(item.id);
              const disabled = !checked && atLimit;
              const capLabel =
                item.tier === "library_stealth"
                  ? isZh
                    ? "常规+伪装"
                    : "Std + Stealth"
                  : item.tier === "library_standard"
                    ? isZh
                      ? "常规"
                      : "Standard"
                    : isZh
                      ? "库外盲测"
                      : "Blind";
              return (
                <label
                  key={item.id}
                  className={`batch-model-row${checked ? " is-selected" : ""}${
                    disabled ? " is-disabled" : ""
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={disabled}
                    onChange={() => onToggleModel(item.id)}
                  />
                  <span className="batch-model-main">
                    <code className="batch-model-id">{item.id}</code>
                    {item.claimedModelId &&
                      shortModelName(item.claimedModelId).toLowerCase() !==
                        shortModelName(item.id).toLowerCase() && (
                        <span className="batch-model-bound">→ {item.claimedModelId}</span>
                      )}
                  </span>
                  <span className={`easy-tier-badge is-${item.tier}`}>
                    <i aria-hidden="true" />
                    {capLabel}
                  </span>
                </label>
              );
            })}
            {filteredCandidates.length === 0 && (
              <p className="batch-empty-hint">{strings.common.selectNoMatch}</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
