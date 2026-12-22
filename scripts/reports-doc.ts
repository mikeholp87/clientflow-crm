// Rewrites the list of formulas in REPORTS.md from the report catalog. Run: pnpm docs:reports
import { readFileSync, writeFileSync } from "node:fs";
import { REPORT_GROUPS } from "@/lib/report-spec";
import { REPORTS } from "@/server/reports";
const doc = readFileSync("REPORTS.md", "utf8"), all = Object.values(REPORTS);
const list = Object.entries(REPORT_GROUPS).map(([g, label]) => `## ${label}\n\n${all.filter((r) => r.group === g).map((r) => `- **${r.title}:** ${r.about}\n`).join("")}\n`).join("");
writeFileSync("REPORTS.md", doc.slice(0, doc.indexOf("## ")) + list + doc.slice(doc.indexOf("## Custom reports")));
console.log(`${all.length} reports`);
