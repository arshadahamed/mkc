import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { Poppins, Public_Sans, Schibsted_Grotesk } from "next/font/google";
import "./globals.css";
import { getBrand } from "@/lib/branding";
import { figuresHidden, getCurrentUser } from "@/lib/auth/session";
import { BrandIntro } from "@/components/brand-intro";
import { parseThemeMode, THEME_COOKIE_NAME, THEME_INIT_SCRIPT } from "@/lib/theme";

const heading = Schibsted_Grotesk({ variable: "--font-heading", subsets: ["latin"], weight: ["500", "600", "700", "800"] });
const body = Public_Sans({ variable: "--font-body", subsets: ["latin"] });
const logoFont = Poppins({ variable: "--font-logo", subsets: ["latin"], weight: ["400", "700"] });

/** Title and browser-tab icon follow Settings > Branding (company name, system name, uploaded favicon). */
export async function generateMetadata(): Promise<Metadata> {
  const brand = await getBrand();
  const icon = brand.favicon ?? "/favicon.ico";
  return {
    title: { default: brand.full, template: `%s | ${brand.full}` },
    description: "Customers, prices, sales, stock and ledgers from the BUSY company database.",
    manifest: "/manifest.webmanifest",
    robots: { index: false, follow: false },
    appleWebApp: { capable: true, title: brand.company, statusBarStyle: "black-translucent" },
    icons: { icon, shortcut: icon, apple: "/icons/apple-touch-icon.png" },
  };
}

export const viewport: Viewport = {
  themeColor: "#1c2a2e",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Hidden figures (Ctrl+Shift+H) and color theme preference are read server-side so reloads never flash.
  const [user, brand, cookieStore] = await Promise.all([getCurrentUser(), getBrand(), cookies()]);
  const isPrivate = figuresHidden(user);
  const themePref = parseThemeMode(cookieStore.get(THEME_COOKIE_NAME)?.value);
  const ssrResolved = themePref === "dark" ? "dark" : "light";
  return (
    <html
      lang="en"
      data-private={isPrivate ? "" : undefined}
      data-theme={themePref}
      data-resolved-theme={ssrResolved}
      className={`${heading.variable} ${body.variable} ${logoFont.variable} h-full antialiased${ssrResolved === "dark" ? " dark" : ""}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-full is-intro-active" suppressHydrationWarning>
        <BrandIntro company={brand.company} system={brand.system} tagline={brand.tagline} />
        {children}
      </body>
    </html>
  );
}
