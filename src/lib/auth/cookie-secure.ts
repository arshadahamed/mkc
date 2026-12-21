import "server-only";
import { headers } from "next/headers";
import { isHttpsRequest } from "./https";

/**
 * The `secure` flag for cookies set in this request: on for every HTTPS visit (the public Cloudflare address),
 * off for plain-HTTP LAN visits, where browsers would drop a Secure cookie and sign-in would loop.
 */
export async function secureCookie(): Promise<boolean> {
  return isHttpsRequest(await headers());
}
