import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { EventOptions } from "@pokemap/core/addEvent/types";
import {
  TrainerPartyEditor, deriveConstant, draftFromParty, draftProblem, emptyDraft, kindShape, newTrainerChoice,
  type NewTrainerDraft, type PartyMember,
} from "../../src/shared/TrainerPartyEditor.js";

afterEach(() => cleanup());

const MOVES = { gba: ["MOVE_TACKLE", "MOVE_BITE", "MOVE_LEER", "MOVE_TAIL_WHIP"], gbc: ["TACKLE", "BITE", "LEER", "TAIL_WHIP"] };

function project(family: "gba" | "gbc"): EventOptions {
  const gba = family === "gba";
  return {
    family, sprites: [], movements: [], flags: [], vars: [], items: gba ? ["ITEM_POTION"] : ["POTION"],
    trainers: gba
      ? [{ id: "TRAINER_RICK", label: "Rick" }, { id: "TRAINER_OLD", label: "Old" }, { id: "TRAINER_BAD", label: "Bad", copyable: { reason: "unsaved" } }]
      : [{ id: "YOUNGSTER,JOEY1", label: "Joey" }, { id: "YOUNGSTER,OLD", label: "Old" }, { id: "YOUNGSTER,BAD", label: "Bad", copyable: { reason: "unsaved" } }],
    bgTypes: [], facings: [], secretBases: [], palettes: [], maps: [], objectCap: 0, freeFlagSlots: 0, freeVarSlots: 0,
    species: gba ? ["SPECIES_A", "SPECIES_B"] : ["RATTATA", "PIDGEY"], moves: MOVES[family],
    ...(gba ? { trainerHeadroom: 5 } : {}),
  };
}

const blankMoves = () => ["", "", "", ""];
function member(family: "gba" | "gbc", over: Partial<PartyMember> = {}): PartyMember {
  return family === "gba"
    ? { species: "SPECIES_A", level: "5", iv: "10", item: "", moves: blankMoves(), ...over }
    : { species: "RATTATA", level: "5", iv: "", item: "", moves: blankMoves(), ...over };
}
function draft(family: "gba" | "gbc", over: Partial<NewTrainerDraft> = {}): NewTrainerDraft {
  return {
    ...emptyDraft,
    from: family === "gba" ? "TRAINER_OLD" : "YOUNGSTER,OLD",
    kind: family === "gba" ? "NO_ITEM_DEFAULT_MOVES" : "NORMAL",
    name: "ROOKIE", constant: family === "gba" ? "TRAINER_ROOKIE" : "ROOKIE",
    party: [member(family)], ...over,
  };
}
const problem = (family: "gba" | "gbc", over: Partial<NewTrainerDraft> = {}, party?: PartyMember[]) =>
  draftProblem(family, draft(family, { ...over, ...(party ? { party } : {}) }), project(family));
const NAME_RULE = "Name must be 1 to 10 characters: A-Z, 0-9, space, . ' -";

function Harness(props: { family: "gba" | "gbc"; initial: NewTrainerDraft; onPick(id: string): void }) {
  const [value, setValue] = useState(props.initial);
  return <TrainerPartyEditor family={props.family} options={project(props.family)} draft={value} disabled={false} onChange={setValue} onPickSource={props.onPick} />;
}
function mount(family: "gba" | "gbc", initial: NewTrainerDraft, onPick = vi.fn()) {
  return render(<Harness family={family} initial={initial} onPick={onPick} />);
}
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const addMember = () => screen.getByRole("button", { name: "Add member" }) as HTMLButtonElement;
const removeMember = (n: number) => screen.getByRole("button", { name: `Remove member ${n}` }) as HTMLButtonElement;
const members = () => screen.queryAllByRole("group", { name: /^Member \d+$/ });
const inputValue = (label: string) => (screen.getByLabelText(label) as HTMLInputElement).value;

describe("deriveConstant", () => {
  it("GBA prefixes TRAINER_ and GBC has no prefix", () => {
    expect(deriveConstant("gba", "Rick")).toBe("TRAINER_RICK");
    expect(deriveConstant("gbc", "Rick")).toBe("RICK");
  });
  it("turns each run of punctuation or spaces into one underscore and trims the ends", () => {
    expect(deriveConstant("gba", "Mr. Rick's  Team!")).toBe("TRAINER_MR_RICK_S_TEAM");
    expect(deriveConstant("gbc", "Mr. Rick's  Team!")).toBe("MR_RICK_S_TEAM");
    expect(deriveConstant("gbc", "rick 2")).toBe("RICK_2");
  });
  it("an empty name gives an empty constant", () => {
    expect(deriveConstant("gba", "")).toBe("");
    expect(deriveConstant("gbc", "")).toBe("");
  });
});

