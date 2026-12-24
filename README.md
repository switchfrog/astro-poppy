# astro-poppy

Astro 5, 6, and 7 integration for [Personal Agent Protocol (Poppy 1.0)](https://personalagentprotocol.org/docs/1.0/spec) discovery. Injects on-demand endpoints for `/.well-known/poppy.json` and `/.well-known/oauth-protected-resource` (optional [RFC 9728](https://www.rfc-editor.org/rfc/rfc9728) OAuth metadata) so personal AI agents can find your site, APIs, and OAuth server.

Even when the rest of your Astro site is prerendered HTML, `astro-poppy` requires a server adapter (`@astrojs/node`, `@astrojs/cloudflare`, `@astrojs/vercel`, etc.). Both `.well-known` endpoints run at request time to check the incoming `Host` header—preventing preview deploys from claiming to be `example.com` and returning a real JSON `404` on `/.well-known/oauth-protected-resource` instead of an HTML fallback page when OAuth isn't configured.

## Setup

Add a server adapter matching your Astro major first if you don't already have one (on Node: `@astrojs/node@9` for Astro 5, `@astrojs/node@10` for Astro 6, or `@astrojs/node@11` for Astro 7), then install the integration:

```sh
npx astro add astro-poppy
```

Set `organization` in `astro.config.ts`:

```ts
// astro.config.ts
import { defineConfig } from "astro/config";
import node from "@astrojs/node";
import poppy from "astro-poppy";

export default defineConfig({
  adapter: node({ mode: "standalone" }),
  integrations: [
    poppy({
      organization: { name: "Example Company", domain: "example.com" },
    }),
  ],
});
```

Pass `manageOAuthRoute: false` to `poppy()` if your app already serves `/.well-known/oauth-protected-resource`.

### Testing locally

Host matching is strict, so hitting `localhost:4321` directly returns `404`. Start `astro dev` and pass your configured `Host` header to `curl`:

```sh
curl -H 'Host: example.com' http://127.0.0.1:4321/.well-known/poppy.json
```

```json
{
  "protocol_version": "1.0",
  "organization": { "name": "Example Company", "domain": "example.com" },
  "web": {}
}
```

`web: {}` advertises ordinary signed-out browsing, and `/.well-known/oauth-protected-resource` returns `404` JSON until `oauth` is configured.

To open the endpoint directly in a browser locally, bind Astro to `127.0.0.1` and override `POPPY_HOSTS` (`localhost` is rejected because Poppy requires a dotted hostname or IPv4 address):

```sh
POPPY_HOSTS='["127.0.0.1:4321"]' npx astro dev --host 127.0.0.1 --port 4321
```

To smoke-test a built standalone Node bundle locally, run `npx astro build` and start `POPPY_HOSTS='["127.0.0.1:4321"]' HOST=127.0.0.1 PORT=4321 node dist/server/entry.mjs`.

## Advertising APIs and OAuth

```ts
// astro.config.ts
import { defineConfig } from "astro/config";
import node from "@astrojs/node";
import poppy from "astro-poppy";

export default defineConfig({
  adapter: node({ mode: "standalone" }),
  integrations: [
    poppy({
      organization: {
        name: "Example Company",
        domain: "example.com",
        logo_uri: "https://example.com/logo.png",
      },
      apis: [
        {
          type: "openapi",
          url: "https://example.com/openapi.json",
          description: "Check order status",
        },
      ],
      oauth: {
        issuer: "https://auth.example.com",
        scopes_supported: ["orders:read"],
      },
      auth: {
        scopes: { "orders:read": "Read order details and tracking" },
        scope_hints: {
          "orders:read": { changes: "none", personal_data: true },
        },
      },
    }),
  ],
});
```

`oauth` sets `auth.issuer` in `poppy.json` and serves `200` RFC 9728 metadata at `/.well-known/oauth-protected-resource` with `resource: "https://<matched-host>"`, `authorization_servers: [oauth.issuer]`, and non-empty `scopes_supported`. `auth` populates `auth.scopes` and `auth.scope_hints` in `poppy.json` and merges `auth.scopes` keys into `scopes_supported`.

Setting `oauth.disabled: true` keeps `200` issuer discovery active on both routes while adding `auth.disabled: true` in `poppy.json` so agents don't offer sign-in; omit `scopes_supported` and `auth` scope fields in that mode. When enabling both `oauth` sign-in and `web.browser_session_endpoint`, make sure your issuer supports `poppy:browser-sign-in` (or list it in `oauth.scopes_supported`).

## Options

`poppy()` validates options during `astro dev` and `astro build`, failing early on malformed `https://` URLs, conflicting files in `public/.well-known/`, duplicate routes, or `trailingSlash: "always"` when `manageOAuthRoute` is `true` (set `trailingSlash` to `"ignore"` or `"never"`):

```ts
export interface PoppyOptions {
  organization: {
    name: string;
    domain: string;      // e.g. "example.com" or "shop.example.com:8443" (omit :443)
    logo_uri?: string;   // https:// URL
  };
  hosts?: readonly string[];      // replaces [organization.domain]; include organization.domain to keep both
  enabled?: boolean;              // default: true
  manageOAuthRoute?: boolean;     // default: true
  cacheControl?: string;          // default: "no-store" on 200s; errors always send "no-store"
  web?: {
    disabled?: boolean;                // API/agent-only; requires apis or agent
    unscoped?: boolean;                // browser sign-in grants full account access
    browser_session_endpoint?: string; // https:// base URL without trailing slash, query, or fragment
  };
  apis?: readonly {
    type: "openapi" | "mcp";
    url: string;
    description: string;
  }[];
  oauth?: {
    issuer: string;
    disabled?: boolean;
    scopes_supported?: readonly string[]; // emitted in /.well-known/oauth-protected-resource
  };
  auth?: {
    scopes?: Readonly<Record<string, string>>; // emitted under auth.scopes in poppy.json
    scope_hints?: Readonly<Record<string, {    // emitted under auth.scope_hints in poppy.json
      changes: "none" | "reversible" | "irreversible";
      personal_data: boolean;
    }>>;
  };
  agent?: {
    protocols: readonly {
      type: string;
      endpoint: string;
      description: string;
      access?: "session" | "signed_in";
    }[];
  };
  tasks?: { endpoint: string };
  extensions?: Readonly<Record<string, readonly {
    version: string;
    endpoint?: string;
    fields?: readonly { name: string; label: string; secret: boolean }[];
    scopes?: readonly string[];
  }[]>>;
  supported_versions?: Readonly<Record<string, string>>; // e.g. { "0.4": "https://example.com/poppy-0.4.json" }; links follow matched host
}
```

## Deployment notes

### Runtime environment overrides

Override the host list or turn off discovery per deployment without rebuilding via server environment variables:

```sh
export POPPY_HOSTS='["example.com","shop.example.com"]'

# or disable discovery on a staging deployment:
export POPPY_ENABLED=false
```

On Cloudflare Workers, declare `POPPY_HOSTS` as a plain-text JSON string variable rather than a structured JSON binding, because Astro's Cloudflare environment bridge skips structured bindings. `POPPY_ENABLED` accepts `"true"` or `"false"`. Leaving a variable unset keeps your `astro.config.ts` setting; `""`, `"[]"`, or malformed JSON logs a warning once per server instance and fails closed with `404`.

### Reverse proxies, Astro 6 Node, and caching

Pass the original `Host` header through your reverse proxy (`X-Forwarded-Host` is ignored). If your site configures a subpath `base` such as `/docs`, rewrite root `/.well-known/poppy.json` and `/.well-known/oauth-protected-resource` internally to `/docs/.well-known/...` at your front proxy rather than redirecting.

On Astro 6 with `@astrojs/node@10`, reject missing or malformed `Host` headers at your HTTP proxy before Node (`@astrojs/node@10` can throw constructing a `URL` before Astro's endpoint code runs; Astro 7 with `@astrojs/node@11` handles this cleanly).

`200` responses include `Vary: Host`, so any CDN cache in front of Astro must key by `Host`. On Vercel with wildcard ISR enabled, exclude both paths in your adapter config: `vercel({ isr: { exclude: ["/.well-known/poppy.json", "/.well-known/oauth-protected-resource"] } })`.

## Links

- [Poppy Company validator](https://github.com/personal-agent-protocol/personal-agent-protocol/tree/main/kit/company/validate)
- [MIT License](LICENSE)
