import { describe, expect, it } from "vitest";
import {
  aggregateStatus, applyReceipt, attemptDelivery, getTemplate, parseChannels, parseRetryMinutes, planChannels, quietUntil,
  registerTemplate, renderNotification, retryDelayMinutes, setProvider, isProviderConfigured, type PlanInput, type SendRequest,
} from "../src/index";

const base = (p: Partial<PlanInput> = {}): PlanInput => ({
  category: "finance", channels: ["push", "email"], recipientType: "user", prefs: null,
  addresses: { push: ["tok"], email: ["a@b.c"] }, hasCommunicationsConsent: true,
  providerConfigured: () => true, now: new Date("2026-12-11T12:00:00Z"), timeZone: "Africa/Cairo", ...p,
});
const req: SendRequest = { channel: "email", to: ["a@b.c"], title: "t", body: "b", locale: "ar", notificationId: "n", deliveryId: "d" };

describe("إشعارات مشتركة", () => {
  it("قراءة الإعدادات", () => {
    expect(parseChannels("email, sms,xx,email")).toEqual(["email", "sms"]);
    expect(parseChannels("")).toEqual(["push", "email"]);
    expect(parseRetryMinutes("2,10")).toEqual([2, 10]);
    expect(parseRetryMinutes("2,x")).toEqual([1, 5, 30, 120, 720]);
    expect(parseRetryMinutes("[2, 10]")).toEqual([2, 10]);
    expect(parseRetryMinutes("[2,\"x\"]")).toEqual([1, 5, 30, 120, 720]);
    expect(parseRetryMinutes("[broken")).toEqual([1, 5, 30, 120, 720]);
  });
  it("جدول الإعادة", () => {
    const r = [1, 5, 30];
    expect([1, 2, 3, 4].map((n) => retryDelayMinutes(n, r))).toEqual([1, 5, 30, null]);
  });
  it("النتيجة المجمّعة وتقدّم الإيصالات", () => {
    expect(aggregateStatus([{ channel: "in_app", status: "delivered" }])).toBe("in_app_only");
    expect(aggregateStatus([{ channel: "push", status: "queued" }])).toBe("pending");
    expect(aggregateStatus([{ channel: "push", status: "sent" }, { channel: "email", status: "delivered" }])).toBe("delivered");
    expect(aggregateStatus([{ channel: "email", status: "read" }, { channel: "push", status: "failed" }])).toBe("read");
    expect(applyReceipt("sent", "delivered")).toBe("delivered");
    expect(applyReceipt("read", "delivered")).toBe("read");
    expect(applyReceipt("delivered", "failed")).toBe("delivered");
    expect(applyReceipt("sent", "bounced")).toBe("bounced");
    expect(applyReceipt("delivered", "bounced")).toBe("delivered");
    expect(applyReceipt("sent", "sent")).toBe("sent");
  });
  it("ساعات الهدوء تعدّي منتصف الليل وبتحترم المنطقة", () => {
    // 23:30 بتوقيت القاهرة (UTC+2 في الشتا) = 21:30 UTC
    const night = new Date("2026-12-11T21:30:00Z");
    const until = quietUntil(night, "22:00", "07:00", "Africa/Cairo");
    expect(until?.toISOString()).toBe("2026-12-12T05:00:00.000Z");
    expect(quietUntil(new Date("2026-12-11T12:00:00Z"), "22:00", "07:00", "Africa/Cairo")).toBeNull();
    expect(quietUntil(night, "22:00", "22:00", "Africa/Cairo")).toBeNull();
    expect(quietUntil(night, "bad", "07:00", "Africa/Cairo")).toBeNull();
    expect(quietUntil(night, "22:00", "07:00", "Not/AZone")).toBeNull();
  });
  it("تقييم الخطة: أسباب التخطي", () => {
    const r = planChannels(base({ addresses: { push: ["tok"] }, providerConfigured: (c) => c !== "push" }));
    expect(r.plan.map((p) => p.channel)).toEqual(["in_app"]);
    expect(r.skipped).toEqual([{ channel: "push", reason: "provider_not_configured" }, { channel: "email", reason: "no_address" }]);
    const m = planChannels(base({ prefs: { mutedCategories: ["finance"] } }));
    expect(m.skipped.every((s) => s.reason === "muted_by_user")).toBe(true);
    expect(m.plan.map((p) => p.channel)).toEqual(["in_app"]);
    const c = planChannels(base({ recipientType: "person", hasCommunicationsConsent: false }));
    expect(c.skipped.map((s) => s.reason)).toEqual(["no_consent", "no_consent"]);
  });
  it("فئة account بتتخطى الكتم والموافقة والهدوء", () => {
    const night = new Date("2026-12-11T21:30:00Z");
    const a = planChannels(base({ category: "account", recipientType: "person", hasCommunicationsConsent: false, now: night,
      prefs: { mutedCategories: ["account"], quietStart: "22:00", quietEnd: "07:00" } }));
    expect(a.plan.map((p) => p.channel)).toEqual(["in_app", "push", "email"]);
    expect(a.deferUntil).toBeNull();
    const f = planChannels(base({ now: night, prefs: { quietStart: "22:00", quietEnd: "07:00" } }));
    expect(f.deferUntil?.toISOString()).toBe("2026-12-12T05:00:00.000Z");
  });
  it("تفضيلات القنوات عند المستلم تغلب الافتراضي", () => {
    const r = planChannels(base({ prefs: { channels: ["email"] } }));
    expect(r.plan.map((p) => p.channel)).toEqual(["in_app", "email"]);
  });
  it("محاولة الإرسال: نجاح وإعادة وفشل دايم واستنفاد", async () => {
    const now = new Date("2026-12-11T12:00:00Z");
    expect((await attemptDelivery(req, 0, [1], now)).kind).toBe("failed"); // مفيش مزوّد
    expect(isProviderConfigured("email")).toBe(false);
    let mode: "ok" | "temp" | "perm" | "throw" = "ok";
    setProvider("email", { name: "fake", send: async () => {
      if (mode === "throw") throw new Error("boom");
      if (mode === "ok") return { ok: true, providerMessageId: "m1" };
      return { ok: false, permanent: mode === "perm", error: "e" };
    } });
    expect(isProviderConfigured("email")).toBe(true);
    expect(await attemptDelivery(req, 0, [1, 5], now)).toMatchObject({ kind: "sent", status: "sent", providerMessageId: "m1" });
    mode = "temp";
    const r1 = await attemptDelivery(req, 0, [1, 5], now);
    expect(r1.kind === "retry" && r1.nextAttemptAt.toISOString()).toBe("2026-12-11T12:01:00.000Z");
    const r2 = await attemptDelivery(req, 1, [1, 5], now);
    expect(r2.kind === "retry" && r2.nextAttemptAt.toISOString()).toBe("2026-12-11T12:05:00.000Z");
    expect((await attemptDelivery(req, 2, [1, 5], now)).kind).toBe("failed");
    mode = "perm";
    expect((await attemptDelivery(req, 0, [1, 5], now)).kind).toBe("failed");
    mode = "throw";
    expect((await attemptDelivery(req, 0, [1, 5], now)).kind).toBe("retry");
    setProvider("email", null);
    expect(isProviderConfigured("email")).toBe(false);
  });
  it("سجل القوالب", () => {
    registerTemplate("invoice.test_due", { category: "finance", inApp: true, render: (d, l) => ({ title: l === "ar" ? "استحقاق" : "Due", body: String(d.amount) }) });
    expect(getTemplate("invoice.test_due")?.category).toBe("finance");
    expect(renderNotification("invoice.test_due", { amount: "10.00" }, "en")).toMatchObject({ title: "Due", body: "10.00", category: "finance" });
    expect(() => registerTemplate("invoice.test_due", { category: "finance", inApp: true, render: () => ({ title: "", body: "" }) })).toThrow();
    expect(() => registerTemplate("BadName", { category: "finance", inApp: true, render: () => ({ title: "", body: "" }) })).toThrow();
    expect(() => renderNotification("nope.nothing", {}, "ar")).toThrow();
  });
});
