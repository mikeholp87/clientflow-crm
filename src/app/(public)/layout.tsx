export const metadata = { referrer: "no-referrer" as const }; // the address of these pages is the key to them
export default function Layout({ children }: { children: React.ReactNode }) { return <main className="mx-auto grid max-w-3xl grid-cols-1 gap-6 px-4 py-10">{children}</main>; }
