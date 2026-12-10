import { useEffect, useRef, type JSX } from "react";
import type { EventOptions, NewTrainerChoice, TrainerParty } from "@pokemap/core/addEvent/types";
import { SelectField } from "./AddEventDialog.js";

export interface PartyMember { species: string; level: string; iv: string; item: string; moves: string[] }
export interface NewTrainerDraft { from: string; kind: string | null; loading: boolean; name: string; constant: string; constantEdited: boolean; party: PartyMember[] }
export const emptyDraft: NewTrainerDraft = { from: "", kind: null, loading: false, name: "", constant: "", constantEdited: false, party: [] };
export function deriveConstant(family: "gba" | "gbc", name: string): string {
  const value = name.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return value ? (family === "gba" ? "TRAINER_" : "") + value : "";
}
export function kindShape(family: "gba" | "gbc", kind: string): { item: boolean; moves: boolean; iv: boolean } {
  return family === "gba" ? { item: kind.startsWith("ITEM_"), moves: kind.endsWith("CUSTOM_MOVES"), iv: true }
    : { item: kind === "ITEM" || kind === "ITEM_MOVES", moves: kind === "MOVES" || kind === "ITEM_MOVES", iv: false };
}
export function draftFromParty(source: TrainerParty): { kind: string; party: PartyMember[] } {
  return { kind: source.kind, party: source.family === "gba" ? source.members.map(m => ({ species: m.species, level: String(m.lvl), iv: String(m.iv), item: m.heldItem ?? "", moves: m.moves ? [...m.moves] : ["", "", "", ""] }))
    : source.members.map(m => ({ species: m.species, level: String(m.level), iv: "", item: m.item ?? "", moves: m.moves ? [...m.moves] : ["", "", "", ""] })) };
}
export function draftProblem(family: "gba" | "gbc", draft: NewTrainerDraft, options: EventOptions): string | null {
  if (draft.name && !/^[A-Z0-9][A-Z0-9 .'-]{0,9}$/.test(draft.name)) return "Name must be 1 to 10 characters: A-Z, 0-9, space, . ' -";
  if (draft.constant && !(family === "gba" ? /^TRAINER_[A-Z0-9_]+$/ : /^[A-Z][A-Z0-9_]*$/).test(draft.constant)) return family === "gba" ? "Constant must be TRAINER_ followed by A-Z, 0-9 and _" : "Constant must start with A-Z and use only A-Z, 0-9 and _";
  if (draft.constant && options.trainers.some(t => (family === "gba" ? t.id : t.id.split(",")[1]) === draft.constant)) return `${draft.constant} is already used`;
  const shape = kindShape(family, draft.kind ?? "");
  if (draft.kind && (draft.party.length < 1 || draft.party.length > 6)) return "Party must have 1 to 6 members";
  for (const [i, member] of draft.party.entries()) {
    const n = i + 1;
    const validNumber = (v: string, min: number, max: number) => /^\d+$/.test(v) && Number.isInteger(Number(v)) && Number(v) >= min && Number(v) <= max;
    if (!validNumber(member.level, 1, 100)) return `Member ${n}: level must be 1 to 100`;
    if (shape.iv && !validNumber(member.iv, 0, 255)) return `Member ${n}: IV must be 0 to 255`;
    if (!member.species || !options.species.includes(member.species)) return `Member ${n}: choose a species`;
    if (shape.item && (!member.item || !options.items.includes(member.item))) return `Member ${n}: choose an item`;
    if (shape.moves && (member.moves.length !== 4 || member.moves.some(m => !m || !options.moves.includes(m)))) return `Member ${n}: choose all four moves`;
  }
  return null;
}
export function newTrainerChoice(family: "gba" | "gbc", draft: NewTrainerDraft): NewTrainerChoice {
  const shape = kindShape(family, draft.kind ?? "");
  const base = { from: draft.from, constant: draft.constant, name: draft.name };
  return family === "gba" ? { ...base, party: draft.party.map(m => ({ species: m.species, lvl: Number(m.level), iv: Number(m.iv), ...(shape.item ? { heldItem: m.item } : {}), ...(shape.moves ? { moves: [...m.moves] } : {}) })) }
    : { ...base, party: draft.party.map(m => ({ level: Number(m.level), species: m.species, ...(shape.item ? { item: m.item } : {}), ...(shape.moves ? { moves: [...m.moves] } : {}) })) };
}
export function TrainerPartyEditor({ family, options, draft, disabled, onChange, onPickSource }: { family: "gba" | "gbc"; options: EventOptions; draft: NewTrainerDraft; disabled: boolean; onChange(next: NewTrainerDraft): void; onPickSource(id: string): void }): JSX.Element {
  const shape = kindShape(family, draft.kind ?? "");
  // Removing the focused member unmounts its button; keep focus inside the dialog's tab trap.
  const fieldset = useRef<HTMLFieldSetElement>(null), refocus = useRef(false);
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    (fieldset.current?.querySelector<HTMLElement>('button[aria-label^="Remove member"]:not(:disabled)') ?? fieldset.current?.querySelector<HTMLElement>("button:not(:disabled)"))?.focus();
  }, [draft.party.length]);
  const updateMember = (index: number, patch: Partial<PartyMember>) => onChange({ ...draft, party: draft.party.map((m, i) => i === index ? { ...m, ...patch } : m) });
  const problem = draftProblem(family, draft, options);
  return <>
    <SelectField label="Copy from" options={options.trainers.map(t => t.id)} value={draft.from} disabled={disabled} onChange={onPickSource} optionLabel={id => { const t = options.trainers.find(t => t.id === id); return t ? t.label + (typeof t.copyable === "object" ? ` (unsupported: ${t.copyable.reason})` : "") : id; }} optionDisabled={id => typeof options.trainers.find(t => t.id === id)?.copyable === "object"} />
    <label>Trainer name<input aria-label="Trainer name" value={draft.name} disabled={disabled} onChange={e => { const name = e.target.value.toUpperCase(); onChange({ ...draft, name, constant: draft.constantEdited ? draft.constant : deriveConstant(family, name) }); }} /></label>
    <label>Trainer constant<input aria-label="Trainer constant" value={draft.constant} disabled={disabled} onChange={e => onChange({ ...draft, constant: e.target.value, constantEdited: true })} /></label>
    {draft.loading && <p role="status">Loading party...</p>}
    {!draft.loading && draft.kind && <fieldset ref={fieldset}><legend>Party</legend>{draft.party.map((member, i) => {
      const n = i + 1;
      return <div role="group" aria-label={`Member ${n}`} key={i}>
        <SelectField label={`Species ${n}`} options={options.species} value={member.species} disabled={disabled} onChange={species => updateMember(i, { species })} />
        <label>Level {n}<input type="number" aria-label={`Level ${n}`} value={member.level} disabled={disabled} onChange={e => updateMember(i, { level: e.target.value })} /></label>
        {shape.iv && <label>IV {n}<input type="number" aria-label={`IV ${n}`} value={member.iv} disabled={disabled} onChange={e => updateMember(i, { iv: e.target.value })} /></label>}
        {shape.item && <SelectField label={`Item ${n}`} options={options.items} value={member.item} disabled={disabled} onChange={item => updateMember(i, { item })} />}
        {shape.moves && [0, 1, 2, 3].map(slot => <SelectField key={slot} label={`Move ${n}.${slot + 1}`} options={options.moves} value={member.moves[slot] ?? ""} disabled={disabled} onChange={value => updateMember(i, { moves: member.moves.map((move, j) => j === slot ? value : move) })} />)}
        <button type="button" aria-label={`Remove member ${n}`} disabled={disabled || draft.party.length <= 1} onClick={() => { refocus.current = true; onChange({ ...draft, party: draft.party.filter((_, j) => j !== i) }); }}>Remove</button>
      </div>;
    })}<button type="button" disabled={disabled || draft.party.length >= 6 || !draft.party.length} onClick={() => { const last = draft.party.at(-1); if (last) onChange({ ...draft, party: [...draft.party, { ...last, moves: [...last.moves] }] }); }}>Add member</button></fieldset>}
    {problem && <p role="status" className="add-event-dialog__problem">{problem}</p>}
  </>;
}