describe("kindShape", () => {
  it("describes all eight party kinds", () => {
    expect(kindShape("gba", "NO_ITEM_DEFAULT_MOVES")).toEqual({ item: false, moves: false, iv: true });
    expect(kindShape("gba", "ITEM_DEFAULT_MOVES")).toEqual({ item: true, moves: false, iv: true });
    expect(kindShape("gba", "NO_ITEM_CUSTOM_MOVES")).toEqual({ item: false, moves: true, iv: true });
    expect(kindShape("gba", "ITEM_CUSTOM_MOVES")).toEqual({ item: true, moves: true, iv: true });
    expect(kindShape("gbc", "NORMAL")).toEqual({ item: false, moves: false, iv: false });
    expect(kindShape("gbc", "MOVES")).toEqual({ item: false, moves: true, iv: false });
    expect(kindShape("gbc", "ITEM")).toEqual({ item: true, moves: false, iv: false });
    expect(kindShape("gbc", "ITEM_MOVES")).toEqual({ item: true, moves: true, iv: false });
  });
  it("GBC never has an IV field", () => {
    for (const kind of ["NORMAL", "MOVES", "ITEM", "ITEM_MOVES"]) expect(kindShape("gbc", kind).iv).toBe(false);
  });
});

describe("draftFromParty", () => {
  it("GBA ITEM_CUSTOM_MOVES keeps the item and the four moves, numbers as strings", () => {
    const moves = ["MOVE_TACKLE", "MOVE_BITE", "MOVE_LEER", "MOVE_TAIL_WHIP"];
    const result = draftFromParty({ family: "gba", id: "TRAINER_OLD", kind: "ITEM_CUSTOM_MOVES", members: [{ species: "SPECIES_A", lvl: 5, iv: 10, heldItem: "ITEM_POTION", moves }] });
    expect(result).toEqual({ kind: "ITEM_CUSTOM_MOVES", party: [{ species: "SPECIES_A", level: "5", iv: "10", item: "ITEM_POTION", moves }] });
  });
  it("GBA NO_ITEM_DEFAULT_MOVES gives an empty item and four empty moves when absent", () => {
    const result = draftFromParty({ family: "gba", id: "TRAINER_OLD", kind: "NO_ITEM_DEFAULT_MOVES", members: [{ species: "SPECIES_A", lvl: 5, iv: 10 }] });
    expect(result.kind).toBe("NO_ITEM_DEFAULT_MOVES");
    expect(result.party[0]).toMatchObject({ species: "SPECIES_A", level: "5", iv: "10", item: "", moves: ["", "", "", ""] });
  });
  it("GBC ITEM_MOVES keeps the item and moves", () => {
    const moves = ["TACKLE", "BITE", "LEER", "TAIL_WHIP"];
    const result = draftFromParty({ family: "gbc", id: "YOUNGSTER,OLD", kind: "ITEM_MOVES", members: [{ level: 7, species: "PIDGEY", item: "POTION", moves }] });
    expect(result.kind).toBe("ITEM_MOVES");
    expect(result.party[0]).toMatchObject({ species: "PIDGEY", level: "7", item: "POTION", moves });
  });
  it("GBC NORMAL gives an empty item and four empty moves when absent", () => {
    const result = draftFromParty({ family: "gbc", id: "YOUNGSTER,OLD", kind: "NORMAL", members: [{ level: 5, species: "RATTATA" }] });
    expect(result.kind).toBe("NORMAL");
    expect(result.party[0]).toMatchObject({ species: "RATTATA", level: "5", item: "", moves: ["", "", "", ""] });
  });
});

