import type { ReactNode } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button, Checkbox, DatePicker, Input, Textarea, TimePicker, ToneBadge, cn } from "@lcs/ui";
import { AnyOf, OneOf, YesNo } from "@lcs/components/Choices";
import { Err } from "@lcs/components/FormBits";
import { addDays } from "@lcs/components/DateText";
import { PART_LABEL, isField, visible, type Answers, type Block, type DocDef, type Field, type Person } from "./docs";
import { UI, fill, tr, type Lang } from "./i18n";
import { answerText, labelOf } from "./text";
import type { Errors } from "./validate";

/**
 * A document on screen: its wording in the client's language, with its questions to fill
 * in (fill) or the saved answers (read). Staff-only questions show in English with a
 * "Staff" tag; the printed copy has them in the client's language.
 */

type Common = { doc: DocDef; lang: Lang; vars: Record<string, string>; answers: Answers };
type Props = Common & ({ mode: "fill"; set: (id: string, v: unknown) => void; errors: Errors; today: string } | { mode: "read" });

export function DocBody(props: Props) {
  const { doc, lang, vars, answers } = props;
  const out: ReactNode[] = [];
  let group: Field[] = [];
  const flush = (key: string) => {
    if (!group.length) return;
    out.push(
      <div key={`g-${key}`} className="grid gap-x-4 gap-y-4 md:grid-cols-2">
        {group.map((f) => <div key={f.id} className={cn(f.half ? "md:col-span-1" : "md:col-span-2")}><Question {...props} f={f} /></div>)}
      </div>,
    );
    group = [];
  };
  doc.content.forEach((item, i) => {
    if (isField(item)) {
      if (visible(item, answers)) group.push(item);
      return;
    }
    flush(String(i));
    out.push(<Text key={i} b={item} lang={lang} vars={vars} />);
  });
  flush("end");
  return <div className="flex flex-col gap-4 text-[15.5px] leading-relaxed text-ink md:text-[16px]">{out}</div>;
}

/** The staff's own questions (above their signature). */
export function StaffQuestions(props: Props) {
  const fields = (props.doc.staff?.fields ?? []).filter((f) => visible(f, props.answers));
  if (!fields.length) return null;
  return (
    <div className="grid gap-x-4 gap-y-4 md:grid-cols-2">
      {fields.map((f) => <div key={f.id} className={cn(f.half ? "md:col-span-1" : "md:col-span-2")}><Question {...props} f={f} staffPart /></div>)}
    </div>
  );
}

function Text({ b, lang, vars }: { b: Block; lang: Lang; vars: Record<string, string> }) {
  const t = (x: Parameters<typeof tr>[0]) => fill(tr(x, lang), vars);
  if (b.t === "p") return <p className={cn(b.strong && "font-bold")}>{t(b.text)}</p>;
  if (b.t === "h") return <h3 className="mt-1 font-heading text-[18px] font-extrabold text-ink">{t(b.text)}</h3>;
  if (b.t === "list") {
    const items = b.items.map((x, i) => <li key={i} className="pl-1">{t(x)}</li>);
    return b.ordered ? <ol className="ml-6 list-decimal space-y-2">{items}</ol> : <ul className="ml-6 list-disc space-y-1.5">{items}</ul>;
  }
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {b.cols.map((c, i) => (
        <div key={i} className="rounded-card border border-hairline bg-subtle px-4 py-3">
          <p className="mb-2 font-bold">{t(c.title)}</p>
          <ol className="ml-5 list-decimal space-y-1.5 text-[15px]">{c.items.map((x, j) => <li key={j}>{t(x)}</li>)}</ol>
        </div>
      ))}
    </div>
  );
}

function Question(props: Props & { f: Field; staffPart?: boolean }) {
  const { f, lang, answers, mode, staffPart } = props;
  const staff = !!(f.staffOnly || staffPart);
  const shown: Lang = staff ? "en" : lang;
  const label = labelOf(f, lang, true, staffPart);
  const hint = f.hint ? tr(f.hint, shown) : "";
  const optional = !f.required && f.kind !== "people" && f.kind !== "checks" && mode === "fill";
  return (
    <div>
      <p className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[14.5px] font-bold text-ink">
        <span>{label}</span>
        {optional && <span className="text-[12.5px] font-semibold text-muted">({tr(UI.optional, shown)})</span>}
        {staff && <ToneBadge tone="violet">Staff</ToneBadge>}
      </p>
      {hint && mode === "fill" && <p className="-mt-1 mb-1.5 text-[13px] text-muted">{hint}</p>}
      {mode === "read" ? <ReadAnswer f={f} answers={answers} lang={lang} /> : <Control {...props} shown={shown} />}
      {props.mode === "fill" && <Err text={props.errors[f.id]} />}
    </div>
  );
}

function ReadAnswer({ f, answers, lang }: { f: Field; answers: Answers; lang: Lang }) {
  if (f.kind === "people") {
    const rows = Array.isArray(answers[f.id]) ? (answers[f.id] as Person[]) : [];
    if (!rows.length) return <p className="text-[15px] text-muted">—</p>;
    return (
      <ul className="flex flex-col gap-2">
        {rows.map((r, i) => (
          <li key={i} className="rounded-card border border-hairline bg-surface px-3.5 py-2.5">
            <p className="font-semibold">{String(r.name ?? "")}{r.over18 ? <span className="ml-2 text-[13px] font-normal text-muted">{tr(PART_LABEL.over18, lang)}</span> : null}</p>
            <p className="text-[14px] text-muted">{f.parts.filter((p) => p !== "name" && p !== "over18" && r[p]).map((p) => String(r[p])).join(" · ")}</p>
          </li>
        ))}
      </ul>
    );
  }
  const text = answerText(f, answers, lang);
  return <p className={cn("whitespace-pre-wrap text-[15px]", text ? "font-semibold text-ink" : "text-muted")}>{text || "—"}</p>;
}

