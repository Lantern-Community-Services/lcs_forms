import { useEffect, useState } from "react";
import { DoorOpen, Mail, Plus, Trash2 } from "lucide-react";
import { ResponsiveDialog } from "@/components/ui/responsive-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { calendarApi, useCalendarMutation, useCalendarRooms, useSites } from "@/lib/queries";
import type { CalendarRoom } from "@/lib/types";
import { errorMessage } from "@/lib/utils";
import { t } from "@/lib/i18n";

/**
 * The rooms events book: the Main Office's conference rooms. An event at a site
 * with rooms says which one it's in (or Other), and no two events can have the
 * same room at the same time. Admins only; changes save as they're made.
 */
export function RoomsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const { data: rooms } = useCalendarRooms();
  // Every site, the Main Office included (an Admin's list).
  const { data: sites } = useSites(false, open, undefined, true);
  const list = rooms ?? [];
  const [siteId, setSiteId] = useState("");
  const [name, setName] = useState("");
  const onError = (e: unknown) => toast(errorMessage(e, t("Couldn't save. Try again.")), "error");

  const create = useCalendarMutation((body: { siteId: string; name: string }) => calendarApi.createRoom(body));
  const update = useCalendarMutation(({ id, ...body }: { id: string; name?: string; mailbox?: string | null }) => calendarApi.updateRoom(id, body));
  const remove = useCalendarMutation((id: string) => calendarApi.removeRoom(id));

  // A new room goes where the others are, to start with.
  useEffect(() => {
    if (open && !siteId) setSiteId(list[0]?.site.id ?? "");
  }, [open, list.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const add = () => {
    const trimmed = name.trim();
    if (!trimmed || !siteId) return;
    create.mutate({ siteId, name: trimmed }, { onSuccess: () => setName(""), onError });
  };

  const del = (r: CalendarRoom) => {
    if (!window.confirm(t("Remove the {room} at {site}? Events booked in it stay on the calendar, with no room, and it can be booked twice over again.", { room: r.name, site: r.site.name }))) return;
    remove.mutate(r.id, { onError });
  };

  const bySite = [...new Set(list.map((r) => r.site.id))].map((id) => ({ site: list.find((r) => r.site.id === id)!.site, rooms: list.filter((r) => r.site.id === id) }));

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={t("Rooms")}
      dialogClassName="w-[min(560px,calc(100vw-2rem))]"
      dialogBodyClassName="max-h-[min(70vh,640px)] overflow-y-auto scroll-thin"
      footer={<Button onClick={onClose} className="min-h-[48px] flex-1 md:min-h-0 md:flex-none">{t("Done")}</Button>}
    >
      <div className="space-y-4">
        <p className="text-label text-muted">
          {t(
            "An event at a site with rooms has to say which room it's in, or Other. Once one has a room, nobody else can book it for the same time, event requests waiting on approval included. A room with its Outlook mailbox gets every booking in its Outlook calendar, and anything booked there in Outlook counts as taken here."
          )}
        </p>
        {bySite.map(({ site, rooms: here }) => (
          <section key={site.id} className="space-y-1.5">
            <h3 className="text-caption font-semibold text-muted">{site.name}</h3>
            <ul className="divide-y divide-hairline overflow-hidden rounded-card border border-hairline">
              {here.map((r) => (
                <li key={r.id} className="space-y-1.5 px-3 py-2">
                  <div className="flex items-center gap-2">
                    <DoorOpen className="h-4 w-4 shrink-0 text-muted" />
                    <NameInput room={r} onSave={(n) => update.mutate({ id: r.id, name: n }, { onError })} />
                    <button
                      type="button"
                      title={t("Remove {room}", { room: r.name })}
                      aria-label={t("Remove {room}", { room: r.name })}
                      onClick={() => del(r)}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-input text-muted hover:bg-rowhover hover:text-status-redText"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  <MailboxInput
                    room={r}
                    onSave={(mailbox) =>
                      update.mutate(
                        { id: r.id, mailbox },
                        {
                          onError,
                          onSuccess: () =>
                            toast(
                              mailbox
                                ? t("The {room}'s bookings go to {mailbox}", { room: r.name, mailbox })
                                : t("The {room} no longer has an Outlook calendar", { room: r.name })
                            ),
                        }
                      )
                    }
                  />
                </li>
              ))}
            </ul>
          </section>
        ))}
        {list.length === 0 && (
          <p className="rounded-card border border-hairline px-3 py-4 text-center text-label text-muted">{t("No rooms yet. Events don't book rooms until one is added.")}</p>
        )}

        <div className="space-y-2 rounded-card border border-dashed border-hairline p-3">
          <p className="text-caption font-semibold text-muted">{t("Add a room")}</p>
          <Select value={siteId} onChange={(e) => setSiteId(e.target.value)} aria-label={t("Site")} className="min-h-[44px] md:min-h-9">
            <option value="">{t("Choose the site…")}</option>
            {(sites ?? []).map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </Select>
          <div className="flex gap-2">
            <Input value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} placeholder={t("e.g. Training room")} maxLength={80} className="min-h-[44px] md:min-h-9" />
            <Button onClick={add} disabled={!name.trim() || !siteId || create.isPending} className="min-h-[44px] shrink-0 md:min-h-9">
              <Plus className="h-4 w-4" /> {t("Add")}
            </Button>
          </div>
        </div>
      </div>
    </ResponsiveDialog>
  );
}

/** The room's Outlook mailbox (an Exchange room resource). Saved on leaving the box; empty takes it away. */
function MailboxInput({ room, onSave }: { room: CalendarRoom; onSave: (mailbox: string | null) => void }) {
  const [value, setValue] = useState(room.mailbox ?? "");
  useEffect(() => setValue(room.mailbox ?? ""), [room.mailbox]);
  const commit = () => {
    const trimmed = value.trim().toLowerCase();
    if (trimmed !== (room.mailbox ?? "")) onSave(trimmed || null);
  };
  return (
    <label className="flex items-center gap-2 pl-6">
      <Mail className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
      <Input
        type="email"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
        placeholder={t("Its Outlook room mailbox (optional)")}
        aria-label={t("{room}'s Outlook room mailbox", { room: room.name })}
        maxLength={320}
        className="min-h-[36px] min-w-0 flex-1 text-label md:min-h-8"
      />
    </label>
  );
}

function NameInput({ room, onSave }: { room: CalendarRoom; onSave: (name: string) => void }) {
  const [value, setValue] = useState(room.name);
  useEffect(() => setValue(room.name), [room.name]);
  const commit = () => {
    const trimmed = value.trim();
    if (!trimmed) return setValue(room.name);
    if (trimmed !== room.name) onSave(trimmed);
  };
  return (
    <Input
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
      aria-label={t("Room name")}
      maxLength={80}
      className="min-h-[40px] min-w-0 flex-1 font-semibold md:min-h-9"
    />
  );
}
