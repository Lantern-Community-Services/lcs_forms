import PDFDocument from "pdfkit";
import type { Tenant, TenantProfile } from "@prisma/client";
import { ageOn } from "./clientProfile.js";
import { formatSsn, maskSsn } from "./clientFields.js";
import { ssnLast4 } from "./ssnCrypto.js";
import { LANTERN_LOGO_PNG } from "./lanternLogo.js";
import { GENDER_NOT_LISTED, NOT_STATED, SEX_NOT_LISTED, sensitiveValues, standardValues, type Contact, type IntakeValues, type Medication } from "./shelterIntake.js";

/**
 * A shelter resident's intake printed as the shelters' paper form, "<Shelter>
 * Intake and Brief Needs" (page 1) and "Brief Needs Assessment" (page 2): the
 * same boxes, in the same places (measured from the form, in points on US
 * Letter), filled in. Ticked boxes get an X; "please circle" answers are
 * circled. The newer Lantern logo replaces the old one.
 *
 * The sensitive answers (SSN, citizenship, housing and income, health) are
 * printed only for someone with clients.sensitive, the SSN in full (the route
 * audits it); anyone else gets those boxes blank and marked restricted.
 * Anything too long for its box is finished on an extra page.
 */

type PDF = PDFKit.PDFDocument;

export interface IntakePdfInput {
  tenant: Pick<Tenant, "firstName" | "lastName" | "preferredName" | "caresId" | "moveInDate" | "unit" | "bed">;
  siteName: string;
  profile: TenantProfile | null;
  /** clients.sensitive: print the sensitive answers and the whole SSN. */
  sensitive: boolean;
  /** The whole SSN, decrypted by the caller (services/ssnCrypto.ts openSsn), only when `sensitive`. */
  ssn?: string | null;
  printedBy: string;
  at: Date;
}

const L = 66; // the tables' left edge
const R = 546; // and right edge
const MID = 292.7;
const INK = "#000000";
const MUTED = "#6b6b6b";
const BLUE = "#3a95c7";
const LINE = 0.85;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2026-12-09" → "12/09/2026". */
function usDate(ymd: string | null | undefined): string {
  if (!ymd) return "";
  const [y, m, d] = ymd.split("-");
  return y && m && d ? `${m}/${d}/${y}` : ymd;
}

const ymdOf = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

/** "2024-03" → "March 2024"; anything else as it is ("Not sure"). */
function monthWords(v: unknown): string {
  if (typeof v !== "string") return "";
  const m = /^(\d{4})-(\d{2})$/.exec(v);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : v;
}

const str = (v: unknown) => (typeof v === "string" ? v : "");
const list = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);

