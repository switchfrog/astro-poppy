import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build as buildAstro } from "astro";
import { Miniflare } from "miniflare";
import { afterEach, expect, it, vi } from "vitest";

const fixture = fileURLToPath(new URL("../fixture/", import.meta.url));
const poppy = "/.well-known/poppy.json";
const metadata = "/.well-known/oauth-protected-resource";
const issuer = "https://auth.example.test";
const json = "application/json; charset=utf-8";

async function build(env: Record<string, string> = {}, outDir = "dist") {
  vi.stubEnv("ASTRO_TELEMETRY_DISABLED", "1");
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  try {
    await buildAstro({ root: fixture, outDir, logLevel: "silent" });
  } finally {
    vi.unstubAllEnvs();
  }
}

async function serve(outDir: string, env: Record<string, string> = {}) {
  await build(env, outDir);
  const { handler } = await import(fixture + outDir + "/server/entry.mjs");
  const server = createServer(handler).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Expected loopback server");
  return {
    close() {
      server.close();
    },
    request: requests(address.port),
  };
}

function requests(port: number) {
  return async (path: string, host = "example.test", method = "GET") => {
    const [response] = await once(
      get({
        hostname: "127.0.0.1",
        port,
        path,
        method,
        headers: { host, "x-forwarded-host": "example.test", accept: "text/html" },
      }),
      "response",
    );
    return new Response(response, { status: response.statusCode, headers: response.headers });
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

async function expectMissing(response: Response) {
  expect(response.status).toBe(404);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("content-type")).toBe(json);
  expect(response.headers.get("vary")).toBe("Host");
  expect(await response.json()).toEqual({ error: "not_found" });
}

it("keeps guest discovery out of static assets, locale redirects, auth and the HTML catch-all", async ({
  onTestFinished,
}) => {
  const { request, close } = await serve("dist/guest");
  onTestFinished(close);
  const client = fixture + "dist/guest/client";
  expect(existsSync(client + poppy)).toBe(false);
  expect(existsSync(client + metadata)).toBe(false);
  expect(readFileSync(client + "/sitemap-0.xml", "utf8")).not.toContain(".well-known");
  expect(readFileSync(client + "/robots.txt", "utf8")).toContain("sitemap-index.xml");
  expect((await request("/")).headers.get("location")).toBe("/en/");
  expect((await request("/en/private")).status).toBe(401);
  expect(await (await request("/fr/other")).text()).toContain("Catch-all page");
  const response = await request(poppy);
  expect(response.headers.get("referrer-policy")).toBe("same-origin");
  expect(await response.json()).toEqual({
    protocol_version: "1.0",
    organization: { name: "Example", domain: "example.test" },
    web: {},
  });
  await expectMissing(await request(metadata));
  const options = await request(poppy, "example.test", "OPTIONS");
  expect(options.status).toBe(405);
  expect(options.headers.get("allow")).toBe("GET, HEAD");
}, 120_000);

it("binds each document only to the exact Host, including non-default ports", async ({
  onTestFinished,
}) => {
  const { request, close } = await serve("dist/oauth", { TEST_ISSUER: issuer });
  onTestFinished(close);
  vi.stubEnv("POPPY_HOSTS", '["example.test","example.test:8443"]');
  for (const path of [poppy, metadata]) {
    for (const host of ["example.test", "EXAMPLE.TEST", "example.test:443", "example.test:8443"]) {
      const response = await request(path, host);
      expect(response.status, host).toBe(200);
      expect(response.headers.get("content-type")).toBe(json);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const domain = host.toLowerCase().replace(/:443$/, "");
      expect(await response.json()).toEqual(
        path === poppy
          ? {
              protocol_version: "1.0",
              organization: { name: "Example", domain },
              web: {},
              auth: { issuer },
            }
          : {
              resource: "https://" + domain,
              authorization_servers: [issuer],
              scopes_supported: ["orders:read"],
            },
      );
      const head = await request(path, host, "HEAD");
      expect(head.status).toBe(200);
      expect(head.headers.get("content-type")).toBe(json);
      expect(head.headers.get("cache-control")).toBe("no-store");
      expect(await head.text()).toBe("");
    }
    for (const host of [
      "",
      "example.test.",
      "example.test:8443:443",
      "example.test:443:443",
      "example.test:80",
      "example.test:abc",
      "example.test,internal",
      "user@example.test",
      "www.example.test",
      "staging.example.test",
      "x.vercel.app",
      "x.pages.dev",
      "x.workers.dev",
      "x.netlify.app",
    ]) {
      await expectMissing(await request(path, host));
    }
  }
  vi.stubEnv("POPPY_HOSTS", '["other.test"]');
  await expectMissing(await request(poppy));
  expect((await request(poppy, "other.test")).status).toBe(200);
  for (const value of [
    "",
    "invalid",
    "{}",
    "[]",
    '["example.test",false]',
    '["example.test","*"]',
    '["example.test","999.999.999.999"]',
    '["example.test","0177.0.0.1"]',
  ]) {
    vi.stubEnv("POPPY_HOSTS", value);
    await expectMissing(await request(poppy));
    await expectMissing(await request(metadata));
  }
  vi.stubEnv("POPPY_HOSTS", undefined);
  for (const value of ["false", "", "on", "1"]) {
    vi.stubEnv("POPPY_ENABLED", value);
    await expectMissing(await request(poppy));
    await expectMissing(await request(metadata));
  }
}, 120_000);

it("publishes only declared capabilities with the configured host and cache policy", async ({
  onTestFinished,
}) => {
  const organization = {
    name: "Example",
    domain: "example.test",
    logo_uri: "https://example.test/logo.svg",
  };
  const web = { unscoped: true, browser_session_endpoint: "https://example.test/join" };
  const apis = [{ type: "mcp", url: "https://example.test/mcp", description: "Orders" }];
  const agent = {
    protocols: [
      {
        type: "poppy",
        endpoint: "https://example.test/talk",
        description: "Support",
        access: "signed_in",
      },
    ],
  };
  const tasks = { endpoint: "https://example.test/tasks" };
  const extensions = {
    "example.test/gift": [{ version: "1", endpoint: "https://example.test/gift" }],
    "browser-control": [{ version: "1" }],
    operations: [{ version: "3", endpoint: "https://example.test/ops" }],
  };
  const auth = {
    scopes: { "poppy:browser-sign-in": "Full website access" },
    scope_hints: { "poppy:browser-sign-in": { changes: "irreversible", personal_data: true } },
  };
  const host = "shop.example.test";
  const { request, close } = await serve("dist/full", {
    TEST_OPTIONS: JSON.stringify({
      organization,
      web,
      apis,
      agent,
      tasks,
      extensions,
      auth,
      hosts: [host.toUpperCase()],
      enabled: false,
      supported_versions: { "0.3": "https://example.test/v03.json" },
      cacheControl: "public, max-age=60",
      oauth: { issuer, scopes_supported: ["poppy:browser-sign-in"] },
    }),
  });
  onTestFinished(close);
  await expectMissing(await request(poppy, host));
  vi.stubEnv("POPPY_ENABLED", "true");
  await expectMissing(await request(poppy));
  const response = await request(poppy, host);
  expect(response.headers.get("vary")).toBe("Host");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(response.headers.get("cache-control")).toBe("public, max-age=60");
  expect(await response.json()).toEqual({
    protocol_version: "1.0",
    organization: { ...organization, domain: host },
    web,
    apis,
    agent,
    tasks,
    extensions,
    auth: { ...auth, issuer },
    supported_versions: { "0.3": "https://shop.example.test/v03.json" },
  });
  const resource = await request(metadata, host);
  expect(resource.headers.get("vary")).toBe("Host");
  expect(resource.headers.get("cache-control")).toBe("public, max-age=60");
  expect(await resource.json()).toEqual({
    resource: "https://" + host,
    authorization_servers: [issuer],
    scopes_supported: ["poppy:browser-sign-in"],
  });
}, 120_000);

it("retains a disabled issuer and permits child resources", async ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), "astro-poppy-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(dir + metadata, { recursive: true });
  writeFileSync(dir + metadata + "/api", "{}");
  const { request, close } = await serve("dist/disabled", {
    TEST_PUBLIC_DIR: dir,
    TEST_OPTIONS: JSON.stringify({ oauth: { issuer, disabled: true } }),
  });
  onTestFinished(close);
  expect(await (await request(poppy)).json()).toMatchObject({ auth: { issuer, disabled: true } });
  expect(await (await request(metadata)).json()).toEqual({
    resource: "https://example.test",
    authorization_servers: [issuer],
  });
}, 120_000);