function Control(props: Props & { f: Field; shown: Lang }) {
  if (props.mode !== "fill") return null;
  const { f, answers, set, shown, errors, today } = props;
  const v = answers[f.id];
  const bad = !!errors[f.id];
  switch (f.kind) {
    case "text":
      return <Input value={typeof v === "string" ? v : ""} onChange={(e) => set(f.id, e.target.value)} maxLength={300} className={cn("min-h-[48px] text-[16px]", bad && "border-status-redDot")} />;
    case "phone":
      return <Input type="tel" inputMode="tel" value={typeof v === "string" ? v : ""} onChange={(e) => set(f.id, e.target.value)} maxLength={40} className={cn("min-h-[48px] text-[16px]", bad && "border-status-redDot")} />;
    case "textarea":
      return <Textarea value={typeof v === "string" ? v : ""} onChange={(e) => set(f.id, e.target.value)} rows={4} maxLength={4000} className={cn("text-[16px]", bad && "border-status-redDot")} />;
    case "date":
      return (
        <DatePicker
          value={typeof v === "string" ? v : ""}
          onChange={(d) => set(f.id, d)}
          max={f.max === "today" ? today : f.maxDays != null ? addDays(today, f.maxDays) : undefined}
          min={f.minDays != null ? addDays(today, f.minDays) : undefined}
          clearable={!f.required}
          invalid={bad}
        />
      );
    case "time":
      return <TimePicker value={typeof v === "string" ? v : null} onChange={(t) => set(f.id, t)} now invalid={bad} />;
    case "yesno":
      return <YesNo value={v === "yes" || v === "no" ? v : null} onChange={(x) => set(f.id, x)} options={[{ value: "yes", label: tr(UI.yes, shown) }, { value: "no", label: tr(UI.no, shown) }]} />;
    case "radio": {
      const labels = f.options.map((o) => tr(o.label, shown));
      const cur = f.options.find((o) => o.value === v);
      return <OneOf options={labels} value={cur ? tr(cur.label, shown) : ""} onChange={(x) => set(f.id, f.options[labels.indexOf(x)]?.value ?? "")} invalid={bad} />;
    }
    case "checks": {
      const labels = f.options.map((o) => tr(o.label, shown));
      const picked = Array.isArray(v) ? (v as string[]) : [];
      return <AnyOf options={labels} value={f.options.filter((o) => picked.includes(o.value)).map((o) => tr(o.label, shown))} onChange={(xs) => set(f.id, f.options.filter((o) => xs.includes(tr(o.label, shown))).map((o) => o.value))} />;
    }
    case "people":
      return <People f={f} rows={Array.isArray(v) ? (v as Person[]) : []} onChange={(rows) => set(f.id, rows)} lang={shown} errors={errors} />;
  }
}

function People({ f, rows, onChange, lang, errors }: { f: Extract<Field, { kind: "people" }>; rows: Person[]; onChange: (rows: Person[]) => void; lang: Lang; errors: Errors }) {
  const put = (i: number, patch: Person) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="flex flex-col gap-2.5">
      {rows.map((r, i) => (
        <div key={i} className="rounded-card border border-hairline bg-surface p-3.5 shadow-card">
          <div className="grid gap-3 sm:grid-cols-2">
            {f.parts.map((p) =>
              p === "over18" ? (
                <label key={p} className="flex min-h-[48px] items-center gap-2.5 self-end text-[15px] font-semibold text-ink">
                  <Checkbox checked={r.over18 === true} onCheckedChange={(x) => put(i, { over18: x })} />
                  {tr(PART_LABEL.over18, lang)}
                </label>
              ) : (
                <label key={p} className={cn("block", p === "address" && "sm:col-span-2")}>
                  <span className="mb-1 block text-[13px] font-semibold text-muted">{tr(PART_LABEL[p], lang)}</span>
                  <Input
                    value={typeof r[p] === "string" ? String(r[p]) : ""}
                    onChange={(e) => put(i, { [p]: e.target.value })}
                    type={p === "phone" ? "tel" : p === "email" ? "email" : "text"}
                    inputMode={p === "phone" ? "tel" : p === "email" ? "email" : undefined}
                    maxLength={300}
                    className="min-h-[48px] text-[16px]"
                  />
                </label>
              ),
            )}
          </div>
          <div className="mt-2 flex items-center justify-between gap-3">
            <Err text={errors[`${f.id}.${i}`]} />
            <Button variant="ghost" size="sm" className="ml-auto min-h-[44px] text-status-redText" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
              <Trash2 className="h-4 w-4" /> {tr(UI.remove, lang)}
            </Button>
          </div>
        </div>
      ))}
      {rows.length < f.max && (
        <Button variant="secondary" className="min-h-[48px] self-start" onClick={() => onChange([...rows, {}])}>
          <Plus className="h-4 w-4" /> {tr(f.add, lang)}
        </Button>
      )}
    </div>
  );
}
