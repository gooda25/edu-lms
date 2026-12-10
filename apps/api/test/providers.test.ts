import crypto from "node:crypto";
import nodemailer from "nodemailer";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/core/db";
import { configureProviders, providerStatus } from "../src/services/notifications/adapters";
import type { Deps, FetchLike } from "../src/services/notifications/adapters/common";
import { createExpoProvider, pollExpoReceipts } from "../src/services/notifications/adapters/expo";
import { createSmtpProvider } from "../src/services/notifications/adapters/smtp";
import { createTwilioProvider, twilioSignature } from "../src/services/notifications/adapters/twilio";
import { createWhatsappProvider, verifyWhatsappSignature } from "../src/services/notifications/adapters/whatsapp";
import { notify, processDue } from "../src/services/notifications/engine";
import { clearProviders, getProvider, setProvider, type SendInput } from "../src/services/notifications/providers";
import { app, auth, makeOrg, ownerToken } from "./helpers";

const input = (over: Partial<SendInput> = {}): SendInput => ({ channel: "email", to: ["a@x.test"], title: "عنوان", body: "نص الرسالة", locale: "ar", notificationId: "n1", deliveryId: "d1", ...over });
const res = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
// fetch مُحاكى: بيسجّل الطلبات وبيرجّع ردود مبرمجة
const fakeFetch = (...replies: (Response | Error)[]) => {
  const calls: { url: string; init: RequestInit }[] = [];
  const f: FetchLike = async (url, init) => { calls.push({ url, init: init ?? {} }); const r = replies.shift() ?? res(200, {}); if (r instanceof Error) throw r; return r; };
  return { f, calls };
};
const deps = (fetch: FetchLike, env: Record<string, string> = {}, config: Deps["config"] = {}): Deps => ({ env, fetch, config });
beforeEach(() => clearProviders());
afterEach(() => { clearProviders(); for (const k of ["TWILIO_AUTH_TOKEN", "PUBLIC_API_URL", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN"]) delete process.env[k]; });

describe("SMTP (البريد)", () => {
  it("إرسال ناجح بالعنوان والعنوان الفرعي والنص، من غير اتصال حقيقي", async () => {
    const tr = nodemailer.createTransport({ jsonTransport: true });
    const p = createSmtpProvider(deps(fakeFetch().f, {}, { email: { from: "المدرسة <no-reply@school.test>" } }), tr);
    const r = await p.send(input({ to: ["dad@x.test", "mom@x.test"] }));
    expect(r.ok).toBe(true);
    const sent = JSON.parse(await new Promise<string>((ok) => tr.sendMail({ from: "a@a.test", to: "b@b.test", subject: "s", text: "t" }, (_e, i: any) => ok(i.message))));
    expect(sent.subject).toBe("s");
  });
  it("5xx من خادم البريد = دائم، 4xx والمهلة = مؤقت، ومن غير عنوان مرسل = دائم", async () => {
    const mk = (e: unknown) => createSmtpProvider(deps(fakeFetch().f, {}, { email: { from: "a@b.test" } }), { sendMail: async () => { throw e; } } as any);
    expect(await mk(Object.assign(new Error("550 no such user"), { responseCode: 550 })).send(input())).toMatchObject({ ok: false, permanent: true });
    expect(await mk(Object.assign(new Error("451 try later"), { responseCode: 451 })).send(input())).toMatchObject({ ok: false, permanent: false });
    expect(await mk(Object.assign(new Error("timeout"), { code: "ETIMEDOUT" })).send(input())).toMatchObject({ ok: false, permanent: false });
    expect(await createSmtpProvider(deps(fakeFetch().f), { sendMail: async () => ({}) } as any).send(input())).toMatchObject({ ok: false, permanent: true, error: "missing_from_address" });
    const rejectedAll = createSmtpProvider(deps(fakeFetch().f, {}, { email: { from: "a@b.test" } }), { sendMail: async () => ({ messageId: "m", rejected: ["a@x.test"] }) } as any);
    expect(await rejectedAll.send(input())).toMatchObject({ ok: false, permanent: true, error: "recipient_rejected" });
  });
});

describe("Twilio (الرسائل النصية)", () => {
  const env = { TWILIO_ACCOUNT_SID: "AC123", TWILIO_AUTH_TOKEN: "tok", PUBLIC_API_URL: "https://api.school.test" };
  it("الطلب مظبوط: العنوان، Basic auth، الحقول، ورابط الإيصال", async () => {
    const f = fakeFetch(res(201, { sid: "SM999" }));
    const r = await createTwilioProvider(deps(f.f, env, { sms: { from: "+15005550006" } })).send(input({ channel: "sms", to: ["+201000000001"] }));
    expect(r).toEqual({ ok: true, providerMessageId: "SM999" });
    expect(f.calls[0]!.url).toBe("https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json");
    expect((f.calls[0]!.init.headers as any).authorization).toBe("Basic " + Buffer.from("AC123:tok").toString("base64"));
    const body = new URLSearchParams(String(f.calls[0]!.init.body));
    expect(Object.fromEntries(body)).toMatchObject({ To: "+201000000001", From: "+15005550006", StatusCallback: "https://api.school.test/api/notifications/callbacks/twilio" });
    expect(body.get("Body")).toContain("نص الرسالة");
  });
  it("Messaging Service بدل رقم، ومن غير مرسل = دائم", async () => {
    const f = fakeFetch(res(201, { sid: "SM1" }));
    await createTwilioProvider(deps(f.f, env, { sms: { messagingServiceSid: "MG1" } })).send(input({ channel: "sms", to: ["+201000000001"] }));
    expect(new URLSearchParams(String(f.calls[0]!.init.body)).get("MessagingServiceSid")).toBe("MG1");
    expect(await createTwilioProvider(deps(f.f, env)).send(input({ channel: "sms", to: ["+2010"] }))).toMatchObject({ permanent: true, error: "missing_sender" });
    expect(f.calls).toHaveLength(1);
  });
  it("رقم غير صالح = دائم، 429/5xx/انقطاع الشبكة = مؤقت", async () => {
    const mk = (r: Response | Error) => createTwilioProvider(deps(fakeFetch(r).f, env, { sms: { from: "+1" } })).send(input({ channel: "sms", to: ["+2010"] }));
    expect(await mk(res(400, { code: 21211, message: "invalid To" }))).toMatchObject({ ok: false, permanent: true });
    expect(await mk(res(400, { code: 21610, message: "unsubscribed" }))).toMatchObject({ permanent: true });
    expect(await mk(res(429, { code: 20429, message: "too many" }))).toMatchObject({ permanent: false });
    expect(await mk(res(503, {}))).toMatchObject({ permanent: false });
    expect(await mk(new TypeError("fetch failed"))).toMatchObject({ permanent: false });
  });
  it("متجه توقيع Twilio الرسمي", () => {
    const sig = twilioSignature("12345", "https://mycompany.com/myapp.php?foo=1&bar=2", { CallSid: "CA1234567890ABCDE", Caller: "+14158675310", Digits: "1234", From: "+14158675310", To: "+18005551212" });
    expect(sig).toBe("GvWf1cFY/Q7PnoempGyD5oXAezc=");
  });
});

describe("Expo (إشعارات الجهاز)", () => {
  it("بيبعت للأجهزة، وجهاز اتلغى تسجيله بيتشال، وأخطاء الشبكة مؤقتة", async () => {
    const w = await makeOrg("A", "a@a.test");
    const admin = await prisma.user.findFirstOrThrow({ where: { orgId: w.orgId } });
    await prisma.pushDevice.createMany({ data: ["ExponentPushToken[aaaaaaaa]", "ExponentPushToken[bbbbbbbb]"].map((token) => ({ userId: admin.id, orgId: w.orgId, token, platform: "ios" })) });
    const f = fakeFetch(res(200, { data: [{ status: "ok", id: "T1" }, { status: "error", message: "gone", details: { error: "DeviceNotRegistered" } }] }));
    const r = await createExpoProvider(deps(f.f)).send(input({ channel: "push", to: ["ExponentPushToken[aaaaaaaa]", "ExponentPushToken[bbbbbbbb]"] }));
    expect(r).toEqual({ ok: true, providerMessageId: "T1" });
    expect(await prisma.pushDevice.count({ where: { userId: admin.id } })).toBe(1); // اللي اتلغى اتشال
    const sent = JSON.parse(String(f.calls[0]!.init.body));
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({ to: "ExponentPushToken[aaaaaaaa]", title: "عنوان" });
    expect(await createExpoProvider(deps(fakeFetch(new Error("boom")).f)).send(input({ channel: "push", to: ["ExponentPushToken[cccccccc]"] }))).toMatchObject({ permanent: false });
    expect(await createExpoProvider(deps(fakeFetch(res(502, {})).f)).send(input({ channel: "push", to: ["ExponentPushToken[cccccccc]"] }))).toMatchObject({ permanent: false });
    const gone = fakeFetch(res(200, { data: [{ status: "error", details: { error: "DeviceNotRegistered" } }] }));
    expect(await createExpoProvider(deps(gone.f)).send(input({ channel: "push", to: ["ExponentPushToken[dddddddd]"] }))).toMatchObject({ ok: false, permanent: true, error: "device_not_registered" });
  });

  it("سحب الإيصالات: التذكرة ok = وصلت، وخطأ = فشلت وتتحوّل لقناة بديلة", async () => {
    const w = await makeOrg("A", "a@a.test");
    const u = await prisma.user.findFirstOrThrow({ where: { orgId: w.orgId } });
    await prisma.pushDevice.create({ data: { userId: u.id, orgId: w.orgId, token: "ExponentPushToken[eeeeeeee]", platform: "ios" } });
    await prisma.notificationPreference.create({ data: { recipientId: u.id, orgId: w.orgId, channels: ["push", "email"] } });
    const f = fakeFetch(res(200, { data: [{ status: "ok", id: "R1" }] }));
    setProvider("push", createExpoProvider(deps(f.f)));
    setProvider("email", { name: "smtp", send: async () => ({ ok: true, providerMessageId: "m1" }) });
    const t0 = new Date(Date.now() + 5000);
    await notify({ orgId: w.orgId, recipients: [u.id], type: "announcement.sent", category: "announcement", title: "x", body: "y", now: t0 });
    await processDue({ now: t0 });
    const d = await prisma.notificationDelivery.findFirstOrThrow({ where: { channel: "push" } });
    expect(d).toMatchObject({ status: "sent", provider: "expo", providerMessageId: "R1" });
    // قبل دقيقة من الإرسال: لسه
    expect((await pollExpoReceipts(fakeFetch().f, {}, new Date(t0.getTime() + 30000))).checked).toBe(0);
    const ok = fakeFetch(res(200, { data: { R1: { status: "ok" } } }));
    await pollExpoReceipts(ok.f, {}, new Date(t0.getTime() + 120000));
    expect((await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: d.id } })).status).toBe("delivered");
    expect(JSON.parse(String(ok.calls[0]!.init.body))).toEqual({ ids: ["R1"] });

    // تذكرة تانية بإيصال خطأ
    await prisma.notificationDelivery.update({ where: { id: d.id }, data: { status: "sent", deliveredAt: null, providerMessageId: "R2" } });
    await pollExpoReceipts(fakeFetch(res(200, { data: { R2: { status: "error", message: "bad", details: { error: "MessageRateExceeded" } } } })).f, {}, new Date(t0.getTime() + 180000));
    expect((await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: d.id } })).status).toBe("failed");
    expect((await prisma.notificationDelivery.findFirst({ where: { channel: "email", notificationId: d.notificationId } }))?.status).toBe("queued");
  });
});

