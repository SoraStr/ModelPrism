import React from "react";
import type { Locale } from "../../../core/types.js";
import type { WebStrings } from "../../i18n/webI18n.js";
import { APP_VERSION, RELEASE_NOTES } from "../../releaseNotes.js";
import { NativeModal } from "./NativeModal.js";

export interface WhatsNewDialogProps {
  open: boolean;
  onClose: () => void;
  locale: Locale;
  strings: WebStrings;
}

export const WhatsNewDialog: React.FC<WhatsNewDialogProps> = ({
  open,
  onClose,
  locale,
  strings,
}) => {
  const [latest, ...earlier] = RELEASE_NOTES;
  const title = strings.whatsNew.title(latest?.version ?? APP_VERSION);

  return (
    <NativeModal
      open={open}
      onClose={onClose}
      title={title}
      className="is-whatsnew"
      closeLabel={strings.common.close}
      closeTitle={strings.whatsNew.closeEsc}
    >
      {latest && (
        <div className="wn-latest">
          <div className="wn-meta">
            <span className="wn-ver mono">v{latest.version}</span>
            <span className="wn-date mono">{latest.date}</span>
          </div>
          <p className="wn-headline">{latest.headline[locale]}</p>

          <ul className="wn-list">
            {latest.items.map((item, idx) => (
              <li key={idx} className="wn-item">
                <span className={`wn-tag is-${item.kind}`}>
                  {strings.whatsNew.kindLabels[item.kind]}
                </span>
                <div className="wn-copy">
                  <b>{item.title[locale]}</b>
                  <p>{item.detail[locale]}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {earlier.length > 0 && (
        <details className="wn-history">
          <summary>
            {strings.whatsNew.historyLabel(earlier.map((e) => `v${e.version}`).join(" / "))}
          </summary>
          <div className="wn-history-body">
            {earlier.map((rel) => (
              <section key={rel.version} className="wn-past">
                <div className="wn-meta">
                  <span className="wn-ver mono">v{rel.version}</span>
                  <span className="wn-date mono">{rel.date}</span>
                </div>
                <p className="wn-past-head">{rel.headline[locale]}</p>
                <ul className="wn-list is-compact">
                  {rel.items.map((item, idx) => (
                    <li key={idx} className="wn-item">
                      <span className={`wn-tag is-${item.kind}`}>
                        {strings.whatsNew.kindLabels[item.kind]}
                      </span>
                      <div className="wn-copy">
                        <b>{item.title[locale]}</b>
                        <p>{item.detail[locale]}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </details>
      )}

      <form method="dialog" className="dlg-actions">
        <button type="submit" className="btn primary" autoFocus>
          {strings.whatsNew.gotIt}
        </button>
      </form>
    </NativeModal>
  );
};
