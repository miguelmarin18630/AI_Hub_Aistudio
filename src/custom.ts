import * as api from "./api.ts";
import * as catalog from "./catalog.ts";
import type {
  CustomProviderRecord,
  ModelData,
  ProviderInfo,
  ProviderPreset,
  UserConfig,
} from "./types.ts";

export const PRESETS: ProviderPreset[] = [
  {
    id: "openrouter",
    name: "OpenRouter",
    base: "https://openrouter.ai/api/v1",
    glyph: "↗",
    color: "#f2b84b",
    help: "Texto, imagen y vídeo con precios en vivo. Clave en openrouter.ai/keys",
  },
  {
    id: "ollama",
    name: "Ollama (Local)",
    base: "http://127.0.0.1:11434/v1",
    glyph: "⬢",
    color: "#4ec9b0",
    help: "Modelos locales 100 % gratis (no necesita clave). Abre Ollama en tu PC.",
  },
  {
    id: "opencode",
    name: "OpenCode",
    base: "https://opencode.ai/zen/v1",
    glyph: "◇",
    color: "#8b7bff",
    help: "OpenCode Zen (compatible con OpenAI). Clave en opencode.ai",
  },
  {
    id: "openai",
    name: "OpenAI",
    base: "https://api.openai.com/v1",
    glyph: "◎",
    color: "#10a37f",
    help: "Clave en platform.openai.com/api-keys",
  },
  {
    id: "gemini",
    name: "Google Gemini",
    base: "https://generativelanguage.googleapis.com/v1beta/openai",
    glyph: "✦",
    color: "#4285f4",
    help: "Clave en aistudio.google.com/apikey",
  },
  {
    id: "groq",
    name: "Groq",
    base: "https://api.groq.com/openai/v1",
    glyph: "⚡",
    color: "#f55036",
    help: "Clave en console.groq.com/keys",
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    base: "https://api.deepseek.com/v1",
    glyph: "◈",
    color: "#4d6bfe",
    help: "Clave en platform.deepseek.com/api_keys",
  },
  {
    id: "mistral",
    name: "Mistral",
    base: "https://api.mistral.ai/v1",
    glyph: "M",
    color: "#fa520f",
    help: "Clave en console.mistral.ai/api-keys",
  },
  {
    id: "together",
    name: "Together AI",
    base: "https://api.together.xyz/v1",
    glyph: "◐",
    color: "#0f6fff",
    help: "Clave en api.together.ai/settings/api-keys",
  },
  {
    id: "perplexity",
    name: "Perplexity",
    base: "https://api.perplexity.ai",
    glyph: "P",
    color: "#20b2aa",
    help: "Clave en perplexity.ai/settings/api",
  },
  {
    id: "fireworks",
    name: "Fireworks AI",
    base: "https://api.fireworks.ai/inference/v1",
    glyph: "Fw",
    color: "#ff6b35",
    help: "Clave en fireworks.ai/account/api-keys",
  },
  {
    id: "xai",
    name: "xAI (Grok)",
    base: "https://api.x.ai/v1",
    glyph: "X",
    color: "#1d1d1f",
    help: "Clave en console.x.ai",
  },
  {
    id: "cerebras",
    name: "Cerebras",
    base: "https://api.cerebras.ai/v1",
    glyph: "Cb",
    color: "#6b46c1",
    help: "Clave en cloud.cerebras.ai",
  },
  {
    id: "sambanova",
    name: "SambaNova",
    base: "https://api.sambanova.ai/v1",
    glyph: "Sn",
    color: "#0ea5e9",
    help: "Clave en cloud.sambanova.ai",
  },
  {
    id: "huggingface",
    name: "Hugging Face",
    base: "https://router.huggingface.co/v1",
    glyph: "HF",
    color: "#ffcc00",
    help: "Token en huggingface.co/settings/tokens",
  },
  {
    id: "novita",
    name: "Novita AI",
    base: "https://api.novita.ai/v3/openai",
    glyph: "Nv",
    color: "#7c3aed",
    help: "Clave en novita.ai/settings",
  },
  {
    id: "siliconflow",
    name: "SiliconFlow",
    base: "https://api.siliconflow.cn/v1",
    glyph: "SF",
    color: "#06b6d4",
    help: "Clave en siliconflow.cn/account/ak",
  },
  {
    id: "hyperbolic",
    name: "Hyperbolic",
    base: "https://api.hyperbolic.xyz/v1",
    glyph: "Hp",
    color: "#ec4899",
    help: "Clave en app.hyperbolic.xyz/settings",
  },
  {
    id: "cohere",
    name: "Cohere",
    base: "https://api.cohere.com/compatibility/v1",
    glyph: "Co",
    color: "#39d353",
    help: "Clave en dashboard.cohere.com/api-keys",
  },
  {
    id: "dashscope",
    name: "Alibaba (Qwen)",
    base: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    glyph: "Q",
    color: "#ff6a00",
    help: "Clave en dashscope.console.aliyun.com",
  },
  {
    id: "moonshot",
    name: "Moonshot (Kimi)",
    base: "https://api.moonshot.cn/v1",
    glyph: "K",
    color: "#1e3a8a",
    help: "Clave en platform.moonshot.cn",
  },
  {
    id: "minimax",
    name: "MiniMax",
    base: "https://api.minimax.chat/v1",
    glyph: "MM",
    color: "#000000",
    help: "Clave en platform.minimaxi.com",
  },
  {
    id: "custom",
    name: "Personalizado",
    base: "",
    glyph: "◆",
    color: "#9aa4b2",
    help: "Cualquier servidor compatible con OpenAI (p. ej. LM Studio: http://localhost:1234/v1)",
  },
];

