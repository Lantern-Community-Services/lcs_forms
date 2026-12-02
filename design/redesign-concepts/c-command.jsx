import { RES, NEEDS, FORMS, SITES, STATUS } from "./data.jsx";
import { Avatar, Icon, Status, cx } from "./ui.jsx";
import { IncidentForm } from "./form.jsx";

const { useState, useMemo } = React;

/* Command — after Linear, Raycast and Vercel.
   A quiet same-tone sidebar, an inbox you work through with a detail pane,
   a dense roster with a side panel, forms in a panel over your work, and a
   command menu (Ctrl K) to jump anywhere. */

function Palette({ onClose, go }) {
  const [q, setQ] = useState("");
  const items = useMemo(() => {
    const all = [
      ...FORMS.slice(0, 4).map((f) => ({ g: "Start a form", icon: f.icon, t: `New ${f.name.toLowerCase()}`, k: f.key, to: "form" })),
      ...RES.slice(0, 5).map((r) => ({ g: "Residents", av: r.n, t: r.n, meta: `${r.u} · ${r.site}`, to: "roster" })),
      { g: "Go to", icon: "users", t: "Roster", meta: "G then R", to: "roster" },
      { g: "Go to", icon: "inbox", t: "Inbox", meta: "G then I", to: "home" },
    ];
    const s = q.trim().toLowerCase();
    return s ? all.filter((i) => i.t.toLowerCase().includes(s) || (i.meta || "").toLowerCase().includes(s)) : all;
  }, [q]);
  let lastGroup = "";
  return (
    <div className="cmd-pal-wrap" onClick={onClose}>
      <div className="cmd-pal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Command menu">
        <div className="cmd-pal-in">
          <Icon n="search" s={18} />
          <input id="cmd-pal-q" autoFocus placeholder="Search residents, forms and sites, or type a command" value={q} onChange={(e) => setQ(e.target.value)} />
          <kbd>Esc</kbd>
        </div>
        <div className="cmd-pal-list">
          {items.length === 0 && <p className="cmd-pal-none">Nothing matches “{q}”. Try a resident's last name or a unit.</p>}
          {items.map((i, n) => {
            const head = i.g !== lastGroup ? (lastGroup = i.g) : null;
            return (
              <React.Fragment key={i.g + i.t}>
                {head && <div className="cmd-pal-g">{head}</div>}
                <button type="button" className={cx("cmd-pal-row", n === 0 && "on")} onClick={() => { go(i.to); onClose(); }}>
                  {i.av ? <Avatar name={i.av} size={20} /> : <Icon n={i.icon} s={16} />}
                  <span className="cmd-pal-t">{i.t}</span>
                  {i.meta && <span className="cmd-pal-m">{i.meta}</span>}
                  {i.k && <kbd>{i.k}</kbd>}
                </button>
              </React.Fragment>
            );
          })}
        </div>
        <div className="cmd-pal-foot"><span><kbd>↑</kbd><kbd>↓</kbd> to move</span><span><kbd>↵</kbd> to open</span></div>
      </div>
    </div>
  );
}

function Inbox({ phone, sel, setSel, go }) {
  const item = NEEDS.find((n) => n.id === sel) || NEEDS[0];
  const toCheck = RES.filter((r) => r.site === "Amber Hall");
  const list = (
    <div className="cmd-list">
      <div className="cmd-list-head"><span>Needs you</span><span className="cmd-count">4</span><span className="cmd-grow" /><button type="button" className="cmd-ghost"><Icon n="filter" s={14} /> Filter</button></div>
      {NEEDS.map((n) => (
        <button type="button" key={n.id} className={cx("cmd-item", n.id === sel && !phone && "on")} onClick={() => setSel(n.id)}>
          <span className={cx("cmd-dot", n.kind)} />
          <span className="cmd-item-main">
            <span className="cmd-item-t">{n.t}</span>
            <span className="cmd-item-d">{n.d.startsWith(n.site) ? n.d : `${n.site} · ${n.d.split(" · ")[0]}`}</span>
          </span>
          <span className="cmd-item-when">{n.when}</span>
        </button>
      ))}
      <div className="cmd-list-head cmd-later"><span>Done today</span><span className="cmd-count">6</span></div>
      {["Hot Foods recorded at Amber Hall", "Incident at Audubon Hall signed", "Movie night approved"].map((t) => (
        <div className="cmd-item done" key={t}><Icon n="check" s={14} /><span className="cmd-item-main"><span className="cmd-item-t">{t}</span></span></div>
      ))}
    </div>
  );
  if (phone) return list;
  return (
    <div className="cmd-split">
      {list}
      <div className="cmd-detail">
        <div className="cmd-detail-head">
          <span className={cx("cmd-dot", item.kind)} />
          <span className="cmd-crumb">{item.site}</span>
          <span className="cmd-grow" />
          <button type="button" className="cmd-ghost">Snooze</button>
          <button type="button" className="cmd-btn">{item.action} <kbd>↵</kbd></button>
        </div>
        <h2 className="cmd-detail-t">{item.t}</h2>
        <p className="cmd-detail-d">{item.d}</p>
        {item.kind === "check" ? (
          <div className="cmd-table">
            <div className="cmd-tr cmd-th"><span>Unit</span><span>Resident</span><span>Last form</span><span /></div>
            {toCheck.map((r) => (
              <div className="cmd-tr" key={r.n}>
                <span className="cmd-mono">{r.u}</span>
                <span className="cmd-who"><Avatar name={r.n} size={20} /> {r.n}{r.tag && <em className="cmd-tag">{r.tag}</em>}</span>
                <span className="cmd-muted">{r.last}</span>
                <span className="cmd-acts"><button type="button" className="cmd-mini">Keep <kbd>K</kbd></button><button type="button" className="cmd-mini">Archive <kbd>A</kbd></button></span>
              </div>
            ))}
          </div>
        ) : (
          <div className="cmd-empty-detail"><Icon n={item.icon} s={22} /><p>Open it to see the details, then {item.action.toLowerCase()} from here.</p><button type="button" className="cmd-btn" onClick={() => go("form")}>{item.action}</button></div>
        )}
      </div>
    </div>
  );
}

function Roster({ phone, res, setRes }) {
  const groups = SITES.slice(0, 3).map((s) => ({ s, rows: RES.filter((r) => r.site === s.name) }));
  return (
    <div className={cx("cmd-roster", !phone && res && "with-panel")}>
      <div className="cmd-roster-main">
        <div className="cmd-toolbar">
          <div className="cmd-tabs-inline">
            <button type="button" className="on">On roster <span>527</span></button>
            <button type="button">Needs check-in <span>81</span></button>
            <button type="button">Away <span>12</span></button>
          </div>
          <span className="cmd-grow" />
          {!phone && <button type="button" className="cmd-ghost"><Icon n="sliders" s={14} /> Display</button>}
          <button type="button" className="cmd-btn"><Icon n="plus" s={14} /> {phone ? "Add" : "Add resident"}</button>
        </div>
        {groups.map(({ s, rows }) => (
          <div key={s.id} className="cmd-group">
            <div className="cmd-group-h"><Icon n="down" s={14} /> {s.name}<span className="cmd-count">{s.residents}</span>{s.toCheck > 0 && <span className="cmd-warn">{s.toCheck} to check</span>}</div>
            {rows.map((r) => (
              <button type="button" key={r.n} className={cx("cmd-row", res?.n === r.n && "on")} onClick={() => setRes(r)}>
                <span className={cx("cmd-sdot", r.st)} title={STATUS[r.st].label} />
                {!phone && <span className="cmd-mono">{r.u}</span>}
                <span className="cmd-who"><Avatar name={r.n} size={phone ? 28 : 20} /><span className="cmd-who-t">{r.n}{phone && <small>{r.u} · {STATUS[r.st].label}</small>}</span></span>
                {r.tag && !phone && <em className="cmd-tag">{r.tag}</em>}
                {!phone && <span className="cmd-muted cmd-last">{r.last}</span>}
                {!phone && <span className="cmd-muted cmd-moved">{r.moved}</span>}
              </button>
            ))}
          </div>
        ))}
      </div>
      {!phone && res && (
        <aside className="cmd-panel">
          <div className="cmd-panel-top"><Avatar name={res.n} size={44} /><div><h3>{res.n}</h3><p>{res.u} · {res.site}</p></div></div>
          <dl className="cmd-props">
            <dt>Status</dt><dd><Status st={res.st} /></dd>
            <dt>Moved in</dt><dd>{res.moved}</dd>
            <dt>Last form</dt><dd>{res.last}</dd>
            <dt>Case manager</dt><dd><Avatar name="Tanya Reyes" size={18} /> Tanya Reyes</dd>
          </dl>
          <div className="cmd-panel-sec">Start a form for {res.n.split(" ")[0]}</div>
          {FORMS.slice(0, 3).map((f) => <button type="button" key={f.id} className="cmd-panel-row"><Icon n={f.icon} s={15} />{f.name}<kbd>{f.key}</kbd></button>)}
          <div className="cmd-panel-sec">Recent</div>
          <ol className="cmd-timeline">
            <li><b>Hot Foods</b> · today 12:10 PM</li>
            <li><b>Wellness assessment</b> · Nov 30</li>
            <li><b>Incentive</b> · Nov 21</li>
          </ol>
        </aside>
      )}
    </div>
  );
}

export function Command({ screen, device, go }) {
  const phone = device === "phone";
  const [sel, setSel] = useState("n1");
  const [res, setRes] = useState(RES[0]);
  const [pal, setPal] = useState(false);
  const page = screen === "roster" ? "roster" : "home";
  const title = page === "roster" ? "Roster" : "Inbox";
  const nav = [["inbox", "Inbox", "home", 4], ["users", "Roster", "roster", 527], ["calendar", "Calendar", null], ["grid", "All forms", null]];
  return (
    <div className={cx("cmd", device)}>
      {!phone && (
        <aside className="cmd-side">
          <div className="cmd-ws"><img src={window.LCS_LOGO} alt="" /><span>Lantern Forms</span><Icon n="down" s={14} /></div>
          <button type="button" className="cmd-search" onClick={() => setPal(true)}><Icon n="search" s={15} /> Search or jump to… <kbd>Ctrl K</kbd></button>
          <nav className="cmd-nav">
            {nav.map(([ic, t, to, c]) => (
              <button type="button" key={t} className={cx("cmd-nav-i", to === page && "on")} onClick={() => to && go(to)}><Icon n={ic} s={16} />{t}{c ? <span className="cmd-nav-c">{c}</span> : null}</button>
            ))}
          </nav>
          <div className="cmd-nav-h">Pinned forms</div>
          <nav className="cmd-nav">
            {FORMS.slice(0, 4).map((f) => <button type="button" key={f.id} className="cmd-nav-i" onClick={() => go("form")}><Icon n={f.icon} s={16} />{f.name}</button>)}
          </nav>
          <div className="cmd-nav-h">Your sites</div>
          <nav className="cmd-nav">
            {SITES.slice(0, 3).map((s) => <button type="button" key={s.id} className="cmd-nav-i" onClick={() => go("roster")}><Icon n="building" s={16} />{s.name}{s.toCheck ? <span className="cmd-nav-c warn">{s.toCheck}</span> : null}</button>)}
          </nav>
          <div className="cmd-grow" />
          <div className="cmd-me"><Avatar name="Collin Falkowski" size={24} /><span>Collin Falkowski</span><Icon n="more" s={16} /></div>
        </aside>
      )}
      <main className="cmd-main">
        <header className="cmd-head">
          {phone ? <><Avatar name="Collin Falkowski" size={28} /><h1>{title}</h1><span className="cmd-grow" /><button type="button" className="cmd-icon" aria-label="Search" onClick={() => setPal(true)}><Icon n="search" s={20} /></button></> : (
            <><h1>{title}</h1>{page === "roster" && <span className="cmd-crumb">All my sites</span>}<span className="cmd-grow" /><button type="button" className="cmd-ghost" onClick={() => setPal(true)}><Icon n="cmd" s={14} /> K</button><button type="button" className="cmd-btn" onClick={() => go("form")}><Icon n="plus" s={14} /> New form <kbd>C</kbd></button></>
          )}
        </header>
        <div className="cmd-body">
          {page === "roster" ? <Roster phone={phone} res={res} setRes={setRes} /> : <Inbox phone={phone} sel={sel} setSel={setSel} go={go} />}
        </div>
        {phone && (
          <nav className="cmd-tabbar">
            {[["inbox", "Inbox", "home"], ["users", "Roster", "roster"], ["plus", "New", "form"], ["calendar", "Calendar", null], ["user", "Me", null]].map(([ic, t, to]) => (
              <button type="button" key={t} className={cx(to === screen && "on", t === "New" && "new")} onClick={() => to && go(to)}><Icon n={ic} s={t === "New" ? 20 : 22} />{t}</button>
            ))}
          </nav>
        )}
      </main>
      {screen === "form" && (
        <div className="cmd-sheet-wrap">
          <div className="cmd-scrim" onClick={() => go("home")} />
          <section className="cmd-sheet" aria-label="New incident report">
            <header className="cmd-sheet-h">
              {phone ? <button type="button" className="cmd-ghost" onClick={() => go("home")}>Cancel</button> : <span className="cmd-crumb"><Icon n="alert" s={14} /> Incidents</span>}
              <h2>New incident report</h2>
              <span className="cmd-grow" />
              {!phone && <button type="button" className="cmd-icon" aria-label="Close" onClick={() => go("home")}><Icon n="x" s={18} /></button>}
            </header>
            <div className="cmd-sheet-b"><IncidentForm prefix="cmd" /></div>
            <footer className="cmd-sheet-f"><span className="cmd-muted">Draft saved 3:42 PM</span><span className="cmd-grow" /><button type="button" className="cmd-ghost">Save draft</button><button type="button" className="cmd-btn">Submit report <kbd>Ctrl ↵</kbd></button></footer>
          </section>
        </div>
      )}
      {pal && <Palette onClose={() => setPal(false)} go={go} />}
    </div>
  );
}
