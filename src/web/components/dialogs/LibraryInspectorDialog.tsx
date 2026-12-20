import React, { useEffect, useMemo, useState } from "react";
import {
  formatAgentEnrollmentBadge,
  formatModelDisplayLabel,
  parseAgentDisplayParts,
} from "../../../core/i18n.js";
import type { Locale, PromptsBatteryData, ReferenceModel } from "../../../core/types.js";
import type { WebStrings } from "../../i18n/webI18n.js";
import type { LibraryModelSummary, PointCloudMap, ThemePreference } from "../../types.js";
import { formatVariantTabLabel, hasMergedGptTiers } from "../../utils/libraryGroups.js";
import { ColorDnaStrip } from "../ColorDnaStrip.js";
import { RgbCubeCanvas } from "../RgbCubeCanvas.js";
import { VendorIcon } from "../shared/BrandIcons.js";
import { extractModelSpectrumHexes, SpectrumRibbon } from "../shared/SpectrumRibbon.js";
import { NativeModal } from "./NativeModal.js";

export interface LibraryInspectorDialogProps {
  model: ReferenceModel | null;
  variants?: readonly LibraryModelSummary[];
  onSelectVariant?: (id: string) => void;
  loading: boolean;
  onClose: () => void;
  onDeleteCustom: (id: string) => void;
  onVerifyModel?: (id: string) => void;
  prompts: PromptsBatteryData | null;
  locale: Locale;
  theme: ThemePreference;
  strings: WebStrings;
}

