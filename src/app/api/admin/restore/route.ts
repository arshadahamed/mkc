import { existsSync } from "node:fs";
import type { NextRequest } from "next/server";
import { clientIp, isSameOrigin, requireApiLiveAdmin, stepUp403Response } from "@/lib/auth/session";
import { confirmSecondFactor } from "@/lib/auth/second-factor";
import { isSuperAdmin } from "@/lib/auth/super-admin";
import { hasSuperAdmin, listYears, logActivity, saveYear } from "@/lib/store";
import { getConnectionSettings } from "@/lib/connection";
import { fyLabel, yearFromName } from "@/lib/fy";
import { activeYear, describeDatabase, toYearDb } from "@/lib/years";
import {
  cloudConfigured,
  currentJob,
  deleteUpload,
  isUploadId,
  jobRunning,
  listUploads,
  readSyncStatus,
  startCloudSync,
  startUploadRestore,
  uploadPaths,
  validTarget,
  type RestoreJob,
} from "@/lib/restore";

export const dynamic = "force-dynamic";

async function admin(request: NextRequest) {
  if (!(await hasSuperAdmin())) {
    return {
      error: Response.json(
        {
          error: "No Super Administrator exists yet. Enter a Name, Username, and Password to create the Super Administrator before starting a database backup restore.",
          requireSuperAdminSetup: true,
          setupUrl: "/setup?next=%2Fadmin%2Fsystem%23restore&reason=restore",
        },
        { status: 409 },
      ),
    };
  }
  const auth = await requireApiLiveAdmin();
  if ("error" in auth) return { error: Response.json({ error: auth.error.status === 401 ? "Sign in again." : "Only administrators can restore backups, from a device allowed to use administration." }, { status: auth.error.status }) };
  if (auth.user.authLevel !== "full") return { error: stepUp403Response("Confirm your password to manage database backups and restores.") };
  // Restoring replaces the whole BUSY database on this PC, so it is kept to the Super Administrator.
  if (!isSuperAdmin(auth.user)) return { error: Response.json({ error: "Only the Super Administrator can restore database backups." }, { status: 403 }) };
  const user = auth.user;
  if (request.method !== "GET" && !isSameOrigin(request)) {
    return { error: Response.json({ error: "Cross-site request refused." }, { status: 403 }) };
  }
  return { user };
}

/** Current/last restore job, sync status and uploaded files waiting to be restored. */
export async function GET(request: NextRequest) {
  const a = await admin(request);
  if (a.error) return a.error;
  const [status, uploads, cloud] = await Promise.all([readSyncStatus(), listUploads().catch(() => []), cloudConfigured()]);
  return Response.json({ job: currentJob(), status, uploads, cloud }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const a = await admin(request);
  if (a.error) return a.error;
  const user = a.user!;
  const ip = await clientIp();
  const body = (await request.json().catch(() => ({}))) as { action?: string; id?: string; target?: string; confirm?: string; force?: boolean; code?: string };
  if (jobRunning()) return Response.json({ error: "Another restore is already running." }, { status: 409 });

  /** Restores replace data, so an account with two-step sign-in also confirms with a current code. */
  const codeBlock = async (what: string): Promise<Response | null> => {
    const check = await confirmSecondFactor(user.id, body.code);
    if (check.ok) return null;
    if (check.reason !== "required") {
      const why = check.reason === "limited" ? "too many wrong two-step codes" : "wrong two-step code";
      await logActivity({ username: user.username, action: "Restore refused", detail: `${what}: ${why}`, ip });
    }
    return Response.json({ error: check.error, needsCode: true, codeReason: check.reason }, { status: check.status });
  };

  const finished = (job: RestoreJob) =>
    logActivity({
      username: user.username,
      action: job.state === "done" ? "Restore finished" : "Restore failed",
      detail: `${job.label}${job.state === "failed" && job.result?.error ? `: ${String(job.result.error)}` : ""}`,
      ip,
    });

  if (body.action === "restore-upload") {
    if (!isUploadId(body.id)) return Response.json({ error: "Unknown upload." }, { status: 400 });
    if (!validTarget(body.target)) return Response.json({ error: "Pick a BUSY company database (BusyComp…) to restore into." }, { status: 400 });
    if (body.confirm !== body.target) return Response.json({ error: "Type the database name exactly to confirm." }, { status: 400 });
    const p = await uploadPaths(body.id);
    if (!p.meta || !p.filePath || !existsSync(p.filePath)) return Response.json({ error: "That uploaded file is gone (uploads are kept for a day). Upload it again." }, { status: 404 });

    // The current year's database must never be replaced by another year's backup: each financial year is
    // restored as its own database and viewed under Financial years.
    const activeDb = (await getConnectionSettings()).database;
    const backupDb = p.meta.header?.database ?? "";
    const backupYear = yearFromName(backupDb);
    const activeYearNo = yearFromName(activeDb);
    const target = body.target;
    if (target.toLowerCase() === activeDb.toLowerCase() && backupYear !== null && activeYearNo !== null && backupYear !== activeYearNo) {
      return Response.json(
        {
          error: `This backup is the ${fyLabel(backupYear)} financial year, but ${activeDb} is the current year (${fyLabel(activeYearNo)}). Restore it as its own database (${backupDb}) instead: it is then added to Financial years and the current year stays as it is.`,
        },
        { status: 400 },
      );
    }

    const blocked = await codeBlock(`${p.meta.fileName} into ${target}`);
    if (blocked) return blocked;
    const job = startUploadRestore({
      filePath: p.filePath,
      fileName: p.meta.fileName,
      target,
      by: user.username,
      onFinish: async (j) => {
        await finished(j);
        if (j.state !== "done") return;
        await deleteUpload(body.id!).catch(() => undefined);
        // Restored as its own database: list it as a previous financial year (if it is one).
        if (target.toLowerCase() !== activeDb.toLowerCase()) {
          try {
            const [s, cur] = await Promise.all([describeDatabase(target), activeYear()]);
            if (s && s.startYear < cur.startYear) {
              const existing = (await listYears()).find((y) => y.database.toLowerCase() === target.toLowerCase());
              await saveYear(toYearDb(s, "restored", user.username, existing));
              await logActivity({ username: user.username, action: "Added a financial year", detail: `${s.label} (${target}, restored from ${p.meta!.fileName})`, ip });
            }
          } catch {
            /* the year can still be added by hand under Financial years */
          }
        }
      },
    });
    await logActivity({ username: user.username, action: "Restore started", detail: job.label, ip });
    return Response.json({ job });
  }

  if (body.action === "cloud-sync") {
    const blocked = await codeBlock("cloud sync");
    if (blocked) return blocked;
    const job = startCloudSync({ by: user.username, force: Boolean(body.force), onFinish: finished });
    await logActivity({ username: user.username, action: "Cloud sync started", detail: body.force ? "forced" : undefined, ip });
    return Response.json({ job });
  }

  return Response.json({ error: "Unknown action." }, { status: 400 });
}

export async function DELETE(request: NextRequest) {
  const a = await admin(request);
  if (a.error) return a.error;
  const id = request.nextUrl.searchParams.get("id");
  if (!isUploadId(id)) return Response.json({ error: "Unknown upload." }, { status: 400 });
  await deleteUpload(id);
  return Response.json({ ok: true });
}
