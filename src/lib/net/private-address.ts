/**
 * Address classification shared by the server-side request guards (webhooks, the SMS gateway URL) and the
 * client-address check. Pure functions with no Node-only imports.
 */

function bare(raw: string): string {
  return raw.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
}

function ipv4Octets(host: string): number[] | null {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const octets = m.slice(1).map(Number);
  return octets.every((n) => n <= 255) ? octets : null;
}

function privateIpv4([a, b]: number[]): boolean {
  return (
    a === 0 || // "this network"
    a === 10 ||
    a === 127 || // loopback
    (a === 169 && b === 254) || // link-local, cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    a >= 224 // multicast and reserved
  );
}

function privateIpv6(host: string): boolean {
  if (host === "::" || host === "::1") return true;
  if (host.startsWith("::ffff:")) {
    const tail = host.slice(7);
    const v4 = ipv4Octets(tail);
    return v4 ? privateIpv4(v4) : true; // hex-form mapped addresses: treat as internal
  }
  const first = host.split(":")[0];
  if (!first) return true; // other "::x" forms (IPv4-compatible etc.)
  const n = parseInt(first, 16);
  if (Number.isNaN(n)) return true;
  return (
    (n & 0xfe00) === 0xfc00 || // fc00::/7 unique local
    (n & 0xffc0) === 0xfe80 || // fe80::/10 link-local
    (n & 0xffc0) === 0xfec0 || // fec0::/10 site-local
    (n & 0xff00) === 0xff00 // ff00::/8 multicast
  );
}

/** True for an IPv4 or IPv6 literal (with or without [brackets]). */
export function isIpLiteral(raw: string): boolean {
  const host = bare(raw);
  return Boolean(ipv4Octets(host)) || (host.includes(":") && /^[0-9a-f:.]+$/.test(host));
}

/** Loopback, private LAN, link-local, CGNAT, unique-local, multicast or unspecified IP literal. */
export function isPrivateIp(raw: string): boolean {
  const host = bare(raw);
  const v4 = ipv4Octets(host);
  if (v4) return privateIpv4(v4);
  if (host.includes(":")) return privateIpv6(host);
  return false;
}

/** 127.x.x.x, ::1 or ::ffff:127.x.x.x. */
export function isLoopbackIp(raw: string): boolean {
  const host = bare(raw);
  const v4 = ipv4Octets(host.startsWith("::ffff:") ? host.slice(7) : host);
  return host === "::1" || Boolean(v4 && v4[0] === 127);
}

/**
 * Host names a server-side request must never reach: localhost names, mDNS/internal names, single-label LAN names,
 * integer/hex IP forms, and private IP literals. Public names are checked again after DNS lookup at send time
 * (see src/lib/net/public-host.ts), since a public name can still point at a private address.
 */
export function isPrivateOrLoopbackHost(raw: string): boolean {
  const host = bare(raw);
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".lan") ||
    host.endsWith(".home.arpa")
  ) {
    return true;
  }
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) return true; // 2130706433, 0x7f000001
  if (isIpLiteral(host)) return isPrivateIp(host);
  if (!host.includes(".")) return true; // single-label names resolve on the local network only
  return false;
}
