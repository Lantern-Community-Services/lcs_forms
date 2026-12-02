import { INCIDENT_TYPES, SITES } from "./data.jsx";
import { Avatar, Icon, cx } from "./ui.jsx";

const { useState } = React;

function Field({ label, hint, children, id }) {
  return (
    <label className="f-field" htmlFor={id}>
      <span className="f-label">{label}</span>
      {children}
      {hint && <span className="f-hint">{hint}</span>}
    </label>
  );
}

function Section({ title, sub, id, children }) {
  return (
    <section className="f-sec" id={id}>
      <div className="f-sec-head">
        <h3 className="f-sec-title">{title}</h3>
        {sub && <p className="f-sec-sub">{sub}</p>}
      </div>
      <div className="f-sec-body">{children}</div>
    </section>
  );
}

/**
 * The same incident report in every concept: each one dresses these
 * classes (f-*) its own way, so the comparison is about presentation.
 */
export function IncidentForm({ prefix = "f", only }) {
  const [types, setTypes] = useState(["Fall"]);
  const [called, setCalled] = useState("No");
  const [people, setPeople] = useState(["Hana Kowalczyk"]);
  const flip = (t) => setTypes((s) => (s.includes(t) ? s.filter((x) => x !== t) : [...s, t]));
  const show = (k) => !only || only.includes(k);
  return (
    <div className="f">
      {show("basics") && (
        <Section title="Where and when" id={`${prefix}-basics`}>
          <div className="f-row2">
            <Field label="Site" id={`${prefix}-site`}>
              <span className="f-select">
                <select id={`${prefix}-site`} className="f-input" defaultValue="Amber Hall">
                  {SITES.map((s) => <option key={s.id}>{s.name}</option>)}
                </select>
                <Icon n="down" className="f-chev" />
              </span>
            </Field>
            <Field label="Date and time" id={`${prefix}-when`}>
              <input id={`${prefix}-when`} className="f-input" defaultValue="Dec 2, 2026  3:40 PM" />
            </Field>
          </div>
        </Section>
      )}
      {show("people") && (
        <Section title="Who was involved" id={`${prefix}-people`}>
          <Field label="Residents" hint="Add everyone who was part of it, even if they weren't hurt.">
            <span className="f-input f-tokens">
              {people.map((p) => (
                <span className="f-token" key={p}>
                  <Avatar name={p} size={20} /> {p}
                  <button type="button" aria-label={`Remove ${p}`} onClick={(e) => { e.preventDefault(); setPeople((s) => s.filter((x) => x !== p)); }}><Icon n="x" s={12} /></button>
                </span>
              ))}
              <button type="button" className="f-add" onClick={(e) => { e.preventDefault(); setPeople((s) => (s.includes("Avery Lindqvist") ? s : [...s, "Avery Lindqvist"])); }}><Icon n="plus" s={14} /> Add resident</button>
            </span>
          </Field>
        </Section>
      )}
      {show("what") && (
        <Section title="What happened" id={`${prefix}-what`}>
          <Field label="Type" hint="Choose all that apply.">
            <span className="f-chips">
              {INCIDENT_TYPES.map((t) => (
                <button type="button" key={t} className={cx("f-chip", types.includes(t) && "on")} aria-pressed={types.includes(t)} onClick={(e) => { e.preventDefault(); flip(t); }}>
                  {types.includes(t) && <Icon n="check" s={14} w={2.2} />}{t}
                </button>
              ))}
            </span>
          </Field>
          <Field label="Describe what happened" id={`${prefix}-desc`}>
            <textarea id={`${prefix}-desc`} className="f-input f-area" rows={4} defaultValue="Hana slipped on the wet floor by the lobby mailboxes. Staff helped her to a chair; she said her left wrist hurt and she didn't want to go to the hospital." />
          </Field>
          <Field label="Was 911 called?">
            <span className="f-seg" role="group">
              {["Yes", "No"].map((v) => (
                <button type="button" key={v} className={cx(called === v && "on")} aria-pressed={called === v} onClick={(e) => { e.preventDefault(); setCalled(v); }}>{v}</button>
              ))}
            </span>
          </Field>
        </Section>
      )}
      {show("sign") && (
        <Section title="Sign" id={`${prefix}-sign`}>
          <Field label="Staff signature" hint="Signed as Collin Falkowski, Super Admin">
            <span className="f-input f-sign">
              <svg viewBox="0 0 220 50" aria-hidden="true"><path d="M8 36c12-18 22-26 30-22s-6 22 4 22 14-22 24-22 2 18 12 18 10-12 18-12 6 10 14 10 12-14 22-14 8 12 18 12 14-8 22-8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>
            </span>
          </Field>
        </Section>
      )}
    </div>
  );
}
