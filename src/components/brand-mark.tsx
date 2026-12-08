/**
 * The circular MKC Trade Center brand mark (served as browser-cached /logo.svg or custom uploaded logo).
 * Using <img> instead of repeating a 74 KB inline <svg> in every navbar/topbar/print header
 * saves ~250 KB of SSR HTML + RSC payload per page while preserving sub-pixel FLIP docking.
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
        src={logo || "/logo.svg"}
        alt=""
        width={size}
        height={size}
        decoding="async"
        className="block h-full w-full object-contain"
      />
    </span>
  );
}
