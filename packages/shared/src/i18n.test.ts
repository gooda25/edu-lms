import { describe, expect, it } from "vitest";
import { pickLocale, t } from "./i18n";

describe("i18n", () => {
  it("t يرجّع العربي افتراضيًا والإنجليزي عند الطلب", () => {
    expect(t("مرحبا", "Hello")).toBe("مرحبا");
    expect(t("مرحبا", "Hello", "en")).toBe("Hello");
  });
  it("pickLocale يقرا Accept-Language ويرجع للعربي", () => {
    expect(pickLocale("en-US,en;q=0.9")).toBe("en");
    expect(pickLocale("fr-FR")).toBe("ar");
    expect(pickLocale(undefined)).toBe("ar");
  });
});