export async function intakeDhsPdf(input: IntakePdfInput): Promise<Buffer> {
  const { tenant: t, profile: p, sensitive } = input;
  const std: IntakeValues = standardValues(p);
  const sens: IntakeValues = sensitive ? sensitiveValues(p) : {};
  // The whole number when it could be decrypted, else its last four (still on file), else the "No SSN given" answer.
  const last4 = ssnLast4(p);
  const ssn = sensitive ? (input.ssn ? formatSsn(input.ssn) : last4 ? maskSsn(last4)! : str(sens.ssn)) : null;
  const name = [t.firstName, t.lastName].filter(Boolean).join(" ");

  const doc = new PDFDocument({
    size: "LETTER",
    margin: 0,
    info: { Title: `${input.siteName} Intake and Brief Needs: ${name}`, Author: "Lantern Community Services", Creator: "Lantern Forms" },
  });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on("end", () => resolve(Buffer.concat(chunks))));
  doc.lineWidth(LINE).strokeColor(INK).fillColor(INK);

  /** Text too long for its box, finished on the extra page. */
  const overflow: { label: string; text: string }[] = [];

  // ── Page 1: Intake and Brief Needs ────────────────────────────────────
  logo(doc, 74, 12, 62);
  title(doc, `${input.siteName} Intake and Brief Needs`, 172, 34, 374);

  // The identity table: six rows of label + answer, two to a row.
  const rows = [89.7, 117.6, 144.6, 172.4, 199.5, 227.2, 254.2];
  grid(doc, rows, [L, MID, R]);
  const pronoun = str(std.pronouns) === "Other" ? str(std.pronounsOther) || "Other" : str(std.pronouns);
  const cells: [string, string, string, string][] = [
    ["Date of Admission:", usDate(ymdOf(t.moveInDate)), "Shelter name:", input.siteName],
    ["First Name:", t.firstName, "Last name:", t.lastName],
    ["AKA:", t.preferredName ?? "", "CARES #", t.caresId ?? ""],
    ["DOB:", usDate(str(std.dateOfBirth)), "Age:", ageOn(str(std.dateOfBirth) || undefined)?.toString() ?? ""],
    ["SSN:", ssn ?? "", "Cell phone:", str(std.cellPhone)],
    ["By what name do you like to be called", t.preferredName ?? "", "Preferred pronoun:", pronoun],
  ];
  cells.forEach(([la, va, lb, vb], i) => {
    labeled(doc, la, va, L, rows[i], MID - L, rows[i + 1] - rows[i]);
    labeled(doc, lb, vb, MID, rows[i], R - MID, rows[i + 1] - rows[i]);
  });
  if (!sensitive) restricted(doc, L + 36, rows[4] + 8, "Restricted");

  // Birth sex and current gender identity: the intake's own choices, in four
  // columns, the "not listed" one with a line for their words. (The paper form's
  // Male / Trans Male / Gender Nonconforming / Other came before these questions.)
  const C1 = 92;
  const C2 = 347;
  const COLS = [92, 207, 322, 437];
  const birthSex = str(std.birthSex);
  bold(doc, "Birth Sex:", 72, 270);
  ["Female", "Male", "Intersex"].forEach((o, i) => check(doc, COLS[i], 285, o, birthSex === o));
  const sexWords = birthSex === SEX_NOT_LISTED ? str(std.birthSexOther) : "";
  if (!notListed(doc, 301, SEX_NOT_LISTED, birthSex === SEX_NOT_LISTED, sexWords)) overflow.push({ label: "Birth sex, in their words", text: sexWords });
  check(doc, COLS[3], 301, NOT_STATED, birthSex === NOT_STATED);

  const genders = list(std.genderIdentity);
  bold(doc, "Current Gender Identity:  (may select more than one)", 72, 316);
  ["Woman", "Man", "Non-binary", "Genderqueer"].forEach((o, i) => check(doc, COLS[i], 331, o, genders.includes(o)));
  const genderWords = genders.includes(GENDER_NOT_LISTED) ? str(std.genderIdentityOther) : "";
  if (!notListed(doc, 347, GENDER_NOT_LISTED, genders.includes(GENDER_NOT_LISTED), genderWords)) overflow.push({ label: "Gender identity, in their words", text: genderWords });
  check(doc, COLS[3], 347, NOT_STATED, genders.includes(NOT_STATED));

  // Everything under them sits where the paper form has it, moved down to make room.
  doc.save().translate(0, 47);

  const race = list(std.race);
  bold(doc, "Race:  (may select more than one)", 72, 316);
  if (race.includes("Client declined")) answer(doc, "Client declined", 236, 316, 150);
  check(doc, C1, 331, "American Indian or Alaska Native", race.includes("American Indian or Alaska Native"));
  check(doc, C1, 347, "Asian", race.includes("Asian"));
  check(doc, C1, 363, "Black or African American", race.includes("Black or African American"));
  check(doc, C2, 331, "Native Hawaiian or Other Pacific", race.includes("Native Hawaiian or Other Pacific Islander"));
  plain(doc, "Islander", C2 + 14, 344);
  check(doc, C2, 363, "White", race.includes("White"));

  const ethnicity = str(std.ethnicity);
  bold(doc, "Ethnicity: (select one)", 72, 379);
  if (ethnicity === "Client declined") answer(doc, "Client declined", 190, 379, 150);
  check(doc, C1, 393, "Hispanic/Latino", ethnicity === "Hispanic/Latino");
  check(doc, C2, 393, "Not Hispanic/ Not Latino", ethnicity === "Not Hispanic/Not Latino");

  // Languages.
  const lang = [418.0, 445.2];
  grid(doc, lang, [L, MID, R]);
  labeled(doc, "Primary Language:", str(std.primaryLanguage), L, lang[0], MID - L, 27.2);
  labeled(doc, "Second Language:", str(std.secondLanguage), MID, lang[0], R - MID, 27.2);

  const english = str(std.englishProficiency);
  bold(doc, "English Proficiency:", 72, 449);
  check(doc, C1, 462, "Good", english === "Good");
  check(doc, 262, 462, "Poor", english === "Poor");
  check(doc, C1, 481, "Fair", english === "Fair");

  // Citizenship (sensitive) and veteran status: "please circle".
  const cit = [498.4, 525.5];
  grid(doc, cit, [L, 211.5, MID, 432.5, R]);
  bold(doc, "Are you a U.S. Citizen?", 72, 501, 9);
  bold(doc, "(please circle)", 72, 512, 9);
  yesNoCircled(doc, 219, 253, 501, sensitive ? str(sens.usCitizen) : "");
  bold(doc, "If no, do you have a Green", 298, 501, 9);
  bold(doc, "Card?  (please circle)", 298, 512, 9);
  yesNoCircled(doc, 438, 463, 501, sensitive ? str(sens.greenCard) : "");
  if (!sensitive) restricted(doc, 217, 513, "Restricted");

  const vet = [539.8, 553.2];
  grid(doc, vet, [L, MID, R]);
  bold(doc, "Are you a veteran?  (please circle)", 72, 542.5, 9);
  yesNoCircled(doc, 236, 266, 542.5, str(std.veteran));
  bold(doc, "If yes, were you honorably discharged?", 298, 542.5, 9);
  yesNoCircled(doc, 486, 522, 542.5, str(std.honorableDischarge));

  const marital = str(std.maritalStatus);
  bold(doc, "Marital status:", 72, 569);
  check(doc, C1, 584, "Never married", marital === "Never married");
  check(doc, C1, 600, "Now married", marital === "Now married");
  check(doc, 262, 584, "Widowed", marital === "Widowed");
  check(doc, 262, 600, "Divorced", marital === "Divorced");
  check(doc, 430, 584, "Separated", marital === "Separated");
  check(doc, 430, 600, "Common law/", marital === "Common law / domestic partnership");
  plain(doc, "domestic partnership", 444, 613);

  // Emergency contact.
  const em = [629.9, 647.9, 688.5];
  const emCols = [L, 197.9, 369.4, 450.6, R];
  grid(doc, em, emCols);
  ["Emergency Contact Name", "Address", "Phone #", "Relationship"].forEach((h, i) => bold(doc, h, emCols[i] + 6, 634, 9.5));
  const ec = std.emergencyContact;
  if (typeof ec === "string") {
    boxText(doc, ec, emCols[0] + 6, em[1] + 4, emCols[1] - emCols[0] - 10, em[2] - em[1] - 6);
  } else if (ec && typeof ec === "object" && !Array.isArray(ec)) {
    const c = ec as Contact;
    [c.name, c.address ?? "", c.phone, c.relationship].forEach((v, i) => {
      if (!boxText(doc, v, emCols[i] + 6, em[1] + 4, emCols[i + 1] - emCols[i] - 10, em[2] - em[1] - 6)) {
        overflow.push({ label: `Emergency contact: ${["name", "address", "phone", "relationship"][i]}`, text: v });
      }
    });
  }
  doc.restore();

  plain(doc, "10/23/2025", 72, 770);
  printedLine(doc, input);

  // ── Page 2: Brief Needs Assessment ────────────────────────────────────
  doc.addPage({ size: "LETTER", margin: 0 });
  doc.lineWidth(LINE).strokeColor(INK).fillColor(INK);
  logo(doc, 108, 24, 62);
  title(doc, "Brief Needs Assessment", 230, 72, 290);
  if (!sensitive) {
    doc.font("Helvetica-Oblique").fontSize(8).fillColor(MUTED);
    doc.text("Restricted: housing, income and health print only for people allowed to see sensitive client information.", 72, 102, { width: 474, lineBreak: false });
    doc.fillColor(INK);
  }

  bold(doc, "Housing Section:", 72, 120);
  bold(doc, "When did  you  become homeless?", 108, 147);
  rule(doc, 276, 455, 157);
  fill(doc, monthWords(sens.homelessSince), 280, 147, 172);
  bold(doc, "Reason for homelessness", 108, 174);
  rule(doc, 232, 455, 184);
  const reason = str(sens.homelessReason);
  // One line sits on the line like the other answers; a longer one wraps above it, smaller.
  if (reason && doc.font("Helvetica").fontSize(10).widthOfString(reason) <= 218) fill(doc, reason, 236, 174, 218);
  else if (reason && !boxText(doc, reason, 235, 166, 300, 20, { size: 9.5, min: 6.5 })) overflow.push({ label: "Reason for homelessness", text: reason });

  const income = list(sens.income);
  bold(doc, "Do you have Income?", 72, 203);
  check(doc, 186, 203, "SSI/SSD/Soc Sec", income.includes("SSI / SSD / Social Security"), 9);
  check(doc, 288, 203, "Employment", income.includes("Employment"), 9);
  check(doc, 376, 203, "Public Assistance", income.includes("Public Assistance"), 9);
  check(doc, 186, 218, "Other", income.includes("Other"), 9);
  rule(doc, 230, 330, 227);
  if (income.includes("Other")) fill(doc, str(sens.incomeOther), 233, 218, 95, 8.5);
  check(doc, 376, 218, "No income", income.includes("No income"), 9);

  const yn: [string, unknown, number][] = [
    ["Do you currently receive SNAP (Food Stamps)?", sens.snap, 246],
    ["Do you currently have a Primary Care Provider?", sens.primaryCare, 263],
    ["Do you currently have a Mental Health Provider?", sens.mentalHealthProvider, 281],
    ["Are you currently prescribed Medication?", sens.prescribedMedication, 299],
  ];
  for (const [q, v, y] of yn) {
    bold(doc, q, 72, y);
    check(doc, 329, y, "Yes", v === "Yes", 9);
    check(doc, 433, y, "No", v === "No", 9);
  }

  // Current medications: four rows on the form; more go on the extra page.
  const med = [328.7, 342.2, 356.4, 378.2, 400.7, 422.4, 445.1];
  const medCols = [L, 369.4, 450.6, R];
  doc.moveTo(L, med[0]).lineTo(R, med[0]).stroke();
  doc.moveTo(L, med[0]).lineTo(L, med[med.length - 1]).stroke();
  doc.moveTo(R, med[0]).lineTo(R, med[med.length - 1]).stroke();
  for (let i = 1; i < med.length; i++) doc.moveTo(L, med[i]).lineTo(R, med[i]).stroke();
  for (const x of medCols.slice(1, -1)) doc.moveTo(x, med[1]).lineTo(x, med[med.length - 1]).stroke();
  doc.font("Helvetica-Bold").fontSize(9.5).text("Current Medications", L, med[0] + 3, { width: R - L, align: "center", lineBreak: false });
  bold(doc, "Name", 72, med[1] + 3, 9.5);
  bold(doc, "Dose", medCols[1] + 6, med[1] + 3, 9.5);
  bold(doc, "Frequency", medCols[2] + 6, med[1] + 3, 9.5);
  const meds = Array.isArray(sens.medications) ? (sens.medications as Medication[]) : [];
  const shown = meds.length > 4 ? meds.slice(0, 3) : meds;
  shown.forEach((m, i) => {
    const y = med[i + 2] + 6;
    fill(doc, m.name, 72, y, medCols[1] - 78);
    fill(doc, m.dose ?? "", medCols[1] + 6, y, medCols[2] - medCols[1] - 10);
    fill(doc, m.frequency ?? "", medCols[2] + 6, y, R - medCols[2] - 10);
  });
  if (meds.length > 4) {
    doc.font("Helvetica-Oblique").fontSize(9).fillColor(MUTED).text(`and ${meds.length - 3} more: see the last page`, 72, med[5] + 6, { lineBreak: false });
    doc.fillColor(INK);
  }

  plain(doc, "Do you have enough medication for the next seven days?", 72, 463);
  check(doc, 374, 463, "Yes", sens.sevenDaySupply === "Yes", 9);
  check(doc, 458, 463, "No", sens.sevenDaySupply === "No", 9);

  // Known illnesses.
  const ill = [494.0, 508.2, 542.8, 581.0];
  const illCols = [L, 161.2, R];
  grid(doc, ill, illCols);
  bold(doc, "Known Illnesses, describe", illCols[1] + 6, ill[0] + 2.5, 9.5);
  const illness: [string, unknown, number][] = [
    ["Physical", sens.physicalIllness, 1],
    ["Mental Health", sens.mentalIllness, 2],
  ];
  for (const [label, v, i] of illness) {
    bold(doc, label, 72, ill[i] + 3);
    check(doc, 92, ill[i] + 17, "denies", v === "Denies", 9.5);
    const text = v === "Denies" ? "" : str(v);
    if (text && !boxText(doc, text, illCols[1] + 6, ill[i] + 4, R - illCols[1] - 12, ill[i + 1] - ill[i] - 7)) {
      overflow.push({ label: `Known ${label.toLowerCase()} illnesses`, text });
    }
  }

  // Functional assessment (a standard answer: everyone at the site sees it).
  const fn = [593.9, 609.6, 623.9, 650.9];
  grid(doc, fn, [L, R]);
  doc.font("Helvetica-Bold").fontSize(9.5).text("Functional Assessment", L, fn[0] + 3.5, { width: R - L, align: "center", lineBreak: false });
  bold(doc, "Does the person need assistance walking, eating, or conducting other activities?", 72, fn[1] + 2.5, 9.5);
  const needs = str(std.functionalNeeds);
  if (needs && !boxText(doc, needs, 72, fn[2] + 4, R - 78, fn[3] - fn[2] - 7)) overflow.push({ label: "Functional assessment", text: needs });

  bold(doc, "Person completing form:", 72, 682);
  rule(doc, 189, 387, 692);
  rule(doc, 434, 540, 692);
  plain(doc, "(sign)", 280, 696, 9);
  plain(doc, "(date)", 496, 696, 9);

  footer(doc, 2);

  // ── The extra page: what didn't fit ───────────────────────────────────
  if (overflow.length || meds.length > 4) {
    doc.addPage({ size: "LETTER", margin: 0 });
    doc.fillColor(INK);
    doc.font("Helvetica-Bold").fontSize(13).text(`Intake continued: ${name}${t.caresId ? `, CARES # ${t.caresId}` : ""}`, 72, 60, { width: 470 });
    doc.moveDown(0.6);
    if (meds.length > 4) {
      doc.font("Helvetica-Bold").fontSize(10).text("Current medications", 72, doc.y, { width: 470 });
      doc.font("Helvetica").fontSize(10);
      for (const m of meds) doc.text(`${m.name}${m.dose ? `, ${m.dose}` : ""}${m.frequency ? `, ${m.frequency}` : ""}`, 84, doc.y, { width: 458 });
      doc.moveDown(0.6);
    }
    for (const o of overflow) {
      doc.font("Helvetica-Bold").fontSize(10).text(o.label, 72, doc.y, { width: 470 });
      doc.font("Helvetica").fontSize(10).text(o.text, 72, doc.y, { width: 470 });
      doc.moveDown(0.6);
    }
    footer(doc, 3);
  }

  doc.end();
  return done;
}

