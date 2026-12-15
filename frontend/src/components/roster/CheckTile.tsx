import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";

/**
 * One tick box as a tile, its label the answer it stands for ("Full name reported"):
 * the HMIS data quality questions. Anything else on file (an older "Client doesn't
 * know") reads as unticked, and is kept until the box is changed.
 */
export function CheckTile({ label, checked, onChange, title, className }: { label: string; checked: boolean; onChange: (on: boolean) => void; title?: string; className?: string }) {
  return (
    <label
      title={title}
      className={cn(
        "flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-input border px-3 py-2 text-label transition-colors md:min-h-10",
        checked ? "border-accent/50 bg-navsel font-semibold text-accent dark:text-white" : "border-hairline bg-surface text-ink hover:bg-navsel/60",
        className
      )}
    >
      <Checkbox checked={checked} onCheckedChange={(c) => onChange(c === true)} />
      <span className="min-w-0">{label}</span>
    </label>
  );
}
