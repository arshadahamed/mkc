/**
 * The circular MKC Trade Center brand mark (served as browser-cached /brand-mark.svg or custom uploaded logo).
 * Uses the exact same viewBox ("10 10 160 160") and embedded Sinhala glyph outlines as BrandLogoSvg
 * while saving ~250 KB of SSR HTML + RSC payload per page and preserving sub-pixel FLIP docking.
 */
export function BrandMark({
  logo,
  size,
  svgId,
  navTarget = false,
  className,
}: {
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
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        id={svgId}
        data-nav-brand-svg={navTarget ? "true" : undefined}
        data-brand-logo="true"
        src={logo || "/brand-mark.svg"}
        alt=""
        width={size}
        height={size}
        decoding="async"
        className="block h-full w-full object-contain"
      />
    </span>
  );
}
