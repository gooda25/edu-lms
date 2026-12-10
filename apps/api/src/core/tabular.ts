import ExcelJS from "exceljs";

export type Table = { headers: string[]; rows: string[][] };

const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";
export const latinDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)));

// نوع الملف من محتواه (xlsx = zip يبدأ بـPK) مش من الامتداد أو الـmimetype
export const isXlsx = (buf: Buffer) => buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;

function splitCsvLine(text: string, delim: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      rows.push(row); row = [];
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function parseCsv(buf: Buffer): Table {
  let text = buf.toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // BOM بتاع Excel
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  // Excel العربي بيحفظ بفاصلة منقوطة أحيانًا
  const delim = [",", ";", "\t"].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const all = splitCsvLine(text, delim).filter((r) => r.some((c) => c.trim() !== ""));
  const [headers = [], ...rows] = all;
  return { headers: headers.map((h) => h.trim()), rows: rows.map((r) => r.map((c) => c.trim())) };
}

export async function parseXlsx(buf: Buffer): Promise<Table> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) return { headers: [], rows: [] };
  const out: string[][] = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = [];
    for (let i = 1; i <= ws.columnCount; i++) {
      const v = row.getCell(i).value as unknown;
      if (v == null) cells.push("");
      else if (v instanceof Date) cells.push(v.toISOString().slice(0, 10));
      else if (typeof v === "object" && "result" in (v as object)) cells.push(String((v as { result: unknown }).result ?? ""));
      else if (typeof v === "object" && "text" in (v as object)) cells.push(String((v as { text: unknown }).text));
      else cells.push(String(v).trim());
    }
    out.push(cells);
  });
  const [headers = [], ...rows] = out.filter((r) => r.some((c) => c !== ""));
  return { headers: headers.map((h) => h.trim()), rows };
}

export async function parseTable(buf: Buffer): Promise<Table> {
  return isXlsx(buf) ? parseXlsx(buf) : parseCsv(buf);
}

// حقن الصيغ: أي خلية بتبدأ بـ= + - @ بتتحوّل لنص
export const csvSafe = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);
export function toCsv(rows: string[][]): string {
  const esc = (v: string) => (/[",\n\r;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return "﻿" + rows.map((r) => r.map((c) => esc(csvSafe(c))).join(",")).join("\r\n");
}
