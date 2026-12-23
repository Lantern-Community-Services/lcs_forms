import type { FileRef } from "@lcs/sdk";
import type { Answers, DocId } from "./docs";
import type { Lang } from "./i18n";

/** What the Sign page sends for one document. */
export interface Draft {
  doc: DocId;
  lang: Lang;
  /** Only for someone typed in (not on the roster). */
  name?: string;
  unit?: string;
  answers: Answers;
  clientSignature: FileRef | null;
  clientRefused?: boolean;
  staffSignature: FileRef | null;
  staffTitle?: string;
}

/** One signed document, as saved (the server fills in everything but the answers and signatures). */
export interface Signed {
  doc: DocId;
  /** In English, for lists and exports. */
  docTitle: string;
  /** The wording's version (lib/docs.ts). */
  version: string;
  lang: Lang;
  name: string;
  tenantId: string | null;
  unit: string | null;
  siteCode: string;
  siteName: string;
  siteAddress: string | null;
  siteType: string;
  caresId: string | null;
  bed: string | null;
  answers: Answers;
  clientSignature: FileRef | null;
  /** The client wouldn't sign (only where the document allows it); staff signed as witness. */
  clientRefused: boolean;
  staffSignature: FileRef | null;
  staffName: string | null;
  staffTitle: string | null;
  /** "YYYY-MM-DD", New York. */
  signedOn: string;
  /** Last day it's good (an information release); null = no end. */
  expiresOn: string | null;
  /** One line about it for lists: who an information release is with, a refusal's reasons. */
  summary: string;
}

/** What's on file for one document for one client. */
export interface OnFile {
  entryId: string;
  signedOn: string;
  expiresOn: string | null;
  /** How many are current (information releases: one per person or agency). */
  count: number;
}

export interface StatusRow {
  tenantId: string;
  name: string;
  unit: string | null;
  docs: Partial<Record<DocId, OnFile>>;
  /** Ran out (an information release) and none current: the day the last one ended. */
  lapsed: Partial<Record<DocId, string>>;
  refusals: number;
  lastRefusal: string | null;
}

export interface Status {
  day: string;
  siteName: string;
  siteType: string;
  address: string | null;
  rows: StatusRow[];
}
