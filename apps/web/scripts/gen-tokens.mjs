// يولّد متغيرات CSS من docs/shared/design-tokens.json (المصدر الموحد للهوية). مفيش ألوان ثابتة في المكوّنات.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const tokens = JSON.parse(fs.readFileSync(path.join(here, "../../../docs/shared/design-tokens.json"), "utf8"));
const kebab = (k) => "--" + k.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase());
const block = (sel, obj) => `${sel} {\n${Object.entries(obj).map(([k, v]) => `  ${kebab(k)}: ${v};`).join("\n")}\n}\n`;
const css = [
  "/* ملف مولّد من design-tokens.json، متعدّلوش يدويًا */",
  block(':root, :root[data-theme="light"]', tokens.light),
  block(':root[data-theme="dark"]', { ...tokens.dark, pageBg: tokens.darkBackground }),
  `:root { --font-body: ${tokens.fonts.body}; --font-heading: ${tokens.fonts.heading}; }\n`,
].join("\n");
fs.writeFileSync(path.join(here, "../src/app/tokens.css"), css);
fs.writeFileSync(path.join(here, "../src/app/fonts-url.txt"), `https://fonts.googleapis.com/css2?${tokens.fonts.googleFonts}&display=swap`);
console.log("tokens.css generated");
