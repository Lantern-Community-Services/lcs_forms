import { RES, NEEDS, FORMS, SITES, EVENTS, STATUS } from "./data.jsx";
import { Avatar, Icon, Status, HUES, cx } from "./ui.jsx";
import { IncidentForm } from "./form.jsx";

const { useState } = React;

/* Glass — after Apple, Raycast and Cal.com; the Frosted style, finished.
   A soft brand-colour field behind a detached see-through sidebar, panels
   with a lit top edge, a floating dock on iPad and phone, and forms as a
   step-by-step sheet over the page. */

function Home({ go, compact }) {
  return (
    <div className="gl-page">
      <div className="gl-hello"><h1>Good afternoon, Collin</h1><p>Wednesday, December 2 · 21 sites</p></div>
      <div className="gl-grid">
        <section className="gl-card span2">
          <header className="gl-card-h"><h2>Needs you</h2><span className="gl-pill">4</span></header>
          {NEEDS.map((n) => (
            <button type="button" className="gl-row" key={n.id} onClick={() => go(n.kind === "check" ? "roster" : "form")}>
              <span className={cx("gl-ic", n.kind)}><Icon n={n.icon} s={16} /></span>
              <span className="gl-row-main"><span className="gl-row-t">{compact ? n.short : n.t}</span><span className="gl-row-d">{n.d}</span></span>
              <Icon n="right" s={16} className="gl-chev" />
            </button>
          ))}
        </section>
        <section className="gl-card">
          <header className="gl-card-h"><h2>Today at Amber Hall</h2></header>
          <div className="gl-ring-wrap">
            <svg className="gl-ring" viewBox="0 0 120 120" aria-hidden="true">
              <circle cx="60" cy="60" r="50" className="gl-ring-bg" />
              <circle cx="60" cy="60" r="50" className="gl-ring-fg" strokeDasharray={`${(19 / 27) * 314} 314`} />
            </svg>
            <div className="gl-ring-n"><b>19</b><span>of 27 fed</span></div>
          </div>
          <div className="gl-mini-stats"><span><b>0</b> incidents</span><span><b>8</b> to check in</span></div>
        </section>
        <section className="gl-card span2">
          <header className="gl-card-h"><h2>Start a form</h2><button type="button" className="gl-link">All forms</button></header>
          <div className="gl-tiles">
            {FORMS.slice(0, 6).map((f) => (
              <button type="button" className="gl-tile" key={f.id} onClick={() => go("form")}>
                <span className="gl-tile-ic" style={{ "--h": HUES[f.hue] }}><Icon n={f.icon} s={20} /></span>
                <span>{f.name}</span>
              </button>
            ))}
          </div>
        </section>
        <section className="gl-card">
          <header className="gl-card-h"><h2>Coming up</h2></header>
          {EVENTS.map((e) => (
            <div className="gl-ev" key={e.t}><span className="gl-ev-d"><small>{e.mon}</small>{e.date}</span><span className="gl-row-main"><span className="gl-row-t">{e.t}</span><span className="gl-row-d">{e.meta}</span></span></div>
          ))}
        </section>
      </div>
    </div>
  );
}