/**
 * Motor y disponibilidad de modelos gratuitos por preset. Se aplican al añadir
 * el proveedor y el motor se puede cambiar después en Ajustes.
 * - `agent`: chat con lectura/escritura de proyectos (lo normal en un LLM actual).
 * - `chat`: proveedores sin herramientas (p. ej. Perplexity, API de búsqueda).
 * - `free_tier`: el proveedor permite usar modelos gratis por API con límites.
 *   Los que solo dan créditos de prueba no cuentan como gratis.
 */
const PRESET_DEFAULTS: Record<string, { engine: ProviderPreset["engine"]; free_tier: boolean }> = {
  openrouter: { engine: "agent", free_tier: true },
  ollama: { engine: "agent", free_tier: true },
  opencode: { engine: "agent", free_tier: false },
  openai: { engine: "agent", free_tier: false },
  gemini: { engine: "agent", free_tier: true },
  groq: { engine: "agent", free_tier: true },
  deepseek: { engine: "agent", free_tier: false },
  mistral: { engine: "agent", free_tier: false },
  together: { engine: "agent", free_tier: false },
  perplexity: { engine: "chat", free_tier: false },
  fireworks: { engine: "agent", free_tier: false },
  xai: { engine: "agent", free_tier: false },
  cerebras: { engine: "agent", free_tier: true },
  sambanova: { engine: "agent", free_tier: true },
  huggingface: { engine: "agent", free_tier: false },
  novita: { engine: "agent", free_tier: false },
  siliconflow: { engine: "agent", free_tier: false },
  hyperbolic: { engine: "agent", free_tier: false },
  cohere: { engine: "agent", free_tier: false },
  dashscope: { engine: "agent", free_tier: false },
  moonshot: { engine: "agent", free_tier: false },
  minimax: { engine: "agent", free_tier: false },
  custom: { engine: "chat", free_tier: false },
};

for (const preset of PRESETS) {
  const defaults = PRESET_DEFAULTS[preset.id];
  if (!defaults) continue;
  preset.engine = defaults.engine;
  preset.free_tier = defaults.free_tier;
}

