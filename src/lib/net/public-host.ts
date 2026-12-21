import "server-only";
import { lookup } from "node:dns/promises";
import { isIpLiteral, isPrivateIp } from "./private-address";

/**
 * True when `hostname` resolves to any loopback / private / link-local address, so an outgoing request to it
 * would reach this PC or the shop network (a public name can point at 127.0.0.1 or 192.168.x.x).
 * A name that doesn't resolve returns false: the request then fails on its own with a DNS error.
 */
export async function resolvesToPrivateAddress(hostname: string): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (isIpLiteral(host)) return isPrivateIp(host);
  try {
    const addresses = await lookup(host, { all: true, verbatim: true });
    return addresses.some((a) => isPrivateIp(a.address));
  } catch {
    return false;
  }
}
