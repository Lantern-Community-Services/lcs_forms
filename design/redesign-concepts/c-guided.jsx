import { RES, NEEDS, FORMS, SITES, INCIDENT_TYPES } from "./data.jsx";
import { Avatar, Icon, cx } from "./ui.jsx";

const { useState } = React;

/* Guided — after Typeform, Tally and Cal.com.
   One thing at a time. Home hands you the next job; the roster check-in
   asks about one resident per card; forms ask one question per screen with
   big targets and letter keys. Good for phones and for the resident kiosk. */

const KEYS = "ABCDEFGH";

function Home({ go, phone }) {
  const [i, setI] = useState(0);
  const n = NEEDS[i];
  return (
    <div className="gd-page">
      <h1 className="gd-big">Four things need you today, Collin.</h1>
      <div className="gd-focus">
        <div className="gd-focus-top"><span className="gd-step">{i + 1} of {NEEDS.length}</span><span className="gd-dots">{NEEDS.map((x, k) => <i key={x.id} className={cx(k === i && "on", k < i && "done")} />)}</span></div>
        <span className={cx("gd-focus-ic", n.kind)}><Icon n={n.icon} s={22} /></span>
        <h2>{n.t}</h2>
        <p>{n.d}</p>
        <div className="gd-focus-acts">
          <button type="button" className="gd-btn" onClick={() => go(n.kind === "check" ? "roster" : "form")}>{n.kind === "check" ? "Start the check-in" : n.action} <Icon n="arrow" s={16} /></button>
          <button type="button" className="gd-btn ghost" onClick={() => setI((k) => (k + 1) % NEEDS.length)}>Later</button>
        </div>
      </div>
      <h2 className="gd-h">Or start a form</h2>
      <div className="gd-choices">
        {FORMS.slice(0, phone ? 4 : 6).map((f, k) => (
          <button type="button" className="gd-choice" key={f.id} onClick={() => go("form")}>
            <kbd>{KEYS[k]}</kbd><span>{f.name}</span><Icon n="arrow" s={16} className="gd-go" />
          </button>
        ))}
      </div>
    </div>
  );
}

function CheckIn({ go }) {
  const list = RES.filter((r) => r.site === "Amber Hall");
  const [i, setI] = useState(0);
  const [answers, setAnswers] = useState({});
  const done = i >= list.length;
  const r = list[Math.min(i, list.length - 1)];
  const answer = (a) => { setAnswers((s) => ({ ...s, [r.n]: a })); setI((k) => k + 1); };
  return (
    <div className="gd-page">
      <div className="gd-bar"><span>Amber Hall check-in</span><span className="gd-grow" /><span>{Math.min(i, list.length)} of {list.length}</span></div>
      <div className="gd-progress"><i style={{ width: `${(Math.min(i, list.length) / list.length) * 100}%` }} /></div>
      {done ? (
        <div className="gd-card center">
          <span className="gd-focus-ic done"><Icon n="check" s={24} w={2.4} /></span>
          <h2 className="gd-q">That's everyone at Amber Hall.</h2>
          <p className="gd-sub">{Object.values(answers).filter((a) => a === "here").length} still here, {Object.values(answers).filter((a) => a === "away").length} away, {Object.values(answers).filter((a) => a === "out").length} moved out. The roster is up to date.</p>
          <button type="button" className="gd-btn" onClick={() => go("home")}>Back to today</button>
        </div>
      ) : (
        <div className="gd-card">
          <div className="gd-person"><Avatar name={r.n} size={64} /><div><span className="gd-unit">Unit {r.u}</span><span className="gd-sub">Moved in {r.moved} · last form {r.last.toLowerCase()}</span></div></div>
          <h2 className="gd-q">Is {r.n} still living here?</h2>
          <div className="gd-choices">
            {[["here", "Yes, still here"], ["away", "Away for now (hospital, travel)"], ["out", "Moved out"]].map(([k, t], n) => (
              <button type="button" key={k} className="gd-choice" onClick={() => answer(k)}><kbd>{KEYS[n]}</kbd><span>{t}</span></button>
            ))}
          </div>
          <button type="button" className="gd-skip" onClick={() => setI((k) => k + 1)}>Skip for now</button>
        </div>
      )}
    </div>
  );
}