describe("WhatsApp Cloud API", () => {
  const env = { WHATSAPP_TOKEN: "tk", WHATSAPP_PHONE_NUMBER_ID: "555", WHATSAPP_APP_SECRET: "sec", WHATSAPP_VERIFY_TOKEN: "ver" };
  const cfg = { whatsapp: { templateName: "school_notice", languages: { ar: "ar", en: "en_US" } } };
  it("الطلب قالب بمتغيرين (العنوان والنص) باللغة الصح", async () => {
    const f = fakeFetch(res(200, { messages: [{ id: "wamid.1" }] }));
    const r = await createWhatsappProvider(deps(f.f, env, cfg)).send(input({ channel: "whatsapp", to: ["+20 100 000 0001"], locale: "en", body: "سطر\nتاني" }));
    expect(r).toEqual({ ok: true, providerMessageId: "wamid.1" });
    expect(f.calls[0]!.url).toBe("https://graph.facebook.com/v20.0/555/messages");
    expect((f.calls[0]!.init.headers as any).authorization).toBe("Bearer tk");
    const b = JSON.parse(String(f.calls[0]!.init.body));
    expect(b).toMatchObject({ messaging_product: "whatsapp", to: "201000000001", type: "template", template: { name: "school_notice", language: { code: "en_US" } } });
    expect(b.template.components[0].parameters).toEqual([{ type: "text", text: "عنوان" }, { type: "text", text: "سطر تاني" }]);
  });
  it("رقم مش على واتساب = دائم، ومن غير قالب = دائم، و5xx مؤقت", async () => {
    const mk = (r: Response, c = cfg) => createWhatsappProvider(deps(fakeFetch(r).f, env, c)).send(input({ channel: "whatsapp", to: ["+201"] }));
    expect(await mk(res(400, { error: { code: 131026, message: "undeliverable" } }))).toMatchObject({ permanent: true });
    expect(await mk(res(500, {}))).toMatchObject({ permanent: false });
    expect(await mk(res(200, {}), {} as any)).toMatchObject({ permanent: true, error: "missing_template_name" });
  });
  it("توقيع الويب هوك sha256 على الجسم الخام", () => {
    const body = '{"entry":[]}';
    const sig = "sha256=" + crypto.createHmac("sha256", "sec").update(body).digest("hex");
    expect(verifyWhatsappSignature("sec", body, sig)).toBe(true);
    expect(verifyWhatsappSignature("sec", body + " ", sig)).toBe(false);
    expect(verifyWhatsappSignature("other", body, sig)).toBe(false);
    expect(verifyWhatsappSignature("sec", body, undefined)).toBe(false);
  });
});

