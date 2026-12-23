import { useState } from "react";
import { ChevronLeft, PenLine, Printer, UserRound } from "lucide-react";
import { actions, app, entries, roster, useApp, useData, useFileUrl, type ExportDocument } from "@lcs/sdk";
import { Button, EmptyState, LoadingState, ToneBadge } from "@lcs/ui";
import { SignedBy } from "@lcs/components/SignedBy";
import { Segmented } from "@lcs/components/Segmented";
import { Banner } from "@lcs/components/Banner";
import { VoidDialog } from "@lcs/components/VoidDialog";
import { errorText } from "@lcs/components/FormBits";
import { deviceText, fillTimeText } from "@lcs/components/FormatText";
import { DOC, isDocId } from "../lib/docs";
import { DocBody, StaffQuestions } from "../lib/DocView";
import { LANGS, UI, langName, tr, type Lang } from "../lib/i18n";
import { numDay, varsFor } from "../lib/text";
import type { Signed } from "../lib/types";

/** One signed form: as the client read it (or in English), both signatures, Print, Void. */

const VOIDERS = new Set(["admin", "main_office", "site_manager"]);

export default function EntryPage() {
  const { params, user, today } = useApp();
  const { data: e, loading, error, refresh } = useData(() => (params.id ? entries.get<Signed>(params.id) : Promise.resolve(null)), [params.id]);
  const [view, setView] = useState<Lang | null>(null);
  const [voiding, setVoiding] = useState(false);
  const [printing, setPrinting] = useState(false);
  const clientImg = useFileUrl(e?.data.clientSignature ?? null);
  const staffImg = useFileUrl(e?.data.staffSignature ?? null);

  if (!params.id) return <EmptyState title="No record picked" action={<Button onClick={() => app.navigate("records")}>Records</Button>} />;
  if (error) return <div className="p-6"><EmptyState title="Couldn't open this record" hint={error.message} action={<Button onClick={() => app.navigate("records")}>Back to Records</Button>} /></div>;
  if (loading && !e) return <LoadingState />;
  if (!e || !isDocId(e.data?.doc)) return <div className="p-6"><EmptyState title="This record wasn't found" /></div>;

  const s = e.data;
  const doc = DOC[s.doc];
  const lang = view ?? s.lang;
  const vars = varsFor(lang, { name: s.name, siteName: s.siteName, address: s.siteAddress, siteType: s.siteType });
  const ownUndo = e.createdById === user.id && Date.now() - new Date(e.createdAt).getTime() < 15 * 60_000;
  const canVoid = e.status === "active" && (VOIDERS.has(user.roleKey) || ownUndo);

  async function print() {
    setPrinting(true);
    try {
      const r = await actions.call<{ documents: (ExportDocument & { entryId: string })[] }>("printDocuments", { ids: [e!.id], lang });
      if (!r.documents.length) throw new Error("You can't print this one.");
      await app.print({ filename: `${doc.short} - ${s.name} - ${s.signedOn}`, title: s.docTitle, sheets: [], documents: r.documents });
    } catch (err) {
      app.toast(errorText(err, "Couldn't print it."), "error");
    } finally {
      setPrinting(false);
    }
  }

  const facts: [string, string][] = [
    [tr(UI.client, lang), s.name],
    [tr(UI.building, lang), s.siteName],
    [tr(UI.apartment, lang), s.unit || "—"],
    [tr(UI.date, lang), numDay(s.signedOn)],
  ];
  if (s.doc === "photo") facts.push([tr(UI.location, lang), s.siteAddress || "—"]);
  if (s.caresId) facts.push(["CARES ID", s.caresId]);
  if (s.bed) facts.push(["Bed", s.bed]);

  return (
    <div className="mx-auto flex w-full max-w-[900px] flex-col gap-5 px-4 py-5 md:px-8 md:py-7">
      {!params.back && (
        <button type="button" onClick={() => app.navigate("records")} className="flex min-h-[44px] items-center gap-1 self-start text-[14px] font-semibold text-accent dark:text-white">
          <ChevronLeft className="h-4 w-4" /> Records
        </button>
      )}

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-heading text-[23px] font-extrabold leading-tight text-ink md:text-[27px]">{tr(doc.title, lang)}</h1>
          {lang === "es" && <p className="mt-0.5 text-[13px] text-muted">{doc.title.en}</p>}
          <div className="mt-2 flex flex-wrap gap-1.5">
            {e.status === "voided" && <ToneBadge tone="red">Voided</ToneBadge>}
            <ToneBadge tone={s.lang === "es" ? "blue" : "neutral"}>Signed in {langName(s.lang)}</ToneBadge>
            {s.expiresOn && <ToneBadge tone={s.expiresOn < today ? "red" : "green"} dot>{s.expiresOn < today ? "Ended" : "Good until"} {numDay(s.expiresOn)}</ToneBadge>}
            {s.clientRefused && <ToneBadge tone="amber">Client refused to sign</ToneBadge>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" className="min-h-[44px]" disabled={printing} onClick={print}>
            <Printer className="h-4 w-4" /> {printing ? "Preparing…" : "Print"}
          </Button>
          {s.tenantId && (
            <Button variant="secondary" className="min-h-[44px]" onClick={() => roster.open(s.tenantId!)}>
              <UserRound className="h-4 w-4" /> Profile
            </Button>
          )}
          {s.tenantId && e.status === "active" && (
            <Button variant="secondary" className="min-h-[44px]" onClick={() => app.navigate("sign", { site: s.siteCode, tenant: s.tenantId!, doc: s.doc })}>
              <PenLine className="h-4 w-4" /> Sign again
            </Button>
          )}
        </div>
      </div>

      {e.status === "voided" && (
        <Banner tone="red" title={`Voided${e.voidedByName ? ` by ${e.voidedByName}` : ""}${e.voidedAt ? ` on ${numDay(e.voidedAt.slice(0, 10))}` : ""}`}>{e.voidReason ?? ""}</Banner>
      )}

      {s.lang === "es" && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[13.5px] text-muted">Show it in</span>
          <Segmented value={lang} options={LANGS.map((l) => ({ value: l.value, label: l.value === "es" ? "Español (as signed)" : "English" }))} onChange={setView} className="w-full sm:w-[320px]" />
        </div>
      )}

      <dl className="grid grid-cols-2 gap-3 rounded-card border border-hairline bg-subtle px-4 py-3 md:grid-cols-4">
        {facts.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-[12px] font-semibold text-muted">{k}</dt>
            <dd className="mt-0.5 break-words text-[15px] font-semibold text-ink">{v}</dd>
          </div>
        ))}
      </dl>

      <section className="rounded-card border border-hairline bg-surface px-4 py-5 shadow-card md:px-7 md:py-6">
        <DocBody mode="read" doc={doc} lang={lang} vars={vars} answers={s.answers ?? {}} />
      </section>

      <section className="grid gap-4 md:grid-cols-2">
        {s.clientRefused ? (
          <div className="rounded-card border border-dashed border-strongline px-4 py-4">
            <p className="text-[12px] font-semibold uppercase tracking-wide text-muted">Client</p>
            <p className="mt-2 text-[15px] font-bold text-ink">{s.name} refused to sign</p>
            <p className="text-[13px] text-muted">Staff signed as the witness.</p>
          </div>
        ) : (
          <SignedBy label={tr(doc.clientCaption, lang)} name={s.name} when={numDay(s.signedOn)} img={clientImg} />
        )}
        {s.staffSignature && <SignedBy label={s.staffTitle ? `Staff · ${s.staffTitle}` : "Staff"} name={s.staffName ?? e.createdByName} when={numDay(s.signedOn)} img={staffImg} />}
      </section>

      {(doc.staff?.fields?.length ?? 0) > 0 && (
        <section className="rounded-card border border-hairline bg-surface px-4 py-5 md:px-7">
          <h2 className="mb-3 font-heading text-[17px] font-extrabold text-ink">Staff's part</h2>
          <StaffQuestions mode="read" doc={doc} lang={lang} vars={vars} answers={s.answers ?? {}} />
        </section>
      )}

      <p className="text-[12.5px] text-muted">
        Recorded by {e.createdByName} · {new Date(e.createdAt).toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" })}
        {e.deviceKind ? ` · ${deviceText(e.deviceKind)}` : ""}
        {e.fillSeconds ? ` · ${fillTimeText(e.fillSeconds)} to fill in` : ""} · wording v{s.version}
      </p>

      {canVoid && (
        <div>
          <Button variant="outlineDanger" className="min-h-[44px]" onClick={() => setVoiding(true)}>Void this record</Button>
        </div>
      )}
      <VoidDialog
        entryId={e.id}
        open={voiding}
        onOpenChange={setVoiding}
        onDone={refresh}
        title="Void this signed form?"
        description="It stays in Records marked Voided, and no longer counts as on file. Use it for a form signed for the wrong client or by mistake."
      />
    </div>
  );
}

