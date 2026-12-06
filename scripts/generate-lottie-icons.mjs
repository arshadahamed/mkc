// Builds animated Lottie icons from Lucide's icon shapes (ISC licence, already a dependency).
// Every stroke "draws itself" (trim path 0 -> 100 %), elements staggered, with a small scale pop.
// The last frame is the finished icon, so the player rests there and replays on hover / activation.
//
//   npm run icons        -> writes src/components/lottie/icons.generated.ts
//
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import svgpath from "svgpath";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const ICON_DIR = path.join(root, "node_modules", "lucide-react", "dist", "esm", "icons");
const OUT = path.join(root, "src", "components", "lottie", "icons.generated.ts");

// key used in the app -> lucide icon file
const ICONS = {
  customers: "user-round",
  pricelist: "tags",
  dashboard: "layout-dashboard",
  sales: "receipt",
  vouchers: "file-stack",
  items: "package",
  accounts: "book-open",
  reports: "percent",
  users: "users",
  activity: "activity",
  system: "server",
  settings: "settings",
  password: "key-round",
  logout: "log-out",
  search: "search",
  more: "ellipsis",
  close: "x",
  collapse: "panel-left-close",
  expand: "panel-left-open",
  shield: "shield-check",
  sprout: "sprout",
  lock: "lock-keyhole",
  user: "circle-user-round",
  eye: "eye",
  eyeOff: "eye-off",
  phone: "smartphone",
  signin: "log-in",
  devices: "monitor-smartphone",
  // sign-in page
  wheat: "wheat",
  wallet: "wallet",
  store: "store",
  trend: "trending-up",
  analysis: "chart-no-axes-combined",
  history: "calendar-range",
};

const FR = 60;
const DRAW = 24; // frames each element takes to draw
const STAGGER = 5; // frames between elements

const n = (v) => Number(v ?? 0);
const round = (v) => Math.round(v * 1000) / 1000;
const pt = (x, y) => [round(x), round(y)];
const sub = (a, b) => [round(a[0] - b[0]), round(a[1] - b[1])];

/** SVG path data -> Lottie bezier subpaths ({ v, i, o, c }). */
function pathToShapes(d) {
  const shapes = [];
  let cur = null;
  let pos = [0, 0];
  let start = [0, 0];
  const begin = (p) => {
    cur = { v: [p], i: [[0, 0]], o: [[0, 0]], c: false };
    shapes.push(cur);
  };
  const lineTo = (p) => {
    cur.v.push(p);
    cur.i.push([0, 0]);
    cur.o.push([0, 0]);
  };
  const curveTo = (c1, c2, p) => {
    const last = cur.v.length - 1;
    cur.o[last] = sub(c1, cur.v[last]);
    cur.v.push(p);
    cur.i.push(sub(c2, p));
    cur.o.push([0, 0]);
  };
  svgpath(d)
    .abs()
    .unarc()
    .unshort()
    .iterate((seg) => {
      const [cmd, ...a] = seg;
      switch (cmd) {
        case "M":
          pos = pt(a[0], a[1]);
          start = pos;
          begin(pos);
          break;
        case "L":
          pos = pt(a[0], a[1]);
          lineTo(pos);
          break;
        case "H":
          pos = pt(a[0], pos[1]);
          lineTo(pos);
          break;
        case "V":
          pos = pt(pos[0], a[0]);
          lineTo(pos);
          break;
        case "C":
          curveTo(pt(a[0], a[1]), pt(a[2], a[3]), pt(a[4], a[5]));
          pos = pt(a[4], a[5]);
          break;
        case "Q": {
          // quadratic -> cubic
          const q = pt(a[0], a[1]);
          const p = pt(a[2], a[3]);
          const c1 = pt(pos[0] + (2 / 3) * (q[0] - pos[0]), pos[1] + (2 / 3) * (q[1] - pos[1]));
          const c2 = pt(p[0] + (2 / 3) * (q[0] - p[0]), p[1] + (2 / 3) * (q[1] - p[1]));
          curveTo(c1, c2, p);
          pos = p;
          break;
        }
        case "Z":
        case "z": {
          cur.c = true;
          const last = cur.v.length - 1;
          if (last > 0 && Math.abs(cur.v[last][0] - cur.v[0][0]) < 1e-3 && Math.abs(cur.v[last][1] - cur.v[0][1]) < 1e-3) {
            cur.i[0] = cur.i[last];
            cur.v.pop();
            cur.i.pop();
            cur.o.pop();
          }
          pos = start;
          break;
        }
        default:
          throw new Error(`Unsupported path command ${cmd}`);
      }
    });
  return shapes.filter((s) => s.v.length > 1 || s.c);
}

