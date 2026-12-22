import type { Metadata } from "next";
import { WorkflowPage } from "@/components/crm/automation";
import { editorData } from "@/server/automation/editor";
export const metadata: Metadata = { title: "Workflow" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <WorkflowPage {...await editorData("workflow", (await params).id)} />; }
