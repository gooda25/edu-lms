import crypto from "node:crypto";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "../src/core/db";
import { effectiveEnv, getSecret } from "../src/core/secrets";
import { _resetLlmCooldowns, isLlmConfigured, llmFetch } from "../src/services/ai/llm";
import { app, auth, ownerToken } from "./helpers";

const KEY1 = crypto.randomBytes(32).toString("base64"), KEY2 = crypto.randomBytes(32).toString("base64");
const put = (t: string, name: string, value: string) => request(app).put(`/api/owner/panel/secrets/${name}`).set(auth(t)).send({ value });
beforeEach(() => { delete process.env.SECRETS_KEY; delete process.env.GROQ_API_KEY; delete process.env.GEMINI_API_KEY; _resetLlmCooldowns(); });
afterEach(() => { delete process.env.SECRETS_KEY; delete process.env.GROQ_API_KEY; delete process.env.GEMINI_API_KEY; vi.restoreAllMocks(); });

describe("أسرار المزوّدين من لوحة المالك", () => {
  it("مقفولة من غير SECRETS_KEY، وبعدها بتتشفّر ومابيظهرش غير آخر 4 حروف", async () => {
    const t = await ownerToken();
    const locked = await put(t, "GROQ_API_KEY", "gsk_secretvalue1234");
    expect([locked.status, locked.body.error.code]).toEqual([409, "secrets_locked"]);
    expect((await request(app).get("/api/owner/panel/secrets").set(auth(t))).body.locked).toBe(true);

    process.env.SECRETS_KEY = KEY1;
    expect((await put(t, "NOT_A_SECRET", "x")).status).toBe(404);
    expect((await put(t, "GROQ_API_KEY", "gsk_secretvalue1234")).status).toBe(200);
    const row = await prisma.platformSecret.findUniqueOrThrow({ where: { name: "GROQ_API_KEY" } });
    expect(row.valueEnc).not.toContain("secretvalue"); // مشفّر في القاعدة
    expect(row.last4).toBe("1234");
    const list = await request(app).get("/api/owner/panel/secrets").set(auth(t));
    const g = list.body.items.find((i: any) => i.name === "GROQ_API_KEY");
    expect([g.state, g.last4, g.source]).toEqual(["saved", "1234", "db"]);
    expect(JSON.stringify(list.body)).not.toContain("secretvalue"); // مفيش قيمة كاملة في أي رد
    // الحفظ بيتسجّل بالاسم من غير القيمة
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "secret.saved" } });
    expect(JSON.stringify(log)).not.toContain("secretvalue");
  });

  it("الترتيب: المحفوظ ثم متغير البيئة ثم لا شيء، وحذف المحفوظ بيرجّع للمتغير", async () => {
    const t = await ownerToken();
    process.env.SECRETS_KEY = KEY1; process.env.GEMINI_API_KEY = "env-gemini-9999";
    expect(await getSecret("GEMINI_API_KEY")).toBe("env-gemini-9999");
    expect(await getSecret("GROQ_API_KEY")).toBeUndefined();
    await put(t, "GEMINI_API_KEY", "saved-gemini-0000");
    expect(await getSecret("GEMINI_API_KEY")).toBe("saved-gemini-0000");
    expect((await effectiveEnv()).GEMINI_API_KEY).toBe("saved-gemini-0000");
    await request(app).delete("/api/owner/panel/secrets/GEMINI_API_KEY").set(auth(t));
    expect(await getSecret("GEMINI_API_KEY")).toBe("env-gemini-9999");
  });

  it("المفتاح ضاع أو اتغيّر: «محفوظ لكن غير قابل للفك» والقناة ماتتفعّلش (من غير رجوع للمتغير القديم)", async () => {
    const t = await ownerToken();
    process.env.SECRETS_KEY = KEY1; process.env.GROQ_API_KEY = "env-groq-5555";
    await put(t, "GROQ_API_KEY", "saved-groq-7777");
    expect(await isLlmConfigured()).toBe(true);
    process.env.SECRETS_KEY = KEY2; // اتغيّر
    const s = (await request(app).get("/api/owner/panel/secrets").set(auth(t))).body.items.find((i: any) => i.name === "GROQ_API_KEY");
    expect(s.state).toBe("undecryptable");
    expect(await getSecret("GROQ_API_KEY")).toBeUndefined();
    expect(await isLlmConfigured()).toBe(false);
    delete process.env.SECRETS_KEY; // ضاع
    expect((await request(app).get("/api/owner/panel/secrets").set(auth(t))).body.items.find((i: any) => i.name === "GROQ_API_KEY").state).toBe("undecryptable");
  });

  it("طبقة الذكاء الاصطناعي بتستخدم المفتاح المحفوظ، واختبار المزوّد بيرجّع السبب الحقيقي من غير المفتاح، والموديل من الإعدادات", async () => {
    const t = await ownerToken();
    process.env.SECRETS_KEY = KEY1;
    await put(t, "GROQ_API_KEY", "gsk_live_abcdefghijklmnopqrstuvwxyz0123");
    const calls: { url: string; auth: string; model: string }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((async (url: string, init: RequestInit) => {
      calls.push({ url, auth: (init.headers as any).Authorization, model: JSON.parse(String(init.body)).model });
      return new Response(JSON.stringify({ error: { message: "Invalid API Key gsk_live_abcdefghijklmnopqrstuvwxyz0123 for org" } }), { status: 401 });
    }) as any);
    const r = await request(app).post("/api/owner/panel/secrets/GROQ_API_KEY/test").set(auth(t));
    expect(r.body.ok).toBe(false);
    expect(r.body.message).toContain("المفتاح مرفوض");
    expect(r.body.message).toContain("Invalid API Key");
    expect(r.body.message).not.toContain("abcdefghijklmnop"); // المفتاح اتشال من رسالة المزوّد
    expect(calls[0]!.auth).toBe("Bearer gsk_live_abcdefghijklmnopqrstuvwxyz0123");
    // موديل من إعدادات المنصة
    await prisma.platformSetting.upsert({ where: { key: "llm.model.groq" }, create: { key: "llm.model.groq", value: "my-model" }, update: { value: "my-model" } });
    await llmFetch({ messages: [{ role: "user", content: "hi" }] });
    expect(calls.at(-1)!.model).toBe("my-model");
    expect((await request(app).post("/api/owner/panel/secrets/SMTP_PASS/test").set(auth(t))).body.message).toContain("SMTP_HOST");
  });
});