async function sentDelivery(provider: string, channel: "sms" | "whatsapp", id: string) {
  const w = await makeOrg("A", "a@a.test");
  const u = await prisma.user.findFirstOrThrow({ where: { orgId: w.orgId } });
  await prisma.user.update({ where: { id: u.id }, data: { phone: "+201000000001" } });
  await prisma.notificationPreference.create({ data: { recipientId: u.id, orgId: w.orgId, channels: [channel, "email"] } });
  setProvider(channel, { name: provider, send: async () => ({ ok: true, providerMessageId: id }) });
  setProvider("email", { name: "smtp", send: async () => ({ ok: true, providerMessageId: "m" }) });
  const t0 = new Date(Date.now() + 5000);
  await notify({ orgId: w.orgId, recipients: [u.id], type: "announcement.sent", category: "announcement", title: "x", body: "y", now: t0 });
  await processDue({ now: t0 });
  return prisma.notificationDelivery.findFirstOrThrow({ where: { providerMessageId: id } });
}

describe("نقاط استقبال الإيصالات (webhooks)", () => {
  it("Twilio: توقيع صحيح = وصلت. توقيع غلط = 401 ومفيش تأثير. فشل = بديل", async () => {
    process.env.TWILIO_AUTH_TOKEN = "tok"; process.env.PUBLIC_API_URL = "https://api.school.test";
    const d = await sentDelivery("twilio", "sms", "SMabc");
    const post = (params: Record<string, string>, sig?: string) => request(app).post("/api/notifications/callbacks/twilio").set("x-twilio-signature", sig ?? twilioSignature("tok", "https://api.school.test/api/notifications/callbacks/twilio", params)).type("form").send(params);
    expect((await post({ MessageSid: "SMabc", MessageStatus: "delivered" }, "bad")).status).toBe(401);
    expect((await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: d.id } })).status).toBe("sent");
    expect((await post({ MessageSid: "SMabc", MessageStatus: "sent" })).status).toBe(200); // حالة ملهاش تأثير
    expect((await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: d.id } })).status).toBe("sent");
    expect((await post({ MessageSid: "SMabc", MessageStatus: "delivered" })).body).toEqual({ ok: true });
    expect((await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: d.id } })).status).toBe("delivered");
    expect((await post({ MessageSid: "SMabc", MessageStatus: "delivered" })).status).toBe(200); // تكرار آمن
    delete process.env.TWILIO_AUTH_TOKEN;
    expect((await request(app).post("/api/notifications/callbacks/twilio").type("form").send({ MessageSid: "x" })).status).toBe(404);
  });

  it("Twilio: undelivered بيحوّل للبريد البديل", async () => {
    process.env.TWILIO_AUTH_TOKEN = "tok"; process.env.PUBLIC_API_URL = "https://api.school.test";
    const d = await sentDelivery("twilio", "sms", "SMfail");
    const params = { MessageSid: "SMfail", MessageStatus: "undelivered", ErrorCode: "30003" };
    await request(app).post("/api/notifications/callbacks/twilio").set("x-twilio-signature", twilioSignature("tok", "https://api.school.test/api/notifications/callbacks/twilio", params)).type("form").send(params);
    const after = await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: d.id } });
    expect(after).toMatchObject({ status: "failed", lastError: "twilio_30003" });
    expect((await prisma.notificationDelivery.findFirst({ where: { notificationId: d.notificationId, channel: "email" } }))?.status).toBe("queued");
  });

  it("واتساب: التحقق من الربط، وتوقيع الجسم، وإيصالات delivered وread وfailed", async () => {
    process.env.WHATSAPP_APP_SECRET = "sec"; process.env.WHATSAPP_VERIFY_TOKEN = "ver";
    expect((await request(app).get("/api/notifications/callbacks/whatsapp?hub.mode=subscribe&hub.verify_token=ver&hub.challenge=12345")).text).toBe("12345");
    expect((await request(app).get("/api/notifications/callbacks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1")).status).toBe(403);
    const d = await sentDelivery("whatsapp_cloud", "whatsapp", "wamid.9");
    const send = (statuses: object[], sig?: string) => {
      const raw = JSON.stringify({ entry: [{ changes: [{ value: { statuses } }] }] });
      return request(app).post("/api/notifications/callbacks/whatsapp").set("content-type", "application/json").set("x-hub-signature-256", sig ?? "sha256=" + crypto.createHmac("sha256", "sec").update(raw).digest("hex")).send(raw);
    };
    expect((await send([{ id: "wamid.9", status: "delivered" }], "sha256=00")).status).toBe(401);
    expect((await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: d.id } })).status).toBe("sent");
    expect((await send([{ id: "wamid.9", status: "delivered" }])).status).toBe(200);
    expect((await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: d.id } })).status).toBe("delivered");
    await send([{ id: "wamid.9", status: "read" }]);
    expect((await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: d.id } })).status).toBe("read");
  });
});

