import { useEffect, useState } from "react";

/** Script fields that mean "no script". */
const NONE = new Set(["", "0", "0x0", "NULL"]);

/** `vscode://file/<path>:<line>`, each path segment percent-encoded, the drive letter's colon kept. */
function editorHref(path: string, line: number): string {
  const encoded = path.split("/").map(encodeURIComponent).join("/").replace(/^([A-Za-z])%3A/, "$1:");
  return `vscode://file${encoded.startsWith("/") ? "" : "/"}${encoded}:${line}`;
}

/**
 * The selected event's script label, with an "Open in editor" link once the hub says where it is defined.
 * `lookup` is the name the symbol index uses when that differs from the label shown (GBC local labels).
 * Loading, unknown label and unbuildable index all leave plain text.
 */
export function ScriptLink({ label, lookup = label }: { label: unknown; lookup?: unknown }) {
  const name = typeof label === "string" && !NONE.has(label) && typeof lookup === "string" ? lookup : undefined;
  const [found, setFound] = useState<{ name: string; href: string } | null>(null);
  useEffect(() => {
    setFound(null);
    if (name === undefined) return;
    let cancelled = false;
    void (async () => {
      try {
        const r = await fetch(`/api/script-location/${encodeURIComponent(name)}`);
        const body = (await r.json()) as { path?: unknown; line?: unknown };
        if (!cancelled && r.ok && typeof body.path === "string" && typeof body.line === "number") {
          setFound({ name, href: editorHref(body.path, body.line) });
        }
      } catch {
        // No link; the label still shows.
      }
    })();
    return () => { cancelled = true; };
  }, [name]);

  if (name === undefined) return null;
  return (
    <p className="event-inspector__subtitle">
      Script: <code>{label as string}</code>
      {/* Matched on name so the previous event's link never shows, not even for the render before the effect. */}
      {found?.name === name && <> <a href={found.href}>Open in editor</a></>}
    </p>
  );
}