it("rejects trailing-slash routing before advertising a broken issuer", async () => {
  await expect(build({ TEST_SLASH: "always", TEST_ISSUER: issuer })).rejects.toThrow(
    /trailingSlash.*oauth-protected-resource/,
  );
}, 60_000);

it("leaves app-owned metadata alone when opted out", async ({ onTestFinished }) => {
  const { request, close } = await serve("dist/owned", { TEST_APP_METADATA: "owned" });
  onTestFinished(close);
  vi.stubEnv("POPPY_ENABLED", "false");
  await expectMissing(await request(poppy));
  expect(await (await request(metadata)).json()).toMatchObject({
    resource_name: "App-owned resource",
  });
}, 120_000);

it("rejects an adapter-free export", async () => {
  await expect(build({ TEST_ADAPTER: "none" })).rejects.toThrow(/Add an Astro adapter/);
}, 60_000);

it("rejects a second handler for a managed path", async () => {
  await expect(build({ TEST_APP_METADATA: "duplicate" })).rejects.toThrow(
    /Duplicate.*oauth-protected-resource/,
  );
}, 60_000);

it("rejects wildcard prerendering of the discovery routes", async () => {
  await expect(build({ TEST_PRERENDER: "true" })).rejects.toThrow(/Cannot prerender.*well-known/);
}, 60_000);

