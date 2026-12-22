import { verifyMfa } from "@/app/actions/auth";
import { AuthForm } from "@/components/auth-form";
import { AuthCard, AuthInput } from "@/components/auth-ui";
export default function Mfa() { return <AuthCard title="Enter your code"><AuthForm action={verifyMfa} submit="Continue"><AuthInput label="6-digit code from your authenticator app" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} autoFocus /></AuthForm></AuthCard>; }
