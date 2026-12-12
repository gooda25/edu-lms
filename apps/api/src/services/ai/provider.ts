import { isLlmConfigured, llmFetch } from "./llm";

// واجهة صغيرة فوق طبقة المزوّدات عشان الاختبارات تبدّل المزوّد من غير شبكة.
export type AiProvider = { complete(p: { system: string; user: string; maxTokens: number; json?: boolean }): Promise<string> };

export class NotConfigured extends Error { code = "ai_not_configured"; }

export const llmProvider: AiProvider = {
  async complete({ system, user, maxTokens, json }) {
    if (!(await isLlmConfigured())) throw new NotConfigured("no provider");
    const res = await llmFetch({ messages: [{ role: "system", content: system }, { role: "user", content: user }], max_tokens: maxTokens, temperature: json ? 0 : 0.3, ...(json ? { response_format: { type: "json_object" as const } } : {}) });
    if (!res.ok) throw new Error(`ai_provider_${res.status}`); // التفاصيل في اللوج مش للمستخدم
    const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return j.choices?.[0]?.message?.content ?? "";
  },
};

let current: AiProvider = llmProvider;
export const getAiProvider = () => current;
export const setAiProvider = (p: AiProvider) => { current = p; }; // للاختبارات
export const anthropicProvider = llmProvider; // اسم قديم في الاختبارات (بيرجّع المزوّد الافتراضي)
