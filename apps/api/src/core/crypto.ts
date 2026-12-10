import crypto from "node:crypto";

// تشفير الحقول الحساسة (الرقم القومي): AES-256-GCM. المفتاح من متغير بيئة (Coolify) مش من الكود.
function key(): Buffer {
  const k = process.env.FIELD_ENC_KEY;
  const buf = k ? Buffer.from(k, "base64") : Buffer.alloc(0);
  if (buf.length !== 32) throw new Error("FIELD_ENC_KEY لازم يكون 32 بايت base64");
  return buf;
}

export function encryptField(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1.${iv.toString("base64")}.${c.getAuthTag().toString("base64")}.${enc.toString("base64")}`;
}

export function decryptField(blob: string): string {
  const [v, iv, tag, enc] = blob.split(".");
  if (v !== "v1" || !iv || !tag || !enc) throw new Error("bad ciphertext");
  const d = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(enc, "base64")), d.final()]).toString("utf8");
}

// بصمة ثابتة للمطابقة والبحث من غير فك التشفير (مفتاحها مشتق، مختلف عن مفتاح التشفير)
export function blindIndex(orgId: string, value: string): string {
  return crypto.createHmac("sha256", key()).update(`nid:${orgId}:${value}`).digest("hex");
}

// أرقام قومية مصرية: 14 رقم. الخليج ليه صيغ تانية، فالتحقق الصارم بيتظبط حسب الدولة لاحقًا.
export const normalizeNationalId = (v: string) => v.replace(/[\s-]/g, "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