// ── Drawing ─────────────────────────────────────────────────────────────

function logo(doc: PDF, x: number, y: number, height: number) {
  doc.image(LANTERN_LOGO_PNG, x, y, { height });
}

function title(doc: PDF, text: string, x: number, y: number, width: number) {
  let size = 16;
  doc.font("Helvetica");
  while (size > 11 && doc.fontSize(size).widthOfString(text) > width) size -= 0.5;
  doc.fillColor(INK).fontSize(size).text(text, x, y, { width, align: "center", lineBreak: false });
}

/** Horizontal lines at each of `ys` and vertical ones at each of `xs`, from the first y to the last. */
function grid(doc: PDF, ys: number[], xs: number[]) {
  const top = ys[0];
  const bottom = ys[ys.length - 1];
  for (const y of ys) doc.moveTo(xs[0], y).lineTo(xs[xs.length - 1], y).stroke();
  for (const x of xs) doc.moveTo(x, top).lineTo(x, bottom).stroke();
}

function rule(doc: PDF, x0: number, x1: number, y: number) {
  doc.save().lineWidth(0.6).moveTo(x0, y).lineTo(x1, y).stroke().restore();
}

function bold(doc: PDF, text: string, x: number, y: number, size = 9.5) {
  doc.fillColor(INK).font("Helvetica-Bold").fontSize(size).text(text, x, y, { lineBreak: false });
}

