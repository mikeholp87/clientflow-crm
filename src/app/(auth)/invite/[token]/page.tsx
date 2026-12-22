import Link from "@/components/link";
import { acceptInvite } from "@/app/actions/auth";
import { AuthForm } from "@/components/auth-form";
import { AuthCard, authLink } from "@/components/auth-ui";
import { getUser } from "@/server/context";
export default async function Invite({ params }: { params: Promise<{ token: string }> }) {
  const [{ token }, user] = [await params, await getUser()], next = encodeURIComponent(`/invite/${token}`);
  return <AuthCard title="Join a workspace">{user ? <AuthForm action={acceptInvite} submit="Accept invitation"><p className="text-sm">Signed in as {user.email}.</p><input type="hidden" name="token" value={token} /></AuthForm>
    : <p className="text-sm"><Link className={authLink} href={`/signup?next=${next}`}>Create an account</Link> or <Link className={authLink} href={`/login?next=${next}`}>sign in</Link> with the email address that was invited.</p>}</AuthCard>;
}
