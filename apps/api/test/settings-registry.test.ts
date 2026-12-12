import jwt from "jsonwebtoken";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { minutesList, SETTINGS } from "../src/core/settingsRegistry";
import { app, auth, makeOrg, ownerToken, STRONG } from "./helpers";

const put = (t: string, key: string, value: unknown) => request(app).put(`/api/owner/panel/settings/${key}`).set(auth(t)).send({ value });

describe("سجل إعدادات المنصة الموحد", () => {
  it("المفتاح لازم يكون معرّف والقيمة بنوعها وحدودها", async () => {
    const ot = await ownerToken();
    expect((await put(ot, "made.up.key", 1)).body.error.code).toBe("unknown_setting");
    expect((await put(ot, "auth.maxFailedLogins", 2)).body.error.code).toBe("invalid_setting"); // أقل من الحد
    expect((await put(ot, "auth.maxFailedLogins", "abc")).status).toBe(400);
    expect((await put(ot, "digest.weeklyEnabled", "yes")).status).toBe(400);
    expect((await put(ot, "messaging.defaultCountryCode", "+20")).status).toBe(400); // بدون +
    expect((await put(ot, "messaging.defaultCountryCode", "966")).status).toBe(200);
    expect((await put(ot, "auth.maxFailedLogins", "4")).status).toBe(200); // نص رقمي بيتحوّل
    expect((await prisma.platformSetting.findUniqueOrThrow({ where: { key: "auth.maxFailedLogins" } })).value).toBe(4);
    const list = await request(app).get("/api/owner/panel/settings").set(auth(ot));
    const d = Object.fromEntries(list.body.defs.map((x: any) => [x.key, x]));
    expect(d["auth.maxFailedLogins"]).toMatchObject({ type: "int", default: 5, min: 3, max: 30, shared: true });
    expect(d["integration.retryMinutes"]).toMatchObject({ type: "string", shared: true });
    expect(d["digest.weeklyEnabled"].shared).toBe(false);
    expect(Object.keys(SETTINGS).length).toBe(list.body.defs.length);
  });

  it("مدد الإعادة بتتقبل النص والمصفوفة والـJSON، والتالف بيرجع للافتراضي", () => {
    const dflt = [1, 5, 30];
    expect(minutesList("2,10,60", dflt)).toEqual([2, 10, 60]);
    expect(minutesList([3, 6], dflt)).toEqual([3, 6]);
    expect(minutesList("[4, 8]", dflt)).toEqual([4, 8]);
    for (const bad of ["x,1", "0,5", "[1,\"a\"]", "", [], null, "99999"]) expect(minutesList(bad as any, dflt)).toEqual(dflt);
  });

  it("أرقام الدخول والجلسة بتتطبّق من الإعدادات: قفل بعد المحاولات المحددة، ومدة التوكن", async () => {
    const ot = await ownerToken();
    await put(ot, "auth.maxFailedLogins", 3);
    await put(ot, "auth.accessTokenMinutes", 5);
    const o = await makeOrg("A", "a@a.test");
    const bad = () => request(app).post("/api/auth/login").send({ orgId: o.code, email: "a@a.test", password: "wrong-password-1" });
    expect([(await bad()).status, (await bad()).status, (await bad()).status]).toEqual([401, 401, 401]);
    expect((await bad()).status).toBe(429); // اتقفل بعد 3 مش 5
    // مدة التوكن 5 دقايق
    const o2 = await makeOrg("B", "b@b.test");
    const tok = o2.token;
    const c = jwt.decode(tok) as { iat: number; exp: number };
    expect(c.exp - c.iat).toBe(300);
    void STRONG;
  });
});

describe("حدود اتنقلت من الكود للإعدادات", () => {
  it("كل حد له افتراضي في السجل، وتغييره من اللوحة بيسري على المسار", async () => {
    const { SETTINGS } = await import("../src/core/settingsRegistry");
    for (const k of ["lostFound.publicClaimsPer15Min", "lostFound.maxOpenClaimsPerItem", "lostFound.maxPhotos", "magazine.maxPostMedia", "gamification.lessonsBadgeCount", "gamification.onTimeBadgeCount", "quiz.graceSeconds"]) expect(SETTINGS).toHaveProperty([k]);
    // سقف الصور من الإعدادات: خليته 1 فالغرض بصورتين يتقفل
    const { prisma } = await import("../src/core/db");
    const { courseWorld } = await import("./course-helpers");
    const request = (await import("supertest")).default;
    const { app, auth } = await import("./helpers");
    const w = await courseWorld();
    const mk = async () => { const data = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 3)]); const i = await request(app).post("/api/uploads").set(auth(w.o.token)).send({ filename: "a.png", size: data.length, purpose: "lostfound", schoolId: w.o.schoolId }); await request(app).put(`/api/uploads/${i.body.id}/chunks/0`).set(auth(w.o.token)).set("content-type", "application/octet-stream").send(data); return (await request(app).post(`/api/uploads/${i.body.id}/complete`).set(auth(w.o.token)).send({})).body.result.fileId as string; };
    const [a, b] = [await mk(), await mk()];
    const post = () => request(app).post("/api/lost-found").set(auth(w.o.token)).send({ title: "غرض", schoolId: w.o.schoolId, photoFileIds: [a, b] });
    expect((await post()).status).toBe(201);
    await prisma.platformSetting.upsert({ where: { key: "lostFound.maxPhotos" }, create: { key: "lostFound.maxPhotos", value: 1 }, update: { value: 1 } });
    expect((await post()).body.error.code).toBe("too_many_photos");
  });
});
