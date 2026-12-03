import { Command } from "./c-command.jsx";
import { Workspace } from "./c-workspace.jsx";
import { TopBar } from "./c-topbar.jsx";
import { Glass } from "./c-glass.jsx";
import { Sites } from "./c-sites.jsx";
import { Guided } from "./c-guided.jsx";
import { Icon, cx } from "./ui.jsx";

const { useState, useEffect, useRef } = React;

const CONCEPTS = [
  {
    id: "command", name: "Command", from: "Linear, Raycast, Vercel", C: Command,
    idea: "Work through an inbox, and jump anywhere with Ctrl K.",
    what: [
      "Home becomes an Inbox: the things that need you, with the details beside the list so you work through them in order.",
      "The roster is a dense list. Pick a resident and their details and forms open in a side panel.",
      "Forms open in a panel over what you were doing, so you never lose your place.",
      "A command menu finds any resident, form or site and starts forms from the keyboard.",
    ],
    borrowed: ["Same-tone sidebar and faint 1px edges (Linear)", "Command menu (Raycast, Vercel)", "Medium-weight titles with tight spacing (Linear)", "Keyboard hints on every action (Linear)"],
    good: "Office staff and managers on a computer most of the day.",
    watch: "Shortcuts don't help on iPad, so the touch versions lean on plain lists.",
    tip: "Click Search in the sidebar (or the search icon on phone) to open the command menu.",
  },
  {
    id: "workspace", name: "Workspace", from: "Notion, Tally, Attio", C: Workspace,
    idea: "Everything is a page you can read top to bottom.",
    what: [
      "Home is today's page: a to-do list you tick off, forms as a short list, events as a plain table.",
      "Sites are a tree in the sidebar, each with its residents, forms and calendar.",
      "The roster is a table you can flip to a board by status.",
      "Forms read like a document: big serif title, details at the top, questions in plain text.",
    ],
    borrowed: ["Warm, quiet sidebar tree (Notion)", "Lora titles from the brand guide, used like Notion's page titles", "Forms as documents (Tally)", "Table and board views of the same list (Notion, Attio)"],
    good: "Case managers and anyone who reads more than they tap.",
    watch: "Calmest of the six, but the least obvious about what to do next.",
    tip: "On Roster, switch between Table and By status. Tick items off on Home.",
  },
  {
    id: "topbar", name: "Top bar", from: "GitHub, Stripe, Vercel", C: TopBar,
    idea: "No sidebar: pick a site, then tabs across the top.",
    what: [
      "A site switcher sits at the top; every tab below shows that site (or all of yours).",
      "Overview opens with four totals and small trend lines, then lists.",
      "The roster is a filterable list with counts per status and a search that understands filters.",
      "Forms look like settings pages: sections down the left, each question with its own help.",
    ],
    borrowed: ["Tabs under a top bar, bordered list boxes (GitHub)", "Soft shadowed totals without borders (Stripe)", "Small 6px corners and restraint (Vercel)", "Section list beside long forms (GitHub settings)"],
    good: "Desk work and reports; the full screen width goes to content.",
    watch: "More to scan on a phone. The tabs scroll sideways there.",
    tip: "On Roster, switch Need check-in / Here / Away. On Form, click a section on the left.",
  },
  {
    id: "glass", name: "Glass", from: "Apple, Raycast, Cal.com", C: Glass,
    idea: "Frosted, finished: see-through panels with a lit edge over the brand colours.",
    what: [
      "A soft wash of the brand's sky, teal and green sits behind everything.",
      "The sidebar floats away from the edges; on iPad and phone a floating dock replaces it.",
      "Panels have a thin lit top edge, which is what made Raycast's glass look crisp.",
      "Forms open as a sheet over the page, one step at a time, with the steps listed beside it.",
    ],
    borrowed: ["Lit 1px top edge on glass (Raycast, Cal.com)", "Frosted bars and dock (Apple)", "Step list in a sheet (Cal.com booking)", "12–16px corners, kept short of Apple's 28px"],
    good: "iPads at the sites; it builds on the Frosted style you liked most.",
    watch: "Blur costs battery on older iPads; it would be limited to the sidebar, dock and sheets.",
    tip: "Try iPad and Phone to see the floating dock. On Form, step through with Next.",
  },
  {
    id: "sites", name: "Site-first", from: "Airbnb, Mercury", C: Sites,
    idea: "Start from your site, then the people and forms in it.",
    what: [
      "One search bar for site, resident and form, like a booking search.",
      "Your sites are cards with their own drawing and how many need a check-in.",
      "Each site has its own page: residents as cards, filters as chips.",
      "Forms keep a summary card beside them that holds the Submit button and says who gets it.",
    ],
    borrowed: ["Split search pill (Airbnb)", "Card grids for browsing (Airbnb)", "Booking-style summary card (Airbnb)", "Calm, medium weights (Mercury)"],
    good: "Site staff who work at one site and think in terms of that building.",
    watch: "Needs a picture or drawing per site to work; the drawings here are placeholders.",
    tip: "Roster opens Amber Hall's page. The site drawings are made from the brand colours.",
  },
  {
    id: "guided", name: "Guided", from: "Typeform, Tally, Cal.com", C: Guided,
    idea: "One thing at a time, with big targets.",
    what: [
      "Home hands you the next job instead of a dashboard, with Later to skip it.",
      "The roster check-in asks about one resident per card: here, away or moved out.",
      "Forms ask one question per screen on navy, with letter keys and a progress bar.",
      "The same flow works for the resident kiosk (Lock for resident).",
    ],
    borrowed: ["One question per screen, letter keys, OK button (Typeform)", "Big conversational type (Typeform, Tally)", "Progress you can see (Cal.com)"],
    good: "Phones, new staff, and forms residents fill in themselves.",
    watch: "Slower for experienced staff filling long forms; they'd want a switch to the full form.",
    tip: "On Roster, answer the cards to work through the check-in. On Form, pick answers and press OK.",
  },
];