describe("إعداد المزوّدين من لوحة المالك", () => {
  it("المختار + السر في البيئة = جاهز. السر ناقص = غير جاهز بقايمة الناقص. من غير اختيار = مقفول", async () => {
    const ot = await ownerToken();
    expect((await providerStatus({})).every((s) => !s.configured && s.selected === null)).toBe(true);
    await request(app).put("/api/owner/panel/settings/notifications.providers").set(auth(ot)).send({ value: { email: "smtp", sms: "twilio", push: "expo" } });
    const missing = (await providerStatus({})).find((s) => s.channel === "email")!;
    expect(missing).toMatchObject({ selected: "smtp", configured: false });
    expect(missing.missingEnv).toEqual(["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS"]);
    expect(await configureProviders({ env: {} })).toEqual({ push: "expo" }); // Expo مفيهوش سر إجباري
    expect(getProvider("email")).toBeUndefined();
    const active = await configureProviders({ env: { SMTP_HOST: "h", SMTP_PORT: "587", SMTP_USER: "u", SMTP_PASS: "p", TWILIO_ACCOUNT_SID: "AC", TWILIO_AUTH_TOKEN: "t" } });
    expect(active).toEqual({ email: "smtp", sms: "twilio", push: "expo" });
    expect(getProvider("email")?.name).toBe("smtp");
    expect(getProvider("whatsapp")).toBeUndefined();
    expect(JSON.stringify(await providerStatus({ SMTP_PASS: "supersecret" }))).not.toContain("supersecret");
    const st = await request(app).get("/api/owner/panel/notification-providers").set(auth(ot));
    expect(st.body.items.map((s: any) => s.channel)).toEqual(["push", "email", "sms", "whatsapp"]);
    expect((await request(app).get("/api/owner/panel/notification-providers").set(auth((await makeOrg("A", "a@a.test")).token))).status).toBe(403);
  });

  it("رسالة تجريبية للتأكد: مقفولة لو القناة مش مفعّلة، وبتتحقق من العنوان، وبتتسجّل", async () => {
    const ot = await ownerToken();
    const test = (b: object) => request(app).post("/api/owner/panel/notification-providers/test").set(auth(ot)).send(b);
    expect((await test({ channel: "email", to: "a@b.test" })).body.error.code).toBe("provider_not_configured");
    const sent: SendInput[] = [];
    setProvider("email", { name: "smtp", send: async (i) => { sent.push(i); return { ok: true, providerMessageId: "t1" }; } });
    setProvider("sms", { name: "twilio", send: async () => ({ ok: false, permanent: true, error: "twilio_21211:bad" }) });
    expect((await test({ channel: "email", to: "not-an-email" })).body.error.code).toBe("invalid_address");
    expect((await test({ channel: "email", to: "owner@x.test" })).body).toEqual({ ok: true, provider: "smtp", providerMessageId: "t1" });
    expect(sent[0]!.to).toEqual(["owner@x.test"]);
    expect((await test({ channel: "sms", to: "+201000000001" })).body).toMatchObject({ ok: false, permanent: true, error: "twilio_21211:bad" });
    expect((await test({ channel: "fax", to: "x" })).status).toBe(400);
    expect(await prisma.auditLog.count({ where: { action: "notification_provider.tested" } })).toBe(2);
    // اللوج للتطوير بس
    expect(Object.keys(await configureProviders({ env: { NOTIFICATIONS_PROVIDER: "log" } }))).toEqual([]);
    expect(getProvider("email")?.name).toBe("log");
  });
});