function plain(doc: PDF, text: string, x: number, y: number, size = 9.5) {
  doc.fillColor(INK).font("Helvetica").fontSize(size).text(text, x, y, { lineBreak: false });
}

/** An answer, in the form's ink: shrunk to fit `width`, then cut short. */
function fill(doc: PDF, text: string, x: number, y: number, width: number, size = 10) {
  if (!text) return;
  doc.font("Helvetica");
  let s = size;
  while (s > 7 && doc.fontSize(s).widthOfString(text) > width) s -= 0.5;
  let out = text;
  if (doc.fontSize(s).widthOfString(out) > width) {
    while (out.length > 1 && doc.widthOfString(`${out}…`) > width) out = out.slice(0, -1);
    out = `${out}…`;
  }
  doc.fillColor(INK).text(out, x, y + (size - s) / 2, { lineBreak: false });
}

/** Same as fill, set off from a printed label. */
function answer(doc: PDF, text: string, x: number, y: number, width: number) {
  fill(doc, text, x, y, width, 9.5);
}

/**
 * Wrapped text inside a box, shrunk until it fits (down to `min`). False when
 * it doesn't fit even then: the box gets what fits and the caller sends the rest
 * to the extra page.
 */
function boxText(doc: PDF, text: string, x: number, y: number, width: number, height: number, o: { size?: number; min?: number } = {}): boolean {
  if (!text) return true;
  doc.font("Helvetica");
  let s = o.size ?? 9;
  const min = o.min ?? 6.5;
  while (s > min && doc.fontSize(s).heightOfString(text, { width }) > height) s -= 0.5;
  doc.fontSize(s);
  const fits = doc.heightOfString(text, { width }) <= height;
  doc.fillColor(INK).text(text, x, y, { width, height, ellipsis: fits ? undefined : "… (continued on the last page)" });
  return fits;
}