const RESEARCH = [
  ["Linear", "linear.app", "Inter at weight 510, letter-spacing -1.4px at 64px. 1px edges at 8% opacity. 8–12px corners. No shadows.", "Quiet same-tone sidebar, faint edges, medium-weight titles, command menu", "Command"],
  ["Stripe", "stripe.com", "Söhne at weight 300 for headlines, two-tone (dark, then grey). 4–6px corners. Soft 35px shadows at 8%, no borders.", "Hierarchy from colour instead of heavy type; soft depth instead of outlines", "Top bar"],
  ["Vercel", "vercel.com", "Geist at weight 400, -0.06em on big type. 6px corners. Black and white only. 32px buttons.", "Restraint: colour only where it means something; compact controls", "Top bar, Command"],
  ["Notion", "notion.com", "Inter. Warm off-white #F6F5F4. Black pill buttons. 12–16px cards with 1px warm borders.", "Warm neutrals; pages that read like documents", "Workspace"],
  ["Airbnb", "airbnb.com", "14px body text, #222 ink, #DDD borders. 20px corners on pictures. One search pill split into parts.", "Search as the main control; browse with cards; content first", "Site-first"],
  ["Apple", "apple.com", "SF Pro with letter-spacing tuned per size (-0.37px at 17px). Pill buttons. Frosted bars. 28–32px panels.", "Translucent bars and careful type. Its corners are rounder than you'd want.", "Glass"],
  ["GitHub", "github.com", "Mona Sans at 14px. 6px corners. Grey box headers, label chips, dense lists with filter bars.", "Dense, filterable lists; tabs under a top bar", "Top bar"],
  ["Raycast", "raycast.com", "Inter 600. Glass panels with a lit top edge (1px inner white line at 15%). 11–12px corners.", "The lit top edge is what makes glass look crisp; Frosted didn't have it", "Glass, Command"],
  ["Tally", "tally.so", "Inter. Warm ink #37352F. 28px buttons. 7–10px corners. The form is a page you type on.", "Forms that read like a document, not a stack of boxes", "Workspace"],
  ["Typeform", "typeform.com", "Serif display headlines, plum palette, one question per screen, 12–24px corners.", "One question at a time for long or resident-facing forms", "Guided"],
  ["Mercury", "mercury.com", "Arcadia at in-between weights (420, 480). 32px pill buttons. Calm photography. 4px corners in the app.", "Calm, medium weights; nothing shouts", "Site-first"],
  ["Cal.com", "cal.com", "Cal Sans only on big headings. 10px buttons. 14–18px cards with a 1px lit top edge.", "A display face used sparingly; lit edges", "Guided, Glass"],
  ["Attio", "attio.com", "Inter and Inter Display 600 at -0.03em. Edges drawn as 1px shadow rings at 6%. Slightly see-through cards. 8px controls, 12px containers.", "Ring edges instead of borders; two corner sizes", "Workspace, Command"],
];

