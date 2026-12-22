// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RecordForm } from "@/components/crm/form";

describe("RecordForm", () => {
  afterEach(cleanup);
  it("shows field errors from the server and keeps what was typed", async () => {
    const submit = vi.fn(async () => ({ ok: false as const, error: "Bad", fields: { name: "Enter a name" } }));
    render(<RecordForm fields={[{ name: "name", label: "Name" }]} defaults={{ name: "" }} submit={submit} />);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "typed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Enter a name"));
    expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("typed");
  });
});