export const LibraryInspectorDialog: React.FC<LibraryInspectorDialogProps> = ({
  model,
  variants,
  onSelectVariant,
  loading,
  onClose,
  onDeleteCustom,
  onVerifyModel,
  prompts,
  locale,
  theme,
  strings,
}) => {
  const [selectedCell, setSelectedCell] = useState<string | null>(null);
  const [cellMode, setCellMode] = useState<"standard" | "stealth">("standard");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const hasStandard = Boolean(model && Object.keys(model.cells).length > 0);
  const hasStealth = Boolean(
    model && model.implicitCells && Object.keys(model.implicitCells).length > 0
  );
  const hasThinking = Boolean(
    model && model.cotCells && Object.keys(model.cotCells).length > 0
  );

  useEffect(() => {
    setSelectedCell(null);
    setConfirmDelete(false);
    if (model) {
      const nextHasStd = Object.keys(model.cells).length > 0;
      const nextHasStealth = Boolean(model.implicitCells && Object.keys(model.implicitCells).length > 0);
      setCellMode((prev) => {
        if (prev === "stealth" && nextHasStealth) return "stealth";
        if (prev === "standard" && nextHasStd) return "standard";
        return nextHasStd ? "standard" : "stealth";
      });
    }
  }, [model?.id]);

  const displayCells = useMemo(() => {
    if (!model) return {};
    if (cellMode === "stealth" && model.implicitCells && Object.keys(model.implicitCells).length > 0) {
      return model.implicitCells;
    }
    return Object.keys(model.cells).length > 0
      ? model.cells
      : model.implicitCells ?? {};
  }, [model, cellMode]);

  const pointsByCell = useMemo<PointCloudMap>(() => {
    if (!model) return {};
    const out: PointCloudMap = {};
    const scale = 100 / 255;
    for (const [ck, cell] of Object.entries(displayCells)) {
      out[ck] = cell.rgb.map((rgb) => [
        rgb[0] * scale,
        rgb[1] * scale,
        rgb[2] * scale,
      ]);
    }
    return out;
  }, [model, displayCells]);

  const displayParts = useMemo(
    () => (model ? parseAgentDisplayParts(model.id, model.agentEnrollment) : null),
    [model]
  );
  const displayLabel = useMemo(
    () => (model ? formatModelDisplayLabel(model.id, model.agentEnrollment) : ""),
    [model]
  );
  const modalTitle = useMemo(() => {
    if (!model) return strings.library.inspectorTitle;
    if (model.displayNameZh) {
      return locale === "zh-CN" ? model.displayNameZh : model.displayName;
    }
    return displayParts ? displayParts.baseModelId : strings.library.inspectorTitle;
  }, [model, locale, displayParts, strings.library.inspectorTitle]);
  const sourceBadge = model?.sourceLabel?.[locale] ?? model?.sourceLabel?.["en-US"] ?? null;
  const descriptionText =
    model?.description?.[locale]?.trim() ||
    model?.description?.["zh-CN"]?.trim() ||
    model?.description?.["en-US"]?.trim() ||
    "";

  const ribbonHexes = useMemo(() => {
    if (!model) return [];
    const extracted = extractModelSpectrumHexes(model.cells, model.implicitCells, model.cotCells, 2);
    return extracted.length > 0 ? extracted : model.signatureSwatches;
  }, [model]);

  return (
    <NativeModal
      open={Boolean(model) || loading}
      onClose={onClose}
      title={modalTitle}
      className="is-inspector"
      closeLabel={strings.common.close}
    >
      {loading && !model ? (
        <p className="idle-note insp-note">{strings.common.loading}</p>
      ) : model ? (
        <div>
          {variants && variants.length > 1 && onSelectVariant && (
            <div className="insp-variants">
              <span className="insp-variants-label">
                {strings.library.inspectorVariantLabel}
              </span>
              <div
                className="seg"
                role="group"
                aria-label={strings.library.inspectorVariantLabel}
              >
                {variants.map((v) => {
                  const active = v.id === model.id;
                  const label = formatVariantTabLabel(v, variants, locale);
                  const tip = v.agentEnrollment
                    ? formatAgentEnrollmentBadge(v.agentEnrollment, locale)
                    : formatModelDisplayLabel(v.id, v.agentEnrollment);
                  return (
                    <button
                      key={v.id}
                      type="button"
                      aria-pressed={active}
                      title={tip}
                      onClick={() => {
                        if (!active) onSelectVariant(v.id);
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="insp-head">
            <div className="insp-specimen">
              <div className="insp-specimen-head">
                <div className="insp-meta">
                  <span className="insp-vendor">
                    <VendorIcon vendor={model.vendor || model.id} size={15} />
                    <span>{model.vendor}</span>
                  </span>
                  {model.family && model.family !== model.vendor && (
                    <span className="insp-sep" aria-hidden="true" />
                  )}
                  {model.family && model.family !== model.vendor && (
                    <span className="insp-family">{model.family}</span>
                  )}
                  <span className="insp-sep" aria-hidden="true" />
                  <span className="insp-count">
                    {Object.keys(displayCells).length} {strings.library.cellsUnit}
                  </span>
                  {hasMergedGptTiers(model) && <span className="lm-tag">Base / Pro</span>}
                  {sourceBadge && <span className="lm-tag">{sourceBadge}</span>}
                  {hasStealth && (
                    <span className="lm-tag">{strings.library.canaryBadge}</span>
                  )}
                  {hasThinking && (
                    <span className="lm-tag is-accent">{strings.library.dualThinkingBadge}</span>
                  )}
                  {model.isCustom && (
                    <span className="lm-tag">{strings.library.customBadge}</span>
                  )}
                </div>
                <span className="insp-cap">{strings.library.inspectorSwatches}</span>
              </div>

              <div className="insp-ribbon-frame">
                <SpectrumRibbon
                  hexes={ribbonHexes}
                  size="md"
                  tipPrefix={displayLabel}
                />
              </div>

              {model.displayNameZh && (
                <p className="insp-subid">
                  <code>{model.id}</code>
                </p>
              )}

              {descriptionText && (
                <p className="insp-desc">{descriptionText}</p>
              )}

              {model.agentEnrollment && displayParts && (
                <p
                  className="insp-agent"
                  title={formatAgentEnrollmentBadge(model.agentEnrollment, locale)}
                >
                  {displayParts.agentFull && (
                    <span className="lm-tag is-agent">{displayParts.agentFull}</span>
                  )}
                  {displayParts.subscriptionFull && (
                    <span className="lm-tag">{displayParts.subscriptionFull}</span>
                  )}
                  {displayParts.effortLabel && (
                    <span className="lm-tag">
                      {locale === "zh-CN"
                        ? `思考 ${displayParts.effortLabel}`
                        : `Effort ${displayParts.effortLabel}`}
                    </span>
                  )}
                  {displayParts.enrolledDate && (
                    <span className="insp-date">{displayParts.enrolledDate}</span>
                  )}
                </p>
              )}
            </div>

            <div className="insp-toolbar">
              {hasStandard && hasStealth && (
                <div className="seg" role="group" aria-label={strings.library.inspectorProbes}>
                  <button
                    type="button"
                    aria-pressed={cellMode === "standard"}
                    onClick={() => {
                      setCellMode("standard");
                      setSelectedCell(null);
                    }}
                  >
                    {strings.library.inspectorStandardTab} ({Object.keys(model.cells).length})
                  </button>
                  <button
                    type="button"
                    aria-pressed={cellMode === "stealth"}
                    onClick={() => {
                      setCellMode("stealth");
                      setSelectedCell(null);
                    }}
                  >
                    {strings.library.inspectorStealthTab} ({Object.keys(model.implicitCells ?? {}).length})
                  </button>
                </div>
              )}

              <div className="insp-cta-group">
                {model.isCustom &&
                  (confirmDelete ? (
                    <>
                      <button
                        type="button"
                        className="btn sm danger"
                        onClick={() => {
                          setConfirmDelete(false);
                          onDeleteCustom(model.id);
                        }}
                      >
                        {strings.library.inspectorDeleteConfirm}
                      </button>
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => setConfirmDelete(false)}
                      >
                        {strings.library.inspectorDeleteCancel}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn sm danger"
                      onClick={() => setConfirmDelete(true)}
                    >
                      {strings.library.inspectorDelete}
                    </button>
                  ))}

                {onVerifyModel && (
                  <button
                    type="button"
                    className="btn primary insp-verify-btn"
                    onClick={() => {
                      const targetId = model.id;
                      onClose();
                      onVerifyModel(targetId);
                    }}
                  >
                    {strings.library.inspectorVerifyBtn}
                  </button>
                )}
              </div>
            </div>
          </div>

          {Object.keys(displayCells).length === 0 ? (
            <p className="idle-note insp-note">{strings.results.noSamples}</p>
          ) : (
            <>
              <RgbCubeCanvas
                referencePointsByCell={pointsByCell}
                refLabel={displayLabel}
                selectedCell={selectedCell}
                onSelectCell={setSelectedCell}
                prompts={prompts}
                locale={locale}
                theme={theme}
                strings={strings}
                compact
              />

              <ColorDnaStrip
                variant="single"
                phase="done"
                title={strings.library.inspectorProbes}
                subtitle=""
                refLabel={displayLabel}
                referencePointsByCell={pointsByCell}
                selectedCell={selectedCell}
                onSelectCell={setSelectedCell}
                prompts={prompts}
                locale={locale}
                strings={strings}
              />
            </>
          )}
        </div>
      ) : null}
    </NativeModal>
  );
};
