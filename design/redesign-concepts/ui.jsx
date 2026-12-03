import { hash, STATUS } from "./data.jsx";

// Line icons (24 grid, stroked), drawn in the style of the site's own icon set.
const P = {
  home: ["M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"],
  inbox: ["M22 12h-6l-2 3h-4l-2-3H2", "M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"],
  users: ["M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2", "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M22 21v-2a4 4 0 0 0-3-3.87", "M16 3.13a4 4 0 0 1 0 7.75"],
  user: ["M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2", "M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z"],
  calendar: ["M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z", "M16 2v4", "M8 2v4", "M3 10h18"],
  grid: ["M4 3h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z", "M14 3h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z", "M14 13h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z", "M4 13h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z"],
  search: ["M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z", "m21 21-4.3-4.3"],
  bell: ["M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9", "M10.3 21a1.94 1.94 0 0 0 3.4 0"],
  file: ["M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z", "M14 2v4a2 2 0 0 0 2 2h4", "M16 13H8", "M16 17H8", "M10 9H8"],
  plus: ["M5 12h14", "M12 5v14"],
  right: ["m9 18 6-6-6-6"],
  left: ["m15 18-6-6 6-6"],
  down: ["m6 9 6 6 6-6"],
  up: ["m18 15-6-6-6 6"],
  arrow: ["M5 12h14", "m12 5 7 7-7 7"],
  check: ["M20 6 9 17l-5-5"],
  x: ["M18 6 6 18", "m6 6 12 12"],
  alert: ["m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3", "M12 9v4", "M12 17h.01"],
  utensils: ["M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2", "M7 2v20", "M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3zm0 0v7"],
  heart: ["M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7z"],
  clipboard: ["M9 2h6a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z", "M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2", "m9 14 2 2 4-4"],
  pin: ["M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z", "M12 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"],
  clock: ["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z", "M12 6v6l4 2"],
  star: ["M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z"],
  wallet: ["M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1", "M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"],
  pen: ["M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z"],
  filter: ["M22 3H2l8 9.46V19l4 2v-8.54z"],
  sort: ["m3 16 4 4 4-4", "M7 20V4", "m21 8-4-4-4 4", "M17 4v16"],
  more: ["M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z", "M19 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z", "M5 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z"],
  building: ["M6 2h12a2 2 0 0 1 2 2v18H4V4a2 2 0 0 1 2-2z", "M9 22v-4h6v4", "M8 6h.01", "M16 6h.01", "M12 6h.01", "M12 10h.01", "M12 14h.01", "M16 10h.01", "M16 14h.01", "M8 10h.01", "M8 14h.01"],
  chart: ["M3 3v18h18", "M7 16l4-5 4 3 5-7"],
  table: ["M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z", "M3 9h18", "M3 15h18", "M9 3v18"],
  board: ["M4 3h4a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z", "M10 3h4a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z", "M16 3h4a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"],
  text: ["M4 7V4h16v3", "M9 20h6", "M12 4v16"],
  hash: ["M4 9h16", "M4 15h16", "M10 3 8 21", "M16 3l-2 18"],
  circle: ["M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z"],
  dot: ["M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z"],
  cmd: ["M15 6v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3V6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3"],
  menu: ["M4 6h16", "M4 12h16", "M4 18h16"],
  sliders: ["M4 21v-7", "M4 10V3", "M12 21v-9", "M12 8V3", "M20 21v-5", "M20 12V3", "M2 14h4", "M10 8h4", "M18 16h4"],
  sun: ["M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M12 2v2", "M12 20v2", "m4.93 4.93 1.41 1.41", "m17.66 17.66 1.41 1.41", "M2 12h2", "M20 12h2"],
  enter: ["M9 10 4 15l5 5", "M20 4v7a4 4 0 0 1-4 4H4"],
  sign: ["M3 17c3-2 5-7 8-7s1 6 4 6 3-3 6-3"],
};

export function Icon({ n, s = 16, w = 1.8, className = "", style }) {
  return (
    <svg className={"ic " + className} width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={style}>
      {(P[n] || P.dot).map((d, i) => <path key={i} d={d} />)}
    </svg>
  );
}

