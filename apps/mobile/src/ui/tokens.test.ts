import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { TOKENS } from "./tokens";

describe("هوية التطبيق", () => {
  it("ألوان الفاتح والداكن مطابقة لملف الهوية الموحد", () => {
    const src = JSON.parse(fs.readFileSync(path.join(__dirname, "../../../../docs/shared/design-tokens.json"), "utf8"));
    expect(TOKENS.light).toEqual(src.light);
    expect(TOKENS.dark).toEqual(src.dark);
  });
});