function Roster({ phone }) {
  const [seg, setSeg] = useState("all");
  const [open, setOpen] = useState(["Amber Hall", "Audubon Hall"]);
  const rows = RES.filter((r) => seg === "all" || r.st === "check");
  return (
    <div className="gl-page">
      <div className="gl-hello row"><h1>Roster</h1><span className="gl-grow" /><button type="button" className="gl-btn primary"><Icon n="plus" s={16} /> {phone ? "Add" : "Add resident"}</button></div>
      <div className="gl-toolbar">
        <div className="gl-seg">
          {[["all", "On roster · 527"], ["check", "Needs check-in · 81"]].map(([k, t]) => <button type="button" key={k} className={cx(seg === k && "on")} onClick={() => setSeg(k)}>{t}</button>)}
        </div>
        {!phone && <div className="gl-search"><Icon n="search" s={16} /> Search name or unit</div>}
      </div>
      {SITES.slice(0, 3).map((s) => {
        const list = rows.filter((r) => r.site === s.name);
        if (!list.length) return null;
        const isOpen = open.includes(s.name);
        return (
          <section className="gl-card flush" key={s.id}>
            <button type="button" className="gl-group" onClick={() => setOpen((o) => (isOpen ? o.filter((x) => x !== s.name) : [...o, s.name]))}>
              <Icon n={isOpen ? "down" : "right"} s={16} /> <b>{s.name}</b><span className="gl-muted">{s.residents} residents</span>{s.toCheck > 0 && <span className="gl-pill warn">{s.toCheck} to check</span>}
            </button>
            {isOpen && list.map((r) => (
              <div className="gl-res" key={r.n}>
                <Avatar name={r.n} size={34} />
                <span className="gl-row-main"><span className="gl-row-t">{r.n}</span><span className="gl-row-d">{r.u} · {r.last}</span></span>
                {!phone && <Status st={r.st} />}
                {phone ? <span className={cx("gl-sdot", r.st)} /> : <button type="button" className="gl-btn sm">{r.st === "check" ? "Still here" : "Open"}</button>}
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}

function Sheet({ go, phone }) {
  const steps = ["Where and when", "Who was involved", "What happened", "Sign"];
  const keys = ["basics", "people", "what", "sign"];
  const [step, setStep] = useState(2);
  return (
    <div className="gl-sheet-wrap">
      <div className="gl-scrim" onClick={() => go("home")} />
      <section className="gl-sheet" aria-label="New incident report">
        <header className="gl-sheet-h">
          <span className="gl-sheet-ic"><Icon n="alert" s={18} /></span>
          <div><h2>New incident report</h2><p>Amber Hall · step {step + 1} of 4</p></div>
          <span className="gl-grow" />
          <button type="button" className="gl-close" aria-label="Close" onClick={() => go("home")}><Icon n="x" s={18} /></button>
        </header>
        <div className="gl-sheet-body">
          {!phone && (
            <ol className="gl-steps">
              {steps.map((t, i) => (
                <li key={t}><button type="button" className={cx(i === step && "on", i < step && "done")} onClick={() => setStep(i)}><span className="gl-step-n">{i < step ? <Icon n="check" s={13} w={2.6} /> : i + 1}</span>{t}</button></li>
              ))}
            </ol>
          )}
          {phone && <div className="gl-progress"><i style={{ width: `${((step + 1) / 4) * 100}%` }} /></div>}
          <div className="gl-sheet-fields"><IncidentForm prefix="gl" only={[keys[step]]} /></div>
        </div>
        <footer className="gl-sheet-f">
          <button type="button" className="gl-btn" disabled={step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))}>Back</button>
          <span className="gl-grow" />
          <button type="button" className="gl-btn primary" onClick={() => (step === 3 ? go("home") : setStep((s) => s + 1))}>{step === 3 ? "Submit report" : "Next"}</button>
        </footer>
      </section>
    </div>
  );
}

export function Glass({ screen, device, go }) {
  const phone = device === "phone";
  const desk = device === "desktop";
  const page = screen === "roster" ? "roster" : "home";
  const nav = [["home", "Home", "home"], ["users", "Roster", "roster"], ["calendar", "Calendar", null], ["grid", "All forms", "form"]];
  return (
    <div className={cx("gl", device)}>
      <div className="gl-field" aria-hidden="true" />
      {desk && (
        <aside className="gl-side">
          <div className="gl-brand"><img src={window.LCS_LOGO} alt="" /><span>Forms</span></div>
          <div className="gl-search side"><Icon n="search" s={15} /> Search <kbd>Ctrl K</kbd></div>
          <nav className="gl-nav">
            {nav.map(([ic, t, to]) => <button type="button" key={t} className={cx("gl-nav-i", to === page && screen !== "form" && "on")} onClick={() => to && go(to)}><Icon n={ic} s={18} />{t}{t === "Roster" && <span className="gl-pill warn">81</span>}</button>)}
          </nav>
          <div className="gl-nav-h">Pinned</div>
          <nav className="gl-nav">
            {FORMS.slice(0, 3).map((f) => <button type="button" key={f.id} className="gl-nav-i" onClick={() => go("form")}><Icon n={f.icon} s={18} />{f.name}</button>)}
          </nav>
          <span className="gl-grow" />
          <div className="gl-me"><Avatar name="Collin Falkowski" size={30} /><span><b>Collin Falkowski</b><small>Super Admin</small></span></div>
        </aside>
      )}
      <main className="gl-main">{page === "roster" ? <Roster phone={phone} /> : <Home go={go} compact={phone} />}</main>
      {!desk && (
        <nav className="gl-dock" aria-label="Main">
          {[...nav, ["user", "Profile", null]].map(([ic, t, to]) => <button type="button" key={t} className={cx(to === page && screen !== "form" && "on")} onClick={() => to && go(to)}><Icon n={ic} s={22} /><span>{t}</span></button>)}
        </nav>
      )}
      {screen === "form" && <Sheet go={go} phone={phone} />}
    </div>
  );
}
