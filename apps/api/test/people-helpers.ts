import request from "supertest";
import { app, auth, makeOrg } from "./helpers";

export const csv = (rows: string[][]) => rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\n");

export async function importFile(token: string, kind: string, body: string | Buffer, query = "mode=commit", schoolId?: string) {
  return request(app).post(`/api/admin/import/${kind}?${query}${schoolId ? `&schoolId=${schoolId}` : ""}`).set(auth(token)).set("content-type", "text/csv").send(body);
}

export const STUDENT_HEADER = ["studentNo", "name", "unit", "email", "gender", "birthDate", "nationalId", "guardian1Name", "guardian1Email", "guardian1Phone", "guardian1Relation", "guardian2Name", "guardian2Email", "guardian2Phone", "guardian2Relation"];

// مدرسة جاهزة: سنة وترم وصف ومقرر
export async function schoolFixture(name = "A", email = "a@a.test") {
  const o = await makeOrg(name, email);
  const y = await request(app).post("/api/admin/academic/years").set(auth(o.token)).send({ name: "2026/2027", startsOn: "2026-09-01", endsOn: "2027-06-30", isCurrent: true });
  const term = await request(app).post("/api/admin/academic/terms").set(auth(o.token)).send({ yearId: y.body.id, name: "الترم الأول", startsOn: "2026-09-15", endsOn: "2027-01-20" });
  return { ...o, yearId: y.body.id as string, termId: term.body.id as string };
}
