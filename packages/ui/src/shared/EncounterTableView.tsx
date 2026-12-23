import { useRef, useState } from "react";
import type { EncounterRow, EncounterTable, SlotField } from "./encounterModel.js";

/** A native input that sends its value on blur or Enter (one change = one undo step), not on every keystroke. */
export function CommitInput({ label, value, type = "text", list, disabled, min, max, onCommit }: {
  label: string; value: string | number; type?: "text" | "number"; list?: string; disabled: boolean; min?: number; max?: number;
  onCommit(value: string): void;
}) {
  const shown = String(value);
  const [draft, setDraft] = useState(shown);
  const [staged, setStaged] = useState(shown);
  // The server's staged value wins: a refused or reloaded edit puts the shown value back.
  // Done while rendering, not in an effect: an effect also runs after the mount and could wipe a value typed before it.
  if (staged !== shown) { setStaged(shown); setDraft(shown); }
  // The request that Enter starts disables this input, and Chrome then blurs it while `shown` is still the old value.
  // That blur must not send the same draft a second time; typing again clears the mark.
  const entered = useRef<string | null>(null);
  const commit = () => { if (draft !== shown) onCommit(draft); };
  return <input aria-label={label} type={type} list={list} min={min} max={max} value={draft} disabled={disabled}
    onChange={e => { entered.current = null; setDraft(e.target.value); }} onBlur={() => { if (entered.current !== draft) commit(); }}
    onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); entered.current = draft; commit(); } }} />;
}

/** The percent cell exactly as the server's staged payload reports it (E8); blank without weights. */
export function percentText(row: EncounterRow): string {
  if (row.unreachable) return "unreachable (no weight)";
  if (row.percent === null) return "";
  return `${row.percent}%${row.percentOf ? ` ${row.percentOf}` : ""}`;
}

export interface TableViewProps {
  table: EncounterTable;
  speciesListId: string;
  disabled: boolean;
  onSlot(table: EncounterTable, slot: number, field: SlotField, value: string): void;
  onRate(table: EncounterTable, value: string): void;
}

export function EncounterTableView({ table, speciesListId, disabled, onSlot, onRate }: TableViewProps) {
  const single = table.rows.every(r => r.max === null);
  const title = table.tab ? `${table.label}, ${table.tab.label}` : table.label;
  const rate = table.rate;
  return <section className="encounter-editor__table" aria-label={title}>
    <h3>{title}</h3>
    {rate && (rate.value === null
      ? <p role="status">{`${rate.label}: ${rate.rawText ?? "unknown"} (written another way, so it cannot be edited here)`}</p>
      : <label className="encounter-editor__rate">{rate.label}
        <CommitInput label={`${title} rate`} type="number" min={rate.min} max={rate.max} value={rate.value} disabled={disabled} onCommit={v => onRate(table, v)} />
      </label>)}
    <table>
      <thead><tr><th>Slot</th><th>Species</th><th>{single ? "Level" : "Min level"}</th>{!single && <th>Max level</th>}<th>Chance</th></tr></thead>
      <tbody>
        {table.rows.map(row => {
          const group = table.groups.find(g => g.from === row.slot);
          const name = `${title} slot ${row.slot + 1}`;
          return [
            group && <tr key={`rod-${group.from}`} className="encounter-editor__rod"><th colSpan={single ? 4 : 5} scope="rowgroup">{`${group.label} (slots ${group.from + 1} to ${group.from + group.count})`}</th></tr>,
            <tr key={row.slot} className={group ? "encounter-editor__rod-first" : undefined}>
              <td>{row.slot + 1}</td>
              <td><CommitInput label={`${name} species`} list={speciesListId} value={row.species} disabled={disabled} onCommit={v => onSlot(table, row.slot, "species", v)} /></td>
              <td><CommitInput label={`${name} ${single ? "level" : "min level"}`} type="number" min={1} max={100} value={row.min} disabled={disabled} onCommit={v => onSlot(table, row.slot, single ? "level" : "min", v)} /></td>
              {!single && <td><CommitInput label={`${name} max level`} type="number" min={1} max={100} value={row.max ?? row.min} disabled={disabled} onCommit={v => onSlot(table, row.slot, "max", v)} /></td>}
              <td className={row.unreachable ? "encounter-editor__unreachable" : undefined}>{percentText(row)}</td>
            </tr>,
          ];
        })}
      </tbody>
    </table>
  </section>;
}