const NOT_CHAT = [
  "embed",
  "whisper",
  "tts",
  "moderation",
  "transcri",
  "rerank",
  "davinci-002",
  "babbage-002",
  "robotics",
  "streaming-preview",
  "-live",
  "bidi",
  "veo-",
  "realtime",
  "audio",
  "guard",
  "orpheus",
  "speech",
];
const IMAGE_WORDS = ["image", "dall-e", "imagen", "flux", "gpt-image"];
const VISION_WORDS = [
  "vision",
  "4o",
  "gpt-4.1",
  "gpt-5",
  "gemini",
  "-vl",
  "vl-",
  "llava",
  "pixtral",
  "claude",
];

const OPENAI_PRICES: Record<string, [number, number]> = {
  "gpt-4o": [2.5, 10.0],
  "gpt-4o-mini": [0.15, 0.6],
  "gpt-4.1": [2.0, 8.0],
  "gpt-4.1-mini": [0.4, 1.6],
  "gpt-4.1-nano": [0.1, 0.4],
  "gpt-4-turbo": [10.0, 30.0],
  "gpt-4": [30.0, 60.0],
  "gpt-3.5-turbo": [0.5, 1.5],
  o1: [15.0, 60.0],
  "o1-mini": [1.1, 4.4],
  "o1-preview": [15.0, 60.0],
  o3: [2.0, 8.0],
  "o3-mini": [1.1, 4.4],
  "o4-mini": [1.1, 4.4],
};

export function presetById(presetId: string): ProviderPreset {
  return PRESETS.find((item) => item.id === presetId) || PRESETS[PRESETS.length - 1];
}

export function classify(modelId: string): "code" | "image" | null {
  const low = modelId.toLowerCase();
  if (NOT_CHAT.some((w) => low.includes(w))) return null;
  if (IMAGE_WORDS.some((w) => low.includes(w))) return "image";
  return "code";
}

function isVision(modelId: string): boolean {
  const low = modelId.toLowerCase();
  return VISION_WORDS.some((w) => low.includes(w));
}

function openaiPrice(modelId: string): [number | null, number | null] {
  const low = modelId.toLowerCase();
  const keys = Object.keys(OPENAI_PRICES).sort((a, b) => b.length - a.length);
  for (const key of keys) {
    if (low.includes(key)) return OPENAI_PRICES[key];
  }
  return [null, null];
}

export function isFreeModel(modelId: string): boolean {
  const text = String(modelId || "").toLowerCase();
  if (/^(gpt-|o1|o3|o4|chatgpt|claude-|dall-e)/i.test(text) && !text.includes("free")) {
    return false;
  }
  return (
    text.includes("free") ||
    text.includes("preview") ||
    text.includes("trial") ||
    text.includes("distill") ||
    text.includes("coder") ||
    text.endsWith("-code") ||
    text.includes("-code-") ||
    text.includes("instruct") ||
    text.includes("-small") ||
    text.includes("v0.1") ||
    text.includes("flash")
  );
}

// Proveedores con tier gratuito real por defecto (dentro de sus límites de uso).
const FREE_TIER_PROVIDERS = new Set([
  "cerebras",
  "groq",
  "gemini",
  "sambanova",
]);

/** ¿Este modelo concreto es gratuito según el proveedor y su categoría? */
export function isFreeModelFor(
  record: CustomProviderRecord,
  modelId: string,
  category: "code" | "image" | null
): boolean {
  // OpenCode Zen: sus modelos «free» no se pueden usar por API (se ocultan), y
  // el resto es de pago. No aplicar el heurístico de nombres como «flash».
  if (/opencode\.ai/i.test(String(record.base || ""))) {
    return /(^|[^a-z])(free|gratis)([^a-z]|$)/i.test(modelId);
  }
  if (category === "image") {
    // Los tiers gratuitos son de texto: no cubren generación de imágenes. Un
    // modelo de imagen solo se marca gratis si el usuario lo declara en
    // "todos los modelos son gratuitos" o si su propio ID lo dice ("...-free").
    return Boolean(record.all_free) || /(^|[^a-z])(free|gratis)([^a-z]|$)/i.test(modelId);
  }
  return hasFreeTier(record) || isFreeModel(modelId);
}

