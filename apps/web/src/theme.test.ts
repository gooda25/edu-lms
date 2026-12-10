import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// قاعدة الهوية الموحدة: مفيش ألوان hex ولا rgb ثابتة جوه المكوّنات، كله متغيرات من design-tokens.json
const root = path.join(__dirname);
const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]));

describe("الهوية البصرية", () => {
  it("مفيش لون ثابت خارج tokens.css", () => {
    const bad = files(root).filter((f) => /\.(tsx?|css)$/.test(f) && !f.endsWith("tokens.css") && !f.endsWith(".test.ts"))
      .filter((f) => /#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(fs.readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
  });
  it("الواجهة مفيهاش الشرطة الطويلة في النصوص", () => {
    const bad = files(root).filter((f) => /\.tsx$/.test(f)).filter((f) => fs.readFileSync(f, "utf8").includes("—"));
    expect(bad).toEqual([]);
  });
  it("tokens.css فيه الفاتح والليلي", () => {
    const css = fs.readFileSync(path.join(root, "app/tokens.css"), "utf8");
    expect(css).toContain('data-theme="dark"');
    expect(css).toContain("--btn-pri: #3B82F6");
    expect(css).toContain("--btn-pri: #D4AF37");
  });
});
