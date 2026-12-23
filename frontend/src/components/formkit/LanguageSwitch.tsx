import { Check, ChevronDown, Globe } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { headerLinkClass } from "@/components/shell/FormTabs";
import { cn } from "@/lib/utils";
import type { Tr } from "@/lib/formEngine";
import type { LanguageInfo } from "@/lib/languages";

/**
 * The language switch on a form: in its header, beside Show me how, on every form (basic and code
 * forms, signed in, public and by share link). Each language is shown in its own words ("Español",
 * not "Spanish"): the person who needs the switch can't read the language the form is in.
 */
export interface LanguageSwitchProps {
  languages: LanguageInfo[];
  lang: string;
  onChange: (code: string) => void;
  /** The form's words in the language it's shown in now ("Language"). */
  t: Tr;
  className?: string;
}

/** A globe and the language the form is in; a menu of the others. Nothing when the form has only one. */
export function LanguageMenu({ languages, lang, onChange, t, className }: LanguageSwitchProps) {
  if (languages.length < 2) return null;
  const current = languages.find((l) => l.code === lang) ?? languages[0];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={cn(headerLinkClass, className)} title={t("Language")} data-tour="form-language">
          <Globe className="h-3.5 w-3.5" /> <span lang={current.code}>{current.native}</span> <ChevronDown className="h-3 w-3 opacity-70" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[180px]">
        <DropdownMenuLabel>{t("Language")}</DropdownMenuLabel>
        {languages.map((l) => (
          <DropdownMenuItem key={l.code} onSelect={() => onChange(l.code)} lang={l.code} dir={l.dir}>
            <span className="flex-1">{l.native}</span>
            {l.native !== l.name && <span className="text-micro text-muted" lang="en">{l.name}</span>}
            {l.code === lang && <Check className="h-4 w-4 text-accent" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
