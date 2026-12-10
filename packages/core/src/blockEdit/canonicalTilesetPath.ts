/**
 * One repo-relative identity for tileset files, independent of source spelling.
 *
 * Pure string work, equal to `posix.normalize(path.replaceAll("\\", "/"))` for every input (a test pins that
 * against Node's own function). It does not import `node:path` because the editor UI imports the saved-pattern
 * compatibility check (`world/patterns.ts`), which uses this, and a browser bundle has no `node:path`.
 */
export function canonicalTilesetPath(path: string): string {
  const slashed = path.replace(/\\/g, "/");
  if (slashed === "") return ".";
  const rooted = slashed.startsWith("/");
  const trailing = slashed.endsWith("/");
  const out: string[] = [];
  for (const part of slashed.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (out.length > 0 && out[out.length - 1] !== "..") out.pop();
      else if (!rooted) out.push("..");
      continue;
    }
    out.push(part);
  }
  let result = out.join("/");
  if (rooted) result = `/${result}`;
  else if (result === "") result = ".";
  if (trailing && result !== "/") result += "/";
  return result;
}
