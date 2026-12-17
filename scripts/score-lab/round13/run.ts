import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { scoreLabOut } from "../datasets.js";
import { load } from "./replay.js";
import { summarize } from "./report.js";

const dir = join(scoreLabOut, "round13");
mkdirSync(dir, { recursive: true });
summarize(dir, load());
