import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { api, API_BASE, setReportsOnlyHandler, setSessionLostHandler } from "./api";
import { clearStoredReads, forgetSavedCopies, noteSignedIn, noteSignedOut } from "./offline";
import { clearRoster } from "./rosterStore";
import type { PermissionKey, User } from "./types";

/** Holding any of these puts Admin in the navigation. */
export const ADMIN_AREA: PermissionKey[] = [
  "forms.manage", "apps.develop", "sites.manage", "sites.manageRules", "users.manage", "users.manageSite", "integrations.manage", "settings.manage", "devlog.view",
];

/**
 * A Site Manager's only way into admin is People & roles for their own sites.
 * The navigation calls that "Site settings" instead of "Admin".
 */
export function isSiteSettingsOnly(can: (p: PermissionKey) => boolean): boolean {
  return can("users.manageSite") && !ADMIN_AREA.filter((p) => p !== "users.manageSite").some(can);
}

/**
 * A Board Viewer: the Reports page and their own profile, nothing else. The server refuses the
 * rest (backend auth/summaryOnly.ts), so for them the app doesn't show it, ask for it or keep it.
 */
export function isReportsOnly(user: Pick<User, "roleKey"> | null | undefined): boolean {
  return user?.roleKey === "board_viewer";
}

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  /**
   * Does the signed-in person's role grant this? Used to hide controls that
   * would only 403. The API enforces the same permission independently — this
   * is about not showing dead buttons, never about security.
   */
  can: (permission: PermissionKey) => boolean;
  /** Leave the SPA and start the Microsoft Entra ID sign-in flow. */
  signInWithMicrosoft: (returnTo?: string, opts?: SignInOptions) => void;
  /** Local prototype only: sign in as a seeded demo account. */
  devSignIn: (userId: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export interface SignInOptions {
  /**
   * Force Microsoft's account picker. Off by default so anyone already signed
   * into Microsoft 365 in this browser goes straight through.
   */
  selectAccount?: boolean;
  /**
   * Whether the session should outlive the browser — the phone sign-in
   * screen's "stay signed in on this phone".
   *
   * Undefined means "don't say", which the backend reads as yes, so the
   * desktop screen (which offers no such choice) keeps the behaviour it had.
   */
  staySignedIn?: boolean;
}

/**
 * Sign-in is Microsoft Entra ID only — there is no password to collect, so
 * there is no login form to submit. The browser navigates to the backend,
 * which redirects to Microsoft and, once the round trip completes, sets the
 * session cookie and sends the browser back into the app.
 */
export function signInWithMicrosoft(returnTo?: string, opts: SignInOptions = {}) {
  const here = `${window.location.pathname}${window.location.search}`;
  const target = returnTo ?? (here.startsWith("/signin") ? "/" : here);
  const params = new URLSearchParams({ returnTo: target });
  if (opts.selectAccount) params.set("prompt", "select_account");
  // Only sent when it is false: the parameter's whole job is to opt out of a
  // persistent session, and the default is already yes.
  if (opts.staySignedIn === false) params.set("stay", "0");
  window.location.href = `${API_BASE}/auth/microsoft?${params}`;
}

/**
 * Give Lantern Forms back this person's Microsoft sign-in for their own Outlook, staying signed in
 * here (GET /api/auth/microsoft/reconnect). A browser already signed in to Microsoft comes straight
 * back with no screen; otherwise Microsoft asks. It lands back on this page with `?outlook=` saying
 * how it went (the calendar reads it).
 */
export function reconnectOutlook() {
  const here = new URL(window.location.href);
  here.searchParams.delete("outlook");
  const params = new URLSearchParams({ returnTo: `${here.pathname}${here.search}` });
  window.location.assign(`${API_BASE}/auth/microsoft/reconnect?${params}`);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  async function refresh() {
    try {
      const me = await api.get<User>("/auth/me");
      // Offline, this is the device's stored copy, so someone who signed in
      // here before still gets in (and their entries queue under them).
      noteSignedIn(me.id);
      // Someone who used to have another role may have left the roster, forms and entries on this device.
      if (isReportsOnly(me) && !me.viewAs) {
        forgetSavedCopies(me.id);
        void clearRoster();
      }
      setUser(me);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  /**
   * When any request comes back 401, the session is gone — drop the user so the
   * router's Protected gate sends them to sign in, carrying where they were so
   * they land back on it afterwards.
   *
   * Guarded against repeating: a screen firing six queries produces six 401s,
   * and each must not queue its own redirect.
   */
  const handlingSessionLoss = useRef(false);
  useEffect(() => {
    setSessionLostHandler(() => {
      if (handlingSessionLoss.current) return;
      handlingSessionLoss.current = true;
      setUser(null);
      setLoading(false);
      // Let the render that follows do the navigating, then allow it again so a
      // later sign-in in the same tab still works.
      setTimeout(() => {
        handlingSessionLoss.current = false;
      }, 2000);
    });
    return () => setSessionLostHandler(null);
  }, []);

  // Made a Board Viewer while the app was open: start it again, and refresh() above clears what the old role
  // left here. Not twice in a minute, in case the answer to who they are is still an old one.
  const known = useRef<User | null>(null);
  known.current = user;
  useEffect(() => {
    const KEY = "lcs-role-reload";
    setReportsOnlyHandler(() => {
      if (!known.current || isReportsOnly(known.current)) return;
      try {
        if (Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < 60_000) return;
        sessionStorage.setItem(KEY, String(Date.now()));
      } catch {
        return;
      }
      clearStoredReads();
      setTimeout(() => window.location.reload(), 300);
    });
    return () => setReportsOnlyHandler(null);
  }, []);

  async function devSignIn(userId: string) {
    const out = await api.post<{ onboarding?: boolean }>("/auth/dev-login", { userId });
    // A request: off to /welcome, as a real first sign-in is.
    if (out?.onboarding) {
      window.location.assign("/welcome");
      return;
    }
    await refresh();
  }

  async function logout() {
    try {
      await api.post("/auth/logout");
    } finally {
      // Even when the server can't be reached (offline): nothing of theirs stays on the device.
      noteSignedOut();
      void clearRoster();
      setUser(null);
    }
  }

  const can = (permission: PermissionKey) => (user?.permissions ?? []).includes(permission);

  return (
    <AuthContext.Provider value={{ user, loading, can, signInWithMicrosoft, devSignIn, logout, refresh }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

/**
 * Whether the case management rework (replacing PlanStreet) is on for this site: Admin →
 * Settings → Case management. It's built on the Azure dev site while prod keeps the roster
 * as it is, from the same code, so each part of the rework shows only when this is true.
 */
export function useCaseManagement(): boolean {
  return Boolean(useAuth().user?.features?.caseManagement);
}
