import { Avatar } from "@/components/ui/avatar";
import { tintFor } from "@/lib/utils";
import { t } from "@/lib/i18n";
import type { Tenant } from "@/lib/types";

/**
 * The top of a resident's swipe card — avatar, name, legal name when they go by
 * another, unit — shared by the review queue and the roll call so the two
 * decks stay laid out exactly alike. The swipe-* classes let a short card
 * tighten (see .swipe-deck in index.css).
 */
export function ResidentCardHeader({ tenant, showSite = false }: { tenant: Tenant; /** Several sites in view: say which. */ showSite?: boolean }) {
  return (
    <>
      <Avatar name={tenant.displayName} color={tintFor(tenant.id)} size={84} className="swipe-avatar" />
      <h2 className="swipe-name mt-4 text-title font-heading font-extrabold leading-tight text-ink">{tenant.displayName}</h2>
      {tenant.preferredName && (
        <p className="mt-0.5 text-label text-muted">
          {tenant.firstName} {tenant.lastName}
        </p>
      )}
      <p className="mt-2 text-body-lg font-semibold text-ink">
        {[tenant.unit ? t("Unit {unit}", { unit: tenant.unit }) : t("No unit"), showSite && tenant.site?.name].filter(Boolean).join(" · ")}
      </p>
    </>
  );
}
