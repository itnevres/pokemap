import { CommitInput } from "../EncounterTableView.js";
import type { WildTabProps, WildTreemonList, WildTreemonTable } from "../wildTablesModel.js";

function ListEditor({ heading, list, tab }: { heading: string; list: WildTreemonList; tab: WildTabProps }) {
  const listLabel = list.list === "common" ? "Common" : "Rare";
  return <section aria-label={`${heading} ${listLabel}`}>
    <h4>{listLabel}</h4>
    <table>
      <thead><tr><th>Row</th><th>Species</th><th>Level</th><th>Percent</th></tr></thead>
      <tbody>
        {list.rows.map(row => {
          const name = `${heading} ${listLabel} row ${row.index + 1}`;
          const { percent, species, level } = row;
          // `percent` is null on the last row (the remainder).
          return <tr key={row.index}>
            <td>{row.index + 1}</td>
            <td><CommitInput label={`${name} species`} list={tab.speciesListId} value={species.value} disabled={tab.disabled}
              onCommit={v => tab.commitText(species, "species", v)} /></td>
            <td><CommitInput label={`${name} level`} type="number" min={1} max={100} value={level.value} disabled={tab.disabled}
              onCommit={v => tab.commitNumber(level, "level", v)} /></td>
            <td>{percent
              ? <CommitInput label={`${name} percent`} type="number" min={0} max={100} value={percent.value} disabled={tab.disabled}
                  onCommit={v => tab.commitNumber(percent, "percent", v)} />
              : row.percentText}</td>
          </tr>;
        })}
      </tbody>
    </table>
    <p>The last row takes the remainder, so the percents sum to 100.</p>
  </section>;
}

/** The headbutt tab: one section per table (tree, then rock), each pointing at one treemon set. */
export function TreemonTab({ tables, tab }: { tables: WildTreemonTable[]; tab: WildTabProps }) {
  return <>{tables.map(table => (
    <section key={table.kind} className="encounter-editor__table" aria-label={table.heading}>
      <h3>{table.heading}</h3>
      {table.usedBy && <p role="status">{table.usedBy}</p>}
      {table.sharesWith && <p role="status">{table.sharesWith}</p>}
      <label className="encounter-editor__rate">Set
        <CommitInput label={`${table.heading} set`} list={`wild-set-${table.kind}`} value={table.setConst} disabled={tab.disabled}
          onCommit={v => tab.commitText({ body: table.setBody }, "set", v)} />
        <datalist id={`wild-set-${table.kind}`}>{table.setOptions.map(option => <option key={option} value={option} />)}</datalist>
      </label>
      {table.yieldsNothing && <p role="status">this set yields no Pokemon</p>}
      {table.lists.map(list => <ListEditor key={list.list} heading={table.heading} list={list} tab={tab} />)}
    </section>
  ))}</>;
}
