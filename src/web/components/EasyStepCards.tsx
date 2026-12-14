import React, { useMemo, useRef, useState } from "react";
import type { CustomHeaderRow } from "../../core/customHeaders.js";
import { SELECTABLE_PROTOCOLS, formatProtocolLabel } from "../../core/i18n.js";
import type { ApiProtocol, CompareMode, Locale, TransportMode } from "../../core/types.js";
import type { WebStrings } from "../i18n/webI18n.js";
import { Select } from "./Select.js";
import {
  ApiKeyInput,
  CompareModeSwitch,
  CustomHeadersEditor,
  EndpointHttpHint,
  matchProviderPresetByUrl,
  OFFICIAL_PROVIDER_KEYS,
  PROVIDER_PRESETS,
  ProviderPresetChips,
  TransportSwitch,
} from "./shared/FormControls.js";
import type { DemoScenarioSummary } from "../types.js";
import { COMMON_FALLBACK_MODELS, MAX_EASY_BATCH_MODELS } from "../easy/planBuilder.js";
import type {
  DiscoveredModelEntry,
  EasyAuditPlan,
  EasyCompareEndpointInput,
  EasyComparePlan,
  EasyCompareSuspicion,
  EasyScenario,
  EasySingleSuspicion,
} from "../easy/types.js";

const SINGLE_SUSPICION_ORDER: readonly EasySingleSuspicion[] = [
  "cheap_swap",
  "mixed_routing",
  "prompt_injection",
  "cache_replay",
  "billing_overhead",
  "unsure",
];

const COMPARE_SUSPICION_ORDER: readonly EasyCompareSuspicion[] = [
  "different_weights",
  "silent_drift",
  "stealth_evasion",
];

function shortModelName(id: string): string {
  return id.includes("/") ? id.split("/").pop()! : id;
}

interface Step1Props {
  scenario: EasyScenario;
  demos: readonly DemoScenarioSummary[];
  locale: Locale;
  strings: WebStrings;
  onSelectScenario: (next: EasyScenario) => void;
  onReplayDemo: (scenarioId: string) => void;
  onNext: () => void;
}