describe("draftProblem", () => {
  it.each(["gba", "gbc"] as const)("%s: a valid draft has no problem", family => {
    expect(problem(family)).toBeNull();
  });
  it.each(["gba", "gbc"] as const)("%s: a loaded party outside 1 to 6 members is a problem", family => {
    expect(problem(family, {}, [])).toBe("Party must have 1 to 6 members");
    expect(problem(family, {}, Array.from({ length: 7 }, () => member(family)))).toBe("Party must have 1 to 6 members");
    expect(problem(family, {}, Array.from({ length: 6 }, () => member(family)))).toBeNull();
    expect(draftProblem(family, { ...emptyDraft }, project(family))).toBeNull();
  });
  it.each(["gba", "gbc"] as const)("%s: a name outside the rule is reported first", family => {
    expect(problem(family, { name: "ROCKET_GRUNT" })).toBe(NAME_RULE);
    expect(problem(family, { name: "ABCDEFGHIJK" })).toBe(NAME_RULE);
    expect(problem(family, { name: "rick" })).toBe(NAME_RULE);
    expect(problem(family, { name: "bad!", party: [member(family, { level: "0" })] })).toBe(NAME_RULE);
  });
  it.each(["gba", "gbc"] as const)("%s: the longest legal name and punctuation inside the rule pass", family => {
    expect(problem(family, { name: "ABCDEFGHIJ" })).toBeNull();
    expect(problem(family, { name: "R. JONES-2" })).toBeNull();
  });
  it.each(["gba", "gbc"] as const)("%s: an empty name keeps no message", family => {
    expect(problem(family, { name: "" })).toBeNull();
  });
  it("GBA constant must be TRAINER_ followed by A-Z, 0-9 and _", () => {
    const message = "Constant must be TRAINER_ followed by A-Z, 0-9 and _";
    expect(problem("gba", { constant: "RICK" })).toBe(message);
    expect(problem("gba", { constant: "TRAINER_" })).toBe(message);
    expect(problem("gba", { constant: "TRAINER_rick" })).toBe(message);
    expect(problem("gba", { constant: "TRAINER_ROOKIE_2" })).toBeNull();
  });
  it("GBC constant must start with A-Z and use only A-Z, 0-9 and _", () => {
    const message = "Constant must start with A-Z and use only A-Z, 0-9 and _";
    expect(problem("gbc", { constant: "rick" })).toBe(message);
    expect(problem("gbc", { constant: "1ABC" })).toBe(message);
    expect(problem("gbc", { constant: "_ABC" })).toBe(message);
    expect(problem("gbc", { constant: "ROOKIE_2" })).toBeNull();
  });
  it("GBA constant equal to any trainer id is taken", () => {
    expect(problem("gba", { constant: "TRAINER_OLD" })).toBe("TRAINER_OLD is already used");
  });
  it("GBC constant equal to the part after the comma of any trainer id is taken", () => {
    expect(problem("gbc", { constant: "OLD" })).toBe("OLD is already used");
    expect(problem("gbc", { constant: "JOEY1" })).toBe("JOEY1 is already used");
  });
  it.each(["gba", "gbc"] as const)("%s: an empty constant keeps no message", family => {
    expect(problem(family, { constant: "" })).toBeNull();
  });
  it.each(["gba", "gbc"] as const)("%s: level must be an integer 1 to 100", family => {
    const at = (level: string) => problem(family, {}, [member(family, { level })]);
    expect(at("0")).toBe("Member 1: level must be 1 to 100");
    expect(at("1")).toBeNull();
    expect(at("100")).toBeNull();
    expect(at("101")).toBe("Member 1: level must be 1 to 100");
    expect(at("2.5")).toBe("Member 1: level must be 1 to 100");
  });
  it("reports the level of the member that is wrong", () => {
    expect(problem("gba", {}, [member("gba"), member("gba", { level: "0" })])).toBe("Member 2: level must be 1 to 100");
  });
  it("GBA IV must be an integer 0 to 255", () => {
    const at = (iv: string) => problem("gba", {}, [member("gba", { iv })]);
    expect(at("-1")).toBe("Member 1: IV must be 0 to 255");
    expect(at("0")).toBeNull();
    expect(at("255")).toBeNull();
    expect(at("256")).toBe("Member 1: IV must be 0 to 255");
  });
  it("GBC ignores any iv", () => {
    expect(problem("gbc", {}, [member("gbc", { iv: "999" })])).toBeNull();
  });
  it.each(["gba", "gbc"] as const)("%s: species must be chosen from the list", family => {
    expect(problem(family, {}, [member(family, { species: "" })])).toBe("Member 1: choose a species");
    expect(problem(family, {}, [member(family, { species: "NOPE_NOPE" })])).toBe("Member 1: choose a species");
  });
  it.each(["gba", "gbc"] as const)("%s: an item kind needs an item from the list", family => {
    const kind = family === "gba" ? "ITEM_DEFAULT_MOVES" : "ITEM";
    const item = family === "gba" ? "ITEM_POTION" : "POTION";
    expect(problem(family, { kind }, [member(family, { item: "" })])).toBe("Member 1: choose an item");
    expect(problem(family, { kind }, [member(family, { item: "ITEM_NOPE" })])).toBe("Member 1: choose an item");
    expect(problem(family, { kind }, [member(family, { item })])).toBeNull();
  });
  it.each(["gba", "gbc"] as const)("%s: a move kind needs all four moves from the list", family => {
    const kind = family === "gba" ? "NO_ITEM_CUSTOM_MOVES" : "MOVES";
    const [a, b, c, d] = MOVES[family];
    expect(problem(family, { kind }, [member(family, { moves: [a!, "", c!, d!] })])).toBe("Member 1: choose all four moves");
    expect(problem(family, { kind }, [member(family, { moves: [a!, b!, c!, "NOPE"] })])).toBe("Member 1: choose all four moves");
    expect(problem(family, { kind }, [member(family, { moves: [a!, b!, c!, d!] })])).toBeNull();
  });
  it("orders level before species, species before item, item before moves", () => {
    expect(problem("gba", {}, [member("gba", { level: "0", species: "" })])).toBe("Member 1: level must be 1 to 100");
    expect(problem("gba", { kind: "ITEM_DEFAULT_MOVES" }, [member("gba", { species: "", item: "" })])).toBe("Member 1: choose a species");
    expect(problem("gba", { kind: "ITEM_CUSTOM_MOVES" }, [member("gba", { item: "", moves: ["", "", "", ""] })])).toBe("Member 1: choose an item");
    expect(problem("gba", {}, [member("gba", { iv: "300", species: "" })])).toBe("Member 1: IV must be 0 to 255");
  });
  it("orders a constant collision before a bad level", () => {
    expect(problem("gba", { constant: "TRAINER_OLD" }, [member("gba", { level: "0" })])).toBe("TRAINER_OLD is already used");
  });
});