/** A table cell: its label in bold, then the answer after it (or under it, when the label is long). */
function labeled(doc: PDF, label: string, value: string, x: number, top: number, width: number, height: number) {
  bold(doc, label, x + 6, top + 5.5);
  if (!value) return;
  const lw = doc.font("Helvetica-Bold").fontSize(9.5).widthOfString(label);
  const room = width - lw - 20;
  if (room >= 70) fill(doc, value, x + 6 + lw + 8, top + 5, room);
  else fill(doc, value, x + 6, top + height - 12.5, width - 12, 9.5);
}

/**
 * A "not listed here" tick box, with a line after it holding their words.
 * False when the words don't fit even shrunk: the line gets what fits and the
 * caller sends them to the extra page.
 */
function notListed(doc: PDF, y: number, label: string, on: boolean, words: string): boolean {
  const x = 92;
  check(doc, x, y, `${label}:`, on);
  const start = x + 15 + doc.font("Helvetica").fontSize(9.5).widthOfString(`${label}:`) + 4;
  const end = 425;
  rule(doc, start, end, y + 9);
  if (!on || !words) return true;
  const room = end - start - 5;
  fill(doc, words, start + 3, y - 1, room);
  return doc.font("Helvetica").fontSize(7).widthOfString(words) <= room;
}

