import { createWriteStream, promises as fs } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { NextRequest } from "next/server";
import { clientIp, isSameOrigin, requireApiLiveAdmin, stepUp403Response } from "@/lib/auth/session";
import { isSuperAdmin } from "@/lib/auth/super-admin";
import { hasSuperAdmin, logActivity } from "@/lib/store";
import {
  MAX_UPLOAD_BYTES,
  UPLOAD_EXTENSIONS,
  inspectBackup,
  jobRunning,
  pruneUploads,
  uploadsDir,
  type BackupHeader,
  type UploadMeta,
} from "@/lib/restore";

export const dynamic = "force-dynamic";

/**
 * Receives a backup file as the raw request body (streamed straight to disk, so a 1 GB .bak
 * doesn't sit in memory) and reports what's inside it. Nothing is restored here.
 * This route is excluded from the proxy (whose body limit is 10 MB) and checks the admin itself.
 */
export async function POST(request: NextRequest) {
  if (!(await hasSuperAdmin())) {
    return Response.json(
      {
        error: "No Super Administrator exists yet. Enter a Name, Username, and Password to create the Super Administrator before uploading a database backup.",
        requireSuperAdminSetup: true,
        setupUrl: "/setup?next=%2Fadmin%2Fsystem%23restore&reason=restore",
      },
      { status: 409 },
    );
  }
  const auth = await requireApiLiveAdmin();
  if ("error" in auth) return Response.json({ error: auth.error.status === 401 ? "Sign in again." : "Only administrators can restore backups, from a device allowed to use administration." }, { status: auth.error.status });
  if (auth.user.authLevel !== "full") return stepUp403Response("Confirm your password to upload database backups.");
  if (!isSuperAdmin(auth.user)) return Response.json({ error: "Only the Super Administrator can restore database backups." }, { status: 403 });
  const user = auth.user;
  if (!isSameOrigin(request)) return Response.json({ error: "Cross-site request refused." }, { status: 403 });
  if (jobRunning()) return Response.json({ error: "A restore is running. Upload again when it has finished." }, { status: 409 });

  const headerName = request.headers.get("x-file-name") || "";
  let raw = headerName;
  try {
    raw = decodeURIComponent(headerName);
  } catch {
    raw = headerName;
  }
  const fileName = path.basename(raw).replace(/[^\w.\- ()]/g, "_").slice(0, 120) || "backup";
  const ext = path.extname(fileName).toLowerCase();
  if (!UPLOAD_EXTENSIONS.includes(ext)) return Response.json({ error: "Upload a .bak, .zip or .7z file." }, { status: 400 });
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > MAX_UPLOAD_BYTES) return Response.json({ error: `The file is larger than ${Math.round(MAX_UPLOAD_BYTES / 1048576)} MB.` }, { status: 413 });
  if (!request.body) return Response.json({ error: "No file received." }, { status: 400 });

  await pruneUploads();
  const now = new Date();
  const stamp = now.toISOString().replace(/\D/g, "").slice(0, 14);
  const id = `${stamp}-${randomBytes(4).toString("hex")}`;
  const dir = await uploadsDir();
  const filePath = path.join(dir, id + ext);

  let bytes = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      bytes += chunk.length;
      if (bytes > MAX_UPLOAD_BYTES) cb(new Error("too large"));
      else cb(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(request.body as import("node:stream/web").ReadableStream), limit, createWriteStream(filePath));
  } catch {
    await fs.rm(filePath, { force: true });
    return Response.json({ error: bytes > MAX_UPLOAD_BYTES ? "The file is too large." : "The upload was interrupted. Try again." }, { status: 400 });
  }
  if (bytes === 0) {
    await fs.rm(filePath, { force: true });
    return Response.json({ error: "The file is empty." }, { status: 400 });
  }

  const run = await inspectBackup(filePath, fileName);
  const result = run.result as (BackupHeader & { ok?: boolean; error?: string }) | null;
  if (!run.ok || !result || result.ok === false) {
    await fs.rm(filePath, { force: true });
    const error = result?.error || run.lines.filter((l) => /FAILED|ERROR/.test(l)).pop() || "This doesn't look like a SQL Server backup.";
    return Response.json({ error }, { status: 422 });
  }

  const meta: UploadMeta = {
    id,
    fileName,
    ext,
    sizeBytes: bytes,
    uploadedAt: now.toISOString(),
    by: user.username,
    header: {
      database: result.database,
      backupFinish: result.backupFinish,
      server: result.server,
      sqlVersion: result.sqlVersion,
      sizeBytes: result.sizeBytes,
      backupSets: result.backupSets,
      hasChecksums: result.hasChecksums,
      existingDatabases: result.existingDatabases ?? [],
    },
  };
  await fs.writeFile(path.join(dir, `${id}.json`), JSON.stringify(meta, null, 2), "utf8");
  await logActivity({
    username: user.username,
    action: "Uploaded backup file",
    detail: `${fileName}: ${meta.header!.database} from ${meta.header!.server}, made ${meta.header!.backupFinish}`,
    ip: await clientIp(),
  });
  return Response.json({ upload: meta });
}
