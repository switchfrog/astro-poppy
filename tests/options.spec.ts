import { expect, it } from "vitest";
import { parseOptions } from "../src/options.js";

const organization = { name: "Example", domain: "example.test" };
const apis = [{ type: "mcp", url: "https://example.test/mcp", description: "Product search" }];
const issuer = "https://auth.example.test";

it("tells a new installer what to configure", () => {
  expect(() => parseOptions({})).toThrow(/Set organization: .*name, domain.*Astro config/);
});

it.each([
  { protocol_version: "1.1" },
  { enabled: "true" },
  { manageOAuthRoute: 0 },
  { hosts: "example.test" },
  { hosts: ["*.example.test"] },
  { hosts: ["example.test:443"] },
  { hosts: ["example.test:8443:443"] },
  { hosts: ["example.test:65536"] },
  { organization: { ...organization, domain: "localhost" } },
  { organization: { ...organization, name: " " } },
  { organization: { ...organization, logo_uri: "http://example.test/logo" } },
  { organization: { ...organization, typo: 1 } },
  { web: { unscoped: true } },
  { web: { disabled: true } },
  { web: { disabled: true, browser_session_endpoint: issuer }, apis },
  { web: { browser_session_endpoint: "https://user@example.test" } },
  { hosts: [] },
  { apis: [{ ...apis[0], url: "https://example.test/mcp#fragment" }] },
  { oauth: { issuer: "https://auth.example.test:443" } },
  { apis: [{ ...apis[0], description: "" }] },
  { apis: [{ ...apis[0], type: "graphql" }] },
  { apis: [{ ...apis[0], url: "https:///example.test" }] },
  { oauth: { issuer: issuer + "?q" } },
  { oauth: { issuer: issuer + "#" } },
  { oauth: { issuer: "https://auth.example.test:bad" } },
  { oauth: { issuer, scopes_supported: [] } },
  { oauth: { issuer, scopes_supported: ["two scopes"] } },
  { oauth: { issuer, disabled: 1 } },
  { auth: { issuer } },
])("rejects invalid options: %j", (override) => {
  const key = Object.keys(override)[0];
  expect(() => parseOptions({ organization, ...override })).toThrow(key);
});

it("accepts API-only discovery and browser join declarations", () => {
  expect(parseOptions({ organization, apis: [] }).apis).toEqual([]);
  expect(parseOptions({ organization, apis, web: { disabled: true } }).apis).toEqual(apis);
  const web = { unscoped: true, browser_session_endpoint: "https://example.test/join" };
  expect(parseOptions({ organization, web, oauth: { issuer } }).web).toEqual(web);
});

it.each(["999.999.999.999", "a.123", "0.0.0.0", "0177.0.0.1", "0x7f.0.0.1", "127.1", "0x7f000001"])(
  "rejects noncanonical authority %s",
  (domain) => {
    expect(() => parseOptions({ organization: { ...organization, domain } })).toThrow(
      "organization.domain",
    );
    expect(() => parseOptions({ organization, hosts: ["example.test", domain] })).toThrow("hosts");
  },
);

it("allows scopes split between the issuer and resource metadata", () => {
  const web = { browser_session_endpoint: "https://example.test/join" };
  const oauth = { issuer, scopes_supported: ["orders:read"] };
  expect(parseOptions({ organization, web, oauth }).scopes).toEqual(["orders:read"]);
});

it("allows endpointless Operations without browser join", () => {
  const extensions = { operations: [{ version: "3" }] };
  expect(parseOptions({ organization, extensions }).extensions).toEqual(extensions);
});

it.each([
  ["organization.logo", { organization: { ...organization, logo: "unknown" } }],
  ["apis.0.url", { apis: [{ ...apis[0], url: "https://example.test/mcp#fragment" }] }],
  [
    "auth.scope_hints.read.personal_data",
    { oauth: { issuer }, auth: { scope_hints: { read: { changes: "none" } } } },
  ],
  [
    "web.browser_session_endpoint",
    { web: { browser_session_endpoint: "https://example.test/join/" } },
  ],
  [
    "extensions.operations.0",
    { extensions: { operations: [{ version: "3", endpoint: "https://example.test/ops" }] } },
  ],
  ["extensions.browser-control.0", { extensions: { "browser-control": [{ version: "1" }] } }],
  [
    "oauth.scopes_supported",
    { oauth: { issuer, disabled: true, scopes_supported: ["orders:read"] } },
  ],
  [
    "agent.protocols.0.access",
    {
      agent: {
        protocols: [{ access: "signed_in", type: "poppy", description: "Help", endpoint: issuer }],
      },
    },
  ],
  ["tasks.endpoint", { tasks: { endpoint: "http://example.test" } }],
  ["extensions.future", { extensions: { future: [{ version: "1" }] } }],
  ["extensions.mediated-sign-in", { extensions: { "mediated-sign-in": [{ version: "1" }] } }],
  ["supported_versions.0.3", { supported_versions: { "0.3": "https://wrong.test/v03" } }],
  ["cacheControl", { cacheControl: "public\r\nX-Injected: yes" }],
] as const)("reports the invalid field %s", (field, override) => {
  expect(() => parseOptions({ organization, ...override })).toThrow(field);
});
