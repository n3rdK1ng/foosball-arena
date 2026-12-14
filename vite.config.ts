import { defineConfig } from "vite";

export default defineConfig({
  root: "web",
  // The match worker loads its WebAssembly on demand, which needs real modules.
  worker: { format: "es" },
  // The physics engine carries its WebAssembly inside its script, so one chunk is always large.
  build: { outDir: "../dist", emptyOutDir: true, target: "es2023", chunkSizeWarningLimit: 5000 },
});
