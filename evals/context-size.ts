// Reproduces the context numbers in NOTES.md (tokens estimated as characters / 4).
import { allTools } from "../src/tools/registry.js";
import { catalogue } from "../src/tools/catalogue.js";
import { SYSTEM_RULES } from "../src/graphs/planner.js";

const size = (name: string, s: string) => console.log(`${name.padEnd(28)} ${s.length} chars  ~${Math.round(s.length / 4)} tokens`);
size("original: full registry", JSON.stringify(allTools()));
size("new: catalogue", catalogue());
size("new: rules + catalogue", `${SYSTEM_RULES}\n\nTool catalogue:\n${catalogue()}`);
