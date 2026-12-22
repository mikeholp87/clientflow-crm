export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto grid min-h-dvh max-w-sm content-center px-4 py-10"><p className="mb-8 flex items-center gap-2 font-semibold"><span aria-hidden className="grid size-7 place-items-center rounded-md bg-primary text-sm font-bold text-primary-foreground">A</span>Automojic CRM</p>{children}</main>;
}
