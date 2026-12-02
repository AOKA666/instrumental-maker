import type { ReactNode } from "react";

export type TableData = {
  caption?: string;
  columns: string[];
  rows: { cells: string[] }[];
  lastCheckedAt?: string;
};

/**
 * Shared data-table renderer. A table whose rows carry one cell more than the
 * header lists is a labelled table (leading row-label column); one whose rows
 * match the header count renders the header as-is.
 */
export function DataTable({ table }: { table: TableData }) {
  const cols = table.columns.length;
  const labeled = (table.rows[0]?.cells.length ?? 0) !== cols;
  const head = labeled ? ["", ...table.columns] : table.columns;
  const width = head.length;
  return (
    <div className="table-wrap">
      <table>
        {table.caption ? <caption>{table.caption}</caption> : null}
        <thead>
          <tr>
            {head.map((c, i) => (
              <th key={i} scope="col">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((r, ri) => (
            <tr key={ri}>
              {Array.from({ length: width }, (_, ci) => {
                const cell = r.cells[ci] ?? "";
                return labeled && ci === 0 ? (
                  // min-width keeps the row label on one line at narrow widths
                  // (the 390 px check): without it every word stacks per line.
                  <th key={ci} scope="row" style={{ minWidth: "10.5rem" }}>
                    {cell}
                  </th>
                ) : (
                  <td key={ci}>{cell}</td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One dated line beside a data table the copy stamps with lastCheckedAt. */
export function CheckedLine({ date, template }: { date: string; template: string }) {
  const shown = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
  const [before, after] = template.split("{date}");
  return (
    <p className="checked-line">
      {before}
      <time dateTime={date}>{shown}</time>
      {after}
    </p>
  );
}

export type { ReactNode };
