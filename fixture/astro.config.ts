import { defineConfig } from "astro/config";
import node from "@astrojs/node";
import cloudflare from "@astrojs/cloudflare";
import sitemap from "@astrojs/sitemap";
import poppy from "../src/index.js";

const { TEST_ADAPTER = "node", TEST_ISSUER, TEST_APP_METADATA, TEST_OPTIONS } = process.env;

export default defineConfig({
  site: "https://example.test",
  trailingSlash: process.env.TEST_SLASH ? "always" : "ignore",
  publicDir: process.env.TEST_PUBLIC_DIR ?? "./public",
  output: TEST_ADAPTER === "node" ? "server" : "static",
  adapter:
    TEST_ADAPTER === "node"
      ? node({ mode: "middleware" })
      : TEST_ADAPTER === "cloudflare"
        ? cloudflare({ persistState: false })
        : undefined,
  i18n: {
    locales: ["en", "fr"],
    defaultLocale: "en",
    routing: { prefixDefaultLocale: true, redirectToDefaultLocale: true },
  },
  integrations: [
    sitemap(),
    poppy({
      organization: { name: "Example", domain: "example.test" },
      oauth: TEST_ISSUER ? { issuer: TEST_ISSUER, scopes_supported: ["orders:read"] } : undefined,
      manageOAuthRoute: TEST_APP_METADATA !== "owned",
      ...JSON.parse(TEST_OPTIONS ?? "{}"),
    }),
    !!process.env.TEST_PRERENDER && {
      name: "prerender-all",
      hooks: {
        "astro:route:setup"({ route }) {
          route.prerender = true;
        },
      },
    },
    !!TEST_APP_METADATA && {
      name: "app-metadata",
      hooks: {
        "astro:config:setup"({ injectRoute }) {
          injectRoute({
            pattern: "/.well-known/oauth-protected-resource",
            entrypoint: new URL("./metadata.ts", import.meta.url),
            prerender: false,
          });
        },
      },
    },
  ],
});
