"use client";
import { createContext, use } from "react";
import type { Context } from "@/server/context";
import type { Lookups, Pipeline } from "@/server/crm/records";

export type AppData = { ctx: Context; lookups: Lookups; pipelines: Pipeline[]; organizations: { id: string; name: string }[]; unread: number };
const AppContext = createContext<AppData | null>(null);
export const AppProvider = ({ value, children }: { value: AppData; children: React.ReactNode }) => <AppContext value={value}>{children}</AppContext>;
export function useApp(): AppData {
  const v = use(AppContext);
  if (!v) throw new Error("useApp must be used inside AppProvider");
  return v;
}
export const useCan = (permission: string) => useApp().ctx.permissions.includes(permission);
