import "server-only";
import type { Tx } from "../db";
import type { Scope } from "../crm/contacts";
import type { Product, Profile, Template } from "@/components/crm/sales";
export const listProducts = async (tx: Tx, ctx: Scope, active = false): Promise<Product[]> => [...(await tx<Product[]>`select p.*, b.name as business from products p join businesses b on b.id = p.business_id where p.org_id = ${ctx.orgId} ${ctx.businessId ? tx`and p.business_id = ${ctx.businessId}` : tx``} ${active ? tx`and p.archived_at is null` : tx``} order by p.archived_at is not null, lower(p.name) limit 500`)];
export const listTemplates = async (tx: Tx, ctx: Scope): Promise<Template[]> => [...(await tx<Template[]>`select id, kind, name from document_templates where org_id = ${ctx.orgId} order by lower(name)`)];
export const listProfiles = async (tx: Tx, ctx: Scope): Promise<Profile[]> => [...(await tx<Profile[]>`select business_id, legal_name, address, tax_number, footer, terms_days, tax_bp, prefix from billing_profiles where org_id = ${ctx.orgId}`)];