describe("newTrainerChoice", () => {
  it("GBA without held item or moves sends only from, constant, name and numbers", () => {
    const choice = newTrainerChoice("gba", draft("gba", { from: "TRAINER_OLD", constant: "TRAINER_NEWONE", name: "NEWONE", party: [member("gba", { species: "SPECIES_B", level: "7", iv: "12" })] }));
    expect(choice).toStrictEqual({ from: "TRAINER_OLD", constant: "TRAINER_NEWONE", name: "NEWONE", party: [{ species: "SPECIES_B", lvl: 7, iv: 12 }] });
  });
  it("GBA with an item and moves adds heldItem and the four moves", () => {
    const moves = ["MOVE_TACKLE", "MOVE_BITE", "MOVE_LEER", "MOVE_TAIL_WHIP"];
    const choice = newTrainerChoice("gba", draft("gba", { kind: "ITEM_CUSTOM_MOVES", constant: "TRAINER_NEWONE", name: "NEWONE", party: [member("gba", { item: "ITEM_POTION", moves })] }));
    expect(choice).toStrictEqual({ from: "TRAINER_OLD", constant: "TRAINER_NEWONE", name: "NEWONE", party: [{ species: "SPECIES_A", lvl: 5, iv: 10, heldItem: "ITEM_POTION", moves }] });
  });
  it("GBC NORMAL sends the bare constant with level and species only", () => {
    const choice = newTrainerChoice("gbc", draft("gbc", { from: "YOUNGSTER,OLD", constant: "NEWONE", name: "NEWONE", party: [member("gbc", { species: "PIDGEY", level: "9" })] }));
    expect(choice).toStrictEqual({ from: "YOUNGSTER,OLD", constant: "NEWONE", name: "NEWONE", party: [{ level: 9, species: "PIDGEY" }] });
  });
  it("GBC ITEM_MOVES adds item and moves", () => {
    const moves = ["TACKLE", "BITE", "LEER", "TAIL_WHIP"];
    const choice = newTrainerChoice("gbc", draft("gbc", { kind: "ITEM_MOVES", from: "YOUNGSTER,OLD", constant: "NEWONE", name: "NEWONE", party: [member("gbc", { item: "POTION", moves })] }));
    expect(choice).toStrictEqual({ from: "YOUNGSTER,OLD", constant: "NEWONE", name: "NEWONE", party: [{ level: 5, species: "RATTATA", item: "POTION", moves }] });
  });
});