const PRINCIPLES = [
  ["Use the brand fonts at calmer weights", "Montserrat for titles at 600 with slightly tight spacing, Source Sans 3 for everything you read. Today's Archivo at 800 is heavier than any of the 13 sites.", "Linear, Attio, Mercury"],
  ["Edges you feel, not see", "1px edges at about 10% navy, or shadow rings, instead of a grey border plus a shadow on every card.", "Linear, Attio, Stripe"],
  ["Two corner sizes", "6–8px on buttons and fields, 12px on panels, full pills only for chips. Rounder than that read as “too rounded” last time.", "Vercel, Attio, GitHub"],
  ["Colour with a job", "Navy for the main action and where you are, teal for links, sky for focus, green for done. Amber and red only for status.", "Vercel, Stripe"],
  ["Quiet navigation", "The sidebar sits in the page's own tone; the current page is a soft fill, not a coloured block.", "Linear, Notion"],
  ["Search and jump first", "Ctrl K, and one search that knows residents, forms and sites.", "Raycast, Linear, Airbnb"],
  ["Lists for work, cards for browsing", "Dense, filterable rows for the roster and entries; cards for sites and forms.", "GitHub, Airbnb"],
  ["Forms as documents, or one question at a time", "Long forms read like a page; short or resident-facing ones ask one thing per screen.", "Tally, Notion, Typeform"],
  ["Depth from light", "Frosted bars and sheets with a lit 1px top edge: the piece Frosted was missing.", "Raycast, Apple, Cal.com"],
];

const DEV = {
  desktop: { w: 1280, h: 800, label: "Computer", padX: 0, padY: 30 },
  tablet: { w: 1180, h: 820, label: "iPad", padX: 28, padY: 28 },
  phone: { w: 390, h: 844, label: "Phone", padX: 24, padY: 24 },
};

function Stage({ device, fit, children }) {
  const ref = useRef(null);
  const [box, setBox] = useState({ w: 900, h: 600 });
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  const d = DEV[device];
  const fw = d.w + d.padX, fh = d.h + d.padY;
  const s = Math.min(1, box.w / fw, fit ? box.h / fh : 1);
  return (
    <div className={cx("stage", fit && "fit")} ref={ref}>
      <div className="frame-box" style={{ width: fw * s, height: fh * s }}>
        <div className={cx("frame", device)} style={{ width: fw, height: fh, transform: `scale(${s})` }}>
          {device === "desktop" && <div className="frame-bar"><i /><i /><i /><span>lcsforms.lanterncommunity.org</span></div>}
          <div className="screen" style={{ width: d.w, height: d.h }}>{children}</div>
        </div>
      </div>
    </div>
  );
}

