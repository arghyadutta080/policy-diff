import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    server: "src/server.ts",
    "pdf-thread": "src/infrastructure/pdf/thread.ts",
    worker: "src/worker.ts",
  },
  format: ["esm"],
  platform: "node",
  target: "node22",
  noExternal: ["@policydiff/contracts"],
  external: ["pdfjs-dist", "ioredis", "bullmq"],
  clean: true,
});
