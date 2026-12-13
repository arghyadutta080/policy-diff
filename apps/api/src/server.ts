import { bootstrap } from "./bootstrap.js";
bootstrap(process.argv.includes("--api-only") ? "api" : undefined);
