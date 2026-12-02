/**
 * Style lab, Site-first: a drawing of a residence in the brand colours, for a
 * site's card (there are no site photos on file). The colours follow from the
 * site's name, so a site always looks the same. `wide` draws a short street.
 */
const SETS = [
  ["#6BAAC4", "#2C3454", "#27728C", "#E8F2F6"],
  ["#9CBA5C", "#2C3454", "#6BAAC4", "#F0F5E6"],
  ["#27728C", "#2C3454", "#9CBA5C", "#E3EFF2"],
  ["#2C3454", "#6BAAC4", "#9CBA5C", "#ECEEF4"],
  ["#6BAAC4", "#27728C", "#2C3454", "#EAF3F7"],
];

export const artSlot = (name: string) => {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return h % SETS.length;
};

function Cluster({ set, x = 0 }: { set: string[]; x?: number }) {
  const [a, b, , sky] = set;
  return (
    <g transform={`translate(${x} 0)`}>
      <path d="M40 168V96l42-30 42 30v72z" fill={a} />
      <path d="M124 168V58l52-36 52 36v110z" fill={b} />
      <path d="M228 168v-60l34-24 34 24v60z" fill={a} opacity=".85" />
      {[0, 1, 2].map((r) => [0, 1].map((k) => <rect key={`${r}${k}`} x={152 + k * 30} y={70 + r * 28} width="14" height="16" rx="2" fill="#fff" opacity=".85" />))}
      {[0, 1].map((r) => <rect key={r} x={70} y={110 + r * 26} width="22" height="14" rx="2" fill="#fff" opacity=".8" />)}
      <rect x="166" y="146" width="20" height="22" rx="2" fill={sky} />
    </g>
  );
}

export function SiteArt({ slot, wide = false, className }: { slot: number; wide?: boolean; className?: string }) {
  const set = SETS[slot % SETS.length];
  const w = wide ? 960 : 320;
  return (
    <svg className={className} viewBox={`0 0 ${w} 200`} preserveAspectRatio="xMidYMid slice" aria-hidden="true" style={{ display: "block", width: "100%", height: "100%" }}>
      <rect width={w} height="200" fill={set[3]} />
      <circle cx={wide ? 820 : 250} cy={52} r={22} fill="#fff" opacity=".7" />
      <rect x="0" y="168" width={w} height="32" fill={set[2]} opacity=".35" />
      <Cluster set={set} />
      {wide && <Cluster set={SETS[(slot + 2) % SETS.length]} x={320} />}
      {wide && <Cluster set={SETS[(slot + 4) % SETS.length]} x={640} />}
    </svg>
  );
}