/** A tick box with its label; ticked boxes get an X. */
function check(doc: PDF, x: number, y: number, label: string, on: boolean, size = 9.5) {
  const b = 7.5;
  const by = y + 1;
  doc.save().lineWidth(0.7).rect(x, by, b, b).stroke();
  if (on) {
    doc.lineWidth(1.3).moveTo(x + 1.2, by + 1.2).lineTo(x + b - 1.2, by + b - 1.2).stroke();
    doc.moveTo(x + b - 1.2, by + 1.2).lineTo(x + 1.2, by + b - 1.2).stroke();
  }
  doc.restore();
  doc.fillColor(INK).font("Helvetica").fontSize(size).text(label, x + 15, y, { lineBreak: false });
}

/** "Yes   No" printed, the answer circled. */
function yesNoCircled(doc: PDF, xYes: number, xNo: number, y: number, value: string) {
  bold(doc, "Yes", xYes, y, 9.5);
  bold(doc, "No", xNo, y, 9.5);
  const at = value === "Yes" ? xYes : value === "No" ? xNo : null;
  if (at === null) return;
  const w = doc.font("Helvetica-Bold").fontSize(9.5).widthOfString(value);
  doc.save().lineWidth(1).ellipse(at + w / 2, y + 4.2, w / 2 + 5, 7).stroke().restore();
}

