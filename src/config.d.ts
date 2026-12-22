/// <reference types="astro/client" />

declare module "virtual:astro-poppy/config" {
  const config: ReturnType<typeof import("./options.js").parseOptions>;
  export default config;
}