export function hasFreeTier(record: CustomProviderRecord): boolean {
  if (record.all_free) return true;
  const id = String(record.id || "").toLowerCase().replace(/^custom_/, "").replace(/_\d+$/, "");
  const base = String(record.base || "").toLowerCase();
  if (FREE_TIER_PROVIDERS.has(id)) return true;
  for (const p of FREE_TIER_PROVIDERS) {
    if (base.includes(p)) return true;
  }
  return false;
}

/**
 * Modelos que el proveedor solo permite dentro de su propia aplicación.
 * OpenCode Zen ofrece modelos «free» que únicamente funcionan en la app de
 * OpenCode: por API responden 429 «Free models work in OpenCode». No tiene
 * sentido listarlos si no se pueden usar desde aquí.
 */
export function isAppOnlyModel(record: CustomProviderRecord, modelId: string): boolean {
  const base = String(record.base || "").toLowerCase();
  if (!base.includes("opencode.ai/zen")) return false;
  return /(^|[^a-z])free([^a-z]|$)/i.test(String(modelId || ""));
}

export function records(cfg: UserConfig): CustomProviderRecord[] {
  return Array.isArray(cfg.custom_providers)
    ? cfg.custom_providers.filter((item) => Boolean(item && typeof item === "object"))
    : [];
}

export function getCustom(cfg: UserConfig, pid: string): CustomProviderRecord | null {
  return records(cfg).find((item) => item.id === pid) || null;
}

export function uniqueId(cfg: UserConfig, presetId: string): string {
  const taken = new Set([
    ...catalog.BASE_PROVIDERS.map((p) => p.id),
    ...records(cfg).map((r) => r.id),
  ]);
  let candidate = presetId;
  let num = 2;
  while (taken.has(candidate)) {
    candidate = `${presetId}-${num}`;
    num += 1;
  }
  return candidate;
}

export function providerEntry(record: CustomProviderRecord): ProviderInfo {
  return {
    id: record.id,
    name: record.name,
    sub: record.base || "",
    glyph: record.glyph || "◆",
    color: record.color || "#9aa4b2",
    custom: true,
    categories: Array.isArray(record.categories) && record.categories.length ? record.categories : ["code"],
  };
}

/** Filtro «Solo los modelos que sean gratuitos»: el chat se filtra, la media no. */
export function filterOnlyFree(models: ModelData[], onlyFree: boolean): ModelData[] {
  if (!onlyFree) return models;
  // Los modelos de imagen/vídeo casi nunca tienen tier gratuito y ocultarlos
  // impediría usarlos aunque el usuario los quiera para generar.
  return models.filter((m) => m.free || m.category !== "code");
}

