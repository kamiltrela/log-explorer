// The explorer is a public demo, so anything that identifies a visitor is masked
// before it is stored: client IPs are truncated and request/response headers dropped.

const IPV4 = /\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/g;
// IPv6: either 5+ full groups or a compressed "::" form. Needs to be this strict
// so that times like 19:30:31 are left alone.
const IPV6 = /\b(?:[0-9a-f]{1,4}:){4,7}[0-9a-f]{1,4}\b|\b(?:[0-9a-f]{1,4}:){1,6}:(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4})*)?/gi;

const DROP_KEYS = new Set(["headers", "resp_headers", "cookie", "cookies", "authorization", "set-cookie", "password", "token"]);

export function maskIps(s: string): string {
  return s
    .replace(IPV4, (_m, a, b, c) => `${a}.${b}.${c}.0`)
    .replace(IPV6, (m) => {
      const groups = m.split(":").filter(Boolean);
      return groups.length >= 3 ? `${groups.slice(0, 3).join(":")}::` : m;
    });
}

export function redact<T>(value: T): T {
  if (typeof value === "string") return maskIps(value) as T;
  if (Array.isArray(value)) return value.map(redact) as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (DROP_KEYS.has(k.toLowerCase())) continue;
      out[k] = redact(v);
    }
    return out as T;
  }
  return value;
}
