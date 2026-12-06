import "server-only";
import dgram from "node:dgram";
import os from "node:os";
import { execFile } from "node:child_process";
import { sqlVersionName } from "@/lib/connection";

export interface FoundServer {
  host: string; // PC name as SQL Server reports it
  instance: string; // "" = default instance (MSSQLSERVER)
  version: string;
  versionName: string;
  tcpPort: number | null;
  address: string; // IP the answer came from
  thisPc: boolean;
}

/**
 * Asks every SQL Server Browser on the local network to announce its instances
 * (SSRP: one 0x02 byte to UDP 1434, broadcast), like SSMS "Browse for more".
 * Only instances whose PC runs the "SQL Server Browser" service and allows UDP 1434 answer.
 */
export async function discoverSqlServers(waitMs = 2500): Promise<FoundServer[]> {
  const found = new Map<string, FoundServer>();
  const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
  const me = os.hostname().toLowerCase();

  socket.on("message", (msg, rinfo) => {
    if (msg.length < 3 || msg[0] !== 0x05) return;
    const len = msg.readUInt16LE(1);
    const text = msg.subarray(3, 3 + len).toString("latin1");
    for (const entry of text.split(";;")) {
      const parts = entry.split(";");
      const kv: Record<string, string> = {};
      for (let i = 0; i + 1 < parts.length; i += 2) kv[parts[i].toLowerCase()] = parts[i + 1];
      if (!kv.servername) continue;
      const instance = (kv.instancename || "").toUpperCase() === "MSSQLSERVER" ? "" : kv.instancename || "";
      const key = `${kv.servername}\\${instance}`.toLowerCase();
      found.set(key, {
        host: kv.servername,
        instance,
        version: kv.version || "",
        versionName: sqlVersionName(kv.version || ""),
        tcpPort: kv.tcp ? Number(kv.tcp) : null,
        address: rinfo.address,
        thisPc: kv.servername.toLowerCase() === me,
      });
    }
  });
  socket.on("error", () => undefined);

  await new Promise<void>((resolve) => socket.bind(0, () => resolve()));
  socket.setBroadcast(true);
  const probe = Buffer.from([0x02]);
  const targets = new Set<string>(["255.255.255.255", "127.0.0.1"]);
  // Directed broadcast for every IPv4 network this PC is on (some routers drop 255.255.255.255).
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list ?? []) {
      if (ni.family !== "IPv4" || ni.internal || !ni.netmask) continue;
      const ip = ni.address.split(".").map(Number);
      const mask = ni.netmask.split(".").map(Number);
      targets.add(ip.map((b, i) => (b & mask[i]) | (~mask[i] & 255)).join("."));
    }
  }
  for (const t of targets) socket.send(probe, 1434, t, () => undefined);
  await new Promise((r) => setTimeout(r, waitMs));
  socket.close();

  return [...found.values()].sort((a, b) => Number(b.thisPc) - Number(a.thisPc) || a.host.localeCompare(b.host) || a.instance.localeCompare(b.instance));
}

/** SQL Server ODBC drivers installed on this PC (for Windows authentication). */
export async function installedOdbcDrivers(): Promise<string[]> {
  const out = await new Promise<string>((resolve) =>
    execFile("reg.exe", ["query", "HKLM\\SOFTWARE\\ODBC\\ODBCINST.INI\\ODBC Drivers"], { windowsHide: true, timeout: 5000 }, (err, stdout) => resolve(err ? "" : stdout)),
  );
  const drivers = out
    .split(/\r?\n/)
    .map((l) => l.match(/^\s{2,}(.+?)\s{2,}REG_SZ\s{2,}Installed/i)?.[1])
    .filter((d): d is string => Boolean(d) && /SQL Server|SQL Native/i.test(d!));
  // Newest first; the legacy "SQL Server" driver last (it still works with SQL Server 2000-2008 R2).
  return drivers.sort((a, b) => (a === "SQL Server" ? 1 : b === "SQL Server" ? -1 : b.localeCompare(a, undefined, { numeric: true })));
}

export function thisPcName(): string {
  return os.hostname();
}
