"use client";
import { Button } from "@/components/ui/button";
import { Empty } from "@/components/crm/ui";
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <Empty title="This page could not load">Your data is safe. Try again, and if it keeps failing check the server log{error.digest && ` for ${error.digest}`}.<div className="mt-3"><Button onClick={reset}>Try again</Button></div></Empty>;
}