for (const family of ["gba", "gbc"] as const) describe(`${family} TrainerPartyEditor`, () => {
  const kinds: [string, boolean, boolean][] = family === "gba"
    ? [["NO_ITEM_DEFAULT_MOVES", false, false], ["ITEM_DEFAULT_MOVES", true, false], ["NO_ITEM_CUSTOM_MOVES", false, true], ["ITEM_CUSTOM_MOVES", true, true]]
    : [["NORMAL", false, false], ["ITEM", true, false], ["MOVES", false, true], ["ITEM_MOVES", true, true]];
  const source = family === "gba" ? "TRAINER_OLD" : "YOUNGSTER,OLD";

  it("Add member copies the last member and stops at six", () => {
    mount(family, draft(family));
    change("Level 1", "9");
    fireEvent.click(addMember());
    expect(inputValue("Level 2")).toBe("9");
    for (let i = 0; i < 4; i++) fireEvent.click(addMember());
    expect(members()).toHaveLength(6);
    expect(addMember().disabled).toBe(true);
  });

  it("removing the focused member keeps focus inside the Party fieldset", () => {
    mount(family, draft(family, { party: [member(family), member(family)] }));
    removeMember(2).focus(); fireEvent.click(removeMember(2));
    expect(document.activeElement).not.toBe(document.body);
    expect(screen.getByRole("group", { name: "Member 1" }).closest("fieldset")!.contains(document.activeElement)).toBe(true);
  });

  it("Remove member stops at one member", () => {
    mount(family, draft(family, { party: [member(family), member(family)] }));
    expect(members()).toHaveLength(2);
    fireEvent.click(removeMember(2));
    expect(members()).toHaveLength(1);
    expect(removeMember(1).disabled).toBe(true);
  });

  it.each(kinds)("member fields for kind %s: IV, item and moves appear only where the kind has them", (kind, item, moves) => {
    mount(family, draft(family, { kind, party: [member(family)] }));
    expect(screen.queryByLabelText("Species 1")).not.toBeNull();
    expect(screen.queryByLabelText("Level 1")).not.toBeNull();
    expect(screen.queryByLabelText("IV 1") !== null).toBe(family === "gba");
    expect(screen.queryByLabelText("Item 1") !== null).toBe(item);
    for (const slot of [1, 2, 3, 4]) expect(screen.queryByLabelText(`Move 1.${slot}`) !== null).toBe(moves);
  });

  it("typing a name derives the constant until the constant is edited", () => {
    mount(family, draft(family, { name: "", constant: "", constantEdited: false, party: [member(family)] }));
    change("Trainer name", "Rick Jones");
    expect(inputValue("Trainer constant")).toBe(family === "gba" ? "TRAINER_RICK_JONES" : "RICK_JONES");
    change("Trainer constant", family === "gba" ? "TRAINER_CUSTOM" : "CUSTOM");
    change("Trainer name", "Other One");
    expect(inputValue("Trainer constant")).toBe(family === "gba" ? "TRAINER_CUSTOM" : "CUSTOM");
    expect(inputValue("Trainer name")).toBe("OTHER ONE");
  });

  it("the name input forces upper case as typed", () => {
    mount(family, draft(family));
    change("Trainer name", "rick");
    expect(inputValue("Trainer name")).toBe("RICK");
  });

  it("an unsupported source is an option disabled with its reason, a copyable one is not", () => {
    mount(family, draft(family));
    const copy = screen.getByLabelText("Copy from") as HTMLSelectElement;
    const bad = [...copy.options].find(o => o.textContent === "Bad (unsupported: unsaved)");
    expect(bad).toBeDefined();
    expect(bad!.disabled).toBe(true);
    const ok = [...copy.options].find(o => o.textContent === "Old");
    expect(ok).toBeDefined();
    expect(ok!.disabled).toBe(false);
  });

  it("choosing a source calls onPickSource with its id", () => {
    const onPick = vi.fn();
    mount(family, draft(family, { kind: null, party: [] }), onPick);
    change("Copy from", source);
    expect(onPick).toHaveBeenCalledWith(source);
  });

  it("shows no party members before a source is picked", () => {
    mount(family, draft(family, { kind: null, party: [] }));
    expect(members()).toHaveLength(0);
  });

  it("shows the first problem in the status line and no line when valid", () => {
    const { unmount } = mount(family, draft(family, { name: "BAD!" }));
    expect(screen.getByRole("status").textContent).toBe(NAME_RULE);
    unmount();
    mount(family, draft(family));
    expect(screen.queryByRole("status")).toBeNull();
  });
});
