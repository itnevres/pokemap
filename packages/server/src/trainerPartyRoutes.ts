import type { IncomingMessage } from "node:http";
import { gbaTrainerSources } from "@pokemap/core/addEvent/gbaOptions";
import { gbcTrainerSources } from "@pokemap/core/addEvent/gbcOptions";
import { GBA_TRAINER_SUFFIX_MAX, GBC_CLASS_MAX, GBC_TRAINER_NAME_MAX } from "@pokemap/core/trainers/trainerIds";
import { errorMessage } from "@pokemap/core/errorMessage";
import { decodeSegment } from "./http.js";

/**
 * The copy-source party route (Plan 19-5, spec N4/N10), one module mounted by both family handlers (D23a):
 *
 *   GET /api/trainer-party/<id>  ->  200 { family, id, kind, members }   members in the shape addGbaTrainer / addGbcTrainer take
 *
 * `<id>` is the trainer option id: `TRAINER_X` on GBA, `CLASS,NAME` on GBC (the comma may be escaped as %2C).
 *   400  malformed id (bad percent-escape, or a shape the family never produces); no file is read
 *   404  no such trainer
 *   409  { error, reason }: the trainer exists but cannot be a copy source, or the project layout is unsupported
 *   405  any other method on this path
 *
 * The party is read from the files on every request. It is deliberately not part of the cached options payload
 * (`GET /api/event-options`), which only carries each trainer's `copyable` flag.
 */
export interface TrainerPartyRouteDeps { root: string; family: "gba" | "gbc" }

// Creation (addGbaTrainer / addGbcTrainer) and this route share one length contract (trainerIds.ts).
const ID_SHAPE = {
  gba: new RegExp(`^TRAINER_[A-Za-z0-9_]{1,${GBA_TRAINER_SUFFIX_MAX}}$`),
  gbc: new RegExp(`^[A-Z0-9_]{1,${GBC_CLASS_MAX}},[A-Z0-9_]{1,${GBC_TRAINER_NAME_MAX}}$`),
} as const;

export function trainerPartyRoutes(deps: TrainerPartyRouteDeps):
  (req: IncomingMessage, url: URL, send: (code: number, body: unknown) => unknown) => boolean {
  const { root, family } = deps;
  return (req, url, send): boolean => {
    const m = /^\/api\/trainer-party\/([^/]+)$/.exec(url.pathname);
    if (!m) return false;
    if (req.method !== "GET") { send(405, { error: "method not allowed" }); return true; }
    const id = decodeSegment(m[1]!);
    if (id === undefined || !ID_SHAPE[family].test(id)) {
      send(400, { error: `malformed trainer id ${m[1]!.slice(0, 80)}` });
      return true;
    }
    try {
      const sources = family === "gba" ? gbaTrainerSources(root) : gbcTrainerSources(root);
      const entry = sources.get(id);
      if (sources.layout !== undefined) send(409, { error: `${id} cannot be copied`, reason: sources.layout });
      else if (entry === undefined) send(404, { error: `no trainer ${id}` });
      else if ("reason" in entry) send(409, { error: `${id} cannot be copied`, reason: entry.reason });
      else send(200, entry);
    } catch (error) {
      send(500, { error: errorMessage(error) });
    }
    return true;
  };
}
