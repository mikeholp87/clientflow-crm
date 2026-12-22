import { resetPassword } from "@/app/actions/auth";
import { AuthForm } from "@/components/auth-form";
import { AuthCard, AuthInput } from "@/components/auth-ui";
export default function Reset() { return <AuthCard title="Choose a new password"><AuthForm action={resetPassword} submit="Save password"><AuthInput label="New password (10 characters or more)" name="password" type="password" minLength={10} maxLength={72} autoComplete="new-password" autoFocus /></AuthForm></AuthCard>; }
