import Link from "@/components/link";
import { forgotPassword } from "@/app/actions/auth";
import { AuthForm } from "@/components/auth-form";
import { AuthCard, AuthInput, authLink } from "@/components/auth-ui";
export default function Forgot() { return <AuthCard title="Reset your password" footer={<Link className={authLink} href="/login">Back to sign in</Link>}><AuthForm action={forgotPassword} submit="Send reset link"><AuthInput label="Email" name="email" type="email" autoComplete="email" autoFocus /></AuthForm></AuthCard>; }
