import { describe, expect, it } from "vitest";
import { standardFixture } from "./fixtures/standardScore.js";
import { verifyLegacy } from "../scripts/score-lab/legacy.js";
import { groupByReference } from "../scripts/score-lab/round13/report.js";
import { measure } from "../scripts/score-lab/round12/report.js";
import type { Result, Window } from "../scripts/score-lab/round12/collect.js";
import { belowFloor, collect, type ReplayWindow } from "../scripts/score-lab/round26/collect.js";
import { competition } from "../scripts/score-lab/round26/competition.js";
import { confusion } from "../scripts/score-lab/round26/confusion.js";
import { calibrate, referenceCenters, selfProfile, selfTail } from "../scripts/score-lab/round26/calibration.js";
import { crossings } from "../scripts/score-lab/round26/report.js";

const profile = { depth: 3, distances: [0.01, 0.05, 0.1, 0.1], q90: 0.1 };
const centers = new Map([[3, 0.04]]);

describe("round 26: competing claims and directional confusion", () => {
  const gallery = ["a", "b", "c"].map((id) => ({ id, depth: 3 }));
  const value = (legacy: number) => ({
    scores: { legacy, unshrunk: legacy, conditional: legacy }, reason: "high", tail: null, rivalWithinTau: false,
  });
  function window(route: string, fold: string, same: number, wrong: [string, number, number][]): ReplayWindow {
    return {
      route, fold, gallery, queryDates: [], same: { ...value(same), depth: 3, scored: true, verdict: "match" },
      alternatives: { sameFamily: 0, otherFamily: 2, unknown: 0 },
      candidates: wrong.map(([claim, full, open]) => ({ claim, family: "otherFamily", full: value(full), open: value(open) })),
    };
  }

  it("uses another final score, including the true claim only in the full gallery", () => {
    const rows = [window("a", "1", 55, [["b", 96, 96]]), window("a", "2", 85, [["b", 91, 91], ["c", 84, 85]])];
    const { cases, summary } = competition("test", rows);
    const at = (side: string, cut: number) => summary.find((c) => c.side === side && c.cut === cut);
    expect(at("full", 85)).toMatchObject({ high: 2, flagged: 1, severe: 1, severeFlagged: 0, total: 4, withRival: 3 });
    expect(at("open", 85)).toMatchObject({ high: 2, flagged: 1, withRival: 3 });
    expect(at("full", 88)).toMatchObject({ flagged: 0 });
    expect(cases.find((c) => c.fold === "2" && c.side === "full")).toMatchObject({ rivals: "a", gap: 6 });
    expect(cases.find((c) => c.fold === "2" && c.side === "open")).toMatchObject({ rivals: "c", gap: 6 });
  });

  it("retains all top ties and counts a claim once per cut", () => {
    const { cases, summary } = competition("test", [window("a", "1", 95, [["c", 93, 91], ["b", 93, 91]])]);
    expect(cases.find((c) => c.side === "same")).toMatchObject({ rivals: "b;c", gap: 2 });
    expect(summary.find((c) => c.side === "same" && c.cut === 90)).toMatchObject({ flagged: 1, total: 1 });
    expect(summary.find((c) => c.side === "full" && c.cut === 90)).toMatchObject({ high: 2, flagged: 2, tiedOrBeaten: 2 });
  });

  it("ranks by directional rate, retaining zero hits and unobserved reverse directions separately", () => {
    const rows = [window("a", "1", 95, [["b", 90, 89], ["c", 72, 90]]), window("a", "2", 77, []), window("b", "1", 92, [["a", 92, 98]])];
    const { matrix, ranked } = confusion("test", rows);
    expect(matrix).toHaveLength(4);
    expect(matrix.find((r) => r.source === "a" && r.claim === "b")).toMatchObject({ n: 2, fullPct: 50, openPct: 0 });
    expect(ranked[0]).toMatchObject({ source: "b", claim: "a", pct: 100, reversePct: 50 });
    expect(ranked.find((r) => r.side === "open" && r.claim === "a")).toMatchObject({ reversePct: 0 });
    expect(ranked.find((r) => r.claim === "c")).toMatchObject({ reversePct: "", n: 2 });
    expect(() => confusion("test", [window("a", "1", 95, [["a", 95, 98]])])).toThrow();
  });
});

