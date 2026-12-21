import "server-only";
import { headers } from "next/headers";
import { isIpLiteral, isPrivateIp } from "@/lib/net/private-address";
import { EDGE_HEADER } from "./client-address";

function hostOnly(value: string): string {
  const v = value.trim().toLowerCase();
  if (v.startsWith("[")) return v.slice(1, v.indexOf("]") > 0 ? v.indexOf("]") : undefined);
  return v.split(":")[0];
}

function isLocalName(name: string): boolean {
  if (!name) return false;
  if (name === "localhost" || name.endsWith(".localhost") || name.endsWith(".local")) return true;
  if (isIpLiteral(name)) return isPrivateIp(name);
  return !name.includes("."); // single-label PC name on the shop network, e.g. http://mkc-server:3002
}

/**
 * Creating the very first account (no administrator exists yet) is only allowed on the shop PC or the shop network:
 * http://localhost, a private LAN address, or the PC's own name. Requests through Cloudflare (or any public host
 * name) are refused, so nobody on the internet can claim a freshly installed or freshly reset system.
 */
export async function firstSetupAllowedHere(): Promise<boolean> {
  const h = await headers();
  if (h.get("cf-ray") || h.get("cf-connecting-ip") || h.get(EDGE_HEADER)) return false;
  const hosts = [h.get("host"), h.get("x-forwarded-host")?.split(",")[0]].filter((v): v is string => Boolean(v?.trim()));
  return hosts.length > 0 && hosts.every((v) => isLocalName(hostOnly(v)));
}
