import { ClerkProvider, SignIn, SignedIn, SignedOut, UserButton } from '@clerk/clerk-react';
import type { ReactNode } from 'react';

/** Set at build time. Without it (local use) there is no sign-in at all. */
export const CLERK_KEY: string | undefined = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY || undefined;

/** Shows the app only to a signed-in person, and a sign-in form otherwise. A pass-through when Clerk isn't configured. */
export function AuthGate({ children }: { children: ReactNode }) {
  if (!CLERK_KEY) return <>{children}</>;
  return (
    <ClerkProvider publishableKey={CLERK_KEY}>
      <SignedIn>{children}</SignedIn>
      <SignedOut>
        <main className="signin-page">
          <h1 className="page-head">Murder Board</h1>
          <SignIn routing="hash" />
        </main>
      </SignedOut>
    </ClerkProvider>
  );
}

/** Account button with sign out. Nothing when there is no sign-in. */
export function AccountMenu() {
  if (!CLERK_KEY) return null;
  return (
    <div className="account-row">
      <span className="list-row-title">Account</span>
      <UserButton />
    </div>
  );
}

/**
 * Ask Clerk for a fresh session token, which also refreshes the `__session` cookie the API reads.
 * The cookie is short-lived, so after a long idle the first request can arrive with an expired one.
 */
export async function refreshSession(): Promise<boolean> {
  const clerk = (window as unknown as { Clerk?: { session?: { getToken: (o?: { skipCache?: boolean }) => Promise<string | null> } } }).Clerk;
  if (!CLERK_KEY || !clerk?.session) return false;
  try {
    return !!(await clerk.session.getToken({ skipCache: true }));
  } catch {
    return false;
  }
}
