import { statSync } from "node:fs";
import type { AstroIntegration } from "astro";
import { envField } from "astro/config";
import { discoveryPath, metadataPath } from "poppy-core";
import { parseOptions, type PoppyOptions } from "./options.js";

export type { PoppyOptions };

const id = "virtual:astro-poppy/config";

/** Publish Poppy discovery on demand at the origin's well-known URLs. */
export default function poppy(input: PoppyOptions): AstroIntegration {
  const { config: parsed, hosts, cacheControl } = parseOptions(input);
  const { manageOAuthRoute, document, scopes_supported } = parsed;
  const paths = manageOAuthRoute ? [discoveryPath, metadataPath] : [discoveryPath];
  return {
    name: "astro-poppy",
    hooks: {
      "astro:config:setup"({ config, command, injectRoute, updateConfig, logger }) {
        if (command === "build" && !config.adapter) {
          throw new Error(
            "[astro-poppy] Discovery needs on-demand rendering. Add an Astro adapter matching your Astro major before building.",
          );
        }
        if (manageOAuthRoute && config.trailingSlash === "always") {
          throw new Error(
            "[astro-poppy] Set trailingSlash to 'ignore' or 'never' for /.well-known/oauth-protected-resource, or serve that exact URL yourself with manageOAuthRoute: false.",
          );
        }
        if (!hosts.some((host) => host === input.organization.domain.toLowerCase())) {
          logger.warn("hosts replaces the default allowlist and excludes organization.domain");
        }
        if (
          document.web.browser_session_endpoint &&
          document.auth &&
          !document.auth.disabled &&
          !scopes_supported?.includes("poppy:browser-sign-in")
        ) {
          logger.warn(
            "Browser join with sign-in requires poppy:browser-sign-in. Verify your issuer supports it or list it in oauth.scopes_supported.",
          );
        }
        const secret = envField.string({ context: "server", access: "secret", optional: true });
        updateConfig({
          env: { schema: { POPPY_ENABLED: secret, POPPY_HOSTS: secret } },
          vite: {
            plugins: [
              {
                name: "astro-poppy",
                resolveId(source) {
                  if (source === id) return "\0" + id;
                },
                load(source) {
                  if (source === "\0" + id)
                    return `export default JSON.parse(${JSON.stringify(JSON.stringify({ config: parsed, hosts, cacheControl }))})`;
                },
              },
            ],
          },
        });
        for (const pattern of paths) {
          const asset = new URL("." + pattern, config.publicDir);
          if (
            ["", ".html", "/index.html", "/index.json"].some((suffix) =>
              statSync(new URL(asset.href + suffix), { throwIfNoEntry: false })?.isFile(),
            )
          ) {
            throw new Error(
              `[astro-poppy] Remove ${pattern} from the public directory. Static files bypass host checks.`,
            );
          }
          injectRoute({
            pattern,
            entrypoint: new URL("../dist/discovery.mjs", import.meta.url),
            prerender: false,
          });
        }
      },
      "astro:routes:resolved"({ routes }) {
        for (const path of paths) {
          const matches = routes.filter((route) => route.pattern === path);
          if (matches.length > 1) {
            throw new Error(
              "[astro-poppy] Duplicate route " + path + ". Remove the other handler.",
            );
          }
          if (matches[0]?.isPrerendered) {
            throw new Error(
              `[astro-poppy] Cannot prerender ${path}. Exclude it from prerender rules so host checks run on every request.`,
            );
          }
        }
      },
    },
  };
}
