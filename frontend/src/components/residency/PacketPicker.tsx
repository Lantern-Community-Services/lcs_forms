import { useRef } from "react";
import { FileText, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MAX_PACKET_BYTES, type ApplicantsMeta, type PacketKey } from "@/lib/applicants";
import { cn } from "@/lib/utils";
import { t } from "@/lib/i18n";

export const fileSize = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/** Why a file can't be a packet, before sending it (photos are shrunk on the way, so only their type matters). */
export function packetProblem(file: File): string | null {
  if (!file.size) return t("That file is empty.");
  if (!file.type.startsWith("image/") && file.size > MAX_PACKET_BYTES)
    return t("That file is {size}. A packet can be at most {max} MB.", { size: fileSize(file.size), max: MAX_PACKET_BYTES / 1024 / 1024 });
  return null;
}

/**
 * Choose the one file for a packet (an application's intake or lease packet),
 * to send with the rest of what's being saved. Says what has to be in it.
 */
export function PacketPicker({ packet, meta, file, onChange, error, disabled }: {
  packet: PacketKey;
  meta?: ApplicantsMeta;
  file: File | null;
  onChange: (f: File | null) => void;
  error?: string | null;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const p = meta?.packets.find((x) => x.key === packet);
  const errorId = `packet-${packet}-error`;
  return (
    <div data-intake-key={`packet-${packet}`} className="min-w-0">
      <p className="mb-1.5 text-label font-semibold text-ink">
        {p?.label ?? t("Packet")}
        <span className="text-status-redText" aria-hidden> *</span>
      </p>
      <div className={cn("flex flex-wrap items-center gap-3 rounded-input border border-dashed bg-subtle p-3", error ? "border-status-redText" : "border-strongline")}>
        {file ? (
          <>
            <FileText className="h-5 w-5 shrink-0 text-muted" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-label font-semibold text-ink">{file.name}</span>
              <span className="block text-micro text-muted">{fileSize(file.size)}</span>
            </span>
          </>
        ) : (
          <span className="min-w-0 flex-1 text-label text-muted">
            {p?.hint} {t("PDF, photo or Word, up to {max} MB.", { max: MAX_PACKET_BYTES / 1024 / 1024 })}
          </span>
        )}
        <Button type="button" variant="secondary" onClick={() => input.current?.click()} disabled={disabled} aria-describedby={error ? errorId : undefined} className="min-h-[44px] md:min-h-9">
          <Upload className="h-4 w-4" /> {file ? t("Choose another") : t("Choose file")}
        </Button>
      </div>
      {error && <p id={errorId} className="mt-1 text-micro font-semibold text-status-redText">{error}</p>}
      {Boolean(p?.contains.length) && <p className="mt-1.5 text-micro text-muted">{t("It has to have: {list}.", { list: p!.contains.join(", ") })}</p>}
      <input
        ref={input}
        type="file"
        accept={meta?.documentAccept}
        className="hidden"
        aria-label={t("{packet} file", { packet: p?.label ?? t("Packet") })}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) onChange(f);
        }}
      />
    </div>
  );
}
