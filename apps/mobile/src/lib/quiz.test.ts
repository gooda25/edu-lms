import { describe, expect, it } from "vitest";
import { createBlurCounter, mmss, remainingSeconds } from "./quiz";

describe("منطق الاختبار", () => {
  it("الوقت المتبقي من موعد السيرفر مش أقل من صفر، ومن غير موعد null", () => {
    const now = Date.parse("2026-12-12T10:00:00Z");
    expect(remainingSeconds("2026-12-12T10:01:30Z", now)).toBe(90);
    expect(remainingSeconds("2026-12-12T09:00:00Z", now)).toBe(0);
    expect(remainingSeconds(null, now)).toBeNull();
    expect(mmss(90)).toBe("01:30");
  });
  it("الخروج من التطبيق مخالفة واحدة لحد الرجوع، حتى لو inactive ثم background", () => {
    let n = 0; const on = createBlurCounter(() => n++);
    on("inactive"); on("background"); expect(n).toBe(1);
    on("active"); on("inactive"); expect(n).toBe(2);
    on("active"); expect(n).toBe(2);
  });
});
