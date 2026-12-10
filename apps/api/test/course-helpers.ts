import crypto from "node:crypto";
import request from "supertest";
import { prisma } from "../src/core/db";
import { app, auth, STRONG } from "./helpers";
import { csv, importFile, schoolFixture, STUDENT_HEADER } from "./people-helpers";

export async function activateLogin(code: string, email: string, password: string) {
  const f = await request(app).post("/api/auth/login").send({ orgId: code, email, password });
  return (await request(app).post("/api/auth/change-password").set(auth(f.body.accessToken)).send({ current: password, next: STRONG })).body.accessToken as string;
}

// مدرسة: معلمة (t1) ومعلم تاني (t2)، 3 طلاب (منى وليلى في 4/A، عمر في 1/B)، وأب (dad) لمنى وعمر، وأم لليلى
export async function courseWorld() {
  const o = await schoolFixture();
  const tr = await importFile(o.token, "teachers", csv([["name", "email"], ["معلمة أولى", "t1@x.test"], ["معلم ثان", "t2@x.test"]]));
  const row = (no: string, name: string, unit: string, g: string) => { const m: Record<string, string> = { studentNo: no, name, unit, guardian1Name: "ولي أمر " + no, guardian1Email: g }; return STUDENT_HEADER.map((h) => m[h] ?? ""); };
  const sr = await importFile(o.token, "students", csv([STUDENT_HEADER, row("1", "منى أحمد", "G4", "dad@x.test"), row("2", "عمر أحمد", "G1", "dad@x.test"), row("3", "ليلى حسن", "G4", "p3@x.test")]), "mode=commit&createMissingUnits=1");
  await importFile(o.token, "sections", csv([["courseCode", "courseName", "term", "sectionName", "staff"], ["M4", "رياضيات", "الترم الأول", "4/A", "t1@x.test"], ["S1", "علوم", "الترم الأول", "1/B", "t2@x.test"]]));
  await importFile(o.token, "enrollments", csv([["studentNo", "courseCode", "term", "sectionName"], ["1", "M4", "الترم الأول", "4/A"], ["3", "M4", "الترم الأول", "4/A"], ["2", "S1", "الترم الأول", "1/B"]]));
  const users = Object.fromEntries((await prisma.user.findMany({ where: { orgId: o.orgId } })).map((u) => [u.email, u]));
  const cred = (e: string) => [...tr.body.credentials, ...sr.body.credentials].find((c: any) => c.email === e);
  const sections = Object.fromEntries((await prisma.section.findMany({ where: { orgId: o.orgId } })).map((s) => [s.name, s.id]));
  const studentId = Object.fromEntries((await prisma.studentProfile.findMany({ where: { orgId: o.orgId } })).map((p) => [p.studentNo, p.userId]));
  const emailOf = async (no: string) => (await prisma.user.findUniqueOrThrow({ where: { id: studentId[no]! } })).email;
  const login = (e: string) => activateLogin(o.code, e, cred(e).password);
  return { o, users, sections, studentId, emailOf, cred, login, A: sections["4/A"]!, B: sections["1/B"]! };
}

export const MP4 = (extra = 0) => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(12 + extra, 1)]);
export const PDF = (extra = 0) => Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(100 + extra, 65)]);

// رفع كامل على أجزاء بالـAPI
export async function uploadFile(token: string, sectionId: string, purpose: "lesson" | "submission", filename: string, data: Buffer, chunk = 3 * 1024 * 1024) {
  const init = await request(app).post("/api/uploads").set(auth(token)).send({ filename, size: data.length, purpose, sectionId });
  if (init.status !== 201) return { init };
  const id = init.body.id as string;
  for (let i = 0; i < init.body.chunks; i++) {
    const r = await request(app).put(`/api/uploads/${id}/chunks/${i}`).set(auth(token)).set("content-type", "application/octet-stream").send(data.subarray(i * chunk, (i + 1) * chunk));
    if (r.status !== 200) return { init, chunk: r };
  }
  const done = await request(app).post(`/api/uploads/${id}/complete`).set(auth(token)).send({});
  return { init, done, id, fileId: done.body?.result?.fileId as string | undefined };
}
void crypto;
