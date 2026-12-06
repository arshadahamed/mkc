import { BrandLogoSvg } from "@/components/brand-logo-svg";

/**
 * The circular MKC Trade Center vector brand mark from public/logo.svg.
 * Uses the exact same inline SVG geometry (viewBox="10 10 160 160") across the
 * navbar (#nav-brand-svg), sign-in screen, print header, and fullscreen loading intro.
 */
export function BrandMark({
  size,
  svgId,
  navTarget = false,
  className,
}: {
  /** Kept for caller compatibility; vector logo.svg is always rendered inline. */
  logo?: string | null;
  size: number;
  rounded?: string;
  speed?: number;
  svgId?: string;
  navTarget?: boolean;
  className?: string;
}) {
  return (
    <span
      style={{ width: size, height: size }}
      className={`inline-grid shrink-0 place-items-center ${className ?? ""}`}
    >
      <BrandLogoSvg id={svgId} navTarget={navTarget} className="block h-full w-full" />
    </span>
  );
}
