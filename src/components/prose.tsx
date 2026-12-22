/** Headings (#), bullets (-) and paragraphs from plain text. Everything is rendered as text, so nothing written here can run in a reader's browser. */
export function Prose({ text }: { text: string }) {
  return <div className="grid grid-cols-1 gap-3 leading-relaxed break-words">{text.split(/\n{2,}/).map((block, i) => {
    const lines = block.split("\n").filter((l) => l.trim()), h = /^#{1,3}\s+(.*)$/.exec(lines[0] ?? "");
    if (!lines.length) return null;
    const rest = h ? lines.slice(1) : lines, list = rest.length > 0 && rest.every((l) => /^\s*[-*]\s+/.test(l));
    return <div key={i} className="grid grid-cols-1 gap-1.5">{h && <h2 className="mt-2 text-lg font-semibold tracking-tight">{h[1]}</h2>}{list ? <ul className="list-disc space-y-1 pl-5">{rest.map((l, j) => <li key={j}>{l.replace(/^\s*[-*]\s+/, "")}</li>)}</ul> : rest.length > 0 && <p className="whitespace-pre-wrap">{rest.join("\n")}</p>}</div>;
  })}</div>;
}
