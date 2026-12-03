import { useAuthConfig } from "@/lib/queries";

/**
 * Is this a test site (made-up residents only: the Azure dev app, a copy on a
 * computer)? The server says so at /auth/config. The status pill says so on
 * every screen (StatusPill.tsx), so nobody types a real resident's details in.
 */
export function useTestSite() {
  return Boolean(useAuthConfig().data?.testSite);
}
