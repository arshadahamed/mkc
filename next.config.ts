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

function devOrigins(): string[] {
  const origins = new Set(["127.0.0.1", "192.168.*.*", "busy.mkctc.cc"]);
  for (const raw of [process.env.PUBLIC_APP_URL, process.env.LOCAL_APP_URL]) {
    if (!raw) continue;
    try {
      const host = new URL(raw).hostname;
      if (host && host !== "localhost") origins.add(host);
    } catch {
      // ignore invalid URL
    }
  }
  return [...origins];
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
  // network (phones and other PCs); PUBLIC_APP_URL is the public address. The production build (`npm start`) doesn't
  // need this list.
  allowedDevOrigins: devOrigins(),
  // Development only: don't print server action arguments in the terminal. They include passwords (showing hidden
  // figures, changing a password) and would otherwise appear there in plain text.
  logging: { serverFunctions: false },
  // Browser-side protections for every page (sign-in included).
  async headers() {
    const https = process.env.COOKIE_SECURE === "true";
    return [
      {
        source: "/:path*",
        headers: [
          // Nobody can show these pages inside a frame (stops click-jacking of the sign-in form).
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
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
