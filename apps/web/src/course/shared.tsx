"use client";
import { useState } from "react";
import { api } from "@/lib/api";
import { usePrefs } from "@/lib/prefs";

export type Role = "editor" | "grader" | "student" | "guardian";
export type Ctx = { sectionId: string; role: Role; locale: string; setErr: (m: string | null) => void; setOk: (m: string | null) => void };
export const isStaff = (r: Role) => r === "editor" || r === "grader";

// فتح ملف محمي: رابط موقّع قصير ثم تنزيل أو عرض
export async function openFile(fileId: string, locale: string) {
  const l = await api(`/files/${fileId}/link`, { locale });
  window.open(l.url, "_blank", "noopener");
}

export function FileView({ fileId, kind, locale }: { fileId: string; kind: string; locale: string }) {
  const { t } = usePrefs();
  const [url, setUrl] = useState<string | null>(null);
  const [mime, setMime] = useState("");
  const load = async () => { const l = await api(`/files/${fileId}/link`, { locale }); setUrl(l.url); setMime(l.mime); };
  if (!url) return <button onClick={load}>{kind === "video" ? t("تشغيل الفيديو", "Play video") : kind === "audio" ? t("تشغيل التعليق الصوتي", "Play voice feedback") : t("فتح الملف", "Open file")}</button>;
  if (mime.startsWith("video/")) return <video src={url} controls style={{ width: "100%", maxWidth: 640 }} />;
  if (mime.startsWith("audio/")) return <audio src={url} controls style={{ width: "100%", maxWidth: 420 }} />;
  return <a href={url} target="_blank" rel="noopener noreferrer">{t("تنزيل أو عرض", "Download or view")}</a>;
}

export const fmt = (d: string | null | undefined, locale: string) => (d ? new Date(d).toLocaleString(locale) : "-");
