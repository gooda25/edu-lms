// نوع الملف من محتواه (مش من الـmimetype ولا الامتداد وحدهم). أي نوع مش معروف = مرفوض.
export type Sniffed = { mime: string; family: "pdf" | "image" | "video" | "audio" | "office" };

export function sniffType(buf: Buffer, filename = ""): Sniffed | null {
  const h = buf.subarray(0, 64);
  if (h.subarray(0, 5).toString("latin1") === "%PDF-") return { mime: "application/pdf", family: "pdf" };
  if (h.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: "image/png", family: "image" };
  if (h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff) return { mime: "image/jpeg", family: "image" };
  if (h.subarray(4, 8).toString("latin1") === "ftyp") return { mime: "video/mp4", family: "video" }; // mp4 وmov
  if (h[0] === 0x1a && h[1] === 0x45 && h[2] === 0xdf && h[3] === 0xa3) return { mime: "video/webm", family: "video" };
  if (h.subarray(0, 4).toString("latin1") === "OggS") return { mime: "audio/ogg", family: "audio" };
  if (h.subarray(0, 3).toString("latin1") === "ID3" || (h[0] === 0xff && (h[1]! & 0xe0) === 0xe0)) return { mime: "audio/mpeg", family: "audio" };
  // docx/pptx/xlsx = zip. بنقبلها بس لو الامتداد أوفيس وفيها [Content_Types].xml في الأول
  if (h[0] === 0x50 && h[1] === 0x4b && h[2] === 0x03 && h[3] === 0x04 && /\.(docx|pptx|xlsx)$/i.test(filename) && buf.subarray(0, 512).includes("[Content_Types].xml"))
    return { mime: "application/vnd.openxmlformats-officedocument", family: "office" };
  return null;
}

// اسم ملف آمن للتنزيل: من غير مسارات ولا رموز تحكم
export function safeFilename(name: string): string {
  const base = name.replace(/[\\/]/g, "_").replace(/[\u0000-\u001f\u007f"<>|:*?]/g, "").trim().slice(0, 150);
  return base || "file";
}
