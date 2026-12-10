import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { latinDigits, parseTable, toCsv } from "../src/core/tabular";

describe("قراءة الملفات", () => {
  it("CSV: BOM وفاصلة منقوطة وعلامات اقتباس وأسطر جوه الخلية", async () => {
    const csv = "﻿اسم;كود\r\n\"علي، أحمد\";12\r\n\"سطر\nمزدوج\";13\r\n\r\n";
    const t = await parseTable(Buffer.from(csv));
    expect(t.headers).toEqual(["اسم", "كود"]);
    expect(t.rows).toEqual([["علي، أحمد", "12"], ["سطر\nمزدوج", "13"]]);
  });

  it("XLSX: بيتعرف عليه من المحتوى حتى لو اسمه csv، والأرقام والتواريخ نصوص", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("s");
    ws.addRow(["studentNo", "birthDate", "name"]);
    ws.addRow([1001, new Date(Date.UTC(2015, 4, 3)), "منى"]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const t = await parseTable(buf);
    expect(t.rows).toEqual([["1001", "2015-05-03", "منى"]]);
  });

  it("التصدير بيحمي من حقن الصيغ", () => {
    const out = toCsv([["a", "=cmd()"], ["+1", "x,y"]]);
    expect(out).toContain("'=cmd()");
    expect(out).toContain("'+1");
    expect(out).toContain('"x,y"');
  });

  it("الأرقام العربية بتتحوّل", () => {
    expect(latinDigits("٢٠٢٦-١٢-١٠")).toBe("2026-12-10");
  });
});
