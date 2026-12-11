import request from "supertest";
import { describe, expect, it } from "vitest";
import { encryptField } from "../src/core/crypto";
import { prisma } from "../src/core/db";
import { app, auth } from "./helpers";
import { courseWorld } from "./course-helpers";

const iso = (ms: number) => new Date(Date.now() + ms).toISOString();

describe("حصص مباشرة وحضور (L8)", () => {
  it("المعلم يجدول، الطالب يدخل في نافذة الدخول بس وبيتسجّل حضوره، وولي الأمر مايشوفش الرابط", async () => {
    const w = await courseWorld();
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1")), dad = await w.login("dad@x.test");
    const mk = (over = {}) => request(app).post(`/api/courses/${w.A}/live`).set(auth(t1)).send({ title: "حصة المراجعة", startsAt: iso(-5 * 60_000), endsAt: iso(40 * 60_000), joinUrl: "https://meet.example.com/abc", ...over });
    expect((await mk({ joinUrl: "javascript:alert(1)" })).status).toBe(400);
    expect((await mk({ joinUrl: "ftp://x.test/a" })).status).toBe(400);
    expect((await mk({ endsAt: iso(-10 * 60_000) })).body.error.code).toBe("invalid_window");
    expect((await request(app).post(`/api/courses/${w.A}/live`).set(auth(mona)).send({ title: "ح", startsAt: iso(0), endsAt: iso(1000), joinUrl: "https://x.test" })).status).toBe(403);
    const open = (await mk()).body.id, later = (await mk({ startsAt: iso(3 * 3600_000), endsAt: iso(4 * 3600_000) })).body.id;
    const j = await request(app).post(`/api/courses/live/${open}/join`).set(auth(mona));
    expect(j.body.joinUrl).toBe("https://meet.example.com/abc");
    expect((await request(app).post(`/api/courses/live/${later}/join`).set(auth(mona))).body.error.code).toBe("session_not_open");
    const list = await request(app).get(`/api/courses/${w.A}/live`).set(auth(mona));
    expect(list.body.items).toHaveLength(2);
    expect(list.body.items.some((i: any) => i.joinUrl)).toBe(false); // الرابط بيجي من /join بس
    void dad;
    const att = await request(app).get(`/api/courses/live/${open}/attendance`).set(auth(t1));
    expect(att.body.items).toHaveLength(1);
  });

  it("إنهاء الحصة: حاضر وغائب، وبيبعت لطلاب SMS بس إشارة live_session.attendance مرة واحدة", async () => {
    const w = await courseWorld();
    await prisma.productLink.create({ data: { organizationId: w.o.orgId, product: "sms", externalOrganizationId: "sms-org-1", webhookUrl: "http://127.0.0.1:9/x", externalLinkId: "lnk-1", signingKeyEnc: encryptField("k".repeat(48)), mode: "live" } });
    await prisma.user.update({ where: { id: w.studentId["1"]! }, data: { source: "sms", externalId: "sms-mona" } });
    await prisma.user.update({ where: { id: w.studentId["3"]! }, data: { source: "sms", externalId: "sms-laila" } });
    const t1 = await w.login("t1@x.test"), mona = await w.login(await w.emailOf("1"));
    const id = (await request(app).post(`/api/courses/${w.A}/live`).set(auth(t1)).send({ title: "حصة", startsAt: iso(-60_000), endsAt: iso(3600_000), joinUrl: "https://meet.example.com/z" })).body.id;
    await request(app).post(`/api/courses/live/${id}/join`).set(auth(mona));
    const f = await request(app).post(`/api/courses/live/${id}/finalize`).set(auth(t1)).send({ recordingUrl: "https://rec.example.com/1" });
    expect([f.body.present, f.body.total, f.body.sentToSms]).toEqual([1, 2, 2]);
    const rows = await prisma.integrationOutbox.findMany({ where: { orgId: w.o.orgId, type: "live_session.attendance" } });
    const byStudent = Object.fromEntries(rows.map((r: any) => [r.payload.data.studentId, r.payload.data.status]));
    expect(byStudent).toEqual({ "sms-mona": "present", "sms-laila": "absent" });
    // إنهاء تاني مرفوض (مفيش تكرار للأحداث)
    expect((await request(app).post(`/api/courses/live/${id}/finalize`).set(auth(t1)).send({})).body.error.code).toBe("session_closed");
    expect(await prisma.integrationOutbox.count({ where: { orgId: w.o.orgId, type: "live_session.attendance" } })).toBe(2);
    expect((await request(app).get(`/api/courses/${w.A}/live`).set(auth(mona))).body.items[0].recordingUrl).toBe("https://rec.example.com/1");
  });
});
