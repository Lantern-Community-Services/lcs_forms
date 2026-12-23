import { useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, FileText, Info, Languages, PenLine } from "lucide-react";
import { actions, app, entries, local, roster, useApp, useData, useDevice } from "@lcs/sdk";
import { Button, Checkbox, EmptyState, Input, LoadingState, ToneBadge, cn } from "@lcs/ui";
import { ResidentPicker, type Picked } from "@lcs/components/ResidentPicker";
import { SiteSelect } from "@lcs/components/SitePicker";
import { Segmented } from "@lcs/components/Segmented";
import { SignatureBox, type SignatureBoxHandle } from "@lcs/components/Signature";
import { MotionStyles, SignedFlash, stagger } from "@lcs/components/Motion";
import { Err, errorText } from "@lcs/components/FormBits";
import { addDays } from "@lcs/components/DateText";
import { DOC, DOCS, GROUPS, ON_FILE, fieldsOf, visible, type Answers, type DocDef, type DocId } from "../lib/docs";
import { DocBody, StaffQuestions } from "../lib/DocView";
import { LANGS, UI, tr, type Lang } from "../lib/i18n";
import { numDay, varsFor } from "../lib/text";
import { check, type Errors } from "../lib/validate";
import type { Draft, Status, StatusRow } from "../lib/types";

/**
 * Sign client forms. First: the site, the client, the language and which forms. Then each
 * form in turn, full screen: the client reads it (in English or Spanish), answers its
 * questions with staff, and signs; staff sign where the paper asks. Each form is saved as
 * it's signed (kept on the device if there's no signal), so stopping halfway loses nothing.
 */

type Outcome = "saved" | "queued" | "skipped";

