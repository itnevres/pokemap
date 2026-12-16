import type { TerrainBrush } from "@pokemap/core/terrain/model";

export type NewTerrainBrush = Omit<TerrainBrush, "id" | "createdAt">;

export interface TerrainLibrary {
  list(): Promise<TerrainBrush[]>;
  create(b: NewTerrainBrush): Promise<TerrainBrush>;
  replace(id: string, body: { roles: TerrainBrush["roles"]; extraMembers: number[]; erase: TerrainBrush["erase"] }): Promise<TerrainBrush>;
  rename(id: string, name: string): Promise<TerrainBrush>;
  remove(id: string): Promise<void>;
}

const BASE = "/api/terrain-brushes";

/** The reply body as JSON, or undefined when it is not JSON (a proxy error page, an empty 500). */
async function readBody(reply: Response): Promise<unknown> {
  try {
    return await reply.json();
  } catch {
    return undefined;
  }
}

function failure(method: string, url: string, reply: Response, body: unknown): Error {
  // The hub's own refusal text is the useful message; anything else falls back to the status.
  const error = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined;
  return new Error(typeof error === "string" ? error : `${method} ${url} -> ${reply.status}`);
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const method = init?.method ?? "GET";
  const reply = await fetch(url, init);
  const body = await readBody(reply);
  if (!reply.ok) throw failure(method, url, reply, body);
  return body as T;
}

export function createTerrainLibrary(): TerrainLibrary {
  const json = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

  return {
    async list() {
      const body = await request<unknown>(BASE);
      // A JSON object from a misrouted server must not masquerade as the library.
      if (!Array.isArray(body)) throw new Error("GET /api/terrain-brushes did not return a brush list");
      return body as TerrainBrush[];
    },
    create(b) {
      return request<TerrainBrush>(BASE, json("POST", b));
    },
    replace(id, body) {
      return request<TerrainBrush>(`${BASE}/${encodeURIComponent(id)}`, json("PUT", body));
    },
    rename(id, name) {
      return request<TerrainBrush>(`${BASE}/${encodeURIComponent(id)}`, json("PATCH", { name }));
    },
    async remove(id) {
      await request<unknown>(`${BASE}/${encodeURIComponent(id)}`, { method: "DELETE" });
    },
  };
}