export async function fetchCustomModels(record: CustomProviderRecord): Promise<ModelData[]> {
  const base = String(record.base || "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\//.test(base)) {
    throw new api.ApiError("La URL debe empezar por http:// o https://");
  }
  const lowBase = base.toLowerCase();
  if (lowBase.includes("openrouter.ai")) {
    const orModels = await catalog.fetchOpenRouterCatalog(record.id, false, false);
    return filterOnlyFree(orModels, Boolean(record.only_free));
  }
  if (record.id.toLowerCase().includes("ollama") || lowBase.includes(":11434")) {
    return await catalog.fetchOllamaCatalog(record.id, base);
  }
  const resp = await api.requestJson<
    | { data?: Array<Record<string, unknown>>; models?: Array<Record<string, unknown>> }
    | Array<Record<string, unknown>>
  >(`${base}/models`, null, record.key || "", 30_000);
  const raw = Array.isArray(resp)
    ? resp
    : Array.isArray(resp.data)
      ? resp.data
      : Array.isArray(resp.models)
        ? resp.models
        : [];
  const pid = record.id;
  const name = record.name || pid;
  const seenIds = new Set<string>();
  const models: ModelData[] = [];

  for (const item of raw) {
    const rawId = String(item.id || item.name || "").trim();
    const modelId = rawId.startsWith("models/") ? rawId.slice("models/".length) : rawId;
    const uniqueKey = `${pid}:${modelId}`;
    if (!modelId || seenIds.has(uniqueKey)) continue;
    const category = classify(modelId);
    if (!category) continue;
    // Modelos que solo valen dentro de la app del proveedor (OpenCode Zen free).
    if (isAppOnlyModel(record, modelId)) continue;
    seenIds.add(uniqueKey);
    const vision = isVision(modelId) && category === "code";
    const tags = category === "code" ? ["herramientas"] : ["imagen"];
    if (vision) tags.push("visión");
    const isOpenAI = base.toLowerCase().includes("api.openai.com");
    const [pIn, pOut] = isOpenAI ? openaiPrice(modelId) : [null, null];
    const hasOpenAIPaidPrice = isOpenAI && (pIn != null || pOut != null);
    // Los tiers gratuitos son de texto: no cubren generación de imágenes. Un
    // modelo de imagen solo se marca gratis si el usuario lo declara o si su
    // propio ID lo dice ("...-free"), nunca por el heurístico de nombre.
    const isFree = hasOpenAIPaidPrice ? false : isFreeModelFor(record, modelId, category);
    let customPaid: boolean;
    if (hasOpenAIPaidPrice) {
      tags.push("de pago");
      customPaid = false;
    } else {
      customPaid = !isFree;
      if (!isFree) tags.push("de pago");
    }
    const rawCtx = Number(
      item.context_length || item.context_window || item.input_token_limit || item.max_model_len || 0
    );
    const context = Number.isFinite(rawCtx) && rawCtx > 0 ? rawCtx : null;
    models.push({
      provider: pid,
      uid: modelId,
      name: String(item.display_name || item.displayName || modelId),
      category,
      free: isFree,
      p_in: pIn,
      p_out: pOut,
      price: isFree ? 0 : null,
      unit: category === "code" ? "1M tokens" : "imagen",
      context,
      desc: isFree
        ? `Modelo gratuito de ${name} (sujeto a los límites de uso de tu plan).`
        : `Modelo de pago de ${name}. La API no envía la tarifa exacta; consúltala en tu panel de ${name}.`,
      tags,
      extra: {
        modality: vision ? "text+image->text" : "text->text",
        custom: true,
        free_model: isFree,
        custom_paid: customPaid,
      },
    });
  }

  if (!models.length) {
    if (base.toLowerCase().includes("opencode.ai/zen")) {
      throw new api.ApiError(
        "OpenCode Zen solo permite usar sus modelos «free» dentro de la app de OpenCode; por API no funcionan. " +
          "Añade un modelo de pago o usa otro proveedor."
      );
    }
    throw new api.ApiError("La API respondió, pero no encontré modelos de chat ni de imagen.");
  }
  if (record.only_free) {
    const freeOnly = filterOnlyFree(models, true);
    if (!freeOnly.length) {
      throw new api.ApiError(
        base.toLowerCase().includes("opencode.ai/zen")
          ? "OpenCode Zen no tiene modelos gratuitos utilizables por API. Desmarca «Solo los modelos que sean gratuitos» para ver los de pago."
          : "Este proveedor no tiene modelos gratuitos detectados. Edítalo y desmarca «Solo los modelos que sean gratuitos» si quieres ver los de pago."
      );
    }
    return freeOnly;
  }
  return models;
}
