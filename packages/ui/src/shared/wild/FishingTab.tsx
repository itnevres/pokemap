import { CommitInput } from "../EncounterTableView.js";
import type { WildFishRod, WildFishingGroup, WildTabProps, WildTimeGroup } from "../wildTablesModel.js";

/** The day/nite editors of one TimeFishGroups row: a fishRod row that names it has no species of its own (E14). */
function TimeGroup({ heading, group, tab }: { heading: string; group: WildTimeGroup; tab: WildTabProps }) {
  const name = `${heading} time group ${group.index}`;
  return <div>
    <h4>{`Time group ${group.index}`}</h4>
    {group.usedBy && <p role="status">{group.usedBy}</p>}
    <label>Day species
      <CommitInput label={`${name} day species`} list={tab.speciesListId} value={group.day.species.value} disabled={tab.disabled}
        onCommit={v => tab.commitText(group.day.species, "species", v)} />
    </label>
    <label>Day level
      <CommitInput label={`${name} day level`} type="number" min={1} max={100} value={group.day.level.value} disabled={tab.disabled}
        onCommit={v => tab.commitNumber(group.day.level, "level", v)} />
    </label>
    <label>Night species
      <CommitInput label={`${name} night species`} list={tab.speciesListId} value={group.nite.species.value} disabled={tab.disabled}
        onCommit={v => tab.commitText(group.nite.species, "species", v)} />
    </label>
    <label>Night level
      <CommitInput label={`${name} night level`} type="number" min={1} max={100} value={group.nite.level.value} disabled={tab.disabled}
        onCommit={v => tab.commitNumber(group.nite.level, "level", v)} />
    </label>
  </div>;
}

function RodTable({ heading, rod, tab }: { heading: string; rod: WildFishRod; tab: WildTabProps }) {
  return <section aria-label={`${heading} ${rod.label}`}>
    <h4>{rod.label}</h4>
    <table>
      <thead><tr><th>Row</th><th>Species</th><th>Level</th><th>Probability</th></tr></thead>
      <tbody>
        {rod.rows.map(row => {
          const name = `${heading} ${rod.label} row ${row.index + 1}`;
          const { species, level, percent } = row;
          return <tr key={row.index}>
            <td>{row.index + 1}</td>
            <td>{species
              ? <CommitInput label={`${name} species`} list={tab.speciesListId} value={species.value} disabled={tab.disabled}
                  onCommit={v => tab.commitText(species, "species", v)} />
              : <span>{row.timeGroup === null ? "" : `time group ${row.timeGroup} (day / nite below)`}</span>}</td>
            <td>{level
              ? <CommitInput label={`${name} level`} type="number" min={1} max={100} value={level.value} disabled={tab.disabled}
                  onCommit={v => tab.commitNumber(level, "level", v)} />
              : null}</td>
            <td>{percent
              ? <CommitInput label={`${name} probability`} type="number" min={0} max={100} value={percent.value} disabled={tab.disabled}
                  onCommit={v => tab.commitNumber(percent, "probability", v)} />
              : row.percentText}</td>
          </tr>;
        })}
      </tbody>
    </table>
    <p>The last row takes the remainder, so the probabilities sum to 100.</p>
    {rod.percentSum !== null && <p role="status">
      {`sum of probabilities: ${rod.percentSum}`}{rod.percentSum !== 100 ? " (does not sum to 100)" : ""}
    </p>}
  </section>;
}

/** The fishing tab: one section per group (the map's own, then the swarm group when it has one). */
export function FishingTab({ groups, tab }: { groups: WildFishingGroup[]; tab: WildTabProps }) {
  return <>{groups.map(group => (
    <section key={group.heading} className="encounter-editor__table" aria-label={group.heading}>
      <h3>{group.heading}</h3>
      {group.usedBy && <p role="status">{group.usedBy}</p>}
      <label className="encounter-editor__rate">Bite chance (percent, 0 to 100)
        {group.chance.value === null
          ? <span role="status">{`${group.chance.rawText ?? "unknown"} (written another way, so it cannot be edited here)`}</span>
          : <CommitInput label={`${group.heading} bite chance`} type="number" min={0} max={100} value={group.chance.value} disabled={tab.disabled}
              onCommit={v => tab.commitNumber(group.chance, "chance", v)} />}
      </label>
      {group.rods.map(rod => <RodTable key={rod.label} heading={group.heading} rod={rod} tab={tab} />)}
      {group.timeGroups.map(t => <TimeGroup key={t.index} heading={group.heading} group={t} tab={tab} />)}
    </section>
  ))}</>;
}
