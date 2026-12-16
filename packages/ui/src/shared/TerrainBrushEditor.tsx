import { useState, type KeyboardEvent } from "react";
import type React from "react";
import { errorMessage } from "@pokemap/core/errorMessage";
import { validateBrush } from "@pokemap/core/terrain/library";
import { CANONICAL_MASKS, CORE_ROLE_MASKS, roleLabel } from "@pokemap/core/terrain/mask";
import type { GbaRoleCell, RoleCell, TerrainBrush } from "@pokemap/core/terrain/model";
import type { TerrainLibrary } from "./terrainApi.js";

/** The active palette stamp as the editor reads it. */
export interface TerrainEditorStamp {
  width: number;
  height: number;
  cells: { metatileId?: number; collision?: number; elevation?: number }[];
}

/** GBC only: the open map's per-block collision quadrants and the display name of each raw value. */
export interface TerrainEditorGbcCollision {
  byBlock: { tl: number; tr: number; bl: number; br: number }[];
  info: Record<string, { name: string }>;
}

export interface TerrainBrushEditorProps {
  family: "gba" | "gbc";
  library: TerrainLibrary;
  /** The brush being edited; null for a new brush. */
  brush: TerrainBrush | null;
  tilesetFiles: string[];
  /** GBA layout split of the open map (a new GBA brush stores it). */
  split?: unknown;
  /** The active palette stamp; null when none. */
  stamp: TerrainEditorStamp | null;
  thumbnailSrc?: (metatileId: number) => string;
  gbcCollision?: TerrainEditorGbcCollision;
  onClose(): void;
  onSaved(brush: TerrainBrush): void;
}

/** The 47 shapes: the 13 core first, then the other 34 ascending by mask. */
const SHAPE_ORDER: readonly number[] = [...CORE_ROLE_MASKS, ...CANONICAL_MASKS.filter((mask) => !CORE_ROLE_MASKS.includes(mask))];

/** Glyph cells in reading order (NW N NE / W centre E / SW S SE); 0 is the centre, which is always filled. */
const GLYPH_BITS: readonly number[] = [128, 1, 2, 64, 0, 4, 32, 16, 8];

/** Mask for each cell of a 3x3 stamp in reading order (T17). */
const NINE_MASKS: readonly number[] = [28, 124, 112, 31, 255, 241, 7, 199, 193];

const QUADRANTS = ["tl", "tr", "bl", "br"] as const;
const MAX_NAME = 64;
const FIELD_MAX = { collision: 3, elevation: 15 } as const;
type Field = keyof typeof FIELD_MAX;

const hex = (id: number) => `0x${id.toString(16).toUpperCase().padStart(2, "0")}`;
const glyphOf = (mask: number) => GLYPH_BITS.map((bit) => (bit === 0 || (mask & bit) !== 0 ? "1" : "0")).join("");
const gbaOf = (cell: RoleCell | undefined): GbaRoleCell | undefined => (cell !== undefined && "collision" in cell ? cell : undefined);
const makeCell = (family: "gba" | "gbc", metatileId: number, collision: number, elevation: number): RoleCell =>
  family === "gba" ? { metatileId, collision, elevation } : { metatileId };
const wholeNumber = (text: string, max: number): number | null => (/^\d+$/.test(text) && Number(text) <= max ? Number(text) : null);
const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** A field key is `role-<mask>|<field>` or `erase|<field>`. */
const fieldKey = (target: string, field: Field) => `${target}|${field}`;

