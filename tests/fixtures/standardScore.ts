import { parseColorResponse, samplesToReferenceModel, type ProbeSample } from "../../src/core/index.js";
import { tasks } from "../../scripts/score-lab/selection.js";
import thresholds from "../../public/data/thresholds.json";

export function standardFixture(colors = [0, 0, 255]) {
  const samples: ProbeSample[] = [];
  for (const task_id of tasks)
    for (const lang of ["en", "zh"]) {
      for (const [i, v] of colors.entries()) {
        const format = task_id.startsWith("hex") ? "hex" : "rgb_triplet";
        const raw_text = format === "hex" ? (v === 0 ? "#000000" : "#FFFFFF") : [v, v, v].join(",");
        samples.push({
          task_id,
          lang,
          rep: i + 1,
          trial_key: [task_id, lang, i + 1].join("|"),
          format,
          raw_text,
          parsed: parseColorResponse(raw_text, format),
        });
      }
    }
  const model = samplesToReferenceModel(samples, { id: "vendor/m", isCustom: false });
  const library = {
    models: [model],
    modelCount: 1,
    version: "test",
    protocol: "rgb100",
    generatedAt: "",
  };
  return {
    library,
    samples,
    thresholds,
    claimedModel: model.id,
    stage: "stage1" as const,
    plannedCalls: 60,
    standardScorePolicy: "standard60-v16" as const,
  };
}
