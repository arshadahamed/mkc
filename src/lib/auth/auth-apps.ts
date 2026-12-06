// Authenticator apps a user can choose for two-step sign-in. Both read the same standard
// (TOTP, RFC 6238) QR code; the choice decides the setup instructions and how the app is named
// at sign-in. Safe to import from client components.

export type AuthApp = "google" | "microsoft";

export interface AuthAppInfo {
  id: AuthApp;
  name: string;
  maker: string;
  /** Steps to add the account by scanning the QR code. */
  scan: string[];
  /** Where to type the key by hand when the camera can't scan. */
  manual: string;
  android: string;
  ios: string;
}

export const AUTH_APPS: Record<AuthApp, AuthAppInfo> = {
  google: {
    id: "google",
    name: "Google Authenticator",
    maker: "Google",
    scan: ["Open Google Authenticator and tap the + button.", "Choose “Scan a QR code” and point the camera at the code here."],
    manual: "Tap + → “Enter a setup key”, type any account name, the key below, and keep “Time based”.",
    android: "https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2",
    ios: "https://apps.apple.com/app/google-authenticator/id388497605",
  },
  microsoft: {
    id: "microsoft",
    name: "Microsoft Authenticator",
    maker: "Microsoft",
    scan: [
      "Open Microsoft Authenticator and tap + (Add account).",
      "Choose “Other account (Google, Facebook, etc.)” and point the camera at the code here.",
    ],
    manual: "Tap + → “Other account” → “Or enter code manually”, type any account name and the key below.",
    android: "https://play.google.com/store/apps/details?id=com.azure.authenticator",
    ios: "https://apps.apple.com/app/microsoft-authenticator/id983156458",
  },
};

export const isAuthApp = (v: unknown): v is AuthApp => v === "google" || v === "microsoft";

/** Display name of a user's app; older accounts set up before the choice existed show a generic name. */
export const authAppName = (app?: AuthApp | null) => (app ? AUTH_APPS[app].name : "your authenticator app");