export function TerrainBrushEditor({ family, library, brush, tilesetFiles, split, stamp, thumbnailSrc, gbcCollision, onClose, onSaved }: TerrainBrushEditorProps): React.JSX.Element {
  const editing = brush !== null;
  const [name, setName] = useState(brush?.name ?? "");
  const [roles, setRoles] = useState<Record<string, RoleCell>>(() => ({ ...(brush?.roles ?? {}) }));
  const [extraMembers, setExtraMembers] = useState<number[]>(() => [...(brush?.extraMembers ?? [])]);
  const [erase, setErase] = useState<RoleCell | null>(brush?.erase ?? null);
  const [selected, setSelected] = useState<number | null>(null);
  // The values of the last role whose collision or elevation the author edited (T6 default for the next assignment).
  const [lastEdited, setLastEdited] = useState<{ collision: number; elevation: number } | null>(null);
  // Text of every number field that does not hold a valid value; a valid edit removes its entry.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Keys typed here are local: the map shortcuts listen on the window and would see typed letters as tool keys.
  const keepKeys = (event: KeyboardEvent<HTMLInputElement>) => event.stopPropagation();

  const dropDrafts = (targets: string[]) =>
    setDrafts((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !targets.includes(key.split("|")[0] ?? ""))));

  const first = stamp?.cells[0];
  const oneBlock = stamp !== null && stamp.cells.length === 1 && first?.metatileId !== undefined ? first : null;
  const stampBlock = oneBlock?.metatileId;
  const nineReady = stamp !== null && stamp.width === 3 && stamp.height === 3 && stamp.cells.length === 9 && stamp.cells.every((cell) => cell.metatileId !== undefined);

  const assignRole = (mask: number) => {
    if (oneBlock === null || stampBlock === undefined) return;
    setError(null);
    const collision = lastEdited?.collision ?? oneBlock.collision ?? 0;
    const elevation = lastEdited?.elevation ?? oneBlock.elevation ?? 3;
    setRoles((current) => ({ ...current, [String(mask)]: makeCell(family, stampBlock, collision, elevation) }));
    dropDrafts([`role-${mask}`]);
  };

  const clearRole = (mask: number) => {
    setError(null);
    setRoles((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== String(mask))));
    dropDrafts([`role-${mask}`]);
  };

  const assignErase = () => {
    if (oneBlock === null || stampBlock === undefined) return;
    setError(null);
    setErase(makeCell(family, stampBlock, oneBlock.collision ?? 0, oneBlock.elevation ?? 3));
    dropDrafts(["erase"]);
  };

  const addMember = () => {
    if (stampBlock === undefined) return;
    setError(null);
    setExtraMembers((current) => (current.includes(stampBlock) ? current : [...current, stampBlock]));
  };

  const fillNine = () => {
    if (!nineReady || stamp === null) return;
    setError(null);
    const filled: Record<string, RoleCell> = {};
    NINE_MASKS.forEach((mask, index) => {
      const cell = stamp.cells[index];
      const id = cell?.metatileId;
      if (cell === undefined || id === undefined) return;
      filled[String(mask)] = makeCell(family, id, cell.collision ?? 0, cell.elevation ?? 3);
    });
    setRoles((current) => ({ ...current, ...filled }));
    dropDrafts(NINE_MASKS.map((mask) => `role-${mask}`));
  };

  const editRoleField = (mask: number, field: Field, value: number) => {
    const cell = gbaOf(roles[String(mask)]);
    if (cell === undefined) return;
    const next: GbaRoleCell = field === "collision" ? { ...cell, collision: value } : { ...cell, elevation: value };
    setRoles((current) => ({ ...current, [String(mask)]: next }));
    setLastEdited({ collision: next.collision, elevation: next.elevation });
  };

  const editEraseField = (field: Field, value: number) => {
    const cell = gbaOf(erase ?? undefined);
    if (cell === undefined) return;
    setErase(field === "collision" ? { ...cell, collision: value } : { ...cell, elevation: value });
  };

  /** One number input; text that is not a whole number in range is kept as a draft and marks the field invalid. */
  const numberField = (label: string, key: string, current: number, field: Field, commit: (value: number) => void) => {
    const draft = drafts[key];
    return (
      <label className="terrain-editor__field">
        <span className="terrain-editor__field-name">{label} <span className="terrain-editor__range">(0-{FIELD_MAX[field]})</span></span>
        <input
          type="number"
          className="terrain-editor__input"
          aria-label={label}
          aria-invalid={draft !== undefined ? true : undefined}
          value={draft ?? String(current)}
          onKeyDown={keepKeys}
          onChange={(event) => {
            const text = event.target.value;
            const value = wholeNumber(text, FIELD_MAX[field]);
            setError(null);
            if (value === null) {
              setDrafts((currentDrafts) => ({ ...currentDrafts, [key]: text }));
            } else {
              setDrafts((currentDrafts) => Object.fromEntries(Object.entries(currentDrafts).filter(([k]) => k !== key)));
              commit(value);
            }
          }}
        />
      </label>
    );
  };

  const collisionBadges = (metatileId: number, owner: "role" | "erase") => {
    if (gbcCollision === undefined) return null;
    const quadrants = gbcCollision.byBlock[metatileId];
    if (quadrants === undefined) return <span className="terrain-editor__hint">No collision data for this block.</span>;
    return (
      <span className="terrain-editor__badges" data-owner={owner}>
        {QUADRANTS.map((quadrant) => (
          <span key={`badge-${quadrant}`} className="terrain-editor__badge">
            {quadrant} {gbcCollision.info[String(quadrants[quadrant])]?.name ?? String(quadrants[quadrant])}
          </span>
        ))}
      </span>
    );
  };

  const trimmed = name.trim();
  const reasons: string[] = [];
  if (!editing && (trimmed.length < 1 || trimmed.length > MAX_NAME)) reasons.push(`The brush name must be 1 to ${MAX_NAME} characters.`);
  if (!editing && family === "gba" && (split === undefined || split === null)) reasons.push("The open map's layout split is unknown, so a new GBA brush cannot be saved.");
  if (erase === null) reasons.push("An erase block is required.");
  for (const key of Object.keys(drafts)) {
    const [target = "", field = ""] = key.split("|");
    const max = FIELD_MAX[field as Field];
    const subject = target === "erase" ? `Erase ${field}` : `${capitalise(field)} of ${roleLabel(Number(target.slice(5)))} (${target.slice(5)})`;
    reasons.push(`${subject} must be a whole number from 0 to ${max}.`);
  }
  for (const reason of validateBrush({
    id: brush?.id ?? "", name: trimmed, family, tilesetFiles, roles, extraMembers, erase: erase ?? { metatileId: -1 }, createdAt: brush?.createdAt ?? 0,
  })) reasons.push(capitalise(reason));

  const save = async () => {
    if (erase === null || reasons.length > 0 || saving) return;
    setSaving(true);
    setError(null);
    try {
      const result = brush === null
        ? await library.create({ name: trimmed, family, tilesetFiles: [...tilesetFiles], ...(family === "gba" ? { split } : {}), roles, extraMembers, erase })
        : await library.replace(brush.id, { roles, extraMembers, erase });
      onSaved(result);
      onClose();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setSaving(false);
    }
  };

  const selectedKey = selected === null ? undefined : String(selected);
  const selectedCell = selectedKey === undefined ? undefined : roles[selectedKey];
  const selectedGba = gbaOf(selectedCell);
  const eraseGba = gbaOf(erase ?? undefined);
  const unmapped = CANONICAL_MASKS.filter((mask) => !Object.hasOwn(roles, String(mask)));
  const noBlockTitle = "Pick a single block in the palette first.";

  return (
    <section className="terrain-editor" aria-label="Terrain brush editor">
      <h3 className="terrain-editor__heading">{brush !== null ? `Edit ${brush.name}` : "New brush"}</h3>
      <div className="terrain-editor__header">
        <input
          className="terrain-editor__input terrain-editor__name"
          aria-label="Brush name"
          value={name}
          readOnly={editing}
          autoFocus={!editing}
          onChange={(event) => { setName(event.target.value); setError(null); }}
          onKeyDown={keepKeys}
        />
        <button type="button" className="terrain-editor__action" disabled={reasons.length > 0 || saving} onClick={() => void save()}>Save</button>
        {/* Cancel stays disabled during a save: the request cannot be called back, so closing now would hide its outcome. */}
        <button type="button" className="terrain-editor__action" disabled={saving} onClick={onClose}>Cancel</button>
      </div>
      {error !== null ? <p className="terrain-editor__error" role="alert">{error}</p> : null}
      {reasons.length > 0 ? (
        <ul className="terrain-editor__reasons" role="alert" aria-label="Why this brush cannot be saved yet">
          {reasons.map((reason, index) => <li key={`reason-${index}`}>{reason}</li>)}
        </ul>
      ) : null}

      <ul className="terrain-editor__shapes" role="list" aria-label="Shapes">
        {SHAPE_ORDER.map((mask) => {
          const cell = roles[String(mask)];
          return (
            <li key={`shape-${mask}`} className="terrain-editor__shape">
              <button
                type="button"
                className="terrain-editor__shape-button"
                data-mask={mask}
                data-mapped={cell !== undefined ? "true" : undefined}
                aria-label={`${roleLabel(mask)} (${mask})${cell !== undefined ? `, mapped, block ${hex(cell.metatileId)}` : ""}`}
                aria-pressed={selected === mask}
                onClick={() => setSelected(mask)}
              >
                <span className="terrain-editor__glyph" data-glyph={glyphOf(mask)} aria-hidden="true">
                  {GLYPH_BITS.map((_bit, index) => <span key={`cell-${index}`} className={`terrain-editor__glyph-cell${glyphOf(mask)[index] === "1" ? " terrain-editor__glyph-cell--on" : ""}`} />)}
                </span>
                {cell !== undefined ? (
                  <span className="terrain-editor__block">
                    {thumbnailSrc !== undefined ? <img alt="" src={thumbnailSrc(cell.metatileId)} /> : null}
                    <span className="terrain-editor__block-id">{hex(cell.metatileId)}</span>
                    <span className="terrain-editor__mapped" title="Mapped" />
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="terrain-editor__summary">{CANONICAL_MASKS.length - unmapped.length} of {CANONICAL_MASKS.length} shapes mapped</p>
      {unmapped.length > 0 ? (
        <details className="terrain-editor__fallback">
          <summary>Shapes using a fallback</summary>
          <ul className="terrain-editor__fallback-list">
            {unmapped.map((mask) => <li key={`fallback-${mask}`}>{roleLabel(mask)} ({mask})</li>)}
          </ul>
        </details>
      ) : null}

      <div className="terrain-editor__section">
        <h4 className="terrain-editor__subheading">{selected === null ? "No shape selected" : `${roleLabel(selected)} (${selected})`}</h4>
        <div className="terrain-editor__row">
          <button type="button" className="terrain-editor__action" disabled={selected === null || oneBlock === null} title={selected === null ? "Select a shape first." : oneBlock === null ? noBlockTitle : undefined} onClick={() => { if (selected !== null) assignRole(selected); }}>
            Assign palette block
          </button>
          <button
            type="button"
            className="terrain-editor__action"
            disabled={selected === null || selected === 255 || selectedCell === undefined}
            title={selected === 255 ? "The centre shape (255) is required and cannot be cleared." : undefined}
            onClick={() => { if (selected !== null) clearRole(selected); }}
          >
            Clear role
          </button>
        </div>
        {selected !== null && selectedCell === undefined ? <span className="terrain-editor__hint">No block assigned to this shape.</span> : null}
        {selected !== null && selectedCell !== undefined ? <span className="terrain-editor__hint">Block {hex(selectedCell.metatileId)}</span> : null}
        {selected !== null && selectedGba !== undefined ? (
          <div className="terrain-editor__row">
            {numberField("Collision", fieldKey(`role-${selected}`, "collision"), selectedGba.collision, "collision", (value) => editRoleField(selected, "collision", value))}
            {numberField("Elevation", fieldKey(`role-${selected}`, "elevation"), selectedGba.elevation, "elevation", (value) => editRoleField(selected, "elevation", value))}
          </div>
        ) : null}
        {family === "gbc" && selectedCell !== undefined ? collisionBadges(selectedCell.metatileId, "role") : null}
      </div>

      <div className="terrain-editor__section">
        <h4 className="terrain-editor__subheading">Erase block</h4>
        <span className="terrain-editor__hint">{erase === null ? "No erase block yet." : `Block ${hex(erase.metatileId)}`}</span>
        <button type="button" className="terrain-editor__action" disabled={oneBlock === null} title={oneBlock === null ? noBlockTitle : undefined} onClick={assignErase}>
          Assign palette block as erase block
        </button>
        {eraseGba !== undefined ? (
          <div className="terrain-editor__row">
            {numberField("Erase collision", fieldKey("erase", "collision"), eraseGba.collision, "collision", (value) => editEraseField("collision", value))}
            {numberField("Erase elevation", fieldKey("erase", "elevation"), eraseGba.elevation, "elevation", (value) => editEraseField("elevation", value))}
          </div>
        ) : null}
        {family === "gbc" && erase !== null ? collisionBadges(erase.metatileId, "erase") : null}
      </div>

      <div className="terrain-editor__section">
        <h4 className="terrain-editor__subheading">Also counts as terrain</h4>
        <ul className="terrain-editor__members">
          {extraMembers.map((id, index) => (
            <li key={`member-${index}-${id}`} className="terrain-editor__member">
              <span>{hex(id)}</span>
              <button type="button" className="terrain-editor__action" aria-label={`Remove extra member ${hex(id)}`} onClick={() => setExtraMembers((current) => current.filter((item) => item !== id))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
        <button type="button" className="terrain-editor__action" disabled={oneBlock === null} title={oneBlock === null ? noBlockTitle : undefined} onClick={addMember}>
          Add palette block as extra member
        </button>
      </div>

      <div className="terrain-editor__section">
        <button
          type="button"
          className="terrain-editor__action"
          disabled={!nineReady}
          title={nineReady ? undefined : "Needs an active 3x3 stamp with a block in every cell."}
          onClick={fillNine}
        >
          Fill nine roles from the active 3x3 stamp
        </button>
      </div>
    </section>
  );
}
