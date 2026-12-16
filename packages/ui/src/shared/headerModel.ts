/**
 * The family-neutral model behind the map header panel (Plan 3 row 2d). Each family's `headerFields.ts` turns
 * the server's `GET|POST /api/edit/:map/header` payload into this; the shared `HeaderPanel` renders only this.
 */

/** One header field as the panel shows it. Every value is display text; `HeaderFields.body` turns it back into a wire value. */
export interface HeaderFieldSpec {
  /** The wire key (`music`, `map_type`, `phoneFlag`, ...): also the label and the control's accessible name. */
  key: string;
  label: string;
  /** The STAGED value as text. */
  value: string;
  /** The value the file has, as text (what Discard sends back). */
  original: string;
  /** The server's option list for this key; empty means free text. */
  options: string[];
  /** The staged value differs from the file's, or the server lists the key as pending. */
  changed: boolean;
}

export interface HeaderModel {
  mapName: string;
  fields: HeaderFieldSpec[];
}

/**
 * The wire shape both families' header routes answer (`HeaderPayload` and `GbcHeaderPayload` in the server's
 * `gbaHeaderOps.ts` and `gbcHeaderOps.ts`), spelled here over the core types they use: importing the server files
 * would pull the whole server graph into the UI's type check.
 */
export interface HeaderPayloadOf<H, O> { mapName: string; header: H; original: H; pending: string[]; options: O }

/** The request body of one edit: `{ key, value }` (one POST is one undo step). */
export interface HeaderBody { key: string; value: string | boolean }

/** What each family file exports: its payload reader and its body builder. */
export interface HeaderFields {
  /** Throws a plain Error on a payload of the wrong shape. */
  parse(raw: unknown): HeaderModel;
  /** The POST body for committing `text` into field `key` (a boolean field sends `true` or `false`). */
  body(key: string, text: string): HeaderBody;
}

/** `true` when the server's `pending` list names `key` or the staged value is not the file's. */
export function isChanged(key: string, value: string, original: string, pending: readonly string[]): boolean {
  return value !== original || pending.includes(key);
}
