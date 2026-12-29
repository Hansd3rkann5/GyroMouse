import { defineConfig, exports } from "cf/config";
import * as entrypoint from "./worker/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "gyromouse",
		entrypoint,
		compatibilityDate: "2026-12-01",
		workersDev: true,
		assets: { runWorkerFirst: ["/ws/*"] },
		exports: {
			Room: exports.durableObject({ storage: "sqlite" }),
		},
	},
});