/** A grey note where an answer the person may not see would go. */
function restricted(doc: PDF, x: number, y: number, text: string) {
  doc.font("Helvetica-Oblique").fontSize(8.5).fillColor(MUTED).text(text, x, y, { lineBreak: false });
  doc.fillColor(INK);
}

/** Page 2's footer: a blue rule, the agency's name and the page number on blue. */
function footer(doc: PDF, page: number) {
  doc.save();
  doc.lineWidth(0.8).strokeColor(BLUE).moveTo(66.7, 750.9).lineTo(546.4, 750.9).stroke();
  doc.rect(402.8, 750.6, 143.7, 18).fill(BLUE);
  doc.fillColor("#ffffff").font("Helvetica").fontSize(10).text(String(page), 402.8, 754.5, { width: 138, align: "right", lineBreak: false });
  doc.fillColor(INK).font("Helvetica").fontSize(10).text("Lantern Community Services", 72, 755, { lineBreak: false });
  doc.restore();
}

function printedLine(doc: PDF, input: IntakePdfInput) {
  const when = input.at.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
  doc.font("Helvetica").fontSize(7).fillColor(MUTED);
  doc.text(`Printed from Lantern Forms on ${when} by ${input.printedBy}`, 300, 773, { width: 246, align: "right", lineBreak: false });
  doc.fillColor(INK);
}