function Typeform({ go, phone }) {
  const [q, setQ] = useState(2);
  const [site, setSite] = useState("Amber Hall");
  const [types, setTypes] = useState(["Fall"]);
  const [called, setCalled] = useState("No");
  const total = 5;
  const next = () => setQ((k) => Math.min(total, k + 1));
  const prev = () => setQ((k) => Math.max(0, k - 1));
  const choice = (label, on, onClick, k) => (
    <button type="button" key={label} className={cx("gd-tf-choice", on && "on")} aria-pressed={on} onClick={onClick}>
      <kbd>{KEYS[k]}</kbd><span>{label}</span>{on && <Icon n="check" s={18} w={2.4} className="gd-tf-tick" />}
    </button>
  );
  let body;
  if (q === 0) body = (<><h2 className="gd-tf-q"><span className="gd-tf-n">1 <Icon n="arrow" s={16} /></span>Where did it happen?</h2><div className="gd-tf-choices">{SITES.map((s, k) => choice(s.name, site === s.name, () => setSite(s.name), k))}</div></>);
  else if (q === 1) body = (<><h2 className="gd-tf-q"><span className="gd-tf-n">2 <Icon n="arrow" s={16} /></span>Who was involved?</h2><p className="gd-tf-help">Type a name or unit. Add everyone who was part of it.</p><div className="gd-tf-input"><Avatar name="Hana Kowalczyk" size={26} /> Hana Kowalczyk · 1A <span className="gd-tf-caret" /></div></>);
  else if (q === 2) body = (<><h2 className="gd-tf-q"><span className="gd-tf-n">3 <Icon n="arrow" s={16} /></span>What happened?</h2><p className="gd-tf-help">Choose as many as you like.</p><div className="gd-tf-choices">{INCIDENT_TYPES.map((t, k) => choice(t, types.includes(t), () => setTypes((s) => (s.includes(t) ? s.filter((x) => x !== t) : [...s, t])), k))}</div></>);
  else if (q === 3) body = (<><h2 className="gd-tf-q"><span className="gd-tf-n">4 <Icon n="arrow" s={16} /></span>Tell us what happened, in your own words.</h2><textarea id="gd-desc" className="gd-tf-area" rows={phone ? 5 : 3} defaultValue="Hana slipped on the wet floor by the lobby mailboxes. Staff helped her to a chair; she said her left wrist hurt." /><p className="gd-tf-help"><b>Shift ↵</b> for a new line</p></>);
  else if (q === 4) body = (<><h2 className="gd-tf-q"><span className="gd-tf-n">5 <Icon n="arrow" s={16} /></span>Was 911 called?</h2><div className="gd-tf-choices row">{["Yes", "No"].map((t, k) => choice(t, called === t, () => setCalled(t), k))}</div></>);
  else body = (<div className="gd-tf-done"><span className="gd-tf-doneic"><Icon n="check" s={30} w={2.4} /></span><h2 className="gd-tf-q">Report sent.</h2><p className="gd-tf-help">Your site manager and the Program Director have it. You can add to it for 24 hours.</p><button type="button" className="gd-tf-ok" onClick={() => go("home")}>Back to today</button></div>);
  return (
    <div className="gd-tf">
      <div className="gd-tf-top"><img src={window.LCS_LOGO_WHITE} alt="" /><span>Incident report</span><span className="gd-grow" /><button type="button" className="gd-tf-x" aria-label="Close" onClick={() => go("home")}><Icon n="x" s={20} /></button></div>
      <div className="gd-tf-stage">
        <div className="gd-tf-inner">
          {body}
          {q < total && <div className="gd-tf-acts"><button type="button" className="gd-tf-ok" onClick={next}>OK <Icon n="check" s={16} w={2.4} /></button>{!phone && <span className="gd-tf-hint">press <b>Enter ↵</b></span>}</div>}
        </div>
      </div>
      <div className="gd-tf-foot">
        <div className="gd-tf-bar"><i style={{ width: `${(q / total) * 100}%` }} /></div>
        <span>{Math.min(q, total)} of {total} answered</span>
        <span className="gd-grow" />
        <button type="button" className="gd-tf-arrow" aria-label="Previous question" onClick={prev}><Icon n="up" s={18} /></button>
        <button type="button" className="gd-tf-arrow" aria-label="Next question" onClick={next}><Icon n="down" s={18} /></button>
      </div>
    </div>
  );
}

export function Guided({ screen, device, go }) {
  const phone = device === "phone";
  if (screen === "form") return <div className={cx("gd", device)}><Typeform go={go} phone={phone} /></div>;
  return (
    <div className={cx("gd", device)}>
      <header className="gd-top">
        <img src={window.LCS_LOGO} alt="" />
        <span className="gd-grow" />
        {!phone && <nav className="gd-topnav">{[["Today", "home"], ["Check-in", "roster"], ["Forms", "form"]].map(([t, to]) => <button type="button" key={t} className={cx(to === screen && "on")} onClick={() => go(to)}>{t}</button>)}</nav>}
        <button type="button" className="gd-iconbtn" aria-label="Search"><Icon n="search" s={20} /></button>
        <Avatar name="Collin Falkowski" size={30} />
      </header>
      <div className="gd-scroller">{screen === "roster" ? <CheckIn go={go} /> : <Home go={go} phone={phone} />}</div>
      {phone && (
        <nav className="gd-tabbar">
          {[["sun", "Today", "home"], ["users", "Check-in", "roster"], ["file", "Forms", "form"]].map(([ic, t, to]) => <button type="button" key={t} className={cx(to === screen && "on")} onClick={() => go(to)}><Icon n={ic} s={22} /><span>{t}</span></button>)}
        </nav>
      )}
    </div>
  );
}
