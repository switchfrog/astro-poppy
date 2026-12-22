import { parseHost, parseHosts } from "./host.js";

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

function fail(path: string, message: string): never {
  throw new Error("[astro-poppy] " + path + ": " + message);
}

function object(value: unknown, path: string, keys?: string[]): asserts value is object {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  ) {
    fail(
      path,
      path === "organization"
        ? "Set organization: { name, domain } in your Astro config"
        : "Expected an object",
    );
  }
  if (!keys) return;
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) fail(path + "." + key, "Unknown option");
  }
}

function text(value: unknown, path: string): asserts value is string {
  if (typeof value !== "string" || !value.trim()) fail(path, "Expected non-empty text");
}

function flag(value: unknown, path: string) {
  if (value !== undefined && typeof value !== "boolean") fail(path, "Expected a boolean");
}

function https(value: unknown, path: string) {
  text(value, path);
  const authority = /^https:\/\/([^/?#]+)/.exec(value)?.[1];
  const host = parseHost(authority);
  if (!host || /[\s\\\p{Cc}]|%(?![\da-f]{2})/iu.test(value))
    fail(path, "Use an absolute HTTPS URL without credentials or an explicit :443");
  return host;
}

function list(
  value: unknown,
  path: string,
  allowEmpty = false,
): asserts value is readonly unknown[] {
  if (!Array.isArray(value) || (!allowEmpty && !value.length))
    fail(path, allowEmpty ? "Expected a list" : "Expected a non-empty list");
}

function scope(value: unknown, path: string) {
  if (typeof value !== "string" || !/^[\x21\x23-\x5b\x5d-\x7e]+$/.test(value))
    fail(path, "Expected an OAuth scope token");
}

function scopes(values: unknown, path: string) {
  list(values, path);
  for (const [i, item] of values.entries()) scope(item, path + "." + i);
}

const reserved = [
  "grant_type",
  "scope",
  "client_id",
  "client_secret",
  "client_assertion",
  "client_assertion_type",
  "resource",
  "sign_in_id",
  "one_time_code",
];
const protocolExtensions = [
  "browser-control",
  "disclosures",
  "links",
  "mediated-sign-in",
  "operations",
  "ucp",
];

function checkExtensions(
  extensions: NonNullable<PoppyOptions["extensions"]>,
  signIn: boolean,
  browserJoin: boolean,
) {
  object(extensions, "extensions");
  for (const [name, entries] of Object.entries(extensions)) {
    const path = "extensions." + name;
    const [domain, suffix] = name.split("/");
    if (!protocolExtensions.includes(name) && (!suffix || !parseHost(domain) || /[:\s]/.test(name)))
      fail(path, "Use a protocol name or domain/name");
    const mediated = name === "mediated-sign-in";
    if (mediated && !signIn) fail(path, "Requires active OAuth");
    list(entries, path);
    for (const [i, entry] of entries.entries()) {
      const key = path + "." + i;
      object(entry, key, mediated ? ["version", "fields", "scopes"] : ["version", "endpoint"]);
      text(entry.version, key + ".version");
      if (entry.endpoint !== undefined) https(entry.endpoint, key + ".endpoint");
      if (
        !browserJoin &&
        ((name === "operations" && entry.version === "3" && entry.endpoint) ||
          (name === "browser-control" && entry.version === "1"))
      )
        fail(key, "Requires web.browser_session_endpoint");
      if (mediated && entry.version === "1") {
        scopes(entry.scopes, key + ".scopes");
        list(entry.fields, key + ".fields");
        for (const field of entry.fields) {
          object(field, key + ".fields", ["name", "label", "secret"]);
          text(field.name, key + ".fields.name");
          if (reserved.includes(field.name)) fail(key + ".fields.name", "Reserved parameter");
          text(field.label, key + ".fields.label");
          if (typeof field.secret !== "boolean") fail(key + ".fields.secret", "Expected a boolean");
        }
      }
    }
  }
}

export function parseOptions(input: unknown) {
  object(input, "poppy", [
    "organization",
    "web",
    "apis",
    "hosts",
    "enabled",
    "manageOAuthRoute",
    "cacheControl",
    "oauth",
    "auth",
    "agent",
    "tasks",
    "extensions",
    "supported_versions",
  ]);
  const {
    organization,
    hosts,
    enabled = true,
    manageOAuthRoute = true,
    cacheControl = "no-store",
    web = {},
    apis,
    oauth,
    auth,
    agent,
    tasks,
    extensions,
    supported_versions,
  } = input as PoppyOptions;
  object(organization, "organization", ["name", "domain", "logo_uri"]);
  text(organization.name, "organization.name");
  const domain =
    parseHost(organization.domain) ??
    fail("organization.domain", "Expected a canonical dotted hostname with optional non-443 port");
  if (organization.logo_uri !== undefined) https(organization.logo_uri, "organization.logo_uri");
  const allowed =
    hosts === undefined
      ? [domain]
      : (parseHosts(hosts) ?? fail("hosts", "Use a non-empty list of exact hosts, without :443"));
  flag(enabled, "enabled");
  flag(manageOAuthRoute, "manageOAuthRoute");
  text(cacheControl, "cacheControl");
  if (!/^[ -~]+$/.test(cacheControl)) fail("cacheControl", "Expected a single ASCII header value");

  if (oauth !== undefined) {
    object(oauth, "oauth", ["issuer", "disabled", "scopes_supported"]);
    https(oauth.issuer, "oauth.issuer");
    if (/[?#]/.test(oauth.issuer)) fail("oauth.issuer", "Remove the query and fragment");
    flag(oauth.disabled, "oauth.disabled");
    if (oauth.scopes_supported !== undefined) {
      if (oauth.disabled) fail("oauth.scopes_supported", "Remove scopes when sign-in is disabled");
      scopes(oauth.scopes_supported, "oauth.scopes_supported");
    }
  }
  const signIn = !!oauth && !oauth.disabled;
  if (auth !== undefined) {
    object(auth, "auth", ["scopes", "scope_hints"]);
    if (!signIn) fail("auth", "Scope descriptions require active OAuth");
    if (auth.scopes !== undefined) {
      object(auth.scopes, "auth.scopes");
      for (const [name, description] of Object.entries(auth.scopes)) {
        scope(name, "auth.scopes");
        text(description, "auth.scopes." + name);
      }
    }
    if (auth.scope_hints !== undefined) {
      object(auth.scope_hints, "auth.scope_hints");
      for (const [name, hint] of Object.entries(auth.scope_hints)) {
        const path = "auth.scope_hints." + name;
        scope(name, path);
        object(hint, path, ["changes", "personal_data"]);
        if (!["none", "reversible", "irreversible"].includes(hint.changes))
          fail(path + ".changes", "Expected none, reversible or irreversible");
        if (typeof hint.personal_data !== "boolean")
          fail(path + ".personal_data", "Expected a boolean");
      }
    }
  }
  if (apis !== undefined) {
    list(apis, "apis", true);
    for (const [i, api] of apis.entries()) {
      const path = "apis." + i;
      object(api, path, ["type", "url", "description"]);
      if (api.type !== "openapi" && api.type !== "mcp") fail(path + ".type", "Use openapi or mcp");
      https(api.url, path + ".url");
      if (api.type === "mcp" && api.url.includes("#"))
        fail(path + ".url", "MCP resource URLs cannot contain a fragment");
      text(api.description, path + ".description");
    }
  }
  if (agent !== undefined) {
    object(agent, "agent", ["protocols"]);
    list(agent.protocols, "agent.protocols");
    for (const [i, protocol] of agent.protocols.entries()) {
      const path = "agent.protocols." + i;
      object(protocol, path, ["type", "endpoint", "description", "access"]);
      text(protocol.type, path + ".type");
      text(protocol.description, path + ".description");
      https(protocol.endpoint, path + ".endpoint");
      if (
        protocol.access !== undefined &&
        (protocol.type !== "poppy" || !["session", "signed_in"].includes(protocol.access))
      )
        fail(path + ".access", "Use session or signed_in on a poppy protocol");
      if (protocol.access === "signed_in" && !signIn)
        fail(path + ".access", "Requires active OAuth");
    }
  }
  object(web, "web", ["disabled", "unscoped", "browser_session_endpoint"]);
  flag(web.disabled, "web.disabled");
  flag(web.unscoped, "web.unscoped");
  const join = web.browser_session_endpoint;
  if (web.disabled && (join !== undefined || (!apis?.length && !agent)))
    fail("web.disabled", "List an API or agent and remove browser_session_endpoint");
  if (web.unscoped && !join) fail("web.unscoped", "Requires browser_session_endpoint");
  if (join !== undefined) {
    https(join, "web.browser_session_endpoint");
    if (/[?#]|\/$/.test(join))
      fail("web.browser_session_endpoint", "Remove trailing slash, query or fragment");
  }
  if (tasks !== undefined) {
    object(tasks, "tasks", ["endpoint"]);
    https(tasks.endpoint, "tasks.endpoint");
  }
  if (extensions !== undefined) checkExtensions(extensions, signIn, !!join);
  if (supported_versions !== undefined) {
    object(supported_versions, "supported_versions");
    for (const [version, url] of Object.entries(supported_versions)) {
      const path = "supported_versions." + version;
      if (version === "1.0" || !/^\d+\.\d+$/.test(version))
        fail(path, "Use a different major.minor version");
      if (https(url, path) !== domain) fail(path, "Use organization.domain");
    }
  }
  return {
    manageOAuthRoute,
    enabled,
    cacheControl,
    hosts: allowed,
    organization: { ...organization, domain },
    web,
    apis,
    agent,
    tasks,
    extensions,
    supported_versions,
    auth: oauth && { issuer: oauth.issuer, disabled: oauth.disabled, ...auth },
    scopes: oauth?.scopes_supported,
  };
}
