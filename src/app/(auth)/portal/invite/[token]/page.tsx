import Link from "@/components/link";
import { acceptPortal } from "@/app/actions/portal";
import { AuthForm } from "@/components/auth-form";
import { AuthCard, authLink } from "@/components/auth-ui";
import { getUser } from "@/server/context";
export const metadata = { referrer: "no-referrer" as const, title: { absolute: "Customer portal" } };
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const [{ token }, user] = [await params, await getUser()], next = encodeURIComponent(`/portal/invite/${token}`);
  return <AuthCard title="Open your customer portal">{user ? <AuthForm action={acceptPortal} submit="Open portal"><p className="text-sm">Signed in as {user.email}.</p><input type="hidden" name="token" value={token} /></AuthForm>
    : <p className="text-sm"><Link className={authLink} href={`/signup?next=${next}`}>Create an account</Link> or <Link className={authLink} href={`/login?next=${next}`}>sign in</Link> with the email address that was invited.</p>}</AuthCard>;
}
