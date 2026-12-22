import { Skeleton } from "@/components/ui/skeleton";
export default function Loading() {
  return <div className="grid gap-4 p-6" role="status" aria-label="Loading"><Skeleton className="h-7 w-48" /><Skeleton className="h-9 w-full max-w-xl" /><Skeleton className="h-96 w-full" /></div>;
}
