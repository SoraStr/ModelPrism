import React, { useEffect, useMemo, useState } from "react";
import type { Locale, PromptsBatteryData, ReferenceModel } from "../../../core/types.js";
import type { WebStrings } from "../../i18n/webI18n.js";
import type { PointCloudMap, ThemePreference } from "../../types.js";
import { safeCssHex } from "../../utils/color.js";
import { ColorDnaStrip } from "../ColorDnaStrip.js";
import { RgbCubeCanvas } from "../RgbCubeCanvas.js";
import { NativeModal } from "./NativeModal.js";

export interface LibraryInspectorDialogProps {
  model: ReferenceModel | null;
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
      setCellMode(Object.keys(model.cells).length > 0 ? "standard" : "stealth");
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

  return (
    <NativeModal
      open={Boolean(model) || loading}
      onClose={onClose}
      title={model ? model.id : strings.library.inspectorTitle}
      className="is-inspector"
      closeLabel={strings.common.close}
    >
      {loading && !model ? (
        <p className="idle-note insp-note">{strings.common.loading}</p>
      ) : model ? (
        <div>
          <div className="insp-head">
            <div className="insp-id">
              <div className="insp-sw">
                <span className="sig" aria-hidden="true">
                  {model.signatureSwatches.map((hx, idx) => (
                    <i
                      key={`${hx}-${idx}`}
                      style={{ backgroundColor: safeCssHex(hx) }}
                      data-hex={hx}
                      data-tip={model.id}
                    />
                  ))}
                </span>
                <span className="insp-cap">{strings.library.inspectorSwatches}</span>
              </div>

              <p className="insp-meta">
                <span>{model.vendor}</span>
                <span>{model.family}</span>
                <span>
                  {Object.keys(displayCells).length} {strings.library.cellsUnit}
                </span>
                {hasStealth && (
                  <span className="lm-tag">{strings.library.canaryBadge}</span>
                )}
                {hasThinking && (
                  <span className="lm-tag is-accent">{strings.library.dualThinkingBadge}</span>
                )}
                {model.isCustom && (
                  <span className="lm-tag">{strings.library.customBadge}</span>
                )}
              </p>
            </div>

            <div className="insp-actions">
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

              {onVerifyModel && (
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => {
                    const targetId = model.id;
                    onClose();
                    onVerifyModel(targetId);
                  }}
                >
                  {strings.library.inspectorVerifyBtn}
                </button>
              )}

              {model.isCustom &&
                (confirmDelete ? (
                  <>
                    <button
                      type="button"
                      className="btn danger"
                      onClick={() => {
                        setConfirmDelete(false);
                        onDeleteCustom(model.id);
                      }}
                    >
                      {strings.library.inspectorDeleteConfirm}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setConfirmDelete(false)}
                    >
                      {strings.library.inspectorDeleteCancel}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn danger"
                    onClick={() => setConfirmDelete(true)}
                  >
                    {strings.library.inspectorDelete}
                  </button>
                ))}
            </div>
          </div>

          {Object.keys(displayCells).length === 0 ? (
            <p className="idle-note insp-note">{strings.results.noSamples}</p>
          ) : (
            <>
              <RgbCubeCanvas
                referencePointsByCell={pointsByCell}
                refLabel={model.id}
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
                refLabel={model.id}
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