export const EasyStep1Card: React.FC<Step1Props> = ({
  scenario,
  demos,
  locale,
  strings,
  onSelectScenario,
  onReplayDemo,
  onNext,
}) => {
  const [showDemos, setShowDemos] = useState(false);
  const scenarioList: readonly EasyScenario[] = [
    "third_party_relay",
    "official_cloud",
    "compare_two",
  ];

  return (
    <section className="easy-panel">
      <div className="easy-head">
        <h2>{strings.easy.step1Title}</h2>
        <p>{strings.easy.step1Subtitle}</p>
      </div>

      <div className="easy-grid cols-3" role="radiogroup" aria-label={strings.easy.step1Title}>
        {scenarioList.map((id, index) => {
          const item = strings.easy.scenarios[id];
          const selected = scenario === id;
          return (
            <button
              key={id}
              type="button"
              className={`easy-card ${selected ? "is-selected" : ""}`}
              aria-pressed={selected}
              onClick={() => onSelectScenario(id)}
            >
              <div className="easy-card-top">
                <span className="easy-card-idx">0{index + 1}</span>
                <span className="easy-radio" aria-hidden="true" />
              </div>
              <b>{item.title}</b>
              <p>{item.desc}</p>
            </button>
          );
        })}
      </div>

      <div className="easy-actions">
        <div className="easy-demo-area">
          {demos.length > 0 && (
            <button
              type="button"
              className="easy-link-btn"
              onClick={() => setShowDemos((v) => !v)}
              aria-expanded={showDemos}
            >
              {strings.easy.demoEntryLabel}
            </button>
          )}
          {showDemos && (
            <div className="easy-demo-tray">
              {strings.easy.demoEntryHint && (
                <p className="easy-hint">{strings.easy.demoEntryHint}</p>
              )}
              <div className="easy-pill-row">
                {demos.map((d) => {
                  const label =
                    d.id === "match"
                      ? strings.check.demoPills.match
                      : d.id === "swap"
                        ? strings.check.demoPills.swap
                        : d.id === "downgrade"
                          ? strings.check.demoPills.downgrade
                          : strings.check.demoPills.drift;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      className="btn sm chip-btn"
                      title={d.description[locale]}
                      onClick={() => onReplayDemo(d.id)}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <button type="button" className="btn primary lg" onClick={onNext}>
          {strings.easy.navNext}
        </button>
      </div>
    </section>
  );
};

interface Step2Props {
  scenario: EasyScenario;
  singleSuspicions: readonly EasySingleSuspicion[];
  compareSuspicions: readonly EasyCompareSuspicion[];
  strings: WebStrings;
  onToggleSingle: (id: EasySingleSuspicion) => void;
  onToggleCompare: (id: EasyCompareSuspicion) => void;
  onBack: () => void;
  onNext: () => void;
}

export const EasyStep2Card: React.FC<Step2Props> = ({
  scenario,
  singleSuspicions,
  compareSuspicions,
  strings,
  onToggleSingle,
  onToggleCompare,
  onBack,
  onNext,
}) => {
  const isCompare = scenario === "compare_two";
  const count = isCompare ? compareSuspicions.length : singleSuspicions.length;

  return (
    <section className="easy-panel">
      <div className="easy-head">
        <h2>{strings.easy.step2Title}</h2>
        <p>{isCompare ? strings.easy.step2CompareSubtitle : strings.easy.step2Subtitle}</p>
      </div>

      {isCompare ? (
        <div className="easy-grid cols-3" role="group" aria-label={strings.easy.step2Title}>
          {COMPARE_SUSPICION_ORDER.map((id) => {
            const meta = strings.easy.compareSuspicions[id];
            const checked = compareSuspicions.includes(id);
            return (
              <button
                key={id}
                type="button"
                className={`easy-card ${checked ? "is-selected" : ""}`}
                aria-pressed={checked}
                onClick={() => onToggleCompare(id)}
              >
                <div className="easy-card-top">
                  <span className="easy-checkbox" aria-hidden="true">
                    {checked ? "✓" : ""}
                  </span>
                </div>
                <b>{meta.title}</b>
                <p>{meta.desc}</p>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="easy-grid cols-2" role="group" aria-label={strings.easy.step2Title}>
          {SINGLE_SUSPICION_ORDER.map((id) => {
            const meta = strings.easy.singleSuspicions[id];
            const checked = singleSuspicions.includes(id);
            const noteText =
              id === "cheap_swap" ? strings.easy.singleSuspicions.cheap_swap.note : null;
            return (
              <button
                key={id}
                type="button"
                className={`easy-card ${checked ? "is-selected" : ""}`}
                aria-pressed={checked}
                onClick={() => onToggleSingle(id)}
              >
                <div className="easy-card-top">
                  <span className="easy-checkbox" aria-hidden="true">
                    {checked ? "✓" : ""}
                  </span>
                </div>
                <b>{meta.title}</b>
                <p>{meta.desc}</p>
                {noteText && <div className="easy-caveat">{noteText}</div>}
              </button>
            );
          })}
        </div>
      )}

      {count === 0 && <p className="easy-warn-text">{strings.easy.step2MinOneHint}</p>}

      <div className="easy-actions">
        <button type="button" className="btn" onClick={onBack}>
          {strings.easy.navBack}
        </button>
        <button type="button" className="btn primary" disabled={count === 0} onClick={onNext}>
          {strings.easy.navNext}
        </button>
      </div>
    </section>
  );
};

interface Step3SingleProps {
  scenario: EasyScenario;
  locale: Locale;
  transport: TransportMode;
  onTransportChange: (next: TransportMode) => void;
  baseUrl: string;
  onBaseUrlChange: (next: string) => void;
  apiKey: string;
  onApiKeyChange: (next: string) => void;
  protocol: ApiProtocol;
  onProtocolChange: (next: ApiProtocol) => void;
  customHeaders: readonly CustomHeaderRow[];
  onCustomHeadersChange: (next: CustomHeaderRow[]) => void;
  discovered: readonly DiscoveredModelEntry[];
  manualModels: readonly DiscoveredModelEntry[];
  selectedModels: readonly string[];
  onToggleModel: (modelId: string) => void;
  onAddManualModels: (rawText: string) => void;
  onPickTop3: () => void;
  fetchingModels: boolean;
  fetchAttempted: boolean;
  fetchError: string | null;
  onFetchModels: () => void;
  upgradeToDeep: boolean;
  onUpgradeToDeepChange: (next: boolean) => void;
  auditPlan: EasyAuditPlan;
  strings: WebStrings;
  onBack: () => void;
  onStart: () => void;
}

export const EasyStep3SingleCard: React.FC<Step3SingleProps> = ({
  scenario,
  locale,
  transport,
  onTransportChange,
  baseUrl,
  onBaseUrlChange,
  apiKey,
  onApiKeyChange,
  protocol,
  onProtocolChange,
  customHeaders,
  onCustomHeadersChange,
  discovered,
  manualModels,
  selectedModels,
  onToggleModel,
  onAddManualModels,
  onPickTop3,
  fetchingModels,
  fetchAttempted,
  fetchError,
  onFetchModels,
  upgradeToDeep,
  onUpgradeToDeepChange,
  auditPlan,
  strings,
  onBack,
  onStart,
}) => {
  const [showKey, setShowKey] = useState(false);
  const [onlyLibrary, setOnlyLibrary] = useState(true);
  const [search, setSearch] = useState("");
  const [manualInput, setManualInput] = useState("");

  const combinedEntries = useMemo(() => {
    const byId = new Map<string, DiscoveredModelEntry>();
    for (const item of discovered) byId.set(item.id, item);
    for (const item of manualModels) {
      if (!byId.has(item.id)) byId.set(item.id, item);
    }
    return Array.from(byId.values());
  }, [discovered, manualModels]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return combinedEntries.filter((entry) => {
      if (onlyLibrary && entry.tier === "blind" && !selectedModels.includes(entry.id)) {
        return false;
      }
      if (!q) return true;
      return (
        entry.id.toLowerCase().includes(q) ||
        (entry.claimedModelId ?? "").toLowerCase().includes(q)
      );
    });
  }, [combinedEntries, onlyLibrary, search, selectedModels]);

  const selectedSet = useMemo(() => new Set(selectedModels), [selectedModels]);
  const atBatchLimit = selectedModels.length >= MAX_EASY_BATCH_MODELS;
  const canSubmit = Boolean(baseUrl.trim()) && auditPlan.models.length > 0;

  return (
    <section className="easy-panel">
      <div className="easy-head">
        <h2>{strings.easy.step3Title}</h2>
        <p>{strings.easy.step3Subtitle}</p>
      </div>

      <div className="easy-form-row">
        <div>
          <span className="easy-label">{strings.check.transportLabel}</span>
          <TransportSwitch
            value={transport}
            onChange={onTransportChange}
            strings={strings}
          />
        </div>

        {scenario === "official_cloud" && (
          <div>
            <span className="easy-label">
              {strings.check.quickPreset}
            </span>
            <ProviderPresetChips
              keys={OFFICIAL_PROVIDER_KEYS}
              selected={matchProviderPresetByUrl(baseUrl)}
              ariaLabel={strings.check.quickPreset}
              onSelect={(k) => {
                const p = PROVIDER_PRESETS[k];
                onBaseUrlChange(p.baseUrl);
                onProtocolChange(p.protocol);
              }}
              strings={strings}
            />
          </div>
        )}
      </div>

      <div className="easy-creds-grid">
        <div>
          <label className="easy-label" htmlFor="easy-base-url">
            {strings.check.baseUrlLabel}
          </label>
          <input
            id="easy-base-url"
            type="url"
            className="in mono"
            value={baseUrl}
            onChange={(e) => onBaseUrlChange(e.target.value)}
            placeholder={strings.check.baseUrlPlaceholder}
          />
        </div>

        <div>
          <label className="easy-label" htmlFor="easy-api-key">
            {strings.check.apiKeyLabel}
            {strings.check.apiKeyHint && (
              <span className="easy-inline-hint">{strings.check.apiKeyHint}</span>
            )}
          </label>
          <ApiKeyInput
            id="easy-api-key"
            value={apiKey}
            onChange={onApiKeyChange}
            showKey={showKey}
            onToggleShowKey={() => setShowKey((v) => !v)}
            strings={strings}
          />
        </div>

        <div className="easy-fetch-col">
          <button
            type="button"
            className="btn"
            disabled={fetchingModels || !baseUrl.trim()}
            onClick={onFetchModels}
          >
            {fetchingModels ? strings.easy.fetchingModels : strings.easy.fetchModelsBtn}
          </button>
        </div>
      </div>
      <EndpointHttpHint
        baseUrl={baseUrl}
        transport={transport}
        onSwitchTransport={onTransportChange}
        strings={strings}
      />

      {fetchError && (
        <div className="notice-bar is-warn" role="status" style={{ marginTop: 14 }}>
          <span>
            <b>{strings.easy.fetchFailedTitle}</b>
            <div className="easy-fetch-err">{fetchError}</div>
          </span>
        </div>
      )}

      {combinedEntries.length > 0 && (
        <div className="easy-discovery-box">
          <div className="easy-discovery-bar">
            <input
              type="search"
              className="in mono"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={strings.easy.searchModelsPlaceholder}
              aria-label={strings.easy.searchModelsPlaceholder}
            />
            <label className="easy-check-inline">
              <input
                type="checkbox"
                checked={onlyLibrary}
                onChange={(e) => setOnlyLibrary(e.target.checked)}
              />
              <span>{strings.easy.onlyLibraryToggle}</span>
            </label>
            {discovered.some((e) => e.tier !== "blind") && (
              <button type="button" className="btn sm" onClick={onPickTop3}>
                {strings.easy.pickTop3Btn}
              </button>
            )}
            <span className="easy-count-pill">
              {strings.easy.selectedModelsCount(selectedModels.length, MAX_EASY_BATCH_MODELS)}
            </span>
          </div>

          <div className="easy-model-list" role="group" aria-label={strings.easy.modelsSectionTitle}>
            {filteredEntries.map((entry) => {
              const checked = selectedSet.has(entry.id);
              const disabled = !checked && atBatchLimit;
              const tierLabel =
                entry.tier === "library_stealth"
                  ? strings.easy.tierLibraryStealth
                  : entry.tier === "library_standard"
                    ? strings.easy.tierLibraryStandard
                    : strings.easy.tierBlind;
              return (
                <label
                  key={entry.id}
                  className={`easy-model-row ${checked ? "is-selected" : ""} ${disabled ? "is-disabled" : ""}`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={disabled}
                    onChange={() => onToggleModel(entry.id)}
                  />
                  <span className="mono easy-model-id">{entry.id}</span>
                  {entry.claimedModelId && entry.claimedModelId !== entry.id && (
                    <span className="easy-model-bound mono">
                      → {shortModelName(entry.claimedModelId)}
                    </span>
                  )}
                  <span className={`easy-tier-badge is-${entry.tier}`}>
                    <i aria-hidden="true" />
                    {tierLabel}
                  </span>
                </label>
              );
            })}
            {filteredEntries.length === 0 && (
              <div className="empty">
                <p>{strings.library.emptyState}</p>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="easy-manual-box">
        <label className="easy-label" htmlFor="easy-manual-models">
          {strings.easy.manualAddLabel}
        </label>
        <div className="easy-manual-row">
          <input
            id="easy-manual-models"
            type="text"
            className="in mono"
            value={manualInput}
            onChange={(e) => setManualInput(e.target.value)}
            placeholder={strings.easy.manualAddPlaceholder}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (manualInput.trim()) {
                  onAddManualModels(manualInput);
                  setManualInput("");
                }
              }
            }}
          />
          <button
            type="button"
            className="btn"
            disabled={!manualInput.trim() || atBatchLimit}
            onClick={() => {
              onAddManualModels(manualInput);
              setManualInput("");
            }}
          >
            {strings.easy.manualAddBtn}
          </button>
        </div>

        {(fetchAttempted || combinedEntries.length === 0) && (
          <div className="easy-fallback-pills">
            <span className="easy-inline-hint">{strings.easy.fallbackPillsLabel}</span>
            <div className="easy-pill-row">
              {COMMON_FALLBACK_MODELS.map((m) => {
                const active = selectedSet.has(m);
                return (
                  <button
                    key={m}
                    type="button"
                    className="btn sm chip-btn"
                    aria-pressed={active}
                    disabled={!active && atBatchLimit}
                    onClick={() => {
                      if (active) {
                        onToggleModel(m);
                      } else {
                        onAddManualModels(m);
                      }
                    }}
                  >
                    {active ? `✓ ${m}` : `+ ${m}`}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {atBatchLimit && (
        <p className="easy-hint" style={{ marginTop: 12 }}>
          {strings.easy.maxModelsWarning(MAX_EASY_BATCH_MODELS)}
        </p>
      )}

      {selectedModels.length === 1 && (
        <label className="easy-check-inline easy-deep-toggle">
          <input
            type="checkbox"
            checked={upgradeToDeep}
            onChange={(e) => onUpgradeToDeepChange(e.target.checked)}
          />
          <span>
            <b>{strings.easy.upgradeDeepToggle}</b>
            <small>{strings.easy.upgradeDeepHint}</small>
          </span>
        </label>
      )}

      <div className="easy-budget">
        {auditPlan.models.length === 0 ? (
          <span>{strings.easy.budgetSelectPrompt}</span>
        ) : (
          <>
            <b>{strings.easy.budgetSummary(auditPlan.models.length, auditPlan.totalEstimatedCalls)}</b>
            <div className="easy-budget-tags">
              {auditPlan.models.map((mp) => (
                <span key={mp.requestModelId} className="easy-budget-tag">
                  <span className="mono">{mp.requestModelId}</span>
                  <span>
                    {strings.easy.presetLabels[mp.primaryPreset]}
                    {mp.includeStealth ? ` + ${strings.easy.presetLabels.stealth}` : ""}
                    {` (${mp.estimatedCalls})`}
                  </span>
                </span>
              ))}
            </div>
            {auditPlan.anyStealthSkipped && (
              <p className="easy-hint" style={{ marginTop: 8 }}>
                {strings.easy.stealthSkippedBadge}
              </p>
            )}
          </>
        )}
      </div>

      <details className="adv easy-adv">
        <summary>{strings.check.moreOptions}</summary>
        <div className="easy-adv-grid">
          <div>
            <label className="easy-label" htmlFor="easy-proto">
              {strings.check.protocolLabel}
            </label>
            <Select
              id="easy-proto"
              value={protocol}
              ariaLabel={strings.check.protocolLabel}
              onChange={(v) => onProtocolChange(v as ApiProtocol)}
              options={SELECTABLE_PROTOCOLS.map((p) => ({
                value: p,
                label: formatProtocolLabel(p, locale),
              }))}
              searchLabel={strings.common.selectSearchPlaceholder}
              emptyLabel={strings.common.selectNoMatch}
            />
          </div>
          <CustomHeadersEditor
            rows={customHeaders}
            onChange={onCustomHeadersChange}
            strings={strings}
            idPrefix="easy-hdr"
          />
        </div>
      </details>

      <div className="easy-actions">
        <button type="button" className="btn" onClick={onBack}>
          {strings.easy.navBack}
        </button>
        <button type="button" className="btn primary" disabled={!canSubmit} onClick={onStart}>
          {strings.easy.startCheckBtn}
        </button>
      </div>
    </section>
  );
};

interface Step3CompareProps {
  transport: TransportMode;
  onTransportChange: (next: TransportMode) => void;
  compareMode: CompareMode;
  onCompareModeChange: (next: CompareMode) => void;
  endpointA: EasyCompareEndpointInput;
  endpointB: EasyCompareEndpointInput;
  onChangeEndpointA: (next: EasyCompareEndpointInput) => void;
  onChangeEndpointB: (next: EasyCompareEndpointInput) => void;
  customHeadersA: readonly CustomHeaderRow[];
  customHeadersB: readonly CustomHeaderRow[];
  onChangeCustomHeadersA: (next: CustomHeaderRow[]) => void;
  onChangeCustomHeadersB: (next: CustomHeaderRow[]) => void;
  discoveredA: readonly DiscoveredModelEntry[];
  discoveredB: readonly DiscoveredModelEntry[];
  fetchingA: boolean;
  fetchingB: boolean;
  errorA: string | null;
  errorB: string | null;
  onFetchA: () => void;
  onFetchB: () => void;
  comparePlan: EasyComparePlan;
  strings: WebStrings;
  onBack: () => void;
  onStart: () => void;
}

export const EasyStep3CompareCard: React.FC<Step3CompareProps> = ({
  transport,
  onTransportChange,
  compareMode,
  onCompareModeChange,
  endpointA,
  endpointB,
  onChangeEndpointA,
  onChangeEndpointB,
  customHeadersA,
  customHeadersB,
  onChangeCustomHeadersA,
  onChangeCustomHeadersB,
  discoveredA,
  discoveredB,
  fetchingA,
  fetchingB,
  errorA,
  errorB,
  onFetchA,
  onFetchB,
  comparePlan,
  strings,
  onBack,
  onStart,
}) => {
  const [showKeyA, setShowKeyA] = useState(false);
  const [showKeyB, setShowKeyB] = useState(false);
  // "Fetch" stays enabled on an empty URL and says what is missing instead of greying
  // out, so the A and B buttons always look the same and never fail silently.
  const [needUrlA, setNeedUrlA] = useState(false);
  const [needUrlB, setNeedUrlB] = useState(false);
  const urlRefA = useRef<HTMLInputElement>(null);
  const urlRefB = useRef<HTMLInputElement>(null);
  const effectiveModelB = endpointB.model.trim() || endpointA.model.trim();
  const canStart = Boolean(
    endpointA.baseUrl.trim() && endpointB.baseUrl.trim() && endpointA.model.trim() && effectiveModelB
  );
  const startBlockedHint = strings.easy.compareStartBlocked(
    !endpointA.baseUrl.trim(),
    !endpointA.model.trim(),
    !endpointB.baseUrl.trim()
  );

  const renderEndpointBox = (params: {
    idPrefix: "a" | "b";
    title: string;
    ep: EasyCompareEndpointInput;
    onChange: (next: EasyCompareEndpointInput) => void;
    customHeaders: readonly CustomHeaderRow[];
    onChangeCustomHeaders: (next: CustomHeaderRow[]) => void;
    showKey: boolean;
    onToggleShowKey: () => void;
    discovered: readonly DiscoveredModelEntry[];
    fetching: boolean;
    error: string | null;
    onFetch: () => void;
    needUrl: boolean;
    onNeedUrl: (next: boolean) => void;
    urlRef: React.RefObject<HTMLInputElement | null>;
    placeholderModel?: string;
  }) => (
    <div className="easy-compare-box">
      <h3>{params.title}</h3>
      <label className="easy-label" htmlFor={`easy-cmp-url-${params.idPrefix}`}>
        {strings.check.baseUrlLabel}
        {/* a filled value and a placeholder looked alike; this says which one it is */}
        {!params.ep.baseUrl.trim() && (
          <span className="easy-req-tag">{strings.easy.emptyFieldTag}</span>
        )}
      </label>
      <input
        ref={params.urlRef}
        id={`easy-cmp-url-${params.idPrefix}`}
        type="url"
        className="in mono"
        value={params.ep.baseUrl}
        aria-invalid={params.needUrl && !params.ep.baseUrl.trim() ? true : undefined}
        onChange={(e) => {
          const v = e.target.value;
          if (v.trim()) params.onNeedUrl(false);
          params.onChange({ ...params.ep, baseUrl: v });
        }}
        placeholder={strings.check.baseUrlPlaceholder}
      />
      {params.needUrl && !params.ep.baseUrl.trim() && (
        <p className="field-err">{strings.easy.compareNeedUrl}</p>
      )}
      <EndpointHttpHint
        baseUrl={params.ep.baseUrl}
        transport={transport}
        onSwitchTransport={onTransportChange}
        strings={strings}
      />

      <label className="easy-label" htmlFor={`easy-cmp-key-${params.idPrefix}`}>
        {strings.check.apiKeyLabel}
      </label>
      <ApiKeyInput
        id={`easy-cmp-key-${params.idPrefix}`}
        value={params.ep.apiKey}
        onChange={(v) => params.onChange({ ...params.ep, apiKey: v })}
        showKey={params.showKey}
        onToggleShowKey={params.onToggleShowKey}
        strings={strings}
      />

      <div className="easy-cmp-model-row">
        <div>
          <label className="easy-label" htmlFor={`easy-cmp-model-${params.idPrefix}`}>
            {strings.check.modelLabel}
          </label>
          <input
            id={`easy-cmp-model-${params.idPrefix}`}
            type="text"
            className="in mono"
            value={params.ep.model}
            onChange={(e) => params.onChange({ ...params.ep, model: e.target.value })}
            placeholder={params.placeholderModel || strings.check.modelPlaceholder}
          />
        </div>
        <button
          type="button"
          className="btn sm"
          disabled={params.fetching}
          onClick={() => {
            if (!params.ep.baseUrl.trim()) {
              params.onNeedUrl(true);
              params.urlRef.current?.focus();
              return;
            }
            params.onFetch();
          }}
        >
          {params.fetching ? strings.easy.fetchingModels : strings.easy.fetchModelsBtn}
        </button>
      </div>

      {params.discovered.length > 0 && (
        <Select
          value=""
          className="mono"
          ariaLabel={strings.easy.compareFetchDropdown}
          onChange={(v) => {
            if (v) params.onChange({ ...params.ep, model: v });
          }}
          options={[
            { value: "", label: strings.easy.compareFetchDropdown },
            ...params.discovered.map((m) => ({ value: m.id, label: m.id })),
          ]}
          searchLabel={strings.common.selectSearchPlaceholder}
          emptyLabel={strings.common.selectNoMatch}
        />
      )}
      {params.error && <p className="field-err">{params.error}</p>}

      <details className="adv easy-adv" style={{ marginTop: 12 }}>
        <summary>{strings.check.customHeadersLabel}</summary>
        <CustomHeadersEditor
          rows={params.customHeaders}
          onChange={params.onChangeCustomHeaders}
          strings={strings}
          idPrefix={`easy-cmp-hdr-${params.idPrefix}`}
          hideLabel
        />
      </details>
    </div>
  );

  return (
    <section className="easy-panel">
      <div className="easy-head">
        <h2>{strings.easy.step3Title}</h2>
        <p>{strings.easy.step3CompareSubtitle}</p>
      </div>

      <div className="easy-form-row">
        <div>
          <span className="easy-label">{strings.check.transportLabel}</span>
          <TransportSwitch
            value={transport}
            onChange={onTransportChange}
            strings={strings}
          />
        </div>
        <div>
          <span className="easy-label">{strings.compare.compareModeLabel}</span>
          <CompareModeSwitch
            value={compareMode}
            onChange={onCompareModeChange}
            strings={strings}
          />
        </div>
      </div>

      <div className="easy-grid cols-2">
        {renderEndpointBox({
          idPrefix: "a",
          title: strings.easy.compareSideATitle,
          ep: endpointA,
          onChange: onChangeEndpointA,
          customHeaders: customHeadersA,
          onChangeCustomHeaders: onChangeCustomHeadersA,
          showKey: showKeyA,
          onToggleShowKey: () => setShowKeyA((v) => !v),
          discovered: discoveredA,
          fetching: fetchingA,
          error: errorA,
          onFetch: onFetchA,
          needUrl: needUrlA,
          onNeedUrl: setNeedUrlA,
          urlRef: urlRefA,
        })}
        {renderEndpointBox({
          idPrefix: "b",
          title: strings.easy.compareSideBTitle,
          ep: endpointB,
          onChange: onChangeEndpointB,
          customHeaders: customHeadersB,
          onChangeCustomHeaders: onChangeCustomHeadersB,
          showKey: showKeyB,
          onToggleShowKey: () => setShowKeyB((v) => !v),
          discovered: discoveredB,
          fetching: fetchingB,
          error: errorB,
          onFetch: onFetchB,
          needUrl: needUrlB,
          onNeedUrl: setNeedUrlB,
          urlRef: urlRefB,
          placeholderModel: endpointA.model.trim() || strings.check.modelPlaceholder,
        })}
      </div>

      <p className="easy-hint" style={{ marginTop: 12 }}>
        {strings.easy.compareSameModelHint}
      </p>

      <div className="easy-budget">
        <b>
          {strings.easy.compareBudgetSummary(
            comparePlan.rounds.map((r) => strings.easy.presetLabels[r]).join(" + "),
            comparePlan.totalEstimatedCalls
          )}
        </b>
      </div>

      {/* the disabled start button used to give no reason */}
      {!canStart && (
        <p className="easy-hint easy-start-hint" role="status">
          {startBlockedHint}
        </p>
      )}

      <div className="easy-actions">
        <button type="button" className="btn" onClick={onBack}>
          {strings.easy.navBack}
        </button>
        <button type="button" className="btn primary" disabled={!canStart} onClick={onStart}>
          {strings.easy.startCheckBtn}
        </button>
      </div>
    </section>
  );
};
