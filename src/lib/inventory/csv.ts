export const requiredColumns = ["tracking_number", "name", "pmb", "package_type", "receipt_date"] as const;
export type CsvRow = Record<(typeof requiredColumns)[number], string> & { row: number; receiving_session_id?: string };
export type ImportResult = CsvRow & { status: "imported" | "duplicate" | "invalid"; reason: string };

// Preserve tracking numbers as strings, quotes, commas and multiline fields.
export function parsePackageCsv(input: string): { rows: CsvRow[]; empty: number } {
  const data = input.replace(/^\uFEFF/, "");
  const records: { values: string[]; row: number }[] = [];
  let field = "", fields: string[] = [], quoted = false, line = 1, start = 1;
  function endRow() {
    records.push({ values: [...fields, field], row: start });
    fields = []; field = ""; start = line + 1;
  }
  for (let i = 0; i < data.length; i++) {
    const c = data[i];
    if (c === '"') {
      if (quoted && data[i + 1] === '"') { field += '"'; i++; }
      else if (quoted) quoted = false;
      else if (!field) quoted = true;
      else throw new Error("Invalid CSV quote at row " + line);
    } else if (c === "," && !quoted) { fields.push(field); field = ""; }
    else if ((c === "\n" || c === "\r") && !quoted) {
      if (c === "\r" && data[i + 1] === "\n") i++;
      endRow(); line++;
    } else { field += c; if (c === "\n") line++; }
  }
  if (quoted) throw new Error("Unclosed CSV quote.");
  if (field || fields.length) endRow();
  const header = records.shift()?.values.map(v => v.trim()) ?? [];
  if (requiredColumns.some(c => !header.includes(c))) throw new Error("CSV is missing required columns.");
  if (new Set(header).size !== header.length) throw new Error("CSV contains duplicate column names.");
  let empty = 0;
  const rows: CsvRow[] = [];
  for (const record of records) {
    if (!record.values.some(v => v.trim())) { empty++; continue; }
    if (record.values.length > header.length) throw new Error("Too many CSV fields at row " + record.row);
    rows.push({ row: record.row, tracking_number: (record.values[header.indexOf("tracking_number")] ?? "").trim(),
      name: (record.values[header.indexOf("name")] ?? "").trim(), pmb: (record.values[header.indexOf("pmb")] ?? "").trim(),
      package_type: (record.values[header.indexOf("package_type")] ?? "").trim().toUpperCase(),
      receipt_date: (record.values[header.indexOf("receipt_date")] ?? "").trim(),
      receiving_session_id: (record.values[header.indexOf("receiving_session_id")] ?? "").trim() });
  }
  return { rows, empty };
}
export function trackingKey(value: string) { return value.replace(/\s+/g, "").toUpperCase(); }
export function summarizeImport(rows: ImportResult[], empty: number) {
  return { total: rows.length, imported: rows.filter(r => r.status === "imported").length,
    duplicates: rows.filter(r => r.status === "duplicate"), invalid: rows.filter(r => r.status === "invalid"), empty };
}
export function scanDecision<T extends {id: string; pmb: string; state: string}>(scanned: T[], next: T) {
  if (next.state !== "pending") return "unavailable";
  if (scanned.some(p => p.id === next.id)) return "duplicate";
  return scanned.length && scanned[scanned.length - 1].pmb !== next.pmb ? "confirm" : "add";
}