describe("round 26: reference-only calibration", () => {
  it("keeps route ordering, raw observations and legacy denominators separate", () => {
    const make = (route: string, before: number, scored = true): Window => {
      const same: Result = { before, after: before, verdict: "match", channel: 0, cap: null, paired: null, excess: null, scored };
      return { study: "test", route, fold: "1", same, candidates: [], alternatives: 8, fresh: false };
    };
    const rows = [make("b", 95), make("a", 80), make("b", 85), make("a", 0, false)];
    const merged = groupByReference(rows, () => "pooled").get("pooled")!;
    expect(merged.rows).toEqual(rows);
    expect(merged.scores.map((x) => x.before)).toEqual([95, 80, 85]);
    expect(measure(rows, (r) => r.before)).toMatchObject({
      total: 4, same: 3, low: 0, routes: 2, routes90: 1, meanRouteSD: 2.5, same85: 2, alternatives: 32,
    });
  });

  it("uses inclusive finite-sample tails, depth strata and the actual open gallery", () => {
    expect(selfTail(profile, 0.1)).toBe(3 / 5);
    expect(selfTail(profile, 0.101)).toBe(1 / 5);
    const profiles = new Map([0, 1, 2, 3, 4, 5].map((i) => [String(i), { ...profile, q90: i / 10 }]));
    profiles.set("deep", { ...profile, depth: 6 });
    expect(referenceCenters(profiles)).toEqual(new Map([[3, 0.25]]));
    expect(referenceCenters(profiles, "0")).toEqual(new Map([[3, 0.3]]));
    profiles.delete("2");
    expect(referenceCenters(profiles, "0").size).toBe(0);
  });

  it("resamples just the reference, independent of answer order, with exact sparse fallback", () => {
    const model = standardFixture().library.models[0];
    const p = selfProfile(model)!;
    expect(p.depth).toBe(3);
    expect(p.q90).toBeGreaterThan(0);
    expect(selfProfile(standardFixture([255, 0, 0]).library.models[0])).toEqual(p);
    expect(selfProfile(standardFixture([0, 0, 0, 0, 0, 0]).library.models[0])!.q90).toBe(0);
    expect(selfProfile(standardFixture([0, 255]).library.models[0])).toBeNull();
    model.cells["hex_calm|en"].rgb.pop();
    expect(selfProfile(model)).toBeNull();
  });

  it("allows a bounded low-score lift only inside a verdict band, never overriding hard caps", async () => {
    const r = await verifyLegacy(standardFixture());
    const b = { ...r.scoreBreakdown!, adjustments: [], channelPenaltyApplied: 0 };
    const claim = { ...r.claimedModelResolved!, metrics: { ...r.claimedModelResolved!.metrics, u_reg_clipped: 0.09 } };
    const low = { ...r, claimedModelResolved: claim, scoreBreakdown: b, matchScore: 59, verdict: "suspicious" as const };
    const score = (patch: Partial<typeof r>, rival = 1) => calibrate({ ...low, ...patch }, profile, centers, rival).scores;
    expect(score({}).conditional).toBeGreaterThanOrEqual(60);
    expect(score({}).unshrunk).toBeLessThanOrEqual(65);
    expect(score({ matchScore: 73 }).conditional).toBe(74);
    expect(score({ verdict: "match", matchScore: 88 }).conditional).toBe(89);
    expect(score({ verdict: "match", matchScore: 90 }).conditional).toBe(90);
    expect(score({ verdict: "mismatch", matchScore: 58 }).unshrunk).toBe(58);
    expect(score({}, 0.05).conditional).toBe(59);
    expect(score({ scoreBreakdown: { ...b, channelPenaltyApplied: 4 } }).conditional).toBe(59);
    const cap = { category: "integrity_cap" as const, code: "cap_excess_dispersion", cap: 55, delta: 0, label: "cap" };
    expect(score({ scoreBreakdown: { ...b, adjustments: [cap] }, matchScore: 55 }).unshrunk).toBe(55);
    expect(calibrate(low, null, centers, 1).scores.conditional).toBe(59);
    expect(calibrate(low, { ...profile, distances: Array(127).fill(0) }, centers, 1).scores.conditional).toBe(59);
    expect(belowFloor({ ...claim, metrics: { ...claim.metrics, u_reg_clipped: 1.6 } }, 1)).toBe(false);
  });

  it("counts every alternative including beyond top ten, and checks the exact replay on both sides", async () => {
    const { samples, thresholds, library } = standardFixture([0, 0, 0]);
    const other = standardFixture([255, 255, 255]).library.models[0];
    const models = [library.models[0], ...Array.from({ length: 12 }, (_, i) => {
      const id = `vendor/other-${i}`;
      return { ...(i === 0 ? library.models[0] : other), id, aliases: [id] };
    })];
    const result = await collect({
      study: "test", fold: "a", library: { ...library, models, modelCount: models.length },
      queries: new Map([[models[0].id, samples.map((s) => ({ ...s, temperature: 1 }))]]),
    }, thresholds, new Map(models.map((m) => [m.id, m.family])), true);
    const [row] = result.rows;
    expect(result.checked).toBe(4);
    expect(result.skipped).toBe(11);
    expect(row.alternatives.sameFamily).toBe(12);
    expect(row.same.scores.conditional).toBe(100);
    expect(row.same.rivalWithinTau).toBe(true);
    expect(row.candidates[0].full.rivalWithinTau).toBe(true);
    expect(row.candidates[0].open.rivalWithinTau).toBe(false);
    const replay = [{ ...row, gallery: result.gallery }];
    const { summary, cases } = competition("test", replay);
    expect(cases.map((c) => [c.side, c.rivalScore, c.gap])).toEqual([
      ["same", 100, 0], ["full", 100, 0], ["open", "", ""],
    ]);
    expect(summary.find((c) => c.side === "open" && c.cut === 90)).toMatchObject({
      high: 1, flagged: 0, total: 12, withRival: 11,
    });
    const { matrix } = confusion("test", replay);
    expect(matrix).toHaveLength(12);
    expect(matrix.filter((m) => m.full90 === 0 && m.open90 === 0)).toHaveLength(11);
    for (const side of ["full", "open"] as const) {
      const all = row.candidates.map((c) => c[side].scores);
      expect(crossings(all, "conditional", 60, 12)).toMatchObject({ total: 12, passed: 1, gained: 0 });
      expect(() => crossings(all, "conditional", 55, 12)).toThrow();
    }
  });
});
