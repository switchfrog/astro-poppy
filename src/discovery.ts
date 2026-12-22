import type { APIRoute } from "astro";
import { getSecret } from "astro:env/server";
import config from "virtual:astro-poppy/config";
import { parseHosts, type Host } from "./host.js";

export const prerender = false;

const { enabled, organization, hosts, scopes, cacheControl, supported_versions, ...discovery } =
  config;
const headers = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  Vary: "Host",
};
const warned = new Set<string>();
const success = { headers: { ...headers, "Cache-Control": cacheControl } };

function invalid(name: string) {
  if (!warned.has(name)) {
    warned.add(name);
    console.warn(
      "[astro-poppy] Invalid " + name + "; discovery disabled. Check the deployment environment.",
    );
  }
}

function runtimeHosts(value: string | undefined): Host[] {
  if (value === undefined) return hosts;
  let allowed;
  try {
    allowed = parseHosts(JSON.parse(value));
  } catch {
    allowed = undefined;
  }
  if (!allowed) invalid("POPPY_HOSTS");
  return allowed ?? [];
}

function missing() {
  return Response.json({ error: "not_found" }, { status: 404, headers });
}

export const GET: APIRoute = ({ request, routePattern }) => {
  const metadata = routePattern === "/.well-known/oauth-protected-resource";
  if (metadata && !discovery.auth) return missing();
  const active = getSecret("POPPY_ENABLED") ?? String(enabled);
  if (active !== "true") {
    if (active !== "false") invalid("POPPY_ENABLED");
    return missing();
  }
  const host = request.headers
    .get("host")
    ?.replace(/^([^:]+):443$/, "$1")
    .toLowerCase();
  const domain = runtimeHosts(getSecret("POPPY_HOSTS")).find((item) => item === host);
  if (!domain) return missing();

  if (metadata && discovery.auth) {
    return Response.json(
      {
        resource: "https://" + domain,
        authorization_servers: [discovery.auth.issuer],
        scopes_supported: scopes,
      },
      success,
    );
  }
  const versions =
    supported_versions &&
    Object.fromEntries(
      Object.entries(supported_versions).map(([version, url]) => [
        version,
        url.replace(/^https:\/\/[^/?#]+/, "https://" + domain),
      ]),
    );
  return Response.json(
    {
      protocol_version: "1.0",
      organization: { ...organization, domain },
      ...discovery,
      supported_versions: versions,
    },
    success,
  );
};

export const HEAD = GET;

export const ALL: APIRoute = () =>
  Response.json(
    { error: "method_not_allowed" },
    { status: 405, headers: { ...headers, Allow: "GET, HEAD" } },
  );
