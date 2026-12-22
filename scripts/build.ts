import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const dist = new URL("../dist/", import.meta.url);
rmSync(dist, { recursive: true, force: true });
const require = createRequire(import.meta.url);
execFileSync(
  process.execPath,
  [require.resolve("typescript/bin/tsc"), "-p", "tsconfig.build.json"],
  { stdio: "inherit" },
);
writeFileSync(new URL("index.cjs", dist), 'module.exports = require("./index.js");\n');
writeFileSync(
  new URL("index.d.cts", dist),
  'declare const integration: typeof import("./index.js", { with: { "resolution-mode": "import" } });\nexport = integration;\n',
);
