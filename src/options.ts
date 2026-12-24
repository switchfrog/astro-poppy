import { parseOptions as parseCore, PoppyConfigError } from "poppy-core";

type ScopeHint = {
  changes: "none" | "reversible" | "irreversible";
  personal_data: boolean;
};

type Extension = {
  version: string;
  endpoint?: string | undefined;
  fields?: readonly { name: string; label: string; secret: boolean }[] | undefined;
  scopes?: readonly string[] | undefined;
};

export interface PoppyOptions {
  /** Public Company identity. */
  organization: {
    /** Public display name. */
    name: string;
    /** Exact domain including a non-default port. */
    domain: string;
    /** HTTPS URL for the company logo. */
    logo_uri?: string | undefined;
  };
  /** Exact authorities. Replaces the default [organization.domain]. */
  hosts?: readonly string[] | undefined;
  /** Serve both managed routes. Defaults to true. */
  enabled?: boolean | undefined;
  /** Set false if the app serves protected resource metadata. */
  manageOAuthRoute?: boolean | undefined;
  /** Cache-Control on successful responses. Defaults to no-store. */
  cacheControl?: string | undefined;
  /** Ordinary signed-out browsing unless configured otherwise. */
  web?:
    | {
        /** Ask agents to use listed APIs or the Company Agent instead. */
        disabled?: boolean | undefined;
        /** Browser sign-in grants full account access. Requires browser_session_endpoint. */
        unscoped?: boolean | undefined;
        /** HTTPS base URL for joining a browser to a Session. */
        browser_session_endpoint?: string | undefined;
      }
    | undefined;
  /** Interfaces accepting Poppy Sessions. */
  apis?:
    | readonly {
        /** Protocol used by the interface. */
        type: "openapi" | "mcp";
        /** HTTPS OpenAPI description or MCP resource. */
        url: string;
        /** What an agent can do with the API. */
        description: string;
      }[]
    | undefined;
  /** Existing authorization server. Omit for issuerless discovery. */
  oauth?:
    | {
        /** Exact HTTPS issuer identifier, without query or fragment. */
        issuer: string;
        /** Keep issuer identity without offering sign-in. */
        disabled?: boolean | undefined;
        /** Scope tokens advertised in protected resource metadata. */
        scopes_supported?: readonly string[] | undefined;
      }
    | undefined;
  /** Scope descriptions and impact hints published in poppy.json. */
  auth?:
    | {
        scopes?: Readonly<Record<string, string>> | undefined;
        scope_hints?: Readonly<Record<string, ScopeHint>> | undefined;
      }
    | undefined;
  /** Existing Company Agent conversation protocols. */
  agent?:
    | {
        protocols: readonly {
          type: string;
          endpoint: string;
          description: string;
          access?: "session" | "signed_in" | undefined;
        }[];
      }
    | undefined;
  /** HTTPS endpoint for task coverage, skills and feedback. */
  tasks?: { endpoint: string } | undefined;
  /** Protocol or domain-prefixed extension names and major versions. */
  extensions?: Readonly<Record<string, readonly Extension[]>> | undefined;
  /** Other versions served on the same host; links follow the matched domain. */
  supported_versions?: Readonly<Record<string, string>> | undefined;
}

export function parseOptions(input: unknown) {
  if (!input || typeof input !== "object" || !("organization" in input))
    throw new TypeError("[astro-poppy] Set organization: { name, domain } in your Astro config");
  const { cacheControl = "no-store", ...options } = input as PoppyOptions;
  if (typeof cacheControl !== "string" || !cacheControl.trim() || !/^[ -~]+$/.test(cacheControl))
    throw new TypeError("[astro-poppy] cacheControl: expected a single ASCII header value");
  if (options.oauth?.scopes_supported?.length === 0)
    throw new TypeError("[astro-poppy] oauth.scopes_supported: omit empty scopes");
  try {
    const { manageOAuthRoute = true } = options;
    const config = parseCore(
      {
        ...options,
        manageOAuthRoute,
        hosts: options.supported_versions ? undefined : options.hosts,
      },
      { rootOnly: true },
    );
    const { organization, hosts } = options;
    const deployment =
      options.supported_versions && hosts !== undefined
        ? parseCore({ organization, hosts })
        : config;
    return {
      config,
      cacheControl,
      hosts: deployment.hosts,
      web: config.document.web,
      apis: config.document.apis ?? (options.apis && []),
      scopes: config.scopes_supported,
      extensions: config.document.extensions,
    };
  } catch (error) {
    if (!(error instanceof PoppyConfigError)) throw error;
    let message = error.message.replace(/\[(\d+)\]/g, ".$1");
    if (error.field === "extensions") {
      const entries = Object.entries(options.extensions ?? {});
      for (const [name, values] of entries) {
        const i = values.findIndex(
          (v) =>
            (name === "browser-control" && v.version === "1") ||
            (name === "operations" && v.version === "3" && v.endpoint),
        );
        if (i !== -1) message = `extensions.${name}.${i}: ${message}`;
      }
    }
    throw new TypeError(`[astro-poppy] ${message}`);
  }
}
