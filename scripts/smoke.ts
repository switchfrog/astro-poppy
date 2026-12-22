import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
const config = readme.split("```ts\n")[1]?.split("```")[0];
if (!config?.includes("astro-poppy")) throw new Error("Missing README quickstart config");
writeFileSync(join(process.argv[2], "astro.config.ts"), config);