const pointsToPath = (points, close) => {
  const nums = String(points).trim().split(/[\s,]+/).map(Number);
  let d = "";
  for (let i = 0; i < nums.length; i += 2) d += `${i ? "L" : "M"}${nums[i]} ${nums[i + 1]}`;
  return d + (close ? "Z" : "");
};

const ease = { o: { x: [0.3], y: [0] }, i: { x: [0.2], y: [1] } };
const staticVal = (k) => ({ a: 0, k });

function elementGroup(tag, attrs, idx) {
  const items = [];
  if (tag === "path") for (const s of pathToShapes(attrs.d)) items.push({ ty: "sh", d: 1, ks: staticVal(s) });
  else if (tag === "line") for (const s of pathToShapes(`M${attrs.x1} ${attrs.y1}L${attrs.x2} ${attrs.y2}`)) items.push({ ty: "sh", d: 1, ks: staticVal(s) });
  else if (tag === "polyline" || tag === "polygon") for (const s of pathToShapes(pointsToPath(attrs.points, tag === "polygon"))) items.push({ ty: "sh", d: 1, ks: staticVal(s) });
  else if (tag === "circle") items.push({ ty: "el", d: 1, p: staticVal(pt(n(attrs.cx), n(attrs.cy))), s: staticVal(pt(2 * n(attrs.r), 2 * n(attrs.r))) });
  else if (tag === "ellipse") items.push({ ty: "el", d: 1, p: staticVal(pt(n(attrs.cx), n(attrs.cy))), s: staticVal(pt(2 * n(attrs.rx), 2 * n(attrs.ry))) });
  else if (tag === "rect")
    items.push({
      ty: "rc",
      d: 1,
      p: staticVal(pt(n(attrs.x) + n(attrs.width) / 2, n(attrs.y) + n(attrs.height) / 2)),
      s: staticVal(pt(n(attrs.width), n(attrs.height))),
      r: staticVal(n(attrs.rx ?? attrs.ry)),
    });
  else throw new Error(`Unsupported element <${tag}>`);

  const t0 = idx * STAGGER;
  items.push({
    ty: "tm",
    s: staticVal(0),
    e: { a: 1, k: [{ t: t0, s: [0], ...ease }, { t: t0 + DRAW, s: [100] }] },
    o: staticVal(0),
    m: 1,
  });
  if (attrs.fill && attrs.fill !== "none") items.push({ ty: "fl", c: staticVal([1, 1, 1, 1]), o: staticVal(100), r: 1 });
  items.push({ ty: "st", c: staticVal([1, 1, 1, 1]), o: staticVal(100), w: staticVal(2), lc: 2, lj: 2, ml: 4 });
  items.push({ ty: "tr", p: staticVal([0, 0]), a: staticVal([0, 0]), s: staticVal([100, 100]), r: staticVal(0), o: staticVal(100), sk: staticVal(0), sa: staticVal(0) });
  return { ty: "gr", nm: `${tag}${idx}`, it: items };
}

function toLottie(name, nodes) {
  const groups = nodes.map(([tag, attrs], idx) => elementGroup(tag, attrs, idx));
  const op = Math.max((nodes.length - 1) * STAGGER + DRAW, 28) + 2;
  return {
    v: "5.7.4",
    fr: FR,
    ip: 0,
    op,
    w: 24,
    h: 24,
    nm: name,
    ddd: 0,
    assets: [],
    layers: [
      {
        ddd: 0,
        ind: 1,
        ty: 4,
        nm: name,
        sr: 1,
        ks: {
          o: staticVal(100),
          r: staticVal(0),
          p: staticVal([12, 12, 0]),
          a: staticVal([12, 12, 0]),
          s: {
            a: 1,
            k: [
              { t: 0, s: [86, 86, 100], ...ease },
              { t: 16, s: [106, 106, 100], ...ease },
              { t: 28, s: [100, 100, 100] },
            ],
          },
        },
        ao: 0,
        shapes: groups,
        ip: 0,
        op,
        st: 0,
        bm: 0,
      },
    ],
  };
}

const out = {};
for (const [key, file] of Object.entries(ICONS)) {
  const mod = await import(pathToFileURL(path.join(ICON_DIR, `${file}.mjs`)).href);
  const nodes = mod.__iconData.node.map(([tag, attrs]) => [tag, attrs]);
  out[key] = toLottie(file, nodes);
}

const banner = `// GENERATED by scripts/generate-lottie-icons.mjs from Lucide icons (ISC licence). Do not edit.\n// Re-run with: npm run icons\n`;
writeFileSync(OUT, `${banner}export const LOTTIE_ICONS = ${JSON.stringify(out)} as const;\nexport type LottieIconName = keyof typeof LOTTIE_ICONS;\n`);
console.log(`Wrote ${Object.keys(out).length} icons to ${path.relative(root, OUT)} (${(JSON.stringify(out).length / 1024).toFixed(1)} KB)`);