export default function Sign() {
  const { params, today, user } = useApp();
  const { data: sites } = useData(() => roster.sites(), []);
  const [site, setSite] = useState(params.site ?? "");
  const code = site || (sites?.length === 1 ? sites[0].code : "");
  const { data: status, loading, refresh } = useData(() => (code ? actions.call<Status>("status", { site: code }) : Promise.resolve(null)), [code]);
  const [client, setClient] = useState<Picked | null>(null);
  const [lang, setLangState] = useState<Lang>("en");
  const [chosen, setChosen] = useState<DocId[]>(() => (params.doc && params.doc in DOC ? [params.doc as DocId] : []));
  const [step, setStep] = useState(-1);
  const [done, setDone] = useState<Partial<Record<DocId, Outcome>>>({});
  const [flash, setFlash] = useState<string | null>(null);

  useEffect(() => {
    void local.get("lang").then((l) => (l === "es" || l === "en") && setLangState(l));
  }, []);
  const setLang = (l: Lang) => {
    setLangState(l);
    void local.set("lang", l);
  };

  // Opened for someone (from On file or their profile): start with them picked.
  const preset = useRef(params.tenant ?? "");
  useEffect(() => {
    if (!preset.current || !status) return;
    const r = status.rows.find((x) => x.tenantId === preset.current);
    preset.current = "";
    if (r) setClient({ tenantId: r.tenantId, name: r.name, unit: r.unit ?? "" });
  }, [status]);

  const row = client?.tenantId ? status?.rows.find((r) => r.tenantId === client.tenantId) ?? null : null;
  const order = (ids: DocId[]) => DOCS.map((d) => d.id).filter((id) => ids.includes(id));
  const signing = step >= 0 && step < chosen.length;

  // On an iPad or phone, the form gets the whole screen while it's being signed.
  useEffect(() => {
    app.focus?.(signing);
    return () => app.focus?.(false);
  }, [signing]);

  const start = () => {
    setChosen(order(chosen));
    setDone({});
    setStep(0);
  };
  const finish = (id: DocId, outcome: Outcome) => {
    setDone((d) => ({ ...d, [id]: outcome }));
    if (outcome !== "skipped") setFlash(id);
    else setStep((s) => s + 1);
  };
  const afterFlash = () => {
    setFlash(null);
    setStep((s) => s + 1);
  };
  const reset = (keepClient: boolean) => {
    setStep(-1);
    setDone({});
    setChosen([]);
    if (!keepClient) setClient(null);
    refresh();
  };

  if (signing && client && status) {
    const id = chosen[step];
    return (
      <div className="flex h-screen min-h-0 flex-col overflow-hidden">
        <MotionStyles />
        {flash && <SignedFlash title={tr({ en: "Thank you", es: "Gracias" }, lang)} sub={tr(DOC[flash as DocId].title, lang)} ms={1300} onDone={afterFlash} />}
        <DocStep
          key={`${id}-${client.tenantId ?? client.name}`}
          doc={DOC[id]}
          n={step + 1}
          of={chosen.length}
          lang={lang}
          setLang={setLang}
          client={client}
          site={code}
          status={status}
          staffName={user.name}
          today={today}
          onBack={() => setStep(-1)}
          onDone={(o) => finish(id, o)}
        />
      </div>
    );
  }

  if (step >= chosen.length && chosen.length) {
    return <Finished chosen={chosen} done={done} client={client} onMore={() => reset(true)} onNext={() => reset(false)} />;
  }

  return (
    <div className="flex h-screen min-h-0 flex-col overflow-hidden">
      <MotionStyles />
      <div className="min-h-0 flex-1 overflow-y-auto scroll-thin">
        <div className="mx-auto flex w-full max-w-[880px] flex-col gap-4 px-4 py-5 md:px-6 md:py-7">
          <div>
            <h1 className="font-heading text-[24px] font-extrabold text-ink md:text-[28px]">Sign client forms</h1>
            <p className="mt-0.5 text-[14px] text-muted">Releases, acknowledgements and the medical refusal, in English or Spanish. The client signs each one on this device.</p>
          </div>

          <Card title="Who">
            <div className="flex flex-col gap-3">
              {(sites?.length ?? 0) > 1 && (
                <SiteSelect sites={sites ?? []} value={code} onChange={(c) => { setSite(c); setClient(null); }} auto={!params.site} placeholder="Choose the site…" selectClassName="min-h-[48px]" />
              )}
              <ResidentPicker siteCode={code} value={client} onChange={setClient} unitLabel={status?.siteType === "shelter" ? "Room" : "Apt"} />
            </div>
          </Card>

          <Card title="Language" icon={<Languages className="h-4 w-4" />}>
            <Segmented value={lang} options={LANGS} onChange={setLang} className="[&>button]:min-h-[48px] [&>button]:text-[16px]" />
            <p className="mt-2 text-[13px] text-muted">The forms show in this language; you can switch on each one. Staff questions stay in English.</p>
          </Card>

          <Card
            title="Which forms"
            icon={<FileText className="h-4 w-4" />}
            action={client && row ? <QuickPick row={row} today={today} chosen={chosen} setChosen={setChosen} /> : null}
          >
            {!code ? (
              <EmptyState title="Choose a site" hint="Pick the site first." />
            ) : loading && !status ? (
              <LoadingState />
            ) : (
              <div className="flex flex-col gap-4">
                {GROUPS.map((g) => (
                  <div key={g.id}>
                    <p className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-muted">{g.label}</p>
                    <ul className="flex flex-col gap-1.5">
                      {DOCS.filter((d) => d.group === g.id).map((d, i) => {
                        const on = chosen.includes(d.id);
                        return (
                          <li key={d.id} className="lcs-rise" style={stagger(i, 25)}>
                            <button
                              type="button"
                              role="checkbox"
                              aria-checked={on}
                              onClick={() => setChosen((c) => (on ? c.filter((x) => x !== d.id) : [...c, d.id]))}
                              className={cn("flex min-h-[60px] w-full items-center gap-3 rounded-input border px-3.5 py-2.5 text-left", on ? "border-navy bg-navsel dark:border-white" : "border-strongline bg-surface hover:bg-rowhover")}
                            >
                              <span className={cn("grid h-5 w-5 shrink-0 place-items-center rounded-[4px] border", on ? "border-navy bg-navy text-white" : "border-strongline")}>{on && <Check className="h-3.5 w-3.5" strokeWidth={3} />}</span>
                              <span className="min-w-0 flex-1">
                                <span className="block text-[15px] font-bold text-ink">{d.title.en}</span>
                                <span className="block text-[13px] text-muted">{d.about}</span>
                              </span>
                              {client && <OnFileBadge d={d} row={row} today={today} />}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
      <footer className="flex flex-none items-center gap-3 border-t border-hairline bg-surface px-4 py-3 md:px-6">
        <p className="min-w-0 flex-1 truncate text-[13.5px] text-muted">
          {!client ? "Pick the client." : !chosen.length ? `Pick the forms for ${client.name.split(" ")[0]}.` : `${client.name} · ${chosen.length} form${chosen.length === 1 ? "" : "s"} · ${LANGS.find((l) => l.value === lang)?.label}`}
        </p>
        <Button size="lg" className="min-h-[52px] px-7 text-[16px] font-extrabold" disabled={!client || !chosen.length || !status} onClick={start}>
          <PenLine className="h-4 w-4" /> Start signing
        </Button>
      </footer>
    </div>
  );
}

function Card({ title, icon, action, children }: { title: string; icon?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-card border border-hairline bg-surface p-4 shadow-card md:px-[22px] md:py-[18px]">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 font-heading text-[17px] font-extrabold text-ink">{icon}{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Where a form stands for the picked client. */
function OnFileBadge({ d, row, today }: { d: DocDef; row: StatusRow | null; today: string }) {
  if (!row) return <ToneBadge tone="neutral">Not on roster</ToneBadge>;
  if (d.event) return row.refusals ? <ToneBadge tone="neutral">{row.refusals} before</ToneBadge> : null;
  const f = row.docs[d.id];
  if (f) {
    const soon = !!f.expiresOn && f.expiresOn <= addDays(today, 30);
    if (soon) return <ToneBadge tone="amber" dot>Ends {numDay(f.expiresOn)}</ToneBadge>;
    return <ToneBadge tone="green" dot>{d.many && f.count > 1 ? `${f.count} on file` : `On file · ${numDay(f.signedOn)}`}</ToneBadge>;
  }
  const lapsed = row.lapsed[d.id];
  if (lapsed) return <ToneBadge tone="red" dot>Ended {numDay(lapsed)}</ToneBadge>;
  return <ToneBadge tone="red" dot>Not on file</ToneBadge>;
}

/** "Pick what's missing": every kept-on-file form the client doesn't have (or that ends within 30 days). */
function QuickPick({ row, today, chosen, setChosen }: { row: StatusRow; today: string; chosen: DocId[]; setChosen: (c: DocId[]) => void }) {
  const missing = ON_FILE.filter((d) => {
    const f = row.docs[d.id];
    return !f || (!!f.expiresOn && f.expiresOn <= addDays(today, 30));
  }).map((d) => d.id);
  if (!missing.length) return <ToneBadge tone="green" dot>All on file</ToneBadge>;
  const same = missing.length === chosen.length && missing.every((m) => chosen.includes(m));
  return (
    <Button variant="secondary" size="sm" className="min-h-[40px]" disabled={same} onClick={() => setChosen(missing)}>
      Pick what's missing ({missing.length})
    </Button>
  );
}

type StepProps = {
  doc: DocDef;
  n: number;
  of: number;
  lang: Lang;
  setLang: (l: Lang) => void;
  client: Picked;
  site: string;
  status: Status;
  staffName: string;
  today: string;
  onBack: () => void;
  onDone: (o: Outcome) => void;
};

/** One form, full screen: the wording and questions, the client's signature, then staff's. */
function DocStep({ doc, n, of, lang, setLang, client, site, status, staffName, today, onBack, onDone }: StepProps) {
  const device = useDevice();
  const [answers, setAnswers] = useState<Answers>(() => initial(doc, today));
  const [errors, setErrors] = useState<Errors>({});
  const clientPad = useRef<SignatureBoxHandle>(null);
  const staffPad = useRef<SignatureBoxHandle>(null);
  const [clientEmpty, setClientEmpty] = useState(true);
  const [staffEmpty, setStaffEmpty] = useState(true);
  const [refused, setRefused] = useState(false);
  const [staffTitle, setStaffTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const staffSigns = !!doc.staff || refused;
  const vars = varsFor(lang, { name: client.name, siteName: status.siteName, address: status.address, siteType: status.siteType });

  useEffect(() => {
    if (doc.staff?.title) void local.get("staffTitle").then((t) => t && setStaffTitle((cur) => cur || t));
  }, [doc]);

  const set = (id: string, v: unknown) => {
    setAnswers((a) => {
      const next: Answers = { ...a, [id]: v };
      // A "yes" that opens a list of people starts it with one blank row.
      for (const f of fieldsOf(doc)) {
        if (f.kind === "people" && f.min && f.showIf?.field === id && visible(f, next) && !(Array.isArray(next[f.id]) && (next[f.id] as unknown[]).length)) next[f.id] = [{}];
      }
      return next;
    });
    setErrors((e) => {
      const stale = Object.keys(e).filter((k) => e[k] && (k === id || k.startsWith(`${id}.`)));
      if (!stale.length) return e;
      const next = { ...e };
      for (const k of stale) next[k] = "";
      return next;
    });
  };

  async function save() {
    const e = check(doc, answers, lang, today);
    if (!refused && clientPad.current?.isEmpty() !== false) e.clientSignature = tr(UI.needSignature, lang);
    if (staffSigns && staffPad.current?.isEmpty() !== false) e.staffSignature = "Staff need to sign.";
    if (doc.staff?.title && !staffTitle.trim()) e.staffTitle = "Add your position.";
    setErrors(e);
    if (Object.values(e).some(Boolean)) {
      requestAnimationFrame(() => scroller.current?.querySelector("[data-err]")?.scrollIntoView({ behavior: "smooth", block: "center" }));
      return;
    }
    setBusy(true);
    try {
      const clientSignature = refused ? null : await clientPad.current!.upload(`${doc.short}: ${client.name}`, "client-signature.png");
      if (!refused && !clientSignature) return;
      const staffSignature = staffSigns ? await staffPad.current!.upload(`${doc.short}: staff`, "staff-signature.png") : null;
      if (staffSigns && !staffSignature) return;
      if (doc.staff?.title) void local.set("staffTitle", staffTitle.trim());
      const data: Draft = {
        doc: doc.id,
        lang,
        ...(client.tenantId ? {} : { name: client.name, unit: client.unit }),
        answers,
        clientSignature,
        clientRefused: refused,
        staffSignature,
        staffTitle: staffTitle.trim() || undefined,
      };
      // Online first, so the server's checks come back here; with no signal it is kept on the device anyway.
      const res = await entries.create<Draft>({ data, site, tenantId: client.tenantId ?? undefined });
      if (res.status === "saved") onDone("saved");
      else if (res.status === "queued") {
        app.toast("Saved on this device; it uploads when you're back online.");
        onDone("queued");
      } else if (res.status === "invalid") {
        setErrors(res.errors);
        app.toast(res.message, "error");
      } else app.toast("The server wants a reason for this; it can't be saved here.", "error");
    } catch (err) {
      app.toast(errorText(err, "Couldn't save it."), "error");
    } finally {
      setBusy(false);
    }
  }

  const facts: [string, string][] = [
    [tr(UI.client, lang), client.name],
    [tr(UI.building, lang), status.siteName],
    [tr(UI.apartment, lang), client.unit || "—"],
    [tr(UI.date, lang), numDay(today)],
  ];
  if (doc.id === "photo") facts.push([tr(UI.location, lang), status.address || "—"]);

  return (
    <>
      <header className="flex flex-none flex-wrap items-center gap-x-3 gap-y-2 border-b border-hairline bg-surface px-4 py-2.5 md:px-6">
        <button type="button" onClick={onBack} className="flex min-h-[44px] items-center gap-1 text-[14px] font-semibold text-accent dark:text-white">
          <ChevronLeft className="h-4 w-4" /> Forms
        </button>
        <span className="text-[13.5px] font-semibold text-muted">Form {n} of {of}</span>
        <span className="flex-1" />
        <Segmented value={lang} options={LANGS} onChange={setLang} className={cn(device.kind === "phone" ? "w-full" : "w-[220px]")} />
      </header>

      <div ref={scroller} className="lcs-step min-h-0 flex-1 overflow-y-auto scroll-thin">
        <article className="mx-auto flex w-full max-w-[860px] flex-col gap-5 px-4 py-5 md:px-8 md:py-7">
          <div>
            <h1 className="font-heading text-[22px] font-extrabold leading-tight text-ink md:text-[27px]">{tr(doc.title, lang)}</h1>
            {lang === "es" && <p className="mt-0.5 text-[13px] text-muted">{doc.title.en}</p>}
          </div>
          <dl className="grid grid-cols-2 gap-3 rounded-card border border-hairline bg-subtle px-4 py-3 md:grid-cols-4">
            {facts.map(([k, v]) => (
              <div key={k} className={cn("min-w-0", k === tr(UI.location, lang) && "col-span-2 md:col-span-4")}>
                <dt className="text-[12px] font-semibold text-muted">{k}</dt>
                <dd className="mt-0.5 truncate text-[15px] font-semibold text-ink">{v}</dd>
              </div>
            ))}
          </dl>
          {doc.guidance && <Guidance lines={doc.guidance} />}

          <DocBody mode="fill" doc={doc} lang={lang} vars={vars} answers={answers} set={set} errors={errors} today={today} />

          <section className="flex flex-col gap-2">
            <SignatureBox
              ref={clientPad}
              onChangeEmpty={(e) => { setClientEmpty(e); if (!e && errors.clientSignature) setErrors((x) => ({ ...x, clientSignature: "" })); }}
              label={refused ? (lang === "es" ? "El cliente se negó a firmar" : "Client refused to sign") : `${client.name} · ${tr(doc.clientCaption, lang)}`}
              hint={tr(UI.signHint, lang)}
              clearButton={false}
              className={cn("h-[210px]", refused && "pointer-events-none opacity-40")}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="ghost" className="min-h-[44px]" onClick={() => clientPad.current?.clear()} disabled={clientEmpty || refused}>{tr(UI.clear, lang)}</Button>
              {doc.canRefuse && (
                <label className="flex min-h-[44px] items-center gap-2.5 text-[14.5px] font-semibold text-ink">
                  <Checkbox checked={refused} onCheckedChange={(v) => { setRefused(v); if (v) clientPad.current?.clear(); }} />
                  Client refused to sign <span className="font-normal text-muted">(you sign as the staff witness)</span>
                </label>
              )}
            </div>
            <Err text={errors.clientSignature} />
          </section>

          {staffSigns && (
            <section className="flex flex-col gap-4 rounded-card border-2 border-dashed border-strongline px-4 py-4 md:px-5">
              <div className="flex items-center gap-2">
                <ToneBadge tone="violet">Staff</ToneBadge>
                <p className="text-[14px] text-muted">Hand the device back to sign as staff.</p>
              </div>
              <StaffQuestions mode="fill" doc={doc} lang={lang} vars={vars} answers={answers} set={set} errors={errors} today={today} />
              {doc.staff?.title && (
                <label className="block max-w-[360px]">
                  <span className="mb-1.5 block text-[14.5px] font-bold text-ink">Your position</span>
                  <Input value={staffTitle} onChange={(e) => setStaffTitle(e.target.value)} placeholder="e.g. Case Manager" maxLength={80} className="min-h-[48px] text-[16px]" />
                  <Err text={errors.staffTitle} />
                </label>
              )}
              <SignatureBox
                ref={staffPad}
                onChangeEmpty={(e) => { setStaffEmpty(e); if (!e && errors.staffSignature) setErrors((x) => ({ ...x, staffSignature: "" })); }}
                label={`${staffName} · Staff signature`}
                clearButton={false}
                className="h-[180px]"
              />
              <div className="flex items-center gap-3">
                <Button variant="ghost" className="min-h-[44px]" onClick={() => staffPad.current?.clear()} disabled={staffEmpty}>Clear</Button>
                <Err text={errors.staffSignature} />
              </div>
            </section>
          )}
        </article>
      </div>

      <footer className="flex flex-none items-center gap-3 border-t border-hairline bg-surface px-4 py-3 md:px-6">
        <Button variant="ghost" className="min-h-[48px]" disabled={busy} onClick={() => onDone("skipped")}>Skip this form</Button>
        <span className="flex-1" />
        <Button size="lg" className="min-h-[52px] px-7 text-[16px] font-extrabold" disabled={busy} onClick={save}>
          {busy ? tr({ en: "Saving…", es: "Guardando…" }, lang) : n < of ? tr({ en: "Save and go on", es: "Guardar y continuar" }, lang) : tr({ en: "Save", es: "Guardar" }, lang)}
        </Button>
      </footer>
    </>
  );
}

/** Today's date and time on a refusal; a blank row for every required list of people. */
function initial(doc: DocDef, today: string): Answers {
  const a: Answers = {};
  for (const f of fieldsOf(doc)) {
    if (f.kind === "people" && f.min && !f.showIf) a[f.id] = [{}];
    if (f.kind === "date" && f.max === "today" && f.required) a[f.id] = today;
  }
  if (doc.id === "medical") {
    const d = new Date();
    a.refusal_time = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
  return a;
}

function Guidance({ lines }: { lines: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-card border border-status-amberDot bg-status-amberBg px-4 py-3 text-status-amberText">
      <button type="button" onClick={() => setOpen(!open)} className="flex min-h-[40px] w-full items-center gap-2 text-left text-[14.5px] font-extrabold">
        <Info className="h-4 w-4 flex-none" /> For staff: how to fill this in <span className="ml-auto text-[13px] font-semibold underline">{open ? "Hide" : "Show"}</span>
      </button>
      {open && <ul className="mt-1.5 ml-5 list-disc space-y-1.5 text-[14px]">{lines.map((l) => <li key={l}>{l}</li>)}</ul>}
      {!open && <p className="text-[13.5px]">{lines[1] ?? lines[0]}</p>}
    </div>
  );
}

function Finished({ chosen, done, client, onMore, onNext }: { chosen: DocId[]; done: Partial<Record<DocId, Outcome>>; client: Picked | null; onMore: () => void; onNext: () => void }) {
  const saved = chosen.filter((id) => done[id] && done[id] !== "skipped").length;
  return (
    <div className="flex h-screen min-h-0 flex-col overflow-y-auto">
      <MotionStyles />
      <div className="lcs-step mx-auto flex w-full max-w-[620px] flex-col gap-4 px-4 py-8">
        <h1 className="font-heading text-[26px] font-extrabold text-ink">{saved ? `${saved} form${saved === 1 ? "" : "s"} signed` : "Nothing signed"}</h1>
        <p className="text-[14.5px] text-muted">{client?.name}</p>
        <ul className="divide-y divide-hairline rounded-card border border-hairline bg-surface">
          {chosen.map((id) => {
            const o = done[id];
            return (
              <li key={id} className="flex min-h-[52px] items-center gap-3 px-4">
                <span className="min-w-0 flex-1 text-[15px] font-semibold text-ink">{DOC[id].title.en}</span>
                {o === "saved" ? <ToneBadge tone="green" dot>Saved</ToneBadge> : o === "queued" ? <ToneBadge tone="amber" dot>On this device</ToneBadge> : <ToneBadge tone="neutral">Skipped</ToneBadge>}
              </li>
            );
          })}
        </ul>
        <div className="flex flex-wrap gap-2.5">
          <Button size="lg" className="min-h-[52px]" onClick={onNext}>Next client</Button>
          <Button size="lg" variant="secondary" className="min-h-[52px]" onClick={onMore}>More forms for {client?.name.split(" ")[0] ?? "them"}</Button>
        </div>
      </div>
    </div>
  );
}
