const authority =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+(?::[1-9]\d{0,4})?$/i;

export type Host = string & { readonly __host: unique symbol };

export function parseHost(value: unknown): Host | undefined {
  if (typeof value !== "string" || !authority.test(value)) return;
  const name = value.toLowerCase();
  const url = URL.parse("https://" + name);
  if (url?.host === name && url.hostname.length <= 253 && url.hostname !== "0.0.0.0") {
    return name as Host;
  }
}

export function parseHosts(value: unknown): Host[] | undefined {
  if (!Array.isArray(value) || !value.length) return;
  const hosts: Host[] = [];
  for (const item of value) {
    const host = parseHost(item);
    if (!host) return;
    hosts.push(host);
  }
  return hosts;
}
