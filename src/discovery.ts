import type { APIRoute } from "astro";
import { getSecret } from "astro:env/server";
import { createResponder, parseOptions, type Host, type HttpsUrl } from "poppy-core";
import settings from "virtual:astro-poppy/config";

export const prerender = false;

const { config, hosts, cacheControl } = settings;
const warned = new Set<string>();

function invalid(name: string) {
  if (!warned.has(name)) {
    warned.add(name);
    console.warn(
      `[astro-poppy] Invalid ${name}; discovery disabled. Check the deployment environment.`,
    );
  }
}

function compile(allowed: readonly Host[]) {
  const versions = config.document.supported_versions;
  return new Map(
    allowed.map((domain) => {
      const supported_versions =
        versions &&
        Object.fromEntries(
          Object.entries(versions).map(([key, url]) => [
            key,
            url.replace(/^https:\/\/[^/?#]+/, "https://" + domain) as HttpsUrl,
          ]),
        );
      return [
        String(domain),
        createResponder({
          ...config,
          enabled: true,
          resources: [{ domain, paths: [] }],
          document: { ...config.document, supported_versions },
        }).respond,
      ];
    }),
  );
}

const defaults = compile(hosts);
let override: string | undefined;
let handlers = defaults;

export const GET: APIRoute = ({ request, routePattern }) => {
  const active = getSecret("POPPY_ENABLED") ?? String(config.enabled);
  if (active !== "true" && active !== "false") invalid("POPPY_ENABLED");
  const value = getSecret("POPPY_HOSTS");
  if (value !== override) {
    override = value;
    try {
      const organization = { ...config.organization, domain: hosts[0] };
      handlers =
        value === undefined
          ? defaults
          : compile(parseOptions({ organization, hosts: JSON.parse(value) }).hosts);
    } catch {
      invalid("POPPY_HOSTS");
      handlers = new Map();
    }
  }
  const host = request.headers
    .get("host")
    ?.toLowerCase()
    .replace(/^([^:]+):443$/, "$1");
  const result =
    active === "true" && host
      ? handlers.get(host)?.({ path: routePattern, host, method: request.method })
      : undefined;
  if (!result) return Response.json({ error: "not_found" }, { status: 404, headers });
  if (result.status === 200) result.headers["Cache-Control"] = cacheControl;
  return new Response(result.body, result);
};

const headers = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  Vary: "Host",
};

export const HEAD = GET;

export const ALL: APIRoute = () =>
  Response.json(
    { error: "method_not_allowed" },
    { status: 405, headers: { ...headers, Allow: "GET, HEAD" } },
  );
