import { cookies, headers } from "next/headers";
import { env } from "cloudflare:workers";
import { GOOGLE_SESSION_COOKIE, googleHouseholdOwner, readGoogleSession } from "../lib/google-signin";
import { findHouseholdAccess, ORIGINAL_HOUSEHOLD_ID, type HouseholdAccess, type AuthenticatedHouseholdUser } from "../lib/household-identity";

export async function getSignedInUser(): Promise<AuthenticatedHouseholdUser | null> {
  const session = (await cookies()).get(GOOGLE_SESSION_COOKIE)?.value;
  if (env.DB && session) return readGoogleSession(env.DB, session);
  if (import.meta.env.DEV) {
    const requestHeaders = await headers();
    const email = requestHeaders.get("oai-authenticated-user-email");
    if (email && requestHeaders.get("oai-authenticated-user-id") === "local_seedy") {
      return { id: "local_seedy", email, name: email };
    }
  }
  return null;
}

export async function getAccountHousehold(user: AuthenticatedHouseholdUser): Promise<HouseholdAccess | null> {
  if (!env.DB) return null;
  if (import.meta.env.DEV && user.id === "local_seedy") {
    await googleHouseholdOwner(env.DB, user, user.email);
    return { householdId: ORIGINAL_HOUSEHOLD_ID, role: "owner" };
  }
  if (env.BILL_BASKET_OWNER_EMAIL?.trim().toLowerCase() === user.email) {
    await googleHouseholdOwner(env.DB, user, env.BILL_BASKET_OWNER_EMAIL);
  }
  return findHouseholdAccess(env.DB, user.id);
}

export async function getHouseholdUser() {
  const user = await getSignedInUser();
  if (!user) return null;
  const access = await getAccountHousehold(user);
  return access ? { ...user, ...access } : null;
}
