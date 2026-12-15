import { CommitInput } from "../EncounterTableView.js";
import type { WildContestRow, WildTabProps } from "../wildTablesModel.js";

/** The contest tab: the bug-contest table's rows; the catch-all row's percent is never editable. */
export function ContestTab({ rows, tab }: { rows: WildContestRow[]; tab: WildTabProps }) {
  return <section className="encounter-editor__table" aria-label="Bug contest">
    <h3>Bug contest</h3>
    <table>
      <thead><tr><th>Row</th><th>Species</th><th>Min level</th><th>Max level</th><th>Percent</th></tr></thead>
      <tbody>
        {rows.map(row => {
          const name = `Bug contest row ${row.index + 1}`;
          const { percent, percentText, species, minLevel, maxLevel } = row;
          return <tr key={row.index}>
            <td>{row.index + 1}</td>
            <td><CommitInput label={`${name} species`} list={tab.speciesListId} value={species.value} disabled={tab.disabled}
              onCommit={v => tab.commitText(species, "species", v)} /></td>
            <td><CommitInput label={`${name} min level`} type="number" min={1} max={100} value={minLevel.value} disabled={tab.disabled}
              onCommit={v => tab.commitNumber(minLevel, "level", v)} /></td>
            <td><CommitInput label={`${name} max level`} type="number" min={1} max={100} value={maxLevel.value} disabled={tab.disabled}
              onCommit={v => tab.commitNumber(maxLevel, "level", v)} /></td>
            <td>{percent
              ? <CommitInput label={`${name} percent`} type="number" min={0} max={100} value={percent.value} disabled={tab.disabled}
                  onCommit={v => tab.commitNumber(percent, "percent", v)} />
              : percentText}</td>
          </tr>;
        })}
      </tbody>
    </table>
    <p>The last row before the catch-all takes the remainder, so the percents sum to 100.</p>
  </section>;
}
