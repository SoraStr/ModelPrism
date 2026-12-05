import type { Locale } from "../core/types.js";

/** Standalone VitePress docs Worker (see wrangler.docs.jsonc). */
export const DOCS_HOST = "docs.modelprism.ink";

/** Locale-matched docs landing page: zh-CN is the VitePress root locale, en-US lives under /en/. */
export function docsUrl(locale: Locale): string {
  return locale === "zh-CN" ? `https://${DOCS_HOST}/` : `https://${DOCS_HOST}/en/`;
}
