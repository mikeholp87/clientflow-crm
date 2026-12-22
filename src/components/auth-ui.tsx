import { Input } from "@/components/ui/input";
export function AuthCard({ title, children, footer }: { title: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return <><h1 className="mb-5 text-2xl font-semibold tracking-tight">{title}</h1>{children}{footer && <div className="mt-5 text-sm text-muted-foreground">{footer}</div>}</>;
}
export function AuthInput({ label, ...props }: { label: string } & React.ComponentProps<"input">) {
  return <label className="grid gap-1.5 text-sm font-medium">{label}<Input className="h-10 bg-card" required {...props} /></label>;
}
export const authLink = "text-primary hover:underline";
