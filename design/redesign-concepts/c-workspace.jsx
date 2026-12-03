import { RES, NEEDS, FORMS, SITES, EVENTS, STATUS } from "./data.jsx";
import { Avatar, Icon, HUES, cx } from "./ui.jsx";
import { IncidentForm } from "./form.jsx";

const { useState } = React;

/* Workspace — after Notion, Tally and Attio.
   Everything is a page: a warm sidebar tree, big serif page titles, a roster
   you can view as a table or a board, and forms that read like a document. */

function Home({ phone, go }) {
  const [done, setDone] = useState([]);
  return (
    <div className="ws-page">
      <div className="ws-icon"><Icon n="sun" s={28} /></div>
      <h1 className="ws-title">Wednesday, December 2</h1>
      <p className="ws-lede">Good afternoon, Collin. Four things need you; the rest of your sites are quiet.</p>

      <h2 className="ws-h">Needs you</h2>
      <div className="ws-todos">
        {NEEDS.map((n) => {
          const on = done.includes(n.id);
          return (
            <div key={n.id} className={cx("ws-todo", on && "done")}>
              <button type="button" className="ws-check" aria-pressed={on} aria-label={`Mark “${n.short}” done`} onClick={() => setDone((d) => (on ? d.filter((x) => x !== n.id) : [...d, n.id]))}>{on && <Icon n="check" s={13} w={2.6} />}</button>
              <div className="ws-todo-main">
                <span className="ws-todo-t">{n.t}</span>
                <span className="ws-todo-d">{n.d}</span>
              </div>
              {!phone && <button type="button" className="ws-link" onClick={() => go(n.kind === "check" ? "roster" : "form")}>{n.action} <Icon n="arrow" s={13} /></button>}
            </div>
          );
        })}
      </div>

      <h2 className="ws-h">Start a form</h2>
      <div className="ws-forms">
        {FORMS.slice(0, 6).map((f) => (
          <button type="button" key={f.id} className="ws-form" onClick={() => go("form")}>
            <span className="ws-form-ic" style={{ color: HUES[f.hue] }}><Icon n={f.icon} s={18} /></span>
            <span className="ws-form-main"><span className="ws-form-t">{f.name}</span><span className="ws-form-d">{f.desc}</span></span>
          </button>
        ))}
      </div>

      <h2 className="ws-h">Coming up</h2>
      <div className="ws-table ws-events">
        {EVENTS.map((e) => (
          <div className="ws-tr" key={e.t}><span className="ws-date">{e.day}, {e.mon} {e.date}</span><span className="ws-strong">{e.t}</span>{!phone && <span className="ws-muted">{e.meta}</span>}</div>
        ))}
      </div>
    </div>
  );
}

