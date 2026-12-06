/** Put the rows of an unfinished stream in time order and describe them, for `recover`. */

export interface RowStats {
  count: number;
  firstT: number | null;
  lastT: number | null;
  intervalMs: null;
}

const QUOTE = 0x22; // "
const NEWLINE = 0x0a; // \n

/** Split text into rows, keeping the line ends. CSV fields may contain quoted line breaks. */
export function splitRows(text: string, csv: boolean): string[] {
  const rows: string[] = [];
  let start = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (csv && c === QUOTE) quoted = !quoted;
    else if (c === NEWLINE && !quoted) {
      rows.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }
  return rows;
}

/** `t` is always the first column (CSV) or key (JSONL). */
function timeOf(row: string, csv: boolean): number {
  return csv ? Number.parseFloat(row) : (JSON.parse(row) as { t: number }).t;
}

export function mergeRows(text: string, csv: boolean): { text: string; stats: RowStats } {
  const rows = splitRows(text, csv).map((row) => ({ t: timeOf(row, csv), row }));
  rows.sort((a, b) => a.t - b.t);
  return {
    text: rows.map((r) => r.row).join(''),
    stats: {
      count: rows.length,
      firstT: rows[0]?.t ?? null,
      lastT: rows.at(-1)?.t ?? null,
      intervalMs: null,
    },
  };
}