it.for([poppy, metadata + ".html"])(
  "rejects a static asset that would bypass host checks: %s",
  { timeout: 60_000 },
  async (asset, { onTestFinished }) => {
    const dir = mkdtempSync(join(tmpdir(), "astro-poppy-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, ".well-known"));
    writeFileSync(dir + asset, "{}");
    await expect(build({ TEST_PUBLIC_DIR: dir })).rejects.toThrow(
      /Static files bypass host checks/,
    );
  },
);

it("serves both on-demand routes in an otherwise static Cloudflare site", async ({
  onTestFinished,
}) => {
  await build({
    TEST_ADAPTER: "cloudflare",
    TEST_ISSUER: issuer,
    TEST_OPTIONS: JSON.stringify({ enabled: false }),
  });
  const cfWorker = fixture + ".cloudflare/output/v1/workers/default/";
  const workerConfig = JSON.parse(readFileSync(cfWorker + "worker.config.json", "utf8")) as {
    compatibilityDate: string;
    manifest: { mainModule: string };
  };
  expect(existsSync(cfWorker + "bundle/" + workerConfig.manifest.mainModule)).toBe(true);
  expect(existsSync(cfWorker + "assets" + poppy)).toBe(false);
  expect(existsSync(cfWorker + "assets" + metadata)).toBe(false);
  const modulesRoot = cfWorker + "bundle";
  const files = readdirSync(modulesRoot, { recursive: true, encoding: "utf8" }).filter((path) =>
    path.endsWith(".mjs"),
  );
  const worker = new Miniflare({
    host: "127.0.0.1",
    cf: false,
    enableDevRegistry: false,
    logRequests: false,
    workers: [
      {
        config: {
          name: "astro-poppy",
          compatibilityDate: workerConfig.compatibilityDate,
          manifest: {
            mainModule: workerConfig.manifest.mainModule,
            modulesRoot,
            modules: Object.fromEntries(
              files.map((file) => [
                file.replaceAll("\\", "/"),
                { type: "esm", contents: readFileSync(join(modulesRoot, file), "utf8") },
              ]),
            ),
          },
          assets: {
            directory: cfWorker + "assets",
            hasUserWorker: true,
          },
          env: {
            ASSETS: { type: "assets" },
            POPPY_ENABLED: { type: "text", value: "true" },
            POPPY_HOSTS: { type: "text", value: '["shop.example.test"]' },
          },
        },
      },
    ],
  });
  onTestFinished(() => worker.dispose());
  const request = requests(Number((await worker.ready).port));
  expect((await request("/en/")).status).toBe(200);
  expect(await (await request("/robots.txt")).text()).toContain("sitemap-index.xml");
  for (const path of [poppy, metadata]) {
    const response = await request(path, "shop.example.test");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject(
      path === poppy ? { auth: { issuer } } : { authorization_servers: [issuer] },
    );
    await expectMissing(await request(path));
  }
}, 120_000);
