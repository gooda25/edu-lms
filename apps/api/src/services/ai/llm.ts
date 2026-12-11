// طبقة موحّدة للذكاء الاصطناعي، نفس مزوّدات ومتغيرات بيئة مكتباتي (قرار أحمد 22/11/2026): نجرّب المزوّدات اللي مفتاحها
// متضاف بالترتيب، ولو واحد رد 429 أو وقع بنتخطاه ونروح للتالي. كلهم بصيغة OpenAI (chat/completions).
// المفاتيح في Coolify فقط (نفس أسماء مكتباتي: GROQ_API_KEY, GEMINI_API_KEY...)، والموديل لكل مزوّد من <NAME>_MODEL.
// مزوّد من غير مفتاح بيتخطّى لوحده، فمفيش حاجة بتتكسر.
type Provider = { name: string; url: string | (() => string | null); keyEnv: string; model: string };

const PROVIDERS: Provider[] = [
  { name: "groq", url: "https://api.groq.com/openai/v1/chat/completions", keyEnv: "GROQ_API_KEY", model: "openai/gpt-oss-120b" },
  { name: "gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", keyEnv: "GEMINI_API_KEY", model: "gemini-2.5-flash" },
  { name: "openrouter", url: "https://openrouter.ai/api/v1/chat/completions", keyEnv: "OPENROUTER_API_KEY", model: "openai/gpt-oss-120b:free" },
  { name: "cloudflare", url: () => { const id = process.env.CLOUDFLARE_ACCOUNT_ID; return id ? `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(id)}/ai/v1/chat/completions` : null; }, keyEnv: "CLOUDFLARE_API_TOKEN", model: "@cf/openai/gpt-oss-120b" },
  { name: "mistral", url: "https://api.mistral.ai/v1/chat/completions", keyEnv: "MISTRAL_API_KEY", model: "mistral-small-latest" },
  { name: "scaleway", url: "https://api.scaleway.ai/v1/chat/completions", keyEnv: "SCALEWAY_API_KEY", model: "llama-3.3-70b-instruct" },
  { name: "github", url: "https://models.github.ai/inference/chat/completions", keyEnv: "GITHUB_MODELS_TOKEN", model: "openai/gpt-4.1-mini" },
  { name: "sambanova", url: "https://api.sambanova.ai/v1/chat/completions", keyEnv: "SAMBANOVA_API_KEY", model: "gpt-oss-120b" },
  { name: "nvidia", url: "https://integrate.api.nvidia.com/v1/chat/completions", keyEnv: "NVIDIA_API_KEY", model: "openai/gpt-oss-120b" },
  { name: "cohere", url: "https://api.cohere.ai/compatibility/v1/chat/completions", keyEnv: "COHERE_API_KEY", model: "command-a-03-2025" },
  { name: "huggingface", url: "https://router.huggingface.co/v1/chat/completions", keyEnv: "HUGGINGFACE_TOKEN", model: "openai/gpt-oss-120b" },
  { name: "cerebras", url: "https://api.cerebras.ai/v1/chat/completions", keyEnv: "CEREBRAS_API_KEY", model: "gpt-oss-120b" },
];
const urlOf = (p: Provider) => (typeof p.url === "function" ? p.url() : p.url);
const keyOf = (p: Provider) => process.env[p.keyEnv] || undefined;
const modelOf = (p: Provider) => process.env[`${p.name.toUpperCase()}_MODEL`] || p.model;

export const configuredProviders = (): string[] => PROVIDERS.filter((p) => keyOf(p) && urlOf(p)).map((p) => p.name);
export const isLlmConfigured = (): boolean => configuredProviders().length > 0;

// مزوّد اتعمله 429 أو وقع: متخطّى لحد الوقت ده
const coolUntil = new Map<string, number>();
export const _resetLlmCooldowns = () => coolUntil.clear();

const headers = (p: Provider): Record<string, string> => ({
  "Content-Type": "application/json", Authorization: `Bearer ${keyOf(p)}`,
  ...(p.name === "gemini" ? { "x-goog-api-key": keyOf(p) ?? "" } : {}),
});

export type ChatBody = { messages: { role: "system" | "user" | "assistant"; content: string }[]; max_tokens?: number; temperature?: number; response_format?: { type: "json_object" } };

/** بيرجّع Response من أول مزوّد نجح. لو كلهم فشلوا بيرجّع آخر رد فاشل، ولو مفيش مزوّد 503. */
export async function llmFetch(body: ChatBody, signal?: AbortSignal): Promise<Response> {
  const now = Date.now();
  const all = PROVIDERS.filter((p) => keyOf(p) && urlOf(p));
  const ready = all.filter((p) => (coolUntil.get(p.name) ?? 0) <= now);
  const order = ready.length ? ready : all; // لو كلهم في الانتظار نجرّب الكل برضه (أحسن من الرفض)
  if (!order.length) return new Response(JSON.stringify({ error: "no_llm_provider" }), { status: 503 });
  let last: Response | null = null;
  for (const p of order) {
    try {
      const res = await fetch(urlOf(p)!, { method: "POST", headers: headers(p), body: JSON.stringify({ ...body, model: modelOf(p) }), signal: signal ?? AbortSignal.timeout(30_000) });
      if (res.ok) return res;
      if (res.status === 429) { const ra = Number(res.headers.get("retry-after")); coolUntil.set(p.name, Date.now() + Math.min(Math.max(ra || 60, 30), 300) * 1000); }
      else if (res.status >= 500 || res.status === 401 || res.status === 403) coolUntil.set(p.name, Date.now() + 60_000);
      console.warn(`[LLM] ${p.name} failed HTTP ${res.status}, trying next provider`);
      last = res;
    } catch (e) {
      if (signal?.aborted) throw e;
      coolUntil.set(p.name, Date.now() + 60_000);
      console.warn(`[LLM] ${p.name} error: ${(e as Error).message}`);
    }
  }
  return last ?? new Response(JSON.stringify({ error: "all_providers_failed" }), { status: 503 });
}
