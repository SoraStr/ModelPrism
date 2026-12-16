import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  autoBindClaimedModel,
  gptReferenceId,
  isReportedModelConsistent,
  loadReferenceLibrary,
  mergeGptTiers,
  resolveReferenceModel,
  samplesToReferenceModel,
  type ReferenceModel,
} from "../src/core/index.js";
import { deleteBaseline, getLibrary, getLibraryDetail, saveBaseline } from "../src/web/api.js";
import { LibraryView } from "../src/web/components/LibraryView.js";
import { classifyDiscoveredModels, pickRecommendedModels } from "../src/web/easy/modelDiscovery.js";
import { getWebStrings } from "../src/web/i18n/webI18n.js";
import { variantMatchesQuery } from "../src/web/utils/libraryGroups.js";

const terra = "openai/gpt-6.1-terra";
const pairs = ["5.6-luna", "5.6-sol", "5.6-terra", "6-luna", "6-sol", "6.1-terra"];
const suites = ["cells", "implicitCells", "cotCells", "cotImplicitCells"] as const;

describe("one GPT reference per version and codename", () => {
  it("keeps both sets of observations and aliases in the Web and Skill libraries", async () => {
    const lib = await loadReferenceLibrary();
    const json = readFileSync("public/data/reference-library.json", "utf8");
    expect(gunzipSync(readFileSync("skills/modelprism/data/reference-library.json.gz")).toString()).toBe(json);
    expect(mergeGptTiers(lib)).toBe(lib);
    expect(lib.models.filter((m) => /^openai\/gpt-.*-pro$/.test(m.id))).toHaveLength(0);
    const counts = pairs.map((suffix) => {
      const short = "gpt-" + suffix;
      const base = resolveReferenceModel(lib, short)!;
      for (const query of [short + "-pro", "openai/" + short + "-pro", short + "-base", "gw-" + short + "-pro"]) {
        expect(autoBindClaimedModel(lib.models, query)).toMatchObject({
          requestModelId: query, claimedModelId: "openai/" + short,
        });
        expect(resolveReferenceModel(lib, query)).toBe(base);
      }
      return suites.map((suite) =>
        Object.values(base[suite] ?? {}).reduce((sum, cell) => sum + cell.rgb.length, 0));
    });
    expect(counts).toEqual([
      [324, 96, 120, 32], [270, 144, 120, 32], [244, 144, 120, 32],
      [780, 144, 240, 64], [264, 144, 240, 64], [360, 144, 180, 48],
    ]);
  });

  it("preserves request routes and shows one searchable library row", async () => {
    const { models } = await getLibrary();
    const routes = [terra, terra + "-pro"];
    const found = classifyDiscoveredModels(routes, models);
    expect(found.map((m) => m.id)).toEqual(routes);
    expect(pickRecommendedModels(found)).toEqual([terra]);
    expect(found.map((m) => m.claimedModelId)).toEqual([terra, terra]);
    for (const q of ["gpt-6.1-terra-pro", "gpt-6.1 terra pro"]) {
      expect(models.filter((m) => variantMatchesQuery(m, q, "")).map((m) => m.id)).toEqual([terra]);
      expect((await getLibraryDetail(q)).id).toBe(terra);
    }
    const html = renderToStaticMarkup(createElement(LibraryView, {
      models, locale: "zh-CN", strings: getWebStrings("zh-CN"),
      onOpenEnroll: () => {}, onSelectModel: () => {},
    }));
    expect(html).toContain('data-model-id="' + terra + '"');
    expect(html).not.toContain('data-model-id="' + terra + '-pro"');
    expect(html.match(/>Base \/ Pro<\/span>/g)).toHaveLength(6);
  });

  it("keeps other versions, codenames, vendors, snapshots and wrappers distinct", async () => {
    const lib = await loadReferenceLibrary();
    expect(isReportedModelConsistent(terra, "gpt-6.1-terra-pro-2026-11-22")).toBe(true);
    expect(isReportedModelConsistent(terra + "-pro", terra)).toBe(true);
    expect(isReportedModelConsistent(terra, "gpt-6.1-sol-pro")).toBe(false);
    expect(isReportedModelConsistent(terra, "gpt-5.6-terra-pro")).toBe(false);
    expect(isReportedModelConsistent("deepseek-v4", "deepseek-v4-pro")).toBe(false);
    expect(resolveReferenceModel(lib, "gpt-5.4-pro")?.id).toBe("openai/gpt-5.4");
    expect(resolveReferenceModel(lib, "gpt-5.4-mini")?.id).toBe("openai/gpt-5.4-mini");
    expect(gptReferenceId("gpt-5.4-pro-2026-10-10")).toBe("gpt-5.4-2026-10-10");
    for (const id of ["openai/gpt-oss-120b-pro", "google/gemini-pro", "other/gpt-5-pro",
      "deepseek/deepseek-v4-pro", terra + "@agent:codex:pro"]) {
      expect(gptReferenceId(id)).toBeNull();
    }
    const wrapper = lib.models.find((m) => m.id.startsWith(terra + "@agent:"))!;
    expect(resolveReferenceModel(lib, wrapper.id)).toBe(wrapper);
  });

  it("combines legacy cells once, including counts and profile-specific cells", () => {
    const make = (id: string, v: number): ReferenceModel => ({
      ...samplesToReferenceModel([], { id }), sources: [id],
      cells: { warm: { rgb: [[v, 0, 0]], nTotal: 2, nValid: 1, syntaxCounts: { upper: 1 },
        thinkWordCounts: { ok: 1 }, reasonLenBins: { [v]: 1 } } },
    });
    const pro = make("gpt-7-sol-pro", 1);
    const base = make("openai/gpt-7-sol", 2);
    pro.cotCells = pro.cells;
    base.implicitCells = base.cells;
    const lib = mergeGptTiers({ models: [pro, base], modelCount: 2, version: "", protocol: "", generatedAt: "" });
    expect(lib.modelCount).toBe(1);
    expect(lib.models[0]).toMatchObject({
      id: base.id, implicitCells: base.cells, cotCells: pro.cells,
      cells: { warm: { rgb: [[2, 0, 0], [1, 0, 0]], nTotal: 4, nValid: 2,
        syntaxCounts: { upper: 2 }, thinkWordCounts: { ok: 2 }, reasonLenBins: { 1: 1, 2: 1 } } },
    });
    expect(base.cells.warm.rgb).toHaveLength(1);
    expect(mergeGptTiers(lib)).toBe(lib);
  });

  it("can delete a local Pro baseline using the merged inspector ID", async () => {
    const builtin = await getLibraryDetail(terra);
    await saveBaseline({ model: { ...builtin, id: terra + "-pro", aliases: [terra + "-pro"] } });
    try {
      expect((await getLibraryDetail(terra)).isCustom).toBe(true);
      expect((await getLibrary()).models.filter((m) => m.id === terra)).toHaveLength(1);
    } finally {
      await deleteBaseline(terra);
    }
    expect((await getLibraryDetail(terra)).isCustom).toBeFalsy();
  });
});
