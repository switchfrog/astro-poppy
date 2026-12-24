/// <reference types="astro/client" />

declare module "virtual:astro-poppy/config" {
  const config: Pick<
    ReturnType<typeof import("./options.js").parseOptions>,
    "config" | "hosts" | "cacheControl"
  >;
  export default config;
}