// Brand-palette avatar colours; the light ones carry navy initials.
const AV = [["#27728C", "#fff"], ["#2C3454", "#fff"], ["#6BAAC4", "#1d2440"], ["#9CBA5C", "#1d2440"], ["#5B6C9A", "#fff"], ["#3F7D6E", "#fff"], ["#7A86A8", "#fff"], ["#4C8FA8", "#fff"]];

export function Avatar({ name, size = 28, className = "" }) {
  const initials = name.split(" ").map((p) => p[0]).slice(0, 2).join("");
  const [bg, fg] = AV[hash(name) % AV.length];
  return (
    <span className={"av " + className} style={{ width: size, height: size, background: bg, color: fg, fontSize: Math.round(size * 0.38) }}>
      {initials}
    </span>
  );
}

export function Status({ st, short = false, className = "" }) {
  const s = STATUS[st];
  return <span className={`st ${s.cls} ${className}`}><i />{short ? s.short : s.label}</span>;
}

/** Colour slot for a form or site, from the brand palette plus two status-safe hues. */
export const HUES = ["#27728C", "#2C3454", "#C17A2B", "#7A5C9E", "#3F7D6E", "#B0476E", "#8A9A3C", "#B5483A"];

/** A simple drawing of a residence in the brand colours, for site cards (no photos on file). `wide` draws a street of them for a cover. */
const ART = [
  ["#6BAAC4", "#2C3454", "#27728C", "#e8f2f6"],
  ["#9CBA5C", "#2C3454", "#6BAAC4", "#f0f5e6"],
  ["#27728C", "#2C3454", "#9CBA5C", "#e3eff2"],
  ["#2C3454", "#6BAAC4", "#9CBA5C", "#eceef4"],
  ["#6BAAC4", "#27728C", "#2C3454", "#eaf3f7"],
];

function Cluster({ set, x = 0 }) {
  const [a, b, , sky] = set;
  return (
    <g transform={`translate(${x} 0)`}>
      <path d="M40 168V96l42-30 42 30v72z" fill={a} />
      <path d="M124 168V58l52-36 52 36v110z" fill={b} />
      <path d="M228 168v-60l34-24 34 24v60z" fill={a} opacity=".85" />
      {[0, 1, 2].map((r) => [0, 1].map((k) => <rect key={`${r}${k}`} x={152 + k * 30} y={70 + r * 28} width="14" height="16" rx="2" fill="#fff" opacity=".85" />))}
      {[0, 1].map((r) => <rect key={r} x={70} y={110 + r * 26} width="22" height="14" rx="2" fill="#fff" opacity=".8" />)}
      <rect x="166" y="146" width="20" height="22" rx="2" fill={sky} />
      <path d="M150 22v-10" stroke={b} strokeWidth="3" />
    </g>
  );
}

export function SiteArt({ hue = 0, wide = false, className = "" }) {
  const set = ART[hue % 5];
  const w = wide ? 960 : 320;
  return (
    <svg className={"site-art " + className} viewBox={`0 0 ${w} 200`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <rect width={w} height="200" fill={set[3]} />
      <circle cx={wide ? 820 : 250} cy={52} r={22} fill="#fff" opacity=".7" />
      <rect x="0" y="168" width={w} height="32" fill={set[2]} opacity=".35" />
      <Cluster set={set} />
      {wide && <Cluster set={ART[(hue + 2) % 5]} x={320} />}
      {wide && <Cluster set={ART[(hue + 4) % 5]} x={640} />}
    </svg>
  );
}

/** A small sparkline for the top-bar concept's totals. */
export function Spark({ points, color = "#27728C" }) {
  const max = Math.max(...points), min = Math.min(...points);
  const d = points.map((p, i) => `${(i / (points.length - 1)) * 100},${28 - ((p - min) / (max - min || 1)) * 24}`).join(" ");
  return (
    <svg className="spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={d} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export const cx = (...a) => a.filter(Boolean).join(" ");
