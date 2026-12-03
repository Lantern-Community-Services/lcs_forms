import { RES, NEEDS, FORMS, EVENTS, ACTIVITY, STATUS } from "./data.jsx";
import { Avatar, Icon, Spark, HUES, cx } from "./ui.jsx";
import { IncidentForm } from "./form.jsx";

const { useState } = React;

/* Top bar — after GitHub, Stripe's dashboard and Vercel.
   No sidebar: a site switcher and tabs across the top, totals first, then
   lists in bordered boxes with filters, and forms laid out like settings
   pages with a section list beside them. */

function Overview({ phone, go }) {
  const stats = [
    ["On the roster", "527", "+3 since yesterday", [510, 514, 516, 519, 521, 524, 527], "#27728C"],
    ["Need a check-in", "81", "27 at Amber Hall", [40, 52, 61, 58, 66, 74, 81], "#C17A2B"],
    ["Forms today", "46", "Hot Foods 31 · Encounters 9", [30, 41, 38, 44, 39, 50, 46], "#2C3454"],
    ["Incidents this week", "3", "2 waiting for sign-off", [1, 0, 2, 1, 3, 2, 3], "#B5483A"],
  ];
  return (
    <div className="tb-wrap">
      <div className="tb-title-row"><h1>Overview</h1><span className="tb-muted">All my sites · Wednesday, December 2</span></div>
      <div className="tb-stats">
        {stats.map(([l, v, d, pts, c]) => (
          <div className="tb-stat" key={l}>
            <span className="tb-stat-l">{l}</span>
            <span className="tb-stat-v">{v}</span>
            <Spark points={pts} color={c} />
            <span className="tb-stat-d">{d}</span>
          </div>
        ))}
      </div>
      <div className="tb-cols">
        <div className="tb-col">
          <div className="tb-box">
            <div className="tb-box-h"><Icon n="inbox" s={16} /> Needs you <span className="tb-counter">4</span></div>
            {NEEDS.map((n) => (
              <div className="tb-box-row" key={n.id}>
                <span className={cx("tb-ic", n.kind)}><Icon n={n.icon} s={15} /></span>
                <span className="tb-row-main"><span className="tb-row-t">{n.t}</span><span className="tb-muted">{n.d}</span></span>
                {!phone && <button type="button" className="tb-btn sm" onClick={() => go(n.kind === "check" ? "roster" : "form")}>{n.action}</button>}
              </div>
            ))}
          </div>
          <div className="tb-box">
            <div className="tb-box-h"><Icon n="clock" s={16} /> Recent activity</div>
            <ol className="tb-feed">
              {ACTIVITY.map((a) => (
                <li key={a.t}><Avatar name={a.who === "You" ? "Collin Falkowski" : a.who} size={22} /><span><b>{a.who}</b> {a.t} <span className="tb-label">{a.meta}</span></span><time>{a.when}</time></li>
              ))}
            </ol>
          </div>
        </div>
        <div className="tb-col side">
          <div className="tb-box">
            <div className="tb-box-h">Start a form</div>
            {FORMS.slice(0, 5).map((f) => (
              <button type="button" className="tb-box-row link" key={f.id} onClick={() => go("form")}>
                <span className="tb-fic" style={{ color: HUES[f.hue] }}><Icon n={f.icon} s={16} /></span>
                <span className="tb-row-main"><span className="tb-row-t">{f.name}</span><span className="tb-muted">Last {f.last}</span></span>
                <Icon n="right" s={14} className="tb-muted" />
              </button>
            ))}
          </div>
          <div className="tb-box">
            <div className="tb-box-h">Coming up</div>
            {EVENTS.map((e) => (
              <div className="tb-box-row" key={e.t}><span className="tb-cal"><b>{e.date}</b>{e.mon}</span><span className="tb-row-main"><span className="tb-row-t">{e.t}</span><span className="tb-muted">{e.meta}</span></span></div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function Roster({ phone }) {
  const [state, setState] = useState("check");
  const counts = { here: 434, check: 81, away: 12 };
  const rows = RES.filter((r) => state === "all" || r.st === state);
  return (
    <div className="tb-wrap">
      <div className="tb-filterbar">
        <div className="tb-search"><Icon n="search" s={15} /><input id="tb-q" defaultValue={`is:${state === "check" ? "needs-check-in" : state} site:"All my sites"`} /></div>
        {!phone && <button type="button" className="tb-btn"><Icon n="sliders" s={14} /> Columns</button>}
        <button type="button" className="tb-btn primary"><Icon n="plus" s={14} /> {phone ? "Add" : "Add resident"}</button>
      </div>
      <div className="tb-box">
        <div className="tb-box-h tb-states">
          {[["check", "clock", "Need check-in"], ["here", "check", "Here"], ["away", "arrow", "Away"]].map(([k, ic, t]) => (
            <button type="button" key={k} className={cx(state === k && "on")} onClick={() => setState(k)}><Icon n={ic} s={14} /> {counts[k]} {t}</button>
          ))}
          <span className="tb-grow" />
          {!phone && ["Site", "Case manager", "Sort"].map((t) => <button type="button" key={t} className="tb-drop">{t} <Icon n="down" s={12} /></button>)}
        </div>
        {rows.map((r) => (
          <div className="tb-box-row res" key={r.n}>
            <span className={cx("tb-sicon", r.st)}><Icon n={r.st === "here" ? "check" : r.st === "check" ? "clock" : "arrow"} s={14} w={2.2} /></span>
            <span className="tb-row-main">
              <span className="tb-row-t">{r.n} {r.tag && <span className={cx("tb-label", r.tag === "High acuity" ? "red" : "teal")}>{r.tag}</span>}</span>
              <span className="tb-muted">{r.u} · {r.site} · moved in {r.moved} · last form {r.last.toLowerCase()}</span>
            </span>
            {!phone && <span className="tb-row-end"><Avatar name="Tanya Reyes" size={20} /><span className="tb-muted"><Icon n="file" s={13} /> {3 + (r.n.length % 5)}</span></span>}
          </div>
        ))}
      </div>
    </div>
  );
}

function FormPage({ phone }) {
  const secs = [["tb-basics", "Where and when"], ["tb-people", "Who was involved"], ["tb-what", "What happened"], ["tb-sign", "Sign"]];
  const [cur, setCur] = useState("tb-what");
  return (
    <div className="tb-wrap tb-form">
      {!phone && (
        <nav className="tb-secnav">
          <div className="tb-secnav-h"><Icon n="alert" s={16} /> Incident report</div>
          {secs.map(([id, t]) => <button type="button" key={id} className={cx(cur === id && "on")} onClick={() => { setCur(id); document.getElementById(id)?.scrollIntoView({ block: "start", behavior: "smooth" }); }}>{t}</button>)}
        </nav>
      )}
      <div className="tb-form-main">
        <div className="tb-form-head"><h1>New incident report</h1><p className="tb-muted">Supportive housing. Your site manager and the Program Director are told when you submit.</p></div>
        <IncidentForm prefix="tb" />
        <div className="tb-form-foot"><button type="button" className="tb-btn">Save draft</button><button type="button" className="tb-btn primary">Submit report</button></div>
      </div>
    </div>
  );
}

export function TopBar({ screen, device, go }) {
  const phone = device === "phone";
  const tabs = [["home", "Overview", "home"], ["users", "Roster", "roster", "527"], ["file", "Forms", "form"], ["calendar", "Calendar", null], ["chart", "Reports", null]];
  return (
    <div className={cx("tb", device)}>
      <header className="tb-head">
        <div className="tb-head-row">
          {phone && <button type="button" className="tb-iconbtn" aria-label="Menu"><Icon n="menu" s={20} /></button>}
          <img className="tb-logo" src={window.LCS_LOGO} alt="" />
          {!phone && <span className="tb-name">Lantern Forms</span>}
          <span className="tb-slash">/</span>
          <button type="button" className="tb-switch"><Icon n="building" s={14} /> All my sites <Icon n="down" s={12} /></button>
          <span className="tb-grow" />
          {!phone && <div className="tb-gsearch"><Icon n="search" s={14} /> Type <kbd>/</kbd> to search</div>}
          {!phone && <button type="button" className="tb-btn"><Icon n="plus" s={14} /> New <Icon n="down" s={12} /></button>}
          <button type="button" className="tb-iconbtn" aria-label="Notifications"><Icon n="bell" s={18} /><i className="tb-unread" /></button>
          <Avatar name="Collin Falkowski" size={28} />
        </div>
        <nav className="tb-tabs">
          {tabs.map(([ic, t, to, c]) => (
            <button type="button" key={t} className={cx(to === screen && "on")} onClick={() => to && go(to)}><Icon n={ic} s={15} /> {t}{c && <span className="tb-counter">{c}</span>}</button>
          ))}
        </nav>
      </header>
      <div className="tb-scroller">
        {screen === "roster" ? <Roster phone={phone} /> : screen === "form" ? <FormPage phone={phone} /> : <Overview phone={phone} go={go} />}
      </div>
    </div>
  );
}
