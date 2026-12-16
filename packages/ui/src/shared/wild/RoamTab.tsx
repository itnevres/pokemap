import { CommitInput } from "../EncounterTableView.js";
import type { WildRoamRow, WildTabProps } from "../wildTablesModel.js";

/** The roamers tab: one section per `roam_map` row; the start map is read-only, every jump target is an input. */
export function RoamTab({ rows, tab }: { rows: WildRoamRow[]; tab: WildTabProps }) {
  return <>{rows.map(row => (
    <section key={row.index} className="encounter-editor__table" aria-label={`Roamers from ${row.startMap}`}>
      <h3>{`Roamers from ${row.startMap}`}</h3>
      {row.usedBy && <p role="status">{row.usedBy}</p>}
      <p role="status">{`Start map: ${row.startMap} (read-only)`}</p>
      <table>
        <thead><tr><th>Jump</th><th>Map</th></tr></thead>
        <tbody>
          {row.jumps.map(jump => {
            const { target } = jump;
            return <tr key={jump.jumpIndex}>
              <td>{jump.jumpIndex + 1}</td>
              <td><CommitInput label={`Roamers from ${row.startMap} jump ${jump.jumpIndex + 1}`} list={tab.mapListId}
                value={target.value} disabled={tab.disabled} onCommit={v => tab.commitText(target, "map", v)} /></td>
            </tr>;
          })}
        </tbody>
      </table>
    </section>
  ))}</>;
}
