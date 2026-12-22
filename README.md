# astro-poppy

Publish [Poppy 1.0](https://personalagentprotocol.org/docs/1.0/spec.md) discovery on Astro 5, 6 or 7. **Install a matching server adapter first**, even for a mostly static site. For Node, use `@astrojs/node@9` on Astro 5, `@astrojs/node@10` on Astro 6 or `@astrojs/node@11` on Astro 7. Already have an adapter? Keep it.

```sh
npx astro add astro-poppy
```

Before starting Astro, **fill in the generated `poppy()` call**. In `astro.config.ts`, keep your adapter and other integrations. For example, with Node:

```ts
import { defineConfig } from "astro/config";
import node from "@astrojs/node";
import poppy from "astro-poppy";

export default defineConfig({
  adapter: node({ mode: "standalone" }),
  integrations: [
    poppy({ organization: { name: "Example Company", domain: "example.com" } }),
  ],
});
```

Start locally with a temporary host override. Use the dotted loopback address, not `localhost`:

```sh
POPPY_HOSTS='["127.0.0.1:4321"]' npx astro dev --host 127.0.0.1 --port 4321
```

In another terminal:

```sh
curl -i http://127.0.0.1:4321/.well-known/poppy.json
# 200 JSON, including "protocol_version":"1.0" and "web":{}
curl -i http://127.0.0.1:4321/.well-known/oauth-protected-resource
# 404 JSON without OAuth; 200 JSON with an issuer
```

To verify the Node build, stop dev, run `npx astro build`, then `POPPY_HOSTS='["127.0.0.1:4321"]' HOST=127.0.0.1 PORT=4321 node dist/server/entry.mjs` and repeat the curls.

Deploy at the origin root over HTTPS. An empty `web` object advertises ordinary signed-out browsing. This integration publishes public metadata only. It adds no browser code, tracking, Session verification, browser join or sign-in flow.

**Already serving OAuth metadata?** Set `manageOAuthRoute: false`. Your app keeps full control of that path, including its access and caching policies. Otherwise the integration owns the path even when there is no issuer: Poppy §3.2 permits a 404, not an HTML fallback.

## Options

| Option | Value | Default |
| --- | --- | --- |
| `organization` | `{ name, domain, logo_uri? }` (HTTPS logo) | Required |
| `hosts` | Non-empty list of exact domains, optionally with non-default ports | `[organization.domain]` |
| `enabled` | Serve managed routes | `true` |
| `manageOAuthRoute` | Own the protected resource endpoint | `true` |
| `cacheControl` | Cache-Control on 200 responses; failures always use no-store | `"no-store"` |
| `web` | `{ disabled?, unscoped?, browser_session_endpoint? }` | `{}` |
| `apis` | List of `{ type: "openapi" \| "mcp", url, description }` | Omitted |
| `oauth` | `{ issuer, disabled?, scopes_supported? }` | Omitted |
| `auth` | `{ scopes?, scope_hints? }`, keyed by scope token | Omitted |
| `agent` | `{ protocols: [{ type, endpoint, description, access? }] }` | Omitted |
| `tasks` | `{ endpoint }` for existing task coverage and feedback | Omitted |
| `extensions` | Map from protocol or domain/name to lists of `{ version, endpoint? }` | Omitted |
| `supported_versions` | Other major.minor versions mapped to HTTPS documents on your domain | Omitted |

## Hosts and deployment

Use Astro's `output: "server"` or default static output **with an adapter**. Both endpoints render on demand. The integration rejects duplicate routes, conflicting public files, prerender overrides and `trailingSlash: "always"` when managing OAuth. Child resource paths such as `public/.well-known/oauth-protected-resource/api` are fine. Use `trailingSlash: "ignore"` or `"never"`. If using a subpath base, internally proxy the exact root URLs to the endpoints without redirecting agents to a different path.

| Astro | Node | Cloudflare |
| --- | --- | --- |
| 5.18.2 | 9.5.5 | 12.6.13 |
| 6.4.8 | 10.1.4 (see below) | 13.7.0 |
| 7.5.3 | 11.2.2 | 15.0.0 |

Preserve the original `Host` at your proxy. Forwarded host headers never grant access. Comparisons ignore case and a single HTTPS default port. Don't put schemes, paths, wildcards or `:443` in configuration. Include other ports explicitly. Each response names the matched host; without an issuer each domain is a separate Company. Links in `supported_versions` follow that host; serve those documents yourself without redirects.

**Astro 6 Node:** reject malformed or missing Host authorities at your HTTP proxy, before the adapter. The adapter can throw constructing a URL or misroute an empty Host before any Astro endpoint runs. Prefer Astro 7 for direct Node exposure.

Use [Astro server environment variables](https://docs.astro.build/en/reference/modules/astro-env/) or Cloudflare text bindings. `POPPY_HOSTS` must be a **JSON string**, not a native array binding. Cloudflare's environment accessor can hide structured bindings. To replace the host list without rebuilding:

```sh
export POPPY_HOSTS='["example.com","shop.example.com"]'
```

To turn off both managed endpoints instead:

```sh
export POPPY_ENABLED=false
```

Use lowercase `true` or `false`. An invalid override or empty list returns JSON 404 and warns once per variable per server instance without logging values. On Cloudflare declare the bindings for the target environment; `.dev.vars` alone is not a deployment configuration.

Responses carry `Vary: Host`. Keep both paths out of cache overrides, including middleware that sets headers after `next()`. If opting into caching, key by host and path and purge after changes. On Vercel with wildcard ISR, configure `vercel({ isr: { exclude: ["/.well-known/poppy.json", "/.well-known/oauth-protected-resource"] } })`.

## Existing APIs and OAuth

Only declare capabilities you already operate. All protocol URLs must be HTTPS. For example:

```ts
poppy({
  organization: { name: "Example Company", domain: "example.com" },
  apis: [{ type: "openapi", url: "https://example.com/openapi.json", description: "Check orders" }],
  oauth: { issuer: "https://auth.example.com", scopes_supported: ["orders:read"] },
  auth: {
    scopes: { "orders:read": "Read order details and tracking" },
    scope_hints: { "orders:read": { changes: "none", personal_data: true } },
  },
})
```

The integration advertises the issuer in `auth.issuer` and [RFC 9728](https://www.rfc-editor.org/rfc/rfc9728) metadata. Your issuer must publish matching RFC 8414 metadata with each serving origin (e.g. `https://example.com`, no trailing slash) in `protected_resources`. If your app owns metadata, set `resource` to that origin and include the issuer in `authorization_servers`. Use `oauth.disabled: true` to retain issuer identity without offering sign-in. Omit scope declarations in that case. A `poppy` protocol with `access: "signed_in"` and the Mediated Sign-In extension require active OAuth.

Use `web.disabled: true` only with a listed API or Company Agent and no browser join endpoint. Browser Control and website Operations require `web.browser_session_endpoint`. If you offer both sign-in and browser join, support `poppy:browser-sign-in` and advertise it in the issuer or resource metadata. The integration warns if it can't see this scope locally; it doesn't fetch issuer metadata. If it grants full account access, describe that explicitly to users and set `web.unscoped: true`.

## Troubleshooting

- **404:** Missing OAuth is expected for guest discovery. For unexpected misses check the host and port, deployment overrides and adapter. An unlisted `www`, preview or staging host won't work.
- **HTML or redirect:** Exempt both exact paths from login, locale rewrites, static assets and SPA fallbacks. Check the origin directly before testing the CDN.
- **429:** Check proxy, WAF and server rate limits. Allow public GET and HEAD requests to these two paths; the integration itself has no limiter.
- **Validate:** Run the [official Company validator](https://github.com/personal-agent-protocol/personal-agent-protocol/tree/main/kit/company/validate) against the deployed HTTPS origin with `--milestone foundation`.

MIT licensed.