function Roster({ phone }) {
  const [view, setView] = useState("table");
  const rows = RES;
  const tag = (st) => <span className={cx("ws-tag", st)}>{STATUS[st].label}</span>;
  return (
    <div className="ws-page wide">
      <div className="ws-icon"><Icon n="users" s={28} /></div>
      <h1 className="ws-title">Residents</h1>
      <p className="ws-lede">527 people across 21 sites. 81 need a check-in.</p>
      <div className="ws-views">
        {[["table", "table", "Table"], ["board", "board", "By status"], ["site", "building", "By site"]].map(([k, ic, t]) => (
          <button type="button" key={k} className={cx(view === k && "on")} onClick={() => setView(k === "site" ? "table" : k)}><Icon n={ic} s={14} /> {t}</button>
        ))}
        <span className="ws-grow" />
        {!phone && <><button type="button" className="ws-tool"><Icon n="filter" s={14} /> Filter</button><button type="button" className="ws-tool"><Icon n="sort" s={14} /> Sort</button><button type="button" className="ws-tool"><Icon n="search" s={14} /></button></>}
        <button type="button" className="ws-new">New <Icon n="down" s={13} /></button>
      </div>
      {view === "table" ? (
        <div className="ws-scroll">
          <div className="ws-db">
            <div className="ws-db-tr ws-db-th">
              <span><Icon n="text" s={13} /> Name</span>
              <span><Icon n="hash" s={13} /> Unit</span>
              <span><Icon n="circle" s={13} /> Status</span>
              {!phone && <span><Icon n="building" s={13} /> Site</span>}
              {!phone && <span><Icon n="clock" s={13} /> Last form</span>}
            </div>
            {rows.map((r) => (
              <div className="ws-db-tr" key={r.n}>
                <span className="ws-db-name"><Avatar name={r.n} size={20} />{r.n}</span>
                <span className="ws-muted">{r.u}</span>
                <span>{tag(r.st)}</span>
                {!phone && <span><span className="ws-rel">{r.site}</span></span>}
                {!phone && <span className="ws-muted">{r.last}</span>}
              </div>
            ))}
            <div className="ws-db-new"><Icon n="plus" s={14} /> New resident</div>
          </div>
        </div>
      ) : (
        <div className="ws-board">
          {["check", "here", "away"].map((st) => (
            <div className="ws-col" key={st}>
              <div className="ws-col-h">{tag(st)}<span className="ws-muted">{rows.filter((r) => r.st === st).length}</span></div>
              {rows.filter((r) => r.st === st).map((r) => (
                <div className="ws-card" key={r.n}>
                  <span className="ws-card-t"><Avatar name={r.n} size={20} />{r.n}</span>
                  <span className="ws-muted">{r.u} · {r.site}</span>
                  <span className="ws-card-last"><Icon n="clock" s={12} /> {r.last}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function FormPage() {
  return (
    <div className="ws-page">
      <div className="ws-icon red"><Icon n="alert" s={28} /></div>
      <h1 className="ws-title">Incident report</h1>
      <div className="ws-props">
        <span className="ws-prop-k"><Icon n="building" s={14} /> Site</span><span><span className="ws-rel">Amber Hall</span></span>
        <span className="ws-prop-k"><Icon n="user" s={14} /> Reported by</span><span className="ws-who"><Avatar name="Collin Falkowski" size={20} /> Collin Falkowski</span>
        <span className="ws-prop-k"><Icon n="circle" s={14} /> Status</span><span><span className="ws-tag draft">Draft · saved 3:42 PM</span></span>
      </div>
      <div className="ws-doc"><IncidentForm prefix="ws" only={["people", "what", "sign"]} /></div>
      <div className="ws-submit"><button type="button" className="ws-primary">Submit report</button><span className="ws-muted">Your site manager is told as soon as you submit.</span></div>
    </div>
  );
}

export function Workspace({ screen, device, go }) {
  const phone = device === "phone";
  const [open, setOpen] = useState(["amber"]);
  const crumb = screen === "roster" ? ["Roster", "Residents"] : screen === "form" ? ["Forms", "Incident report", "New"] : ["Home"];
  return (
    <div className={cx("ws", device)}>
      {!phone && (
        <aside className="ws-side">
          <div className="ws-ws"><img src={window.LCS_LOGO} alt="" /><span>Lantern Forms</span><Icon n="down" s={13} /></div>
          <button type="button" className="ws-si"><Icon n="search" s={16} /> Search</button>
          <button type="button" className={cx("ws-si", screen === "home" && "on")} onClick={() => go("home")}><Icon n="home" s={16} /> Home</button>
          <button type="button" className="ws-si"><Icon n="inbox" s={16} /> Inbox <span className="ws-badge">4</span></button>
          <div className="ws-sh">Favourites</div>
          <button type="button" className={cx("ws-si", screen === "roster" && "on")} onClick={() => go("roster")}><Icon n="users" s={16} /> Residents</button>
          <button type="button" className={cx("ws-si", screen === "form" && "on")} onClick={() => go("form")}><Icon n="alert" s={16} /> Incident report</button>
          <button type="button" className="ws-si"><Icon n="utensils" s={16} /> Hot Foods</button>
          <div className="ws-sh">Sites</div>
          {SITES.slice(0, 4).map((s) => {
            const isOpen = open.includes(s.id);
            return (
              <React.Fragment key={s.id}>
                <button type="button" className="ws-si" onClick={() => setOpen((o) => (isOpen ? o.filter((x) => x !== s.id) : [...o, s.id]))}>
                  <Icon n={isOpen ? "down" : "right"} s={13} className="ws-tw" /><Icon n="building" s={16} /> {s.name}
                </button>
                {isOpen && ["Residents", "Forms", "Calendar"].map((t) => <button type="button" key={t} className="ws-si sub" onClick={() => go(t === "Residents" ? "roster" : t === "Forms" ? "form" : "home")}>{t}</button>)}
              </React.Fragment>
            );
          })}
          <div className="ws-grow" />
          <button type="button" className="ws-si"><Icon n="sliders" s={16} /> Settings</button>
        </aside>
      )}
      <main className="ws-main">
        <header className="ws-top">
          {phone && <button type="button" className="ws-iconbtn" aria-label="Menu"><Icon n="menu" s={20} /></button>}
          <span className="ws-crumbs">{crumb.map((c, i) => <React.Fragment key={c}>{i > 0 && <span className="ws-sep">/</span>}<span className={cx(i === crumb.length - 1 && "cur")}>{c}</span></React.Fragment>)}</span>
          <span className="ws-grow" />
          {!phone && <span className="ws-muted">Edited just now</span>}
          <button type="button" className="ws-iconbtn" aria-label="More"><Icon n="more" s={18} /></button>
        </header>
        <div className="ws-scroller">
          {screen === "roster" ? <Roster phone={phone} /> : screen === "form" ? <FormPage /> : <Home phone={phone} go={go} />}
        </div>
        {phone && (
          <nav className="ws-tabbar">
            {[["home", "home"], ["search", null], ["inbox", null], ["users", "roster"], ["plus", "form"]].map(([ic, to]) => (
              <button type="button" key={ic} className={cx(to === screen && "on")} aria-label={ic} onClick={() => to && go(to)}><Icon n={ic} s={22} /></button>
            ))}
          </nav>
        )}
      </main>
    </div>
  );
}
