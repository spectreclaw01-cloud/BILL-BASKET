import { env } from "cloudflare:workers";
import { googleSignInConfig } from "../lib/google-signin";
import { getAccountHousehold, getSignedInUser } from "./account-auth";
import { billBasketShell } from "./shell";

export const dynamic = "force-dynamic";

export default async function Home({ searchParams }: { searchParams: Promise<{ invite?: string; signin?: string }> }) {
  const user = await getSignedInUser();
  const access = user && await getAccountHousehold(user);
  if (access) return <div data-household-app={access.role} data-household-id={access.householdId} dangerouslySetInnerHTML={{ __html: billBasketShell }} />;

  const { invite, signin } = await searchParams;
  if (!user) return (
    <main className="household-join">
      <section aria-labelledby="signin-title" className="household-join-card">
        <h1 id="signin-title">Bill Basket</h1>
        <p>Sign in with Google to create your household or join one you’ve been invited to.</p>
        {signin === "failed" && <p role="alert">Couldn’t sign in. Try again with your Gmail or Google Workspace account.</p>}
        {googleSignInConfig(env) ? (
          <a className="button button-outline" href="/api/auth/google/start" target="_top">Sign in with Google</a>
        ) : <p>Google sign-in is unavailable.</p>}
      </section>
    </main>
  );
  return (
    <main className="household-join">
      <section aria-labelledby="join-title" className="household-join-card">
        <p>Bill Basket</p>
        <h1 id="join-title">Set up your household</h1>
        <p>Signed in as {user.email}.</p>
        <form method="post" action="/api/households">
          <button className="button button-primary" type="submit">Create household</button>
        </form>
        <h2>Join an existing household</h2>
        <p>Enter the invite code shared with this Google account.</p>
        {invite === "invalid" && (
          <p role="alert">That code is invalid, expired, already used, or intended for a different account.</p>
        )}
        <form method="post" action="/api/invites/redeem">
          <label htmlFor="invite-code">Invite code</label>
          <input id="invite-code" name="code" required maxLength={48} autoCapitalize="none" autoComplete="off" spellCheck={false} />
          <button className="button button-primary" type="submit">Join household</button>
        </form>
        <form method="post" action="/api/auth/signout">
          <button className="button button-outline" type="submit">Switch account</button>
        </form>
      </section>
    </main>
  );
}
