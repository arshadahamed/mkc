export type ThemeMode = "light" | "system" | "dark";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "mkc_theme";
export const THEME_COOKIE_NAME = "mkc_theme";

export function parseThemeMode(raw: string | null | undefined): ThemeMode {
  return raw === "light" || raw === "dark" || raw === "system" ? raw : "system";
}

export const INTRO_SEEN_KEY = "mkc_intro_seen";

/**
 * Tiny synchronous pre-paint script injected into <head> so:
 * 1) "system" and localStorage theme preferences resolve before first paint with zero FOUC.
 * 2) Reloads within the same browser session skip the fullscreen intro overlay cleanly (0ms screen wait).
 */
export const THEME_INIT_SCRIPT = `(function(){try{var e=document.documentElement,k='${THEME_STORAGE_KEY}',m=localStorage.getItem(k)||e.dataset.theme||'system';if(m!=='light'&&m!=='dark'&&m!=='system')m='system';var d=m==='dark'||(m==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);var r=d?'dark':'light';e.dataset.theme=m;e.dataset.resolvedTheme=r;e.classList.toggle('dark',d);var t=document.querySelector('meta[name="theme-color"]');if(t)t.setAttribute('content',d?'#0b1416':'#1c2a2e');if(sessionStorage.getItem('${INTRO_SEEN_KEY}')==='1'){e.dataset.introSkip='1';}}catch(_){}})();`;
