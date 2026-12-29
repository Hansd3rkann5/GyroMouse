import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./worker/index.ts" with { type: "cf-worker" };

export default defineConfig({
	accountId: "970e9184b2b060aa1d6bee7796a6150a",
	worker: {
		name: "gyromouse",
		entrypoint,
		compatibilityDate: "2026-12-01",
		workersDev: true,
		assets: { runWorkerFirst: ["/ws/*"] },
		env: {
			ROOM: bindings.durableObject({ worker: { name: "gyromouse" }, exportName: "Room" }),
		},
		exports: {
			Room: exports.durableObject({ storage: "sqlite" }),
		},
	},
});
