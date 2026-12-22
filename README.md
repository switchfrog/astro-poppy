# astro-poppy

Astro 5, 6, and 7 integration for [Personal Agent Protocol (Poppy 1.0)](https://personalagentprotocol.org/docs/1.0/spec.md) discovery. It injects on-demand endpoints for `/.well-known/poppy.json` and `/.well-known/oauth-protected-resource` for optional [RFC 9728](https://www.rfc-editor.org/rfc/rfc9728) OAuth metadata so personal AI agents can find your site, APIs, and OAuth server.

Even if the rest of your Astro site is prerendered static HTML, `astro-poppy` requires a server adapter such as `@astrojs/node`, `@astrojs/cloudflare`, or `@astrojs/vercel`. Both `.well-known` endpoints run at request time to check the incoming `Host` header, which prevents preview builds from claiming to be `example.com` and returns a real JSON `404` on `/.well-known/oauth-protected-resource` instead of an HTML fallback page when OAuth isn't configured.

## Setup

Install a server adapter first if your project doesn't already have one. On Node, use `@astrojs/node@9` with Astro 5, `@astrojs/node@10` with Astro 6, or `@astrojs/node@11` with Astro 7. Then add the integration:

```sh
npx astro add astro-poppy
```

Fill in `organization` inside `astro.config.ts` before starting Astro:

```ts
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

If your app already serves `/.well-known/oauth-protected-resource`, pass `manageOAuthRoute: false` to `poppy()` to handle that route yourself.

### Testing locally

Host matching is strict by default, so hitting `localhost:4321` directly returns `404`. Start `astro dev` and pass your configured `Host` header to `curl`:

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

`web: {}` advertises ordinary signed-out web browsing, and `/.well-known/oauth-protected-resource` returns HTTP `404` JSON until you configure `oauth`.

To open the endpoint directly in a browser during local dev, bind Astro to `127.0.0.1` and override the allowed host list with `POPPY_HOSTS`. Poppy requires a dotted hostname or IPv4 address, so `localhost` is not accepted:

```sh
POPPY_HOSTS='["127.0.0.1:4321"]' npx astro dev --host 127.0.0.1 --port 4321
```

To smoke-test a built standalone Node bundle locally, run `npx astro build` and start the entry server with `POPPY_HOSTS='["127.0.0.1:4321"]' HOST=127.0.0.1 PORT=4321 node dist/server/entry.mjs`.

## Options

```typescript
export interface PoppyOptions {
  organization: {
    name: string;
    domain: string;      // e.g. "example.com" or "shop.example.com:8443" (omit :443)
    logo_uri?: string;   // https:// URL
  };
  hosts?: readonly string[];      // replaces [organization.domain]; list organization.domain too to keep both
  enabled?: boolean;              // default: true
  manageOAuthRoute?: boolean;     // default: true
  cacheControl?: string;          // default: "no-store" on 200s; 404s always send "no-store"
  web?: {
    disabled?: boolean;                // API/agent-only; requires apis or agent
    unscoped?: boolean;                // browser sign-in grants full account access
    browser_session_endpoint?: string; // https:// base URL without query or fragment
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
  agent?: {                                    // emitted under agent in poppy.json
    protocols: readonly {
      type: string;
      endpoint: string;
      description: string;
      access?: "session" | "signed_in";
    }[];
  };
  tasks?: { endpoint: string };                // emitted under tasks in poppy.json
  extensions?: Readonly<Record<string, readonly { // protocol or domain-prefixed extensions in poppy.json
    version: string;
    endpoint?: string;
    fields?: readonly { name: string; label: string; secret: boolean }[];
    scopes?: readonly string[];
  }[]>>;
  supported_versions?: Readonly<Record<string, string>>; // e.g. { "0.4": "https://example.com/poppy-0.4.json" }
}
```

`poppy()` validates options during `astro dev` and `astro build`. It fails the build early on malformed `https://` URLs, conflicting files in `public/.well-known/`, duplicate routes, or `trailingSlash: "always"` when `manageOAuthRoute` is `true` (set `trailingSlash` to `"ignore"` or `"never"`).

## Advertising APIs and OAuth

```typescript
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
})
```

`astro-poppy` keeps OAuth server settings under `oauth` and human-facing scope metadata under `auth`:

- `oauth` sets `auth.issuer` in `poppy.json` and serves `200` RFC 9728 metadata at `/.well-known/oauth-protected-resource` with `resource: "https://<matched-host>"`, `authorization_servers: [oauth.issuer]`, and `scopes_supported` when non-empty.
- `auth` populates `auth.scopes` and `auth.scope_hints` inside `poppy.json`.
- Setting `oauth.disabled: true` keeps `200` issuer discovery active on both routes and adds `auth.disabled: true` in `poppy.json` so agents don't offer sign-in. Build validation rejects `scopes_supported` and `auth` scope declarations when `oauth.disabled` is `true`, so omit them in that mode.
- If you enable both `oauth` sign-in and `web.browser_session_endpoint`, include `poppy:browser-sign-in` in `scopes_supported` or in your issuer's server metadata; `astro-poppy` prints a build warning if it doesn't see that scope locally.

## Deployment notes

### Runtime environment overrides

You can override the host list or turn off discovery per deployment without rebuilding using server environment variables or Cloudflare Workers plain-text variables:

```sh
export POPPY_HOSTS='["example.com","shop.example.com"]'

# or disable discovery on a staging deployment:
export POPPY_ENABLED=false
```

On Cloudflare Workers, declare `POPPY_HOSTS` as a plain-text JSON string variable rather than a structured JSON array binding, because Astro's Cloudflare environment bridge skips structured bindings. `POPPY_ENABLED` accepts lowercase `"true"` or `"false"`. Leaving a variable unset keeps your `astro.config.ts` value; an empty string `""`, `"[]"`, or malformed JSON fails closed with `404` and logs one warning per server instance.

### Reverse proxies, Astro 6 Node, and caching

Preserve the original `Host` header to Astro at your reverse proxy; `X-Forwarded-Host` is ignored. If your site configures a subpath `base` such as `/docs`, forward root `/.well-known/poppy.json` and `/.well-known/oauth-protected-resource` internally to `/docs/.well-known/...` at your front proxy rather than redirecting.

If you run Astro 6 on `@astrojs/node@10`, reject missing or malformed `Host` headers at your HTTP proxy before Node. `@astrojs/node@10` can throw constructing a `URL` on an invalid `Host` before Astro's endpoint code runs; Astro 7 with `@astrojs/node@11` handles this cleanly.

`200` responses carry `Vary: Host`, and any CDN cache enabled in front of Astro must include `Host` in its cache key. On Vercel with wildcard ISR enabled, exclude both paths in your adapter config: `vercel({ isr: { exclude: ["/.well-known/poppy.json", "/.well-known/oauth-protected-resource"] } })`.

## Links

- [Poppy Company validator](https://github.com/personal-agent-protocol/personal-agent-protocol/tree/main/kit/company/validate)
- [MIT License](LICENSE)
