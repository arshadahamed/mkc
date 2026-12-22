import type { NextConfig } from "next";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

function readPackageVersion(): string {
  try {
    const raw = readFileSync(new URL("./package.json", import.meta.url), "utf8");
    const parsed = JSON.parse(raw) as { version?: string };
    return typeof parsed.version === "string" && parsed.version.trim() ? parsed.version.trim() : "1.0.0";
  } catch {
    return "1.0.0";
  }
}

function readGitShortSha(): string {
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString("utf8")
      .trim();
  } catch {
    return "";
  }
}

const APP_VERSION = readPackageVersion();
const APP_BUILD = readGitShortSha();
const APP_BUILD_DATE = new Date().toISOString().slice(0, 10);

function hostOf(raw: string | undefined): string {
  if (!raw) return "";
  try {
    return new URL(raw).hostname;
  } catch {
    return "";
  }
}

/**
 * The addresses the development server answers fully, besides localhost: this PC and the shop network.
 * The public address (PUBLIC_APP_URL, e.g. busy.mkctc.cc) is left out on purpose: the dev server shows source code,
 * stack traces and a live-reload channel, so the internet should only ever reach the production build (start-app.ps1).
 * ALLOW_PUBLIC_DEV=true adds it back for a short test.
 */
function devOrigins(): string[] {
  const origins = new Set(["127.0.0.1", "192.168.*.*"]);
  const local = hostOf(process.env.LOCAL_APP_URL);
  if (local && local !== "localhost") origins.add(local);
  if (process.env.ALLOW_PUBLIC_DEV === "true") {
    const publicHost = hostOf(process.env.PUBLIC_APP_URL) || "busy.mkctc.cc";
    origins.add(publicHost);
  }
  return [...origins];
}

/**
 * Full Content-Security-Policy: pages may only load scripts, styles, images, fonts and data from this site, and frames
 * only from Google Maps. Next.js injects inline scripts without nonces, so 'unsafe-inline' stays for scripts; dev mode
 * also needs 'unsafe-eval'. If something stops working after an update, set CSP_REPORT_ONLY=true in .env.local: the
 * browser console then lists what the policy would block without blocking it, and only the basic rules are enforced.
 */
function fullCsp(): string {
  const dev = process.env.NODE_ENV !== "production";
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "frame-src https://www.google.com https://maps.google.com",
    "worker-src 'self'",
    "manifest-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");
}

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_APP_VERSION: APP_VERSION,
    NEXT_PUBLIC_APP_BUILD: APP_BUILD,
    NEXT_PUBLIC_APP_BUILD_DATE: APP_BUILD_DATE,
  },
  // Every page is per-user and reads live Busy data, so we render at request time
  // instead of using Cache Components.
  serverExternalPackages: ["mssql", "tedious", "msnodesqlv8", "mysql2"],
  poweredByHeader: false,
  experimental: {
    optimizePackageImports: ["lucide-react", "recharts"],
  },
  // Development only (`npm run dev`): the addresses people open the dev server by, besides localhost. Next.js refuses
  // its dev scripts and live connection to any other address, and then pages never become interactive there (buttons
  // such as "Show figures" do nothing). 127.0.0.1 has separate cookies from localhost; 192.168.*.* is the shop
  // network (phones and other PCs). The public address is not on the list (see devOrigins). The production build
  // (`npm start`) doesn't need this list.
  allowedDevOrigins: devOrigins(),
  // Development only: don't print server action arguments in the terminal. They include passwords (showing hidden
  // figures, changing a password) and would otherwise appear there in plain text.
  logging: { serverFunctions: false },
  // Browser-side protections for every page (sign-in included).
  async headers() {
    const https = process.env.COOKIE_SECURE === "true";
    const cspReportOnly = process.env.CSP_REPORT_ONLY === "true";
    return [
      {
        source: "/:path*",
        headers: [
          // Nobody can show these pages inside a frame (stops click-jacking of the sign-in form).
          { key: "X-Frame-Options", value: "DENY" },
          ...(cspReportOnly
            ? [
                { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
                { key: "Content-Security-Policy-Report-Only", value: fullCsp() },
              ]
            : [{ key: "Content-Security-Policy", value: fullCsp() }]),
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self), payment=(), usb=()" },
          ...(https ? [{ key: "Strict-Transport-Security", value: "max-age=31536000" }] : []),
        ],
      },
      {
        // Uploaded logo and favicon (Settings > Branding): images only, never run anything. Later rules win.
        source: "/brand/:path*",
        headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; sandbox; frame-ancestors 'none'" }],
      },
      {
        // Static brand vector & shopfront media: cache cleanly in browsers across every navigation.
        source: "/brand-mark.svg",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }],
      },
      {
        source: "/logo.svg",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }],
      },
      {
        source: "/images/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }],
      },
      {
        // Service worker for PWA app installation: never cached so updates activate cleanly.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
  turbopack: {
    // The restore feature reads files whose paths come from config at run time (sync scripts,
    // upload folder). That's intended; we don't use standalone output tracing.
    ignoreIssue: [
      { path: "**/src/lib/restore.ts", title: /Dynamic filesystem access/ },
      { path: "**/src/app/api/admin/restore/**", title: /Dynamic filesystem access/ },
    ],
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
