import { RES, NEEDS, FORMS, SITES, EVENTS, STATUS } from "./data.jsx";
import { Avatar, Icon, Status, SiteArt, HUES, cx } from "./ui.jsx";
import { IncidentForm } from "./form.jsx";

const { useState } = React;

/* Site-first — after Airbnb and Mercury.
   Most staff work at one site, so you start from your sites: one search bar
   for site, resident and form; site cards; a site page with its people as
   cards; forms with a summary card that holds the Submit button. */

function SearchPill({ phone, go }) {
  if (phone) {
    return <button type="button" className="sf-pill phone" onClick={() => go("roster")}><Icon n="search" s={18} /><span><b>Find a resident or form</b><small>Any site · Any form</small></span></button>;
  }
  return (
    <div className="sf-pill">
      <button type="button" className="sf-seg"><b>Site</b><span>Amber Hall</span></button>
      <span className="sf-div" />
      <button type="button" className="sf-seg"><b>Resident</b><span>Name or unit</span></button>
      <span className="sf-div" />
      <button type="button" className="sf-seg"><b>Form</b><span>Any form</span></button>
      <button type="button" className="sf-go" aria-label="Search" onClick={() => go("roster")}><Icon n="search" s={18} w={2.4} /></button>
    </div>
  );
}

function Home({ phone, go }) {
  return (
    <div className="sf-page">
      <div className="sf-hero">
        <p className="sf-hi">Good afternoon, Collin</p>
        <SearchPill phone={phone} go={go} />
      </div>
      <section className="sf-sec">
        <div className="sf-sec-h"><h2>Your sites</h2><button type="button" className="sf-link">See all 21</button></div>
        <div className="sf-sites">
          {SITES.map((s) => (
            <button type="button" className="sf-site" key={s.id} onClick={() => go("roster")}>
              <span className="sf-site-art"><SiteArt hue={s.hue} />{s.toCheck > 0 && <span className="sf-flag">{s.toCheck} to check in</span>}</span>
              <span className="sf-site-t">{s.name}</span>
              <span className="sf-site-d">{s.type} · {s.residents} residents</span>
            </button>
          ))}
        </div>
      </section>
      <section className="sf-sec">
        <div className="sf-sec-h"><h2>Needs you</h2></div>
        <div className="sf-needs">
          {NEEDS.slice(0, phone ? 3 : 4).map((n) => (
            <button type="button" className="sf-need" key={n.id} onClick={() => go(n.kind === "check" ? "roster" : "form")}>
              <span className={cx("sf-need-ic", n.kind)}><Icon n={n.icon} s={18} /></span>
              <span className="sf-need-t">{n.short}</span>
              <span className="sf-need-d">{n.site} · {n.when}</span>
            </button>
          ))}
        </div>
      </section>
      <section className="sf-sec">
        <div className="sf-sec-h"><h2>Forms for today</h2></div>
        <div className="sf-forms">
          {FORMS.slice(0, 6).map((f) => (
            <button type="button" className="sf-form" key={f.id} onClick={() => go("form")}>
              <span className="sf-form-ic" style={{ background: HUES[f.hue] }}><Icon n={f.icon} s={20} /></span>
              <span className="sf-form-t">{f.name}</span>
              <span className="sf-form-d">Last {f.last}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

function SitePage({ phone, go }) {
  const [tab, setTab] = useState("Residents");
  const site = SITES[0];
  const people = RES.filter((r) => r.site === site.name);
  return (
    <div className="sf-page">
      <div className="sf-site-head">
        <div><h1>{site.name}</h1><p className="sf-muted">{site.addr} · {site.residents} residents · <span className="sf-warn">{site.toCheck} need a check-in</span></p></div>
        <span className="sf-grow" />
        {!phone && <button type="button" className="sf-btn ghost"><Icon n="calendar" s={16} /> Calendar</button>}
        <button type="button" className="sf-btn" onClick={() => go("form")}><Icon n="plus" s={16} /> Start a form here</button>
      </div>
      <div className="sf-cover"><SiteArt hue={site.hue} wide /></div>
      <nav className="sf-tabs">{["Residents", "Forms", "Units", "Details"].map((t) => <button type="button" key={t} className={cx(t === tab && "on")} onClick={() => setTab(t)}>{t}</button>)}</nav>
      <div className="sf-chips">
        {["Everyone", "Needs check-in", "High acuity", "Away"].map((c, i) => <button type="button" key={c} className={cx("sf-chip", i === 1 && "on")}>{c}</button>)}
      </div>
      <div className="sf-people">
        {people.map((r) => (
          <div className="sf-person" key={r.n}>
            <Avatar name={r.n} size={phone ? 44 : 56} />
            <span className="sf-person-t">{r.n}</span>
            <span className="sf-muted">Unit {r.u}</span>
            <Status st={r.st} />
            <span className="sf-person-last">{r.last}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function FormPage({ phone }) {
  return (
    <div className="sf-page sf-formpage">
      <div className="sf-form-head"><button type="button" className="sf-back" aria-label="Back"><Icon n="left" s={18} /></button><h1>Incident report</h1></div>
      <div className="sf-form-cols">
        <div className="sf-form-main"><IncidentForm prefix="sf" /></div>
        <aside className="sf-summary">
          <div className="sf-sum-top"><span className="sf-sum-art"><SiteArt hue={0} /></span><div><b>Incident at Amber Hall</b><span className="sf-muted">Supportive housing</span></div></div>
          <dl className="sf-sum">
            <dt>When</dt><dd>Wed, Dec 2 · 3:40 PM</dd>
            <dt>Who</dt><dd>Hana Kowalczyk</dd>
            <dt>Type</dt><dd>Fall</dd>
            <dt>Goes to</dt><dd>Site manager, Program Director</dd>
          </dl>
          <button type="button" className="sf-btn full">Submit report</button>
          <p className="sf-muted sf-small">You can edit it for 24 hours after you submit.</p>
        </aside>
      </div>
    </div>
  );
}

export function Sites({ screen, device, go }) {
  const phone = device === "phone";
  return (
    <div className={cx("sf", device)}>
      <header className="sf-top">
        <img className="sf-logo" src={window.LCS_LOGO} alt="" />
        {!phone && <span className="sf-name">Lantern Forms</span>}
        <span className="sf-grow" />
        {!phone && <nav className="sf-topnav">{[["Home", "home"], ["Sites", "roster"], ["Forms", "form"], ["Calendar", null]].map(([t, to]) => <button type="button" key={t} className={cx(to === screen && "on")} onClick={() => to && go(to)}>{t}</button>)}</nav>}
        <span className="sf-grow" />
        <button type="button" className="sf-iconbtn" aria-label="Notifications"><Icon n="bell" s={18} /></button>
        <button type="button" className="sf-me"><Icon n="menu" s={16} /><Avatar name="Collin Falkowski" size={28} /></button>
      </header>
      <div className="sf-scroller">{screen === "roster" ? <SitePage phone={phone} go={go} /> : screen === "form" ? <FormPage phone={phone} /> : <Home phone={phone} go={go} />}</div>
      {phone && (
        <nav className="sf-tabbar">
          {[["search", "Explore", "home"], ["building", "Sites", "roster"], ["file", "Forms", "form"], ["inbox", "Inbox", null], ["user", "Profile", null]].map(([ic, t, to]) => (
            <button type="button" key={t} className={cx(to === screen && "on")} onClick={() => to && go(to)}><Icon n={ic} s={22} /><span>{t}</span></button>
          ))}
        </nav>
      )}
    </div>
  );
}