function Research() {
  return (
    <div className="research">
      <section className="r-sec">
        <h2>What we can use</h2>
        <p className="r-lede">Nine principles from 13 sites, each one written for Lantern Forms. Every concept uses them, in its own way.</p>
        <div className="r-principles">
          {PRINCIPLES.map(([t, d, src]) => (
            <article className="r-card" key={t}>
              <h3>{t}</h3>
              <p>{d}</p>
              <span className="r-src">Seen at {src}</span>
            </article>
          ))}
        </div>
      </section>
      <section className="r-sec">
        <h2>The brand guide</h2>
        <p className="r-lede">From the May 2026 branding kit. The concepts use these and nothing else; today's site uses Archivo, which isn't one of the brand fonts.</p>
        <div className="r-brand">
          {[["#2C3454", "Navy", "Main actions, where you are"], ["#6BAAC4", "Sky", "Focus, highlights"], ["#27728C", "Teal", "Links, progress"], ["#9CBA5C", "Green", "Done, still here"], ["#7E7E7E", "Grey", "Muted text (darkened for contrast)"], ["#F3F1F3", "Light", "Quiet fills, sidebars"]].map(([hex, n, use]) => (
            <div className="r-swatch" key={hex}><i style={{ background: hex }} /><b>{n}</b><code>{hex}</code><span>{use}</span></div>
          ))}
        </div>
        <div className="r-fonts">
          <div><span className="r-font mont">Montserrat</span><span>Titles and headings, at 600</span></div>
          <div><span className="r-font lora">Lora</span><span>Page titles and quotes, sparingly</span></div>
          <div><span className="r-font src">Source Sans 3</span><span>Everything you read and type</span></div>
        </div>
      </section>
      <section className="r-sec">
        <h2>The 13 sites</h2>
        <p className="r-lede">Measured in the browser on December 2, 2026: fonts, sizes, letter-spacing, corner rounding, shadows and button shapes.</p>
        <div className="r-table-wrap">
          <table className="r-table">
            <thead><tr><th>Site</th><th>What it does</th><th>What we take</th><th>Used in</th></tr></thead>
            <tbody>
              {RESEARCH.map(([n, url, measured, take, used]) => (
                <tr key={n}><td><b>{n}</b><a href={`https://${url}`} target="_blank" rel="noopener noreferrer">{url}</a></td><td>{measured}</td><td>{take}</td><td>{used}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function App() {
  const [view, setView] = useState("concepts");
  const [cid, setCid] = useState("command");
  const [screen, setScreen] = useState("home");
  const [device, setDevice] = useState("desktop");
  const [wide, setWide] = useState(() => window.innerWidth >= 1000);
  useEffect(() => {
    const on = () => setWide(window.innerWidth >= 1000);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  const [full, setFull] = useState(false);
  // #glass-form-tablet-full opens that concept, screen and device directly.
  useEffect(() => {
    const read = () => {
      const parts = window.location.hash.replace("#", "").split("-");
      if (CONCEPTS.some((x) => x.id === parts[0])) { setView("concepts"); setCid(parts[0]); }
      if (["home", "roster", "form"].includes(parts[1])) setScreen(parts[1]);
      if (DEV[parts[2]]) setDevice(parts[2]);
      setFull(parts.includes("full"));
      if (parts[0] === "research") setView("research");
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  useEffect(() => {
    const key = (e) => { if (e.key === "Escape") setFull(false); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  const c = CONCEPTS.find((x) => x.id === cid);
  const C = c.C;
  if (full) {
    return (
      <div className={cx("solo", device)}>
        <div className="screen solo-screen"><C key={c.id + device} screen={screen} device={device} go={setScreen} /></div>
        <div className="solo-bar">
          <button type="button" className="solo-exit" onClick={() => setFull(false)}><Icon n="x" s={14} /> Exit</button>
          <select id="solo-concept" aria-label="Concept" value={cid} onChange={(e) => setCid(e.target.value)}>{CONCEPTS.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
          {[["home", "Home"], ["roster", "Roster"], ["form", "Form"]].map(([k, t]) => <button type="button" key={k} className={cx(screen === k && "on")} onClick={() => setScreen(k)}>{t}</button>)}
        </div>
      </div>
    );
  }
  return (
    <div className="app">
      <header className="top">
        <img className="top-logo light" src={window.LCS_LOGO} alt="Lantern Community Services" />
        <img className="top-logo dark" src={window.LCS_LOGO_WHITE} alt="Lantern Community Services" />
        <div className="top-t"><b>Lantern Forms redesign</b><span>Six concepts from 13 sites and the brand guide</span></div>
        <nav className="top-tabs" aria-label="View">
          <button type="button" className={cx(view === "concepts" && "on")} onClick={() => setView("concepts")}>Concepts</button>
          <button type="button" className={cx(view === "research" && "on")} onClick={() => setView("research")}>What we learned</button>
        </nav>
      </header>
      {view === "research" ? <Research /> : (
        <div className="concepts">
          <nav className="picker" aria-label="Concepts">
            {CONCEPTS.map((x) => (
              <button type="button" key={x.id} className={cx("pick", x.id === cid && "on")} onClick={() => setCid(x.id)} aria-pressed={x.id === cid}>
                <b>{x.name}</b><span>{x.from}</span>
              </button>
            ))}
          </nav>
          <div className="work">
            <div className="bar">
              <div className="seg" role="group" aria-label="Screen">
                {[["home", "Home"], ["roster", "Roster"], ["form", "Form"]].map(([k, t]) => <button type="button" key={k} className={cx(screen === k && "on")} onClick={() => setScreen(k)}>{t}</button>)}
              </div>
              <div className="seg" role="group" aria-label="Device">
                {Object.entries(DEV).map(([k, d]) => <button type="button" key={k} className={cx(device === k && "on")} onClick={() => setDevice(k)}>{d.label}</button>)}
              </div>
              <button type="button" className="bar-full" onClick={() => setFull(true)}><Icon n="grid" s={14} /> Full screen</button>
              <span className="bar-note">Example data. Everything in the frame is clickable.</span>
            </div>
            <Stage device={device} fit={wide}>
              <C key={c.id + device} screen={screen} device={device} go={setScreen} />
            </Stage>
          </div>
          <aside className="notes">
            <p className="n-from">After {c.from}</p>
            <h2 className="n-name">{c.name}</h2>
            <p className="n-idea">{c.idea}</p>
            <h3>What changes</h3>
            <ul>{c.what.map((w) => <li key={w}>{w}</li>)}</ul>
            <h3>Borrowed</h3>
            <ul className="n-chips">{c.borrowed.map((b) => <li key={b}>{b}</li>)}</ul>
            <h3>Good for</h3>
            <p>{c.good}</p>
            <h3>Watch out</h3>
            <p>{c.watch}</p>
            <p className="n-tip"><Icon n="star" s={14} /> {c.tip}</p>
          </aside>
        </div>
      )}
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")).render(<App />);
