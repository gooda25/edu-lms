// مزوّد النموذج اللغوي. الواجهة صغيرة عشان نبدّل المزوّد من غير ما نلمس باقي الكود.
// المفتاح السري من متغير بيئة في Coolify (ANTHROPIC_API_KEY)، مش من الكود ولا قاعدة البيانات.
export type AiProvider = { complete(p: { model: string; system: string; user: string; maxTokens: number }): Promise<string> };

class NotConfigured extends Error { code = "ai_not_configured"; }
export { NotConfigured };

export const anthropicProvider: AiProvider = {
  async complete({ model, system, user, maxTokens }) {
    const key = process.env.ANTHROPIC_API_KEY;
    if (!key) throw new NotConfigured("no key");
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model, max_tokens: maxTokens, system, messages: [{ role: "user", content: user }] }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!r.ok) throw new Error(`ai_provider_${r.status}`); // التفاصيل في اللوج مش للمستخدم
    const j = (await r.json()) as { content?: { type: string; text?: string }[] };
    return (j.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("");
  },
};

let current: AiProvider = anthropicProvider;
export const getAiProvider = () => current;
export const setAiProvider = (p: AiProvider) => { current = p; }; // للاختبارات
