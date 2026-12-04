"use strict";

const $ = (id) => document.getElementById(id);
const DEFAULT_GROUPS = [
  { id: "code", label: "Programación", short_label: "Código", icon: "⌘" },
  { id: "reasoning", label: "Razonamiento", short_label: "Razona", icon: "◈" },
  { id: "vision", label: "Visión y multimodal", short_label: "Visión", icon: "◉" },
  { id: "chat", label: "Chat y texto", short_label: "Chat", icon: "✦" },
  { id: "image", label: "Imagen", short_label: "Imagen", icon: "◫" },
  { id: "video", label: "Vídeo", short_label: "Vídeo", icon: "▶" },
];

const state = {
  user: null,
  baseProviders: [],
  presets: [],
  providers: [],
  groups: DEFAULT_GROUPS,
  models: [],
  projects: [],
  settings: null,
  hardware: null,
  vault: null,
  vaultHandle: null,
  vaultFileName: "",
  vaultDiskSynced: false,
  vaultServerSynced: false,
  vaultSyncTimer: null,
  quotaCache: new Map(),
  vaultLegacyOnServer: false,
  pendingBootstrapPack: null,
  group: "all",
  providerFilter: null,
  search: "",
  filter: "all",
  sort: "price-asc",
  autoSwitchFree: true,
  collapsedProviders: new Set(),
  collapsedGroups: new Set(),
  selected: null,
  toolsPreference: false,
  project: "",
  localProject: null,
  localProjects: [],
  messages: [],
  attachments: [],
  history: [],
  conversationId: null,
  busy: false,
  generating: false,
  pullingModel: false,
  activePull: null,
  controller: null,
  filePath: "",
  mobile: false,
  pwaPrompt: null,
  pwaInstalled: false,
  pwaIOS: false,
};

/* ------------------------------------------------------------------ almacén local en disco duro */

const VAULT_DB_NAME = "aihub-local-vault";
const VAULT_DB_VERSION = 2;
const VAULT_STORE = "vaults";
const HANDLE_STORE = "handles";
const LOCAL_PROJECTS_STORE = "local_projects";

function defaultVault() {
  return {
    version: 1,
    updated_at: Date.now(),
    migrated_from_server: false,
    engines_auto: 0,
    openrouter_api_key: "",
    custom_providers: [],
    models_by_provider: {},
    favorite_models: [],
    usage: {},
    limits: {},
    history: { items: [], current: null },
    prefs: { group: "all", sort: "price-asc", filter: "all", provider: null, selected_model: "", auto_switch_free: true },
  };
}

function normalizeVault(raw) {
  const base = defaultVault();
  if (!raw || typeof raw !== "object") return base;
  if (typeof raw.openrouter_api_key === "string") base.openrouter_api_key = raw.openrouter_api_key;
  if (Array.isArray(raw.custom_providers)) {
    base.custom_providers = raw.custom_providers
      .filter((item) => item && typeof item === "object" && item.id && item.base)
      .map((item) => ({
        id: String(item.id),
        name: String(item.name || item.id),
        base: String(item.base).trim().replace(/\/+$/, ""),
        key: String(item.key || ""),
        glyph: String(item.glyph || "◆"),
        color: String(item.color || "#9aa4b2"),
        categories: Array.isArray(item.categories) && item.categories.length ? item.categories : ["code"],
        all_free: Boolean(item.all_free),
        only_free: Boolean(item.only_free),
        tpm: Number(item.tpm) > 0 ? Math.floor(Number(item.tpm)) : null,
        engine: ["chat", "files", "agent", "multimodal"].includes(item.engine) ? item.engine : "chat",
        client_direct: Boolean(item.client_direct),
      }));
  }
  if (raw.models_by_provider && typeof raw.models_by_provider === "object" && !Array.isArray(raw.models_by_provider)) {
    base.models_by_provider = raw.models_by_provider;
  }
  if (Array.isArray(raw.favorite_models)) {
    base.favorite_models = raw.favorite_models.filter((x) => typeof x === "string");
  }
  if (raw.usage && typeof raw.usage === "object" && !Array.isArray(raw.usage)) {
    base.usage = raw.usage;
  }
  if (raw.limits && typeof raw.limits === "object" && !Array.isArray(raw.limits)) {
    const now = Date.now();
    for (const [key, value] of Object.entries(raw.limits)) {
      if (!value || typeof value !== "object") continue;
      const until = Number(value.until || 0);
      if (!Number.isFinite(until) || until <= now) continue; // límite ya caducado
      base.limits[key] = {
        until,
        reason: String(value.reason || "").slice(0, 240),
        at: Number(value.at || 0),
      };
    }
  }
  if (raw.history && typeof raw.history === "object") {
    base.history = {
      items: Array.isArray(raw.history.items) ? raw.history.items.slice(0, 50) : [],
      current:
        raw.history.current &&
        typeof raw.history.current === "object" &&
        Array.isArray(raw.history.current.messages) &&
        raw.history.current.messages.length
          ? raw.history.current
          : null,
    };
  }
  if (raw.prefs && typeof raw.prefs === "object") {
    base.prefs = { ...base.prefs, ...raw.prefs };
  }
  base.migrated_from_server = Boolean(raw.migrated_from_server);
  base.engines_auto = Number(raw.engines_auto || 0);
  base.updated_at = Number(raw.updated_at || Date.now());

  // Migrar clave legada openrouter_api_key a proveedor añadido en custom_providers
  const legacyOrKey = String(base.openrouter_api_key || "").trim();
  if (legacyOrKey) {
    const existingOr = base.custom_providers.find((p) =>
      String(p.base || "").toLowerCase().includes("openrouter.ai")
    );
    if (existingOr) {
      if (!existingOr.key) existingOr.key = legacyOrKey;
    } else {
      const migratedId = "custom_openrouter";
      base.custom_providers.unshift({
        id: migratedId,
        name: "OpenRouter",
        base: "https://openrouter.ai/api/v1",
        key: legacyOrKey,
        glyph: "↗",
        color: "#f2b84b",
        categories: ["code", "media"],
      });
      if (Array.isArray(base.models_by_provider.openrouter) && !base.models_by_provider[migratedId]) {
        base.models_by_provider[migratedId] = base.models_by_provider.openrouter.map((m) => ({
          ...m,
          provider: migratedId,
        }));
      }
    }
    base.openrouter_api_key = "";
  }
  return base;
}

function vaultHasUserData(vault) {
  if (!vault) return false;
  return Boolean(
    vault.openrouter_api_key ||
      (vault.custom_providers && vault.custom_providers.length) ||
      (vault.favorite_models && vault.favorite_models.length) ||
      (vault.usage && Object.keys(vault.usage).length) ||
      (vault.history && vault.history.items && vault.history.items.length) ||
      (vault.history && vault.history.current && vault.history.current.messages && vault.history.current.messages.length)
  );
}

function openVaultDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB no disponible"));
      return;
    }
    const req = indexedDB.open(VAULT_DB_NAME, VAULT_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(VAULT_STORE)) db.createObjectStore(VAULT_STORE);
      if (!db.objectStoreNames.contains(HANDLE_STORE)) db.createObjectStore(HANDLE_STORE);
      if (!db.objectStoreNames.contains(LOCAL_PROJECTS_STORE)) db.createObjectStore(LOCAL_PROJECTS_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("No se pudo abrir IndexedDB"));
  });
}

async function idbGet(storeName, key) {
  const db = await openVaultDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(storeName, key, value) {
  const db = await openVaultDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbDelete(storeName, key) {
  const db = await openVaultDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function idbGetAll(storeName) {
  const db = await openVaultDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
    req.onerror = () => reject(req.error);
  });
}

const supportsDiskFileSync = () =>
  typeof window !== "undefined" &&
  typeof window.showSaveFilePicker === "function" &&
  typeof window.showOpenFilePicker === "function";

async function writeVaultToDiskHandle(handle, vault, requestPerm = false) {
  if (!handle) return false;
  try {
    let perm = await handle.queryPermission({ mode: "readwrite" });
    if (perm !== "granted" && requestPerm) {
      perm = await handle.requestPermission({ mode: "readwrite" });
    }
    if (perm !== "granted") {
      state.vaultDiskSynced = false;
      return false;
    }
    const writable = await handle.createWritable();
    await writable.write(JSON.stringify(vault, null, 2));
    await writable.close();
    state.vaultDiskSynced = true;
    return true;
  } catch {
    state.vaultDiskSynced = false;
    return false;
  }
}

async function pushVaultToServerNow() {
  if (!state.user || !state.vault) return false;
  try {
    await api("/api/vault/sync", { method: "POST", body: { vault: state.vault } });
    state.vaultServerSynced = true;
    return true;
  } catch {
    state.vaultServerSynced = false;
    return false;
  }
}

function scheduleServerVaultSync() {
  if (!state.user || !state.vault) return;
  if (state.vaultSyncTimer) clearTimeout(state.vaultSyncTimer);
  state.vaultSyncTimer = setTimeout(() => {
    state.vaultSyncTimer = null;
    pushVaultToServerNow();
  }, 450);
}

async function syncVaultWithServer(forcePull = false) {
  if (!state.user || !state.vault) return "none";
  try {
    const res = await api("/api/vault/sync");
    const localHas = vaultHasUserData(state.vault);
    const localTs = Number(state.vault.updated_at || 0);
    if (res && res.has_vault && res.vault) {
      const remote = normalizeVault(res.vault);
      const remoteHas = vaultHasUserData(remote);
      const remoteTs = Number(remote.updated_at || res.updated_at || 0);
      if (remoteHas && (forcePull || !localHas || remoteTs > localTs)) {
        state.vault = remote;
        try {
          await idbSet(VAULT_STORE, state.user.id, state.vault);
        } catch {
          try {
            localStorage.setItem(`aihub.vault.fallback.${state.user.id}`, JSON.stringify(state.vault));
          } catch {
            /* ignore */
          }
        }
        state.vaultServerSynced = true;
        return "pulled";
      }
      if (localHas && localTs > remoteTs) {
        const ok = await pushVaultToServerNow();
        return ok ? "pushed" : "none";
      }
      state.vaultServerSynced = true;
      return "same";
    }
    if (localHas) {
      const ok = await pushVaultToServerNow();
      return ok ? "pushed" : "none";
    }
    return "none";
  } catch {
    return "none";
  }
}

async function loadUserVault(userId) {
  let raw = null;
  try {
    raw = await idbGet(VAULT_STORE, userId);
  } catch {
    try {
      raw = JSON.parse(localStorage.getItem(`aihub.vault.fallback.${userId}`) || "null");
    } catch {
      raw = null;
    }
  }
  state.vault = normalizeVault(raw);
  state.vaultHandle = null;
  state.vaultFileName = "";
  state.vaultDiskSynced = false;
  state.vaultServerSynced = false;
  try {
    const handle = await idbGet(HANDLE_STORE, userId);
    if (handle) {
      state.vaultHandle = handle;
      state.vaultFileName = handle.name || "aihub-datos.json";
      const perm = await handle.queryPermission({ mode: "readwrite" }).catch(() => "prompt");
      state.vaultDiskSynced = perm === "granted";
    }
  } catch {
    /* ignore */
  }
  await syncVaultWithServer(false);
  return state.vault;
}

async function saveUserVault(skipServerSync = false) {
  if (!state.user || !state.vault) return;
  const userId = state.user.id;
  state.vault.updated_at = Date.now();
  try {
    await idbSet(VAULT_STORE, userId, state.vault);
  } catch {
    try {
      localStorage.setItem(`aihub.vault.fallback.${userId}`, JSON.stringify(state.vault));
    } catch {
      /* ignore quota */
    }
  }
  if (state.vaultHandle) {
    await writeVaultToDiskHandle(state.vaultHandle, state.vault, false);
  }
  if (!skipServerSync) {
    scheduleServerVaultSync();
  }
}

async function maybeMigrateLegacyVault() {
  if (!state.user || !state.vault) return;
  try {
    const legacy = await api("/api/vault/legacy");
    state.vaultLegacyOnServer = Boolean(legacy && legacy.has_data);
    if (!state.vaultLegacyOnServer) return;
    if (state.vault.migrated_from_server || vaultHasUserData(state.vault)) return;
    const d = legacy.data || {};
    state.vault.openrouter_api_key = String(d.openrouter_api_key || "");
    if (Array.isArray(d.custom_providers)) state.vault.custom_providers = d.custom_providers;
    if (Array.isArray(d.favorite_models)) state.vault.favorite_models = d.favorite_models;
    if (d.usage && typeof d.usage === "object") state.vault.usage = d.usage;
    if (d.history && typeof d.history === "object") {
      state.vault.history = {
        items: Array.isArray(d.history.items) ? d.history.items : [],
        current: d.history.current || null,
      };
    }
    state.vault.migrated_from_server = true;
    state.vault = normalizeVault(state.vault);
    await saveUserVault();
    toast("Tus proveedores, claves e historial anteriores se han guardado en tu disco duro local.", "ok");
  } catch {
    /* server legacy check optional */
  }
}

async function linkHardDriveFile() {
  if (!supportsDiskFileSync()) {
    toast("Tu navegador no soporta sincronización directa de archivo. Usa «Exportar copia (.json)».", "error");
    return false;
  }
  try {
    const suggested = `aihub-datos-${state.user ? state.user.id : "usuario"}.json`;
    const handle = await window.showSaveFilePicker({
      suggestedName: suggested,
      types: [{ description: "Datos de AI Hub (JSON)", accept: { "application/json": [".json"] } }],
    });
    const ok = await writeVaultToDiskHandle(handle, state.vault, true);
    if (!ok) throw new Error("No se obtuvo permiso de escritura en el archivo.");
    state.vaultHandle = handle;
    state.vaultFileName = handle.name || suggested;
    await idbSet(HANDLE_STORE, state.user.id, handle).catch(() => {});
    toast(`Archivo vinculado y sincronizado: ${state.vaultFileName}`, "ok");
    return true;
  } catch (exc) {
    if (exc && exc.name === "AbortError") return false;
    toast((exc && exc.message) || "No se pudo vincular el archivo.", "error");
    return false;
  }
}

async function applyImportedVaultObject(parsed) {
  if (!parsed || typeof parsed !== "object") {
    throw new Error("El archivo JSON no tiene un formato válido de AI Hub.");
  }
  const prevCache = (state.vault && state.vault.models_by_provider) || {};
  // Support both full vault export and legacy config.json / conversations.json
  const imported = normalizeVault(parsed);
  if (Array.isArray(parsed.items) && !parsed.history) {
    imported.history = {
      items: parsed.items,
      current: parsed.current || null,
    };
  }
  const hasImportedCache = Object.keys(imported.models_by_provider || {}).length > 0;
  if (!hasImportedCache && Object.keys(prevCache).length > 0) {
    imported.models_by_provider = { ...prevCache };
  }
  imported.migrated_from_server = true;
  state.vault = imported;
  await saveUserVault();
  syncStateFromVault();
  renderProviders();
  renderModels();
  renderDetail();
  if (state.vault.history.current && state.vault.history.current.messages?.length) {
    applyConversation(state.vault.history.current);
  } else {
    state.messages = [];
    state.conversationId = null;
    renderMessages();
  }
  const needsRefresh =
    !hasImportedCache &&
    ((imported.custom_providers && imported.custom_providers.length > 0) || Boolean(imported.openrouter_api_key));
  if (needsRefresh) {
    await refreshCatalog(true);
  }
}

async function openHardDriveFile() {
  if (supportsDiskFileSync()) {
    try {
      const [handle] = await window.showOpenFilePicker({
        multiple: false,
        types: [{ description: "Datos de AI Hub (JSON)", accept: { "application/json": [".json"] } }],
      });
      const file = await handle.getFile();
      const parsed = JSON.parse(await file.text());
      await applyImportedVaultObject(parsed);
      state.vaultHandle = handle;
      state.vaultFileName = handle.name || file.name;
      await writeVaultToDiskHandle(handle, state.vault, true);
      await idbSet(HANDLE_STORE, state.user.id, handle).catch(() => {});
      toast(`Datos cargados y sincronizados con ${state.vaultFileName}`, "ok");
      return true;
    } catch (exc) {
      if (exc && exc.name === "AbortError") return false;
      toast((exc && exc.message) || "No se pudo abrir el archivo.", "error");
      return false;
    }
  }
  return triggerJsonImportInput();
}

function triggerJsonImportInput() {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json,.json";
    input.onchange = async () => {
      const file = input.files && input.files[0];
      if (!file) { resolve(false); return; }
      try {
        const parsed = JSON.parse(await file.text());
        await applyImportedVaultObject(parsed);
        toast(`Datos importados desde ${file.name}.`, "ok");
        resolve(true);
      } catch (exc) {
        toast((exc && exc.message) || "Archivo JSON no válido.", "error");
        resolve(false);
      }
    };
    input.click();
  });
}

function exportVaultBackup() {
  if (!state.vault) return;
  const filename = `aihub-datos-${state.user ? state.user.id : "usuario"}.json`;
  const blob = new Blob([JSON.stringify(state.vault, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast(`Copia guardada en tu equipo: ${filename}`, "ok");
}

function getClientAuth(providerId) {
  if (!state.vault) return null;
  const rec = (state.vault.custom_providers || []).find((p) => p.id === providerId);
  if (rec) {
    return {
      api_key: String(rec.key || "").trim(),
      base: String(rec.base || "").trim(),
      tpm: Number(rec.tpm) > 0 ? Math.floor(Number(rec.tpm)) : null,
      engine: rec.engine || "chat",
      client_direct: Boolean(rec.client_direct),
    };
  }
  if (providerId === "openrouter") {
    const key = String(state.vault.openrouter_api_key || "").trim();
    return key ? { api_key: key, base: "https://openrouter.ai/api/v1", engine: "chat", client_direct: false } : null;
  }
  return null;
}

const ENGINE_LABELS = { chat: "Chat", files: "Archivos", agent: "Agente", multimodal: "Multimodal" };

/** Significado de cada motor: se muestra al elegirlo en Ajustes. */
const ENGINE_HELP = {
  chat:
    "Chat puro: conversación normal, sin herramientas automáticas. El acceso a archivos se activa con el check manual de cada chat.",
  files:
    "Chat + Archivos: el modelo puede listar y leer archivos y carpetas del proyecto, pero no crear ni modificar nada.",
  agent:
    "Agente: lectura y escritura. Puede listar, leer, crear y editar archivos del proyecto para hacer cambios reales.",
  multimodal:
    "Multimodal: analiza imágenes y vídeos adjuntos. Desactiva las herramientas de archivos y proyectos.",
};

function engineHelpText(engine) {
  return ENGINE_HELP[engine] || ENGINE_HELP.chat;
}

function providerEngine(providerId) {
  const rec = ((state.vault && state.vault.custom_providers) || []).find((p) => p.id === providerId);
  const engine = rec && rec.engine;
  return ["chat", "files", "agent", "multimodal"].includes(engine) ? engine : "chat";
}

function providerIsDirect(providerId) {
  const rec = ((state.vault && state.vault.custom_providers) || []).find((p) => p.id === providerId);
  return Boolean(rec && rec.client_direct && isLocalDirectBase(rec.base));
}

/** Preset que corresponde a la URL de un proveedor ya añadido (por host). */
function presetForProvider(record) {
  const base = String((record && record.base) || "").toLowerCase();
  let host = "";
  try { host = new URL(base).host.toLowerCase(); } catch { /* ignore */ }
  if (!host) return null;
  return (state.presets || []).find((preset) => {
    try { return new URL(String(preset.base || "")).host.toLowerCase() === host; } catch { return false; }
  }) || null;
}

/** Motor recomendado según el proveedor (el usuario puede cambiarlo después). */
function suggestedEngineFor(record) {
  const preset = presetForProvider(record);
  if (preset && preset.engine) return preset.engine;
  const text = `${(record && record.id) || ""} ${(record && record.name) || ""} ${(record && record.base) || ""}`.toLowerCase();
  if (/opencode\.ai|ollama|:11434|localhost|127\.0\.0\.1/.test(text)) return "agent";
  return "chat";
}

/**
 * Migración única: los proveedores añadidos antes de que el motor fuera
 * automático se quedaron en «chat». Se les asigna el motor de su preset.
 */
function migrateProviderEngines() {
  if (!state.vault) return false;
  if (Number(state.vault.engines_auto || 0) >= 2) return false;
  const providers = state.vault.custom_providers || [];
  // Sin la lista de presets no se puede acertar el motor: reintentar al cargar.
  if (!(state.presets || []).length && providers.length) return false;
  for (const record of providers) {
    const next = suggestedEngineFor(record);
    if (next && record.engine !== next) record.engine = next;
  }
  state.vault.engines_auto = 2;
  return true;
}

function uniqueCustomProviderId(presetId) {
  const taken = new Set([
    ...(state.baseProviders || []).map((p) => p.id),
    ...((state.vault && state.vault.custom_providers) || []).map((p) => p.id),
  ]);
  const clean = String(presetId || "custom").toLowerCase().replace(/[^a-z0-9]+/g, "") || "custom";
  let pid = `custom_${clean}`;
  let idx = 2;
  while (taken.has(pid)) {
    pid = `custom_${clean}_${idx}`;
    idx += 1;
  }
  return pid;
}

function customProviderToEntry(record) {
  let host = record.base;
  try { host = new URL(record.base).host || record.base; } catch { /* ignore */ }
  return {
    id: record.id,
    name: record.name,
    sub: host,
    glyph: record.glyph || "◆",
    color: record.color || "#9aa4b2",
    categories: Array.isArray(record.categories) && record.categories.length ? record.categories : ["code"],
    custom: true,
  };
}

/** Modelos que solo funcionan dentro de la app del proveedor (OpenCode Zen «free»). */
function isAppOnlyModelEntry(providerId, model) {
  const rec = ((state.vault && state.vault.custom_providers) || []).find((p) => p.id === providerId);
  const base = String((rec && rec.base) || "").toLowerCase();
  if (!base.includes("opencode.ai/zen")) return false;
  return /(^|[^a-z])free([^a-z]|$)/i.test(String((model && model.uid) || ""));
}

function syncStateFromVault() {
  if (!state.vault) return;
  const customEntries = (state.vault.custom_providers || []).map(customProviderToEntry);
  state.providers = [...(state.baseProviders || []), ...customEntries];
  const activeIds = new Set(state.providers.map((p) => p.id));
  const models = [];
  const cache = state.vault.models_by_provider || {};
  for (const pid of Object.keys(cache)) {
    if (!activeIds.has(pid)) continue;
    const list = Array.isArray(cache[pid]) ? cache[pid] : [];
    for (const m of list) {
      if (isAppOnlyModelEntry(pid, m)) continue;
      models.push(m);
    }
  }
  state.models = models;
  state.favorites = [...(state.vault.favorite_models || [])];
  state.history = (state.vault.history && state.vault.history.items) || [];
}

function todayIsoDate() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function emptyUsageBucket() {
  return { requests: 0, prompt: 0, completion: 0, cost: 0, images: 0, videos: 0 };
}

function getLocalUsage(provider, uid) {
  const key = `${provider}:${uid}`;
  const raw = (state.vault && state.vault.usage && state.vault.usage[key]) || {};
  const today = todayIsoDate();
  const todayBucket = raw.date === today && raw.today ? { ...emptyUsageBucket(), ...raw.today } : emptyUsageBucket();
  return { ...emptyUsageBucket(), ...raw, date: today, today: todayBucket };
}

function recordLocalUsage(provider, uid, delta) {
  if (!state.vault) return;
  const key = `${provider}:${uid}`;
  const stats = getLocalUsage(provider, uid);
  const reqInc = delta.requests != null ? Number(delta.requests) : 1;
  const promptInc = Number(delta.prompt || delta.prompt_tokens || 0);
  const compInc = Number(delta.completion || delta.completion_tokens || 0);
  const costInc = Number(delta.cost || 0);
  const imgInc = Number(delta.images || 0);
  const vidInc = Number(delta.videos || 0);
  for (const bucket of [stats, stats.today]) {
    bucket.requests = (bucket.requests || 0) + reqInc;
    bucket.prompt = (bucket.prompt || 0) + promptInc;
    bucket.completion = (bucket.completion || 0) + compInc;
    bucket.cost = Number(((bucket.cost || 0) + costInc).toFixed(8));
    bucket.images = (bucket.images || 0) + imgInc;
    bucket.videos = (bucket.videos || 0) + vidInc;
  }
  state.vault.usage[key] = stats;
  saveUserVault();
  return stats;
}

function describeLocalUsage(stats) {
  if (!stats || !stats.requests) return "Sin consumo todavía.";
  const parts = [`${stats.requests} petición${stats.requests === 1 ? "" : "es"}`];
  const tokens = (stats.prompt || 0) + (stats.completion || 0);
  if (tokens) parts.push(`${fmtTokens(tokens)} tokens`);
  if (stats.images) parts.push(`${stats.images} imagen${stats.images === 1 ? "" : "es"}`);
  if (stats.videos) parts.push(`${stats.videos} vídeo${stats.videos === 1 ? "" : "s"}`);
  if (stats.cost) parts.push(`$${Number(stats.cost).toFixed(4)}`);
  return parts.join(" · ");
}

/* ------------------------------------------------------------------ util */

function esc(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtSize(bytes) {
  if (!bytes) return "";
  if (bytes >= 1024 * 1024 * 1024) return (bytes / 1024 / 1024 / 1024).toFixed(1) + " GB";
  if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + " MB";
  if (bytes >= 1024) return Math.round(bytes / 1024) + " KB";
  return bytes + " B";
}

function debounce(fn, ms) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

function textOf(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .filter((part) => part && typeof part === "object" && part.text)
      .map((part) => String(part.text))
      .join("\n");
  }
  return value == null ? "" : String(value);
}

function fmtWhen(stamp) {
  const value = Number(stamp || 0) * 1000;
  if (!value) return "";
  const date = new Date(value);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) {
    return date.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
  }
  return date.toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit", year: "2-digit" });
}

function fmtTokens(value) {
  const n = Math.max(0, Number(value) || 0);
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(".", ",") + "M";
  if (n >= 10_000) return Math.round(n / 1000) + "K";
  if (n >= 1000) return (n / 1000).toFixed(1).replace(".", ",") + "K";
  return String(n);
}

const isPhone = () => window.matchMedia("(max-width: 760px)").matches;
const isNarrow = () => window.matchMedia("(max-width: 1100px)").matches;

function toast(message, kind = "") {
  const root = $("toast-root");
  const item = document.createElement("div");
  item.className = "toast " + kind;
  item.textContent = message;
  root.appendChild(item);
  setTimeout(() => item.remove(), 5000);
}

function showLoading(text) {
  closeModal();
  const root = $("modal-root");
  root.innerHTML = `
    <div class="loading-overlay">
      <div class="loading-card"><span class="spinner"></span><span>${esc(text)}</span></div>
    </div>`;
}

function hideLoading() {
  const overlay = document.querySelector(".loading-overlay");
  if (overlay) overlay.remove();
}

function openModal(html, name = "") {
  const root = $("modal-root");
  const attr = name ? ` data-modal="${esc(name)}"` : "";
  root.innerHTML = `<div class="modal-overlay"${attr}><div class="modal">${html}</div></div>`;
  const overlay = root.querySelector(".modal-overlay");
  overlay.addEventListener("mousedown", (event) => {
    if (event.target === overlay) closeModal();
  });
  root.querySelectorAll("[data-close]").forEach((btn) => {
    btn.addEventListener("click", closeModal);
  });
}

function closeModal() {
  $("modal-root").innerHTML = "";
}

function activeModalName() {
  const overlay = $("modal-root").querySelector(".modal-overlay");
  return overlay ? (overlay.dataset.modal || "generic") : "";
}

function isEditableTarget(target) {
  if (!target || !(target instanceof Element)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

const isMacPlatform = () => /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent || "");

function confirmModal(title, message, confirmLabel = "Confirmar", danger = false) {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.style.zIndex = "85";
    overlay.innerHTML = `
      <div class="modal dialog-modal">
        <div class="modal-head"><h2>${esc(title)}</h2><button class="icon-btn" data-dialog-cancel>✕</button></div>
        <p class="dialog-message">${esc(message)}</p>
        <div class="modal-actions">
          <button class="btn ghost" data-dialog-cancel>Cancelar</button>
          <button class="btn ${danger ? "danger" : "primary"}" data-dialog-ok>${esc(confirmLabel)}</button>
        </div>
      </div>`;
    const finish = (val) => {
      overlay.remove();
      resolve(val);
    };
    overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) finish(false); });
    overlay.querySelectorAll("[data-dialog-cancel]").forEach((b) => b.addEventListener("click", () => finish(false)));
    overlay.querySelector("[data-dialog-ok]").addEventListener("click", () => finish(true));
    document.body.appendChild(overlay);
    overlay.querySelector("[data-dialog-ok]").focus();
  });
}

function promptModal(title, message, defaultValue = "", inputType = "text", placeholder = "") {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.style.zIndex = "85";
    overlay.innerHTML = `
      <div class="modal dialog-modal">
        <div class="modal-head"><h2>${esc(title)}</h2><button class="icon-btn" data-dialog-cancel>✕</button></div>
        <p class="dialog-message">${esc(message)}</p>
        <input class="dialog-input" type="${esc(inputType)}" value="${esc(defaultValue)}" placeholder="${esc(placeholder)}" autocomplete="off">
        <div class="modal-actions">
          <button class="btn ghost" data-dialog-cancel>Cancelar</button>
          <button class="btn primary" data-dialog-ok>Aceptar</button>
        </div>
      </div>`;
    const input = overlay.querySelector(".dialog-input");
    const finish = (val) => {
      overlay.remove();
      resolve(val);
    };
    overlay.addEventListener("mousedown", (e) => { if (e.target === overlay) finish(null); });
    overlay.querySelectorAll("[data-dialog-cancel]").forEach((b) => b.addEventListener("click", () => finish(null)));
    overlay.querySelector("[data-dialog-ok]").addEventListener("click", () => finish(input.value));
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); finish(input.value); }
      if (e.key === "Escape") { e.preventDefault(); finish(null); }
    });
    document.body.appendChild(overlay);
    input.focus();
    input.select();
  });
}

function markdown(text) {
  const blocks = [];
  const raw = String(text || "").replace(/```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g, (_m, lang, code) => {
    const cleaned = code.replace(/\n$/, "");
    const idx = blocks.length;
    blocks.push(
      `<div class="code-block"><div class="code-bar"><span>${esc(lang || "código")}</span><button type="button" class="msg-copy-btn code-copy-btn">Copiar</button><button type="button" class="msg-copy-btn code-download-btn" data-download-code>Descargar</button></div><pre><code>${esc(cleaned)}</code></pre></div>`
    );
    return `\u0000CODEBLOCK_${idx}\u0000`;
  });
  let html = esc(raw);
  html = html.replace(/^###\s+(.*)$/gm, "<h4>$1</h4>");
  html = html.replace(/^##?\s+(.*)$/gm, "<h3>$1</h3>");
  html = html.replace(/`([^`\n]+)`/g, "<code>$1</code>");
  html = html.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/__([^_\n]+)__/g, "<strong>$1</strong>");
  html = html.replace(/^\s*[-*]\s+(.*)$/gm, "• $1");
  html = html.replace(/\n/g, "<br>");
  html = html.replace(/\u0000CODEBLOCK_(\d+)\u0000/g, (_m, idx) => blocks[Number(idx)] || "");
  return html;
}

async function api(path, options = {}) {
  const opts = { method: options.method || "GET", credentials: "same-origin", headers: {} };
  if (options.signal) opts.signal = options.signal;
  if (options.body !== undefined) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(options.body);
  }
  const res = await fetch(path, opts);
  if (res.status === 401 && !/^\/api\/(login|state|setup|access\/redeem)/.test(path)) {
    showLogin("code");
    throw new Error("Sesión caducada.");
  }
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      const trimmed = text.trim();
      if (/^(<!doctype|<html)/i.test(trimmed)) {
        const gatewayMsg =
          res.status === 502 || res.status === 503 || res.status === 504
            ? `El servidor no responde temporalmente o se está reiniciando (HTTP ${res.status}). Inténtalo de nuevo en unos segundos.`
            : `El servidor devolvió una respuesta no válida (HTTP ${res.status}).`;
        data = { error: gatewayMsg };
      } else {
        data = { error: trimmed.slice(0, 300) };
      }
    }
  }
  if (!res.ok) throw new Error((data && data.error) || `Error ${res.status}`);
  return data;
}

/* ------------------------------------------------------------------ login */

function showLogin(mode = "code") {
  $("app").hidden = true;
  $("login-screen").hidden = false;
  $("setup-view").hidden = mode !== "setup";
  $("code-view").hidden = mode !== "code";
  $("login-view").hidden = mode !== "classic";
  $("login-error").hidden = true;
  if (mode === "code") $("access-code-input")?.focus();
  else if (mode === "classic") $("login-name")?.focus();
  else $("setup-password")?.focus();
}

function loginError(message) {
  const box = $("login-error");
  box.textContent = message;
  box.hidden = false;
}

async function doAuth(path, payload) {
  try {
    const data = await api(path, { method: "POST", body: payload });
    state.user = data.user;
    state.pendingBootstrapPack = data.bootstrap_pack || null;
    if ($("access-code-input")) $("access-code-input").value = "";
    if ($("login-password")) $("login-password").value = "";
    if ($("setup-password")) $("setup-password").value = "";
    startApp();
  } catch (exc) {
    loginError(exc.message);
  }
}

function setVersion(version) {
  if (!version) return;
  const label = `· v${version}`;
  const appEl = $("app-version");
  const loginEl = $("login-version");
  if (appEl) appEl.textContent = label;
  if (loginEl) loginEl.textContent = label;
}

function isStandaloneMode() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true
  );
}

function syncInstallButtons() {
  const show = !state.pwaInstalled && (Boolean(state.pwaPrompt) || state.pwaIOS);
  ["btn-install", "menu-install", "btn-install-login"].forEach((id) => {
    const el = $(id);
    if (el) el.hidden = !show;
  });
}

function openIOSInstallGuide() {
  openModal(
    `
    <div class="modal-head"><h2>⬇ Instalar AI Hub en iPhone / iPad</h2><button class="icon-btn" data-close>Cerrar ✕</button></div>
    <p class="shortcuts-intro">Safari permite añadir AI Hub a tu pantalla de inicio para abrirlo como aplicación en pantalla completa:</p>
    <ol class="ios-steps">
      <li>Pulsa el botón <strong>Compartir</strong> en la barra inferior o superior de Safari.</li>
      <li>Desliza hacia abajo y elige <strong>Añadir a pantalla de inicio</strong>.</li>
      <li>Pulsa <strong>Añadir</strong> para crear el icono de <strong>AI Hub</strong>.</li>
    </ol>
    <div class="modal-actions">
      <button type="button" class="btn primary small" data-close>Entendido</button>
    </div>`,
    "pwa-ios"
  );
}

async function triggerPWAInstall() {
  if (state.pwaInstalled) return;
  if (state.pwaPrompt) {
    const promptEvent = state.pwaPrompt;
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice && choice.outcome === "accepted") {
        state.pwaInstalled = true;
        state.pwaPrompt = null;
        syncInstallButtons();
      }
    } catch {
      /* ignore prompt cancellation */
    }
    return;
  }
  if (state.pwaIOS) {
    openIOSInstallGuide();
  }
}

function syncOfflineBanner() {
  const banner = $("offline-banner");
  if (!banner) return;
  banner.hidden = navigator.onLine !== false;
}

function initPWA() {
  if (state.pwaInit) return;
  state.pwaInit = true;
  state.pwaInstalled = isStandaloneMode();
  state.pwaIOS = /iphone|ipad|ipod/i.test(navigator.userAgent || "");
  syncInstallButtons();
  syncOfflineBanner();

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    state.pwaPrompt = event;
    syncInstallButtons();
  });

  window.addEventListener("appinstalled", () => {
    state.pwaInstalled = true;
    state.pwaPrompt = null;
    syncInstallButtons();
    toast("AI Hub instalada como aplicación.", "ok");
  });

  window.addEventListener("online", () => {
    syncOfflineBanner();
    toast("Conexión recuperada.", "ok");
  });
  window.addEventListener("offline", syncOfflineBanner);

  $("btn-install")?.addEventListener("click", triggerPWAInstall);
  $("btn-install-login")?.addEventListener("click", triggerPWAInstall);

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      /* service worker unavailable in this context */
    });
  }
}

async function boot() {
  initPWA();
  try {
    const data = await api("/api/state");
    setVersion(data.version);
    if (!data.setup_required) {
      try {
        const me = await api("/api/me");
        state.user = me.user;
        startApp();
        return;
      } catch {
        /* sin sesión: se muestra el login */
      }
    }
    showLogin(data.setup_required ? "setup" : "code");
  } catch (exc) {
    showLogin("code");
    loginError("No se pudo conectar con el servidor.");
  }
}

async function applyBootstrapPack(pack) {
  if (!pack || typeof pack !== "object" || !state.vault) return { changed: false, providersAdded: 0, keysAdded: 0 };
  let changed = false;
  let providersAdded = 0;
  let keysAdded = 0;

  const orKey = typeof pack.openrouter_api_key === "string" ? pack.openrouter_api_key.trim() : "";
  if (orKey) {
    if (!Array.isArray(state.vault.custom_providers)) state.vault.custom_providers = [];
    const existingOr = state.vault.custom_providers.find((p) =>
      String(p.base || "").toLowerCase().includes("openrouter.ai")
    );
    if (existingOr) {
      if (!existingOr.key) {
        existingOr.key = orKey;
        changed = true;
        keysAdded += 1;
      }
    } else {
      state.vault.custom_providers.push({
        id: uniqueCustomProviderId("openrouter"),
        name: "OpenRouter",
        base: "https://openrouter.ai/api/v1",
        key: orKey,
        glyph: "↗",
        color: "#f2b84b",
        categories: ["code", "media"],
      });
      changed = true;
      providersAdded += 1;
      keysAdded += 1;
    }
  }

  if (Array.isArray(pack.custom_providers) && pack.custom_providers.length) {
    if (!Array.isArray(state.vault.custom_providers)) state.vault.custom_providers = [];
    for (const incoming of pack.custom_providers) {
      if (!incoming || !incoming.base || !incoming.name) continue;
      const cleanBase = String(incoming.base).trim().replace(/\/+$/, "");
      const existing = state.vault.custom_providers.find(
        (p) => p.id === incoming.id || p.base.toLowerCase() === cleanBase.toLowerCase()
      );
      if (existing) {
        if (incoming.key && !existing.key) {
          existing.key = String(incoming.key).trim();
          changed = true;
          keysAdded += 1;
        }
      } else {
        const cleanId = state.vault.custom_providers.some((p) => p.id === incoming.id)
          ? uniqueCustomProviderId(incoming.id)
          : String(incoming.id);
        state.vault.custom_providers.push({
          id: cleanId,
          name: String(incoming.name),
          base: cleanBase,
          key: String(incoming.key || "").trim(),
          glyph: String(incoming.glyph || "◆"),
          color: String(incoming.color || "#9aa4b2"),
          categories: Array.isArray(incoming.categories) && incoming.categories.length ? incoming.categories : ["code"],
        });
        changed = true;
        providersAdded += 1;
        if (incoming.key) keysAdded += 1;
      }
    }
  }

  if (changed) {
    await saveUserVault();
    syncStateFromVault();
  }
  return { changed, providersAdded, keysAdded };
}

/* ------------------------------------------------------------------ inicio */

async function startApp() {
  $("login-screen").hidden = true;
  $("app").hidden = false;
  $("btn-admin").hidden = state.user.role !== "admin";
  $("menu-admin").hidden = state.user.role !== "admin";
  $("btn-user").textContent = state.user.name;
  syncInstallButtons();
  await loadUserVault(state.user.id);
  await maybeMigrateLegacyVault();
  let packResult = { changed: false, providersAdded: 0, keysAdded: 0 };
  if (state.pendingBootstrapPack) {
    const pack = state.pendingBootstrapPack;
    state.pendingBootstrapPack = null;
    packResult = await applyBootstrapPack(pack);
  }
  const legacyPrefs = JSON.parse(localStorage.getItem("aihub.web") || "{}");
  const prefs = { ...legacyPrefs, ...((state.vault && state.vault.prefs) || {}) };
  const validGroups = new Set(["all", ...DEFAULT_GROUPS.map((g) => g.id)]);
  state.group = validGroups.has(prefs.group) ? prefs.group : "all";
  state.sort = prefs.sort || "price-asc";
  state.filter = prefs.filter || "all";
  state.providerFilter = prefs.provider || null;
  state.autoSwitchFree = prefs.auto_switch_free !== false;
  state.mobile = isPhone();
  if (state.mobile) $("layout").classList.add("collapsed");
  $("sort").value = state.sort;
  $("filter").value = state.filter;
  if ($("auto-switch-free")) $("auto-switch-free").checked = state.autoSwitchFree;
  syncTabs();
  bindEvents();
  await loadCatalog();
  checkOllamaStatus();
  setInterval(checkOllamaStatus, 30000);
  if (packResult.changed) {
    const bits = [];
    if (packResult.providersAdded) bits.push(`${packResult.providersAdded} proveedor${packResult.providersAdded === 1 ? "" : "es"}`);
    if (packResult.keysAdded) bits.push(`${packResult.keysAdded} clave${packResult.keysAdded === 1 ? "" : "s"}`);
    toast(`Configuración inicial guardada en tu disco duro (${bits.join(" · ")}).`, "ok");
    await refreshCatalog(true);
  }
  const active = (state.projects || []).find((item) => item.active);
  const savedProject = localStorage.getItem("aihub.project");
  if (active) {
    state.project = active.id;
  } else if (savedProject && (state.projects || []).some((item) => item.id === savedProject)) {
    state.project = savedProject;
  }
  await restoreLocalProject();
  renderProjectChip();
  applyEngineUi();
  await loadFiles();
  await loadHistory();
  if (isPhone()) {
    $("layout").classList.add("collapsed");
    updateBackdrop();
  }
}

function savePrefs() {
  const next = {
    group: state.group,
    sort: state.sort,
    filter: state.filter,
    provider: state.providerFilter,
    selected_model: state.selected ? `${state.selected.provider}::${state.selected.uid}` : "",
    auto_switch_free: state.autoSwitchFree,
  };
  localStorage.setItem("aihub.web", JSON.stringify(next));
  if (state.vault) {
    state.vault.prefs = next;
    saveUserVault();
  }
}

function syncTabs() {
  document.querySelectorAll("#tabs .tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.group === state.group);
  });
}

function bindEvents() {
  if (state.eventsBound) return;
  state.eventsBound = true;

  document.querySelectorAll("#tabs .tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.group = btn.dataset.group || "all";
      savePrefs();
      syncTabs();
      renderProviders();
      renderModels();
    });
  });

  $("provider-current").addEventListener("click", () => {
    const menu = $("provider-menu");
    menu.hidden = !menu.hidden;
  });
  document.addEventListener("click", (event) => {
    const select = $("provider-select");
    if (!select || select.contains(event.target)) return;
    $("provider-menu").hidden = true;
  });

  $("model-list").addEventListener("click", (event) => {
    const provHead = event.target.closest(".provider-section-head");
    if (provHead) {
      const pid = provHead.dataset.providerId;
      if (state.collapsedProviders.has(pid)) state.collapsedProviders.delete(pid);
      else state.collapsedProviders.add(pid);
      renderModels();
      return;
    }
    const groupHead = event.target.closest(".group-section-head");
    if (groupHead) {
      const key = groupHead.dataset.groupKey;
      if (state.collapsedGroups.has(key)) state.collapsedGroups.delete(key);
      else state.collapsedGroups.add(key);
      renderModels();
      return;
    }
    const delBtn = event.target.closest(".model-del-btn");
    if (delBtn) {
      const row = delBtn.closest(".model-row");
      const model = state.models.find((item) => item.uid === row.dataset.uid && item.provider === row.dataset.provider);
      if (model) {
        confirmModal(
          "Eliminar modelo local",
          `¿Eliminar ${model.name} del servidor? Se liberarán ~${fmtGb(modelSizeGB(model))}.`,
          "Eliminar",
          true
        ).then((ok) => {
          if (!ok) return;
          api("/api/ollama/delete", { method: "POST", body: { model: model.uid } })
            .then(async () => {
              toast(`${model.name} eliminado.`, "ok");
              await refreshCatalog(true, [model.provider]);
              await checkOllamaStatus();
            })
            .catch((e) => toast(e.message, "error"));
        });
      }
      return;
    }
    const row = event.target.closest(".model-row");
    if (!row || row.classList.contains("disabled")) return;
    const model = state.models.find((item) => item.uid === row.dataset.uid && item.provider === row.dataset.provider);
    if (!model) return;
    const fit = modelFit(model);
    if (fit && fit.fit === "no") {
      toast(
        `${model.name} necesita ~${fmtGb(fit.need)} y tu equipo tiene ~${fmtGb(fit.cap)} disponibles. Prueba un modelo más pequeño.`,
        "error"
      );
      return;
    }
    const limit = activeLimit(model);
    if (limit) {
      toast(`${model.name} alcanzó su límite gratuito hasta las ${limitTimeText(limit)}. Puedes intentarlo, pero probablemente falle.`, "error");
    }
    selectModel(model);
  });

  $("search").addEventListener("input", debounce((event) => {
    state.search = event.target.value.trim().toLowerCase();
    renderModels();
  }, 300));
  $("search").addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      const first = $("model-list").querySelector(".model-row:not(.disabled)");
      if (first) {
        event.preventDefault();
        const model = state.models.find((item) => item.uid === first.dataset.uid && item.provider === first.dataset.provider);
        if (model) {
          selectModel(model);
          $("prompt")?.focus();
        }
      }
    }
  });

  $("filter").addEventListener("change", (event) => {
    state.filter = event.target.value;
    savePrefs();
    renderModels();
  });

  $("sort").addEventListener("change", (event) => {
    state.sort = event.target.value;
    savePrefs();
    renderModels();
  });

  $("btn-collapse").addEventListener("click", () => toggleSidebar(true));
  $("rail-open").addEventListener("click", () => toggleSidebar(false));
  $("btn-models-mobile").addEventListener("click", () => toggleSidebar(false));
  $("btn-mobile-menu").addEventListener("click", (event) => {
    event.stopPropagation();
    $("mobile-menu").hidden = !$("mobile-menu").hidden;
  });
  $("mobile-menu").addEventListener("click", (event) => {
    const button = event.target.closest("[data-action]");
    if (button) handleAction(button.dataset.action);
  });
  document.addEventListener("click", (event) => {
    const menu = $("mobile-menu");
    if (!menu || menu.hidden) return;
    if (menu.contains(event.target) || event.target.closest("#btn-mobile-menu")) return;
    menu.hidden = true;
  });
  $("backdrop").addEventListener("click", closeDrawers);

  $("btn-refresh").addEventListener("click", () => refreshCatalog(true));
  $("btn-project").addEventListener("click", openProjects);
  $("btn-history").addEventListener("click", openHistory);
  $("btn-detail").addEventListener("click", toggleDetail);
  $("btn-settings").addEventListener("click", () => openSettings("main"));
  $("btn-admin").addEventListener("click", () => openSettings("admin"));
  $("btn-user").addEventListener("click", () => openSettings("account"));
  $("btn-shortcuts")?.addEventListener("click", openShortcuts);
  $("btn-help").addEventListener("click", openHelp);
  $("btn-logout").addEventListener("click", logout);

  $("btn-clear").addEventListener("click", clearChat);
  $("btn-send").addEventListener("click", () => sendChat());
  $("btn-attach")?.addEventListener("click", () => $("file-input").click());
  $("btn-attach-image")?.addEventListener("click", () => $("image-input").click());
  $("use-tools")?.addEventListener("change", (event) => {
    if (!event.target.disabled) state.toolsPreference = Boolean(event.target.checked);
  });
  $("file-input")?.addEventListener("change", async (event) => {
    const input = event.target;
    await addAttachments(input.files, "file");
    input.value = "";
  });
  $("image-input")?.addEventListener("change", async (event) => {
    const input = event.target;
    await addAttachments(input.files, "image");
    input.value = "";
  });
  $("attachments")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-attach-remove]");
    if (!btn) return;
    state.attachments.splice(Number(btn.dataset.attachRemove), 1);
    renderAttachments();
  });
  $("auto-switch-free")?.addEventListener("change", (event) => {
    state.autoSwitchFree = Boolean(event.target.checked);
    savePrefs();
  });
  $("prompt").addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      sendChat();
    }
  });
  $("prompt").addEventListener("input", (event) => {
    const el = event.target;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 180) + "px";
  });
  $("messages").addEventListener("click", (event) => {
    const codeBtn = event.target.closest(".code-copy-btn");
    if (codeBtn) {
      const code = codeBtn.closest(".code-block")?.querySelector("code")?.textContent || "";
      copyText(code);
      return;
    }
    const msgBtn = event.target.closest("[data-copy-msg]");
    if (msgBtn) {
      const msg = msgBtn.closest(".msg");
      copyText(msg?.dataset.raw || msg?.querySelector(".msg-body")?.textContent || "");
      const originalHtml = msgBtn.innerHTML;
      msgBtn.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="var(--green)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
      msgBtn.classList.add("copied");
      setTimeout(() => { msgBtn.innerHTML = originalHtml; msgBtn.classList.remove("copied"); }, 1500);
      return;
    }
    const dlBtn = event.target.closest("[data-download-code]");
    if (dlBtn) {
      const code = dlBtn.closest(".code-block")?.querySelector("code")?.textContent || "";
      const lang = dlBtn.closest(".code-block")?.querySelector(".code-bar span")?.textContent || "txt";
      const ext = lang === "python" ? "py" : lang === "javascript" ? "js" : lang === "typescript" ? "ts" : lang === "html" ? "html" : lang === "css" ? "css" : lang === "json" ? "json" : lang === "bash" || lang === "shell" ? "sh" : "txt";
      const blob = new Blob([code], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `codigo.${ext}`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }
    if (event.target.closest(".error-open-settings")) {
      openSettings("main");
    }
  });
  $("btn-stop").addEventListener("click", () => {
    if (state.controller) state.controller.abort();
  });

  $("btn-generate").addEventListener("click", generate);
  $("btn-gen-cancel").addEventListener("click", () => {
    if (state.controller) state.controller.abort();
  });

  $("btn-file-up").addEventListener("click", () => {
    if (!state.filePath) return;
    const parts = state.filePath.split("/").filter(Boolean);
    parts.pop();
    state.filePath = parts.join("/");
    loadFiles();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closeModal();
      $("mobile-menu").hidden = true;
      closeDrawers();
      return;
    }
    if ($("app").hidden) return;
    const modal = activeModalName();
    const mod = event.ctrlKey || event.metaKey;
    const key = (event.key || "").toLowerCase();

    if ((mod && !event.altKey && (event.key === "/" || event.code === "Slash")) ||
        (!mod && !event.altKey && event.key === "?" && !isEditableTarget(event.target))) {
      if (modal && modal !== "shortcuts") return;
      event.preventDefault();
      toggleShortcuts();
      return;
    }

    if (modal && modal !== "shortcuts") return;

    if (mod && !event.shiftKey && !event.altKey && key === "n") {
      event.preventDefault();
      if (modal === "shortcuts") closeModal();
      clearChat();
      return;
    }
    if (mod && !event.shiftKey && !event.altKey && key === "b") {
      event.preventDefault();
      if (modal === "shortcuts") closeModal();
      toggleSidebar();
      return;
    }
    if (mod && !event.shiftKey && !event.altKey && key === "i") {
      event.preventDefault();
      if (modal === "shortcuts") closeModal();
      focusPromptInput();
      return;
    }
    if (mod && !event.shiftKey && !event.altKey && key === "f") {
      event.preventDefault();
      if (modal === "shortcuts") closeModal();
      if ($("layout").classList.contains("collapsed")) toggleSidebar(false);
      const search = $("search");
      if (search) {
        search.focus();
        search.select();
      }
      return;
    }
    if (event.key === "F5") {
      event.preventDefault();
      if (modal === "shortcuts") closeModal();
      refreshCatalog(true);
    }
  });

  window.addEventListener("resize", debounce(() => {
    if (isPhone()) {
      $("layout").classList.add("collapsed");
      $("layout").classList.remove("show-detail");
    } else {
      $("layout").classList.remove("collapsed", "show-detail");
    }
    updateBackdrop();
  }, 180));
}

function toggleSidebar(forceCollapsed) {
  const layout = $("layout");
  const collapsed = typeof forceCollapsed === "boolean" ? forceCollapsed : !layout.classList.contains("collapsed");
  layout.classList.toggle("collapsed", collapsed);
  if (!collapsed) layout.classList.remove("show-detail");
  updateBackdrop();
}

function toggleDetail() {
  const layout = $("layout");
  layout.classList.toggle("show-detail");
  if (layout.classList.contains("show-detail")) layout.classList.add("collapsed");
  updateBackdrop();
}

function closeDrawers() {
  const layout = $("layout");
  layout.classList.add("collapsed");
  layout.classList.remove("show-detail");
  $("mobile-menu").hidden = true;
  updateBackdrop();
}

function updateBackdrop() {
  const layout = $("layout");
  const open = !layout.classList.contains("collapsed") || layout.classList.contains("show-detail");
  $("backdrop").hidden = !(open && isNarrow());
}

function focusPromptInput() {
  if (isNarrow()) closeDrawers();
  const target = $("generator") && !$("generator").hidden ? $("gen-prompt") : $("prompt");
  if (target) {
    target.focus();
    const len = target.value.length;
    try { target.setSelectionRange(len, len); } catch { /* ignore */ }
  }
}

function handleAction(action) {
  $("mobile-menu").hidden = true;
  if (action === "models") toggleSidebar(false);
  else if (action === "project") openProjects();
  else if (action === "history") openHistory();
  else if (action === "detail") toggleDetail();
  else if (action === "refresh") refreshCatalog(true);
  else if (action === "settings") openSettings("main");
  else if (action === "admin") openSettings("admin");
  else if (action === "account") openSettings("account");
  else if (action === "install") triggerPWAInstall();
  else if (action === "shortcuts") openShortcuts();
  else if (action === "help") openHelp();
  else if (action === "logout") logout();
}

/* ------------------------------------------------------------------ catálogo */

async function checkOllamaStatus() {
  const dot = $("ollama-status");
  if (!dot) return;
  dot.className = "ollama-status checking";
  dot.title = "Comprobando Ollama…";
  dot.style.cursor = "default";
  dot.onclick = null;
  try {
    const data = await api("/api/ollama/status");
    if (data.disk_free_gb != null) {
      state.hardware = {
        ...(state.hardware || {}),
        disk_free_gb: data.disk_free_gb,
        disk_total_gb: data.disk_total_gb,
      };
    }
    const diskTip = Number(data.disk_free_gb) > 0 ? ` · ${fmtGb(data.disk_free_gb)} libres en disco` : "";
    if (data.running) {
      dot.className = "ollama-status ok";
      dot.title = `Ollama ${data.version} activo${data.loaded.length ? ` · ${data.loaded.join(", ")}` : ""}${diskTip}`;
    } else {
      dot.className = "ollama-status down";
      const isAdmin = state.user && state.user.role === "admin";
      dot.title = isAdmin
        ? `Ollama no está corriendo. Haz clic para arrancarlo.${diskTip}`
        : `Ollama no está corriendo en el servidor.${diskTip}`;
      if (isAdmin) {
        dot.style.cursor = "pointer";
        dot.onclick = async () => {
          try {
            await api("/api/ollama/start", { method: "POST" });
            toast("Arrancando Ollama…", "ok");
            setTimeout(checkOllamaStatus, 5000);
          } catch (e) { toast(e.message, "error"); }
        };
      }
    }
  } catch {
    dot.className = "ollama-status down";
    dot.title = "No se pudo comprobar Ollama";
  }
}

function firstFitModel(models) {
  if (!state.hardware) return null;
  const cap = state.hardware.capacity_gb || 0;
  if (!cap) return null;
  const ordered = [...models].sort((a, b) => {
    const fa = isModelLocal(a) && modelFit(a)?.fit !== "no" ? 2 : (isModelDownloadable(a) ? 1 : 0);
    const fb = isModelLocal(b) && modelFit(b)?.fit !== "no" ? 2 : (isModelDownloadable(b) ? 1 : 0);
    if (fa !== fb) return fb - fa;
    return (b.relevance_score || 0) - (a.relevance_score || 0);
  });
  for (const m of ordered) {
    if (m.category !== "code" || !m.free) continue;
    const fit = modelFit(m);
    if (!fit) continue;
    if (fit.fit === "ok" || fit.fit === "tight") return m;
  }
  return null;
}

async function loadCatalog() {
  const data = await api("/api/catalog");
  setVersion(data.version);
  state.baseProviders = data.base_providers || data.providers || [];
  state.presets = data.presets || (data.settings && data.settings.presets) || [];
  if (Array.isArray(data.groups) && data.groups.length) state.groups = data.groups;
  state.projects = data.projects || [];
  state.settings = data.settings || state.settings;
  if (data.hardware) state.hardware = data.hardware;
  // Los proveedores antiguos se quedaron en «chat»: asignar el motor de su preset.
  const enginesMigrated = migrateProviderEngines();
  syncStateFromVault();
  if (enginesMigrated) {
    await saveUserVault(true);
    pushVaultToServerNow();
  }

  // En llamada directa, traer los modelos reales del Ollama del PC antes de elegir uno.
  const directIds = ((state.vault && state.vault.custom_providers) || [])
    .filter((p) => isOllamaDirectProvider(p))
    .map((p) => p.id);
  if (directIds.length) {
    await refreshCatalog(false, directIds, true);
  }

  const preferred = (state.vault && state.vault.prefs && state.vault.prefs.selected_model) || localStorage.getItem("aihub.model");
  if (preferred) {
    const [provider, uid] = preferred.split("::");
    const found = state.models.find((item) => item.provider === provider && item.uid === uid);
    if (found) selectModel(found, false);
  }
  renderProviders();
  renderModels();
  renderProjectChip();
  if (state.providers.length > 0 && !state.models.length) {
    await refreshCatalog(false);
  }
  if (!state.selected && state.models.length) {
    const fitModel = firstFitModel(state.models);
    if (fitModel) selectModel(fitModel, false);
    else {
      // Ningún modelo gratis de código cabe: ofrecemos el primero disponible
      // (aunque sea de pago o local sin comprobar) para que el usuario vea la UI.
      const first = state.models.find((item) => item.category === "code") || state.models[0];
      if (first) selectModel(first, false);
    }
  }
  applyEngineUi();
}

/** ¿La base apunta al propio equipo (Ollama del PC)? */
function isLocalDirectBase(base) {
  try {
    const host = new URL(String(base || "")).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

/** Proveedor directo que habla el protocolo nativo de Ollama (/api/tags). */
function isOllamaDirectProvider(provider) {
  if (!provider || !provider.client_direct || !isLocalDirectBase(provider.base)) return false;
  const text = `${provider.id || ""} ${provider.name || ""} ${provider.base || ""}`.toLowerCase();
  return text.includes("ollama") || /:11434(\/|$)/.test(String(provider.base || ""));
}

/** Lista los modelos instalados en el Ollama del PC (navegador → 127.0.0.1). */
async function fetchDirectOllamaTags(provider) {
  const origin = String(provider.base || "").replace(/\/+$/, "").replace(/\/v1$/i, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(`${origin}/api/tags`, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json().catch(() => ({}));
    const tags = Array.isArray(data.models) ? data.models : [];
    return new Map(
      tags
        .map((item) => [String(item.name || item.model || "").trim(), item])
        .filter(([name]) => Boolean(name))
    );
  } catch (err) {
    if (err.name === "AbortError") throw new Error("tiempo de espera agotado");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function directOllamaModel(provider, name, tag) {
  return {
    provider: provider.id,
    uid: name,
    name,
    category: "code",
    free: true,
    p_in: 0,
    p_out: 0,
    price: 0,
    unit: "local",
    context: null,
    desc: "Modelo instalado en tu Ollama del PC.",
    tags: ["local", "instalado"],
    group: "code",
    group_label: "Programación",
    price_text: "Gratis",
    price_detail: "",
    context_text: "",
    info_text: "Local · instalado en tu PC",
    effective_price: 0,
    provider_name: provider.name || provider.id,
    provider_color: provider.color || "#8b93a7",
    provider_glyph: provider.glyph || "◆",
    relevance_score: 0,
    extra: { installed: true, size: tag && tag.size, modified: tag && tag.modified_at },
  };
}

/** Sustituye el catálogo del proveedor directo por los modelos reales del PC. */
async function applyDirectOllamaCatalog(provider, grouped, errors, updatedIds) {
  const tags = await fetchDirectOllamaTags(provider);
  if (!tags.size) {
    throw new Error("no hay modelos instalados; ejecuta 'ollama pull <modelo>' en el PC");
  }
  const previous = Array.isArray(grouped[provider.id]) ? grouped[provider.id] : [];
  const byUid = new Map(previous.map((m) => [m.uid, m]));
  const models = [];
  for (const [name, tag] of tags) {
    const base = byUid.get(name);
    if (base) {
      models.push({
        ...base,
        extra: { ...(base.extra || {}), installed: true, downloadable: false },
        tags: (base.tags || []).filter((t) => t !== "requiere descarga"),
      });
    } else {
      models.push(directOllamaModel(provider, name, tag));
    }
  }
  grouped[provider.id] = models;
  updatedIds.add(provider.id);
  delete errors[provider.id];
}

async function refreshCatalog(showOverlay, onlyProviders = null, silent = false) {
  if (state.busy) return;
  if (showOverlay) showLoading("Actualizando catálogos…");
  try {
    const allCustom = (state.vault && state.vault.custom_providers) || [];
    const directProviders = allCustom.filter((p) => isOllamaDirectProvider(p));
    const directIds = new Set(directProviders.map((p) => p.id));
    const requested = Array.isArray(onlyProviders) && onlyProviders.length ? onlyProviders : null;
    const serverTargets = requested ? requested.filter((id) => !directIds.has(id)) : null;
    const shouldCallServer = requested ? serverTargets.length > 0 : true;

    let data = { models: [], errors: {}, updated: [] };
    if (shouldCallServer) {
      const body = { stateless: true, custom_providers: allCustom };
      if (serverTargets) body.providers = serverTargets;
      data = await api("/api/refresh", { method: "POST", body });
    }
    if (Array.isArray(data.groups) && data.groups.length) state.groups = data.groups;
    if (data.hardware) state.hardware = data.hardware;

    const grouped = {};
    for (const m of data.models || []) {
      if (!grouped[m.provider]) grouped[m.provider] = [];
      grouped[m.provider].push(m);
    }
    const errors = { ...(data.errors || {}) };
    const updatedIds = new Set([...(data.updated || []), ...Object.keys(grouped)]);

    // En llamada directa el catálogo debe salir del Ollama del PC, no del servidor.
    const directTargets = requested
      ? directProviders.filter((p) => requested.includes(p.id))
      : directProviders;
    for (const provider of directTargets) {
      try {
        await applyDirectOllamaCatalog(provider, grouped, errors, updatedIds);
      } catch (err) {
        errors[provider.id] = `Ollama del PC: ${err.message}`;
      }
    }

    if (state.vault) {
      for (const pid of updatedIds) {
        if (grouped[pid] || !errors[pid]) {
          state.vault.models_by_provider[pid] = grouped[pid] || [];
        }
      }
      await saveUserVault(true);
      await pushVaultToServerNow();
    }
    syncStateFromVault();

    // Si el modelo elegido ya no existe (p. ej. no está instalado en el PC), elegir otro.
    if (state.selected) {
      const still = state.models.find(
        (m) => m.provider === state.selected.provider && m.uid === state.selected.uid
      );
      if (still) {
        state.selected = still;
      } else {
        state.selected = null;
        const next =
          firstFitModel(state.models) ||
          state.models.find((m) => m.category === "code") ||
          state.models[0];
        if (next) selectModel(next, false);
      }
    }

    renderProviders();
    renderModels();
    applyEngineUi();
    const keys = Object.keys(errors);
    if (!silent) {
      if (keys.length) {
        keys.slice(0, 3).forEach((key) => toast(`${key}: ${errors[key]}`, "error"));
      } else {
        toast("Catálogos actualizados en tu disco duro local.", "ok");
      }
    }
  } catch (exc) {
    if (!silent) toast(exc.message, "error");
  } finally {
    hideLoading();
  }
}

function modelGroupId(model) {
  if (model && model.group) return model.group;
  if (model && model.category === "image") return "image";
  if (model && model.category === "video") return "video";
  return "chat";
}

function groupMatches(model) {
  if (state.group === "all") return true;
  return modelGroupId(model) === state.group;
}

function renderProviders() {
  const current = $("provider-current");
  const menu = $("provider-menu");
  if (!current || !menu) return;
  const counts = {};
  for (const model of state.models) {
    if (!groupMatches(model)) continue;
    counts[model.provider] = counts[model.provider] || { total: 0, free: 0 };
    counts[model.provider].total += 1;
    if (model.free) counts[model.provider].free += 1;
  }
  const active = state.providers.find((item) => item.id === state.providerFilter);
  current.innerHTML = active
    ? `<span class="provider-logo" style="background:${esc(active.color)}">${esc(active.glyph)}</span> <span>${esc(active.name)}</span>`
    : "Todos los proveedores";
  menu.innerHTML = "";
  const all = document.createElement("button");
  all.type = "button";
  all.className = "provider-item" + (state.providerFilter ? "" : " active");
  all.innerHTML = `<span class="provider-logo" style="background:var(--panel-3)">＋</span> <span>Todos los proveedores</span>`;
  all.addEventListener("click", () => selectProvider(null));
  menu.appendChild(all);
  for (const provider of state.providers) {
    const count = counts[provider.id] || { total: 0, free: 0 };
    // Un proveedor sin modelos usables no aporta nada al selector.
    if (!count.total) continue;
    const engine = providerEngine(provider.id);
    const item = document.createElement("button");
    item.type = "button";
    item.className = "provider-item" + (state.providerFilter === provider.id ? " active" : "");
    item.title = `${ENGINE_LABELS[engine] || "Chat"}: ${engineHelpText(engine)}`;
    item.innerHTML = `<span class="provider-logo" style="background:${esc(provider.color)}">${esc(provider.glyph)}</span>
      <span>${esc(provider.name)}</span> <small>${count.free}/${count.total} · ${esc(ENGINE_LABELS[engine] || "Chat")}</small>`;
    item.addEventListener("click", () => selectProvider(provider.id));
    menu.appendChild(item);
  }
}

function selectProvider(id) {
  state.providerFilter = id || null;
  savePrefs();
  renderProviders();
  renderModels();
  $("provider-menu").hidden = true;
}

function historyTokens() {
  let total = 0;
  for (const item of state.messages || []) {
    if (!item || typeof item !== "object") continue;
    const content = textOf(item.content);
    total += Math.ceil((content || "").length / 4);
    if (Array.isArray(item.images)) total += item.images.length * 800;
  }
  return total;
}

function modelContextLimit(model) {
  const c = Number(model && model.context);
  if (c > 0) return c;
  return (model && String(model.provider || "").toLowerCase().includes("ollama")) ? 8192 : 32768;
}

function isModelContextDisabled(model) {
  if (!model || model.category !== "code") return false;
  if (state.filter !== "free") return false;
  if (!model.free) return false;
  const required = Math.max(historyTokens() + 1024, 2048);
  return modelContextLimit(model) < required;
}

function sortFreeModels(items) {
  return [...items].sort((a, b) => {
    if (state.sort === "name") return a.name.localeCompare(b.name);
    if (state.sort === "context") return (b.context || 0) - (a.context || 0) || (b.relevance_score || 0) - (a.relevance_score || 0);
    if (
      String(a.provider || "").toLowerCase().includes("ollama") &&
      String(b.provider || "").toLowerCase().includes("ollama")
    ) {
      const ia = a.extra && a.extra.installed ? 1 : 0;
      const ib = b.extra && b.extra.installed ? 1 : 0;
      if (ia !== ib) return ib - ia;
    }
    const rel = (b.relevance_score || 0) - (a.relevance_score || 0);
    if (rel !== 0) return rel;
    return a.name.localeCompare(b.name);
  });
}

function sortPaidModels(items) {
  return [...items].sort((a, b) => {
    if (state.sort === "name") return a.name.localeCompare(b.name);
    if (state.sort === "context") return (b.context || 0) - (a.context || 0) || (a.effective_price ?? Infinity) - (b.effective_price ?? Infinity);
    const aUnknown = a.effective_price == null;
    const bUnknown = b.effective_price == null;
    if (aUnknown !== bUnknown) return aUnknown ? 1 : -1;
    if (state.sort === "price-desc") {
      return (b.effective_price ?? -1) - (a.effective_price ?? -1) || a.name.localeCompare(b.name);
    }
    return (a.effective_price ?? Infinity) - (b.effective_price ?? Infinity) || a.name.localeCompare(b.name);
  });
}

function isModelDownloadable(model) {
  if (!model) return false;
  if (model.extra && model.extra.downloadable) return true;
  if (
    model.extra &&
    model.extra.installed === false &&
    (String(model.provider || "").toLowerCase().includes("ollama") || model.unit === "local")
  ) {
    return true;
  }
  return false;
}

function isModelLocalInstalled(model) {
  return Boolean(
    model &&
      model.extra &&
      model.extra.installed === true &&
      (String(model.provider || "").toLowerCase().includes("ollama") || model.unit === "local")
  );
}

/* ------------------------------------------------------------------ equipo y modelos locales */

function isModelLocal(model) {
  if (!model) return false;
  return (
    String(model.provider || "").toLowerCase().includes("ollama") ||
    model.unit === "local" ||
    model.category === "local"
  );
}

// Tamaño aproximado del modelo en GB: tamaño real si está instalado, si no
// se deduce de la etiqueta ("4,7 GB") o del número de parámetros (:7b).
function modelSizeGB(model) {
  if (!model) return null;
  const bytes = Number(model.extra && model.extra.size);
  if (bytes > 0) return bytes / 1073741824;

  const text = [...(model.tags || []), model.desc || "", model.info_text || ""].join(" ");
  const gb = text.match(/(\d+(?:[.,]\d+)?)\s*GB/i);
  if (gb) return Number(gb[1].replace(",", "."));
  const mb = text.match(/(\d{3,5})\s*MB/i);
  if (mb) return Number(mb[1]) / 1024;

  const params = String(model.uid || "").match(/(?:^|[:\-_/])(\d+(?:\.\d+)?)b(?![a-z0-9])/i);
  if (params) return Number(params[1]) * 0.72 + 0.25;
  return null;
}

// ¿Cabe este modelo en ESTE ordenador? Devuelve null si no es local o si aún
// no conocemos el hardware.
function modelFit(model) {
  if (!isModelLocal(model)) return null;
  let cap = Number(state.hardware && state.hardware.capacity_gb) || 0;
  if (!cap && typeof navigator !== "undefined" && navigator.deviceMemory) {
    cap = navigator.deviceMemory * 0.7;
  }
  if (!cap) cap = 5.5;
  const size = modelSizeGB(model);
  if (!size) return null;
  // El modelo ocupa más que sus pesos: caché KV, contexto y margen de trabajo.
  const need = size * 1.12 + 0.6;
  if (need <= cap * 0.72) return { fit: "ok", need, cap, size };
  if (need <= cap) return { fit: "tight", need, cap, size };
  return { fit: "no", need, cap, size };
}

function fmtGb(value) {
  const n = Number(value || 0);
  return `${n.toFixed(n >= 10 ? 0 : 1).replace(".", ",")} GB`;
}

function hardwareSummary() {
  const hw = state.hardware;
  if (!hw) return "";
  const bits = [`${fmtGb(hw.total_ram_gb)} de RAM`];
  if (hw.gpu) bits.push(hw.gpu);
  if (hw.vram_gb) bits.push(`${fmtGb(hw.vram_gb)} VRAM`);
  return bits.join(" · ");
}

/* ------------------------------------------------------------------ límites gratuitos alcanzados */

function modelLimitKey(model) {
  return `${model.provider}:${model.uid}`;
}

function limitTtlMs(message) {
  const low = String(message || "").toLowerCase();
  if (/per\s*day|al d[ií]a|diario|daily|24\s*h|free-models-per-day/.test(low)) return 24 * 3600e3;
  if (/per\s*hour|por hora|hourly|cada hora/.test(low)) return 3600e3;
  if (/per\s*min|por minuto|per minute|cada minuto/.test(low)) return 10 * 60e3;
  return 30 * 60e3;
}

function activeLimit(model) {
  if (!model || !state.vault || !state.vault.limits) return null;
  const entry = state.vault.limits[modelLimitKey(model)];
  if (!entry) return null;
  const until = Number(entry.until || 0);
  if (!Number.isFinite(until) || until <= Date.now()) {
    delete state.vault.limits[modelLimitKey(model)];
    return null;
  }
  return entry;
}

function isModelLimited(model) {
  return Boolean(activeLimit(model));
}

function markModelLimited(model, message) {
  if (!model || !state.vault) return null;
  if (!state.vault.limits) state.vault.limits = {};
  const until = Date.now() + limitTtlMs(message);
  state.vault.limits[modelLimitKey(model)] = {
    until,
    reason: String(message || "").slice(0, 240),
    at: Date.now(),
  };
  saveUserVault();
  return until;
}

function clearModelLimit(model) {
  if (!model || !state.vault || !state.vault.limits) return;
  const key = modelLimitKey(model);
  if (!state.vault.limits[key]) return;
  delete state.vault.limits[key];
  saveUserVault();
}

function limitTimeText(entry) {
  const d = new Date(Number(entry.until || 0));
  const sameDay = d.toDateString() === new Date().toDateString();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (sameDay) return `${hh}:${mm}`;
  return `${d.getDate()}/${d.getMonth() + 1} ${hh}:${mm}`;
}


function normTagKey(tag) {
  const base = String(tag || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  if (base === "free") return "gratis";
  if (base === "reasoning") return "razonamiento";
  if (base === "vision") return "vision";
  if (base === "image") return "imagen";
  if (base === "video") return "video";
  return base;
}

function dedupeDetailTags(model) {
  const seen = new Set();
  const badges = [];
  if (model.group_label) {
    const gKey = normTagKey(model.group_label);
    if (gKey) {
      seen.add(gKey);
      for (const part of gKey.split(/\s+y\s+/)) {
        if (part) seen.add(part.trim());
      }
    }
    badges.push(model.group_label);
  }
  if (model.free) {
    // Ya se muestra el precio "Gratis" en verde justo encima; evita duplicarlo en etiquetas
    seen.add("gratis");
  }
  for (const tag of model.tags || []) {
    const clean = String(tag || "").trim();
    if (!clean) continue;
    const key = normTagKey(clean);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    badges.push(clean);
  }
  return badges;
}

function buildModelRow(model) {
  const row = document.createElement("div");
  const disabled = isModelContextDisabled(model);
  const selected = state.selected && state.selected.uid === model.uid && state.selected.provider === model.provider;
  const downloadable = isModelDownloadable(model);
  const installedLocal = isModelLocalInstalled(model);
  const fit = modelFit(model);
  const limit = activeLimit(model);
  const unfit = Boolean(fit && fit.fit === "no");
  row.className =
    "model-row" +
    (selected ? " selected" : "") +
    (disabled ? " disabled" : "") +
    (fit ? ` fit-${fit.fit}` : "") +
    (limit ? " limited" : "");
  if (fit && fit.fit === "no") {
    row.title = `No cabe en este equipo: necesita ~${fmtGb(fit.need)} y tienes ~${fmtGb(fit.cap)} disponibles (${hardwareSummary()})`;
  } else if (disabled) {
    row.title = "Contexto insuficiente para la conversación actual";
  } else if (limit) {
    row.title = `Límite gratuito alcanzado hasta las ${limitTimeText(limit)}${limit.reason ? ` · ${limit.reason}` : ""}`;
  } else if (fit && fit.fit === "tight") {
    row.title = `Cabe justo: necesita ~${fmtGb(fit.need)} de ~${fmtGb(fit.cap)} disponibles. Irá lento.`;
  } else if (fit && fit.fit === "ok") {
    row.title = `Cabe bien en tu equipo: necesita ~${fmtGb(fit.need)} de ~${fmtGb(fit.cap)}`;
  } else if (downloadable) {
    row.title = `Requiere descarga local: ollama pull ${model.uid}`;
  }
  row.dataset.uid = model.uid;
  row.dataset.provider = model.provider;
  const priceClass = model.free ? "free" : (model.effective_price == null ? "unknown" : "");
  const badges = [];
  if (downloadable) {
    badges.push(`<span class="model-badge download" title="Requiere descarga antes de usar">⬇ Descargar</span>`);
  } else if (installedLocal) {
    badges.push(`<span class="model-badge installed" title="Instalado en local">✓ Local</span>`);
    if (state.user && state.user.role === "admin") {
      badges.push(`<button type="button" class="model-del-btn" data-del-model title="Eliminar este modelo del servidor">🗑</button>`);
    }
  }
  if (fit && fit.fit === "ok") {
    badges.push(`<span class="model-badge fit-ok" title="Cabe en tu equipo">✓ Cabe</span>`);
  } else if (fit && fit.fit === "tight") {
    badges.push(`<span class="model-badge fit-tight" title="Cabe justo: irá lento">⚠ Justo</span>`);
  } else if (fit && fit.fit === "no") {
    badges.push(`<span class="model-badge fit-no" title="Necesita más memoria de la que tienes">✕ No cabe</span>`);
  } else if (!isModelLocal(model)) {
    badges.push(`<span class="model-badge remote" title="Se ejecuta en servidores remotos (no usa tu hardware)">☁ Nube</span>`);
  }
  if (limit) {
    badges.push(
      `<span class="model-badge limited" title="${esc(limit.reason || "Límite gratuito alcanzado")}">⏳ Límite ${esc(limitTimeText(limit))}</span>`
    );
  }
  const badgeHtml = badges.join("");
  row.innerHTML = `
    <span class="model-glyph" style="color:${esc(model.provider_color)}">${esc(model.provider_glyph)}</span>
    <div class="model-main">
      <div class="model-name"><span class="model-name-text">${esc(model.name)}</span></div>
      <div class="model-sub">${esc(model.info_text)}${badgeHtml ? ` <span class="model-badges-inline">${badgeHtml}</span>` : ""}</div>
    </div>
    <div class="model-price ${priceClass}">${esc(model.price_text)}</div>`;
  return row;
}

function renderModels() {
  const root = $("model-list");
  root.innerHTML = "";
  let items = state.models.filter(groupMatches);
  if (state.filter === "favorites") {
    items = items.filter((item) => state.favorites.includes(`${item.provider}:${item.uid}`));
  } else {
    if (state.providerFilter) items = items.filter((item) => item.provider === state.providerFilter);
    if (state.filter === "free") items = items.filter((item) => item.free);
    if (state.filter === "paid") items = items.filter((item) => !item.free);
    if (state.filter === "fits") items = items.filter((item) => { const f = modelFit(item); return !f || f.fit !== "no"; });
  }
  if (state.search) {
    items = items.filter((item) =>
      (item.name + " " + item.uid + " " + (item.group_label || "") + " " + (item.desc || "")).toLowerCase().includes(state.search)
    );
  }
  $("model-count").textContent = `${items.length} modelo${items.length === 1 ? "" : "s"}`;
  if (!items.length) {
    const empty = document.createElement("div");
    empty.className = "model-list-empty";
    if (!state.providers.length) {
      empty.innerHTML = `
        <p style="margin:0 0 10px">Todavía no has añadido ningún proveedor (OpenRouter, Ollama, OpenCode, OpenAI, Gemini, Groq…).</p>
        <button type="button" class="btn primary small" id="btn-empty-add-provider">⚙ Añadir proveedores</button>`;
      empty.querySelector("#btn-empty-add-provider")?.addEventListener("click", () => openSettings("main"));
    } else {
      empty.textContent = "No hay modelos para este filtro. Pulsa «Actualizar» para descargar el catálogo.";
    }
    root.appendChild(empty);
    return;
  }

  const byProvider = new Map();
  for (const model of items) {
    if (!byProvider.has(model.provider)) byProvider.set(model.provider, []);
    byProvider.get(model.provider).push(model);
  }

  const providerMeta = new Map(state.providers.map((p) => [p.id, p]));
  const orderedProviderIds = [
    ...state.providers.map((p) => p.id).filter((id) => byProvider.has(id)),
    ...[...byProvider.keys()].filter((id) => !providerMeta.has(id)),
  ];
  const groupDefs = state.groups && state.groups.length ? state.groups : DEFAULT_GROUPS;
  const isSearching = Boolean(state.search);
  const frag = document.createDocumentFragment();

  for (const pid of orderedProviderIds) {
    const pModels = byProvider.get(pid) || [];
    const pInfo = providerMeta.get(pid) || {
      id: pid,
      name: pModels[0]?.provider_name || pid,
      glyph: pModels[0]?.provider_glyph || "◆",
      color: pModels[0]?.provider_color || "#8b93a7",
    };
    const pFreeCount = pModels.filter((m) => m.free).length;
    const pPaidCount = pModels.length - pFreeCount;
    const pCollapsed = !isSearching && !state.providerFilter && state.collapsedProviders.has(pid);

    const pSection = document.createElement("div");
    pSection.className = "provider-section";

    const pHead = document.createElement("button");
    pHead.type = "button";
    pHead.className = "provider-section-head";
    pHead.dataset.providerId = pid;
    const pCountBits = [];
    if (pFreeCount) pCountBits.push(`${pFreeCount} gratis`);
    if (pPaidCount) pCountBits.push(`${pPaidCount} pago`);
    pHead.innerHTML = `
      <span class="chevron">${pCollapsed ? "▸" : "▾"}</span>
      <span class="provider-badge" style="background:${esc(pInfo.color)}">${esc(pInfo.glyph)}</span>
      <strong>${esc(pInfo.name)}</strong>
      <small>${esc(pCountBits.join(" · "))}</small>`;
    pSection.appendChild(pHead);

    if (!pCollapsed) {
      const byGroup = new Map();
      for (const model of pModels) {
        const gid = modelGroupId(model);
        if (!byGroup.has(gid)) byGroup.set(gid, []);
        byGroup.get(gid).push(model);
      }

      for (const gDef of groupDefs) {
        const gModels = byGroup.get(gDef.id);
        if (!gModels || !gModels.length) continue;

        const gKey = `${pid}:${gDef.id}`;
        const gFree = sortFreeModels(gModels.filter((m) => m.free));
        const gPaid = sortPaidModels(gModels.filter((m) => !m.free));
        const gCollapsed = !isSearching && state.group === "all" && state.collapsedGroups.has(gKey);

        const gSection = document.createElement("div");
        gSection.className = "group-section";

        const gHead = document.createElement("button");
        gHead.type = "button";
        gHead.className = "group-section-head";
        gHead.dataset.groupKey = gKey;
        const gBits = [];
        if (gFree.length) gBits.push(`${gFree.length} gratis`);
        if (gPaid.length) gBits.push(`${gPaid.length} pago`);
        gHead.innerHTML = `
          <span class="chevron">${gCollapsed ? "▸" : "▾"}</span>
          <span class="group-icon">${esc(gDef.icon)}</span>
          <span class="group-title">${esc(gDef.label)}</span>
          <span class="group-counts">${esc(gBits.join(" · "))}</span>`;
        gSection.appendChild(gHead);

        if (!gCollapsed) {
          const tiers =
            state.sort === "price-desc"
              ? [
                  { kind: "paid", label: "De pago", hint: "precio ↓", list: gPaid },
                  { kind: "free", label: "Gratis", hint: "por relevancia", list: gFree },
                ]
              : [
                  {
                    kind: "free",
                    label: "Gratis",
                    hint: state.sort === "name" ? "A–Z" : state.sort === "context" ? "contexto ↓" : "por relevancia",
                    list: gFree,
                  },
                  {
                    kind: "paid",
                    label: "De pago",
                    hint: state.sort === "name" ? "A–Z" : state.sort === "context" ? "contexto ↓" : "precio ↑",
                    list: gPaid,
                  },
                ];

          for (const tier of tiers) {
            if (!tier.list.length) continue;
            const tHead = document.createElement("div");
            tHead.className = `tier-head ${tier.kind}`;
            tHead.innerHTML = `<span>${esc(tier.label)} (${tier.list.length})</span><small>${esc(tier.hint)}</small>`;
            gSection.appendChild(tHead);
            for (const model of tier.list) {
              gSection.appendChild(buildModelRow(model));
            }
          }
        }
        pSection.appendChild(gSection);
      }
    }
    frag.appendChild(pSection);
  }
  root.appendChild(frag);
}

/** Ajusta el compositor al motor del proveedor seleccionado. */
function applyEngineUi() {
  const model = state.selected;
  const engine = model ? providerEngine(model.provider) : "chat";
  const direct = model ? providerIsDirect(model.provider) : false;
  const local = Boolean(state.localProject);

  const fileBtn = $("btn-attach");
  const imageBtn = $("btn-attach-image");
  const toolsLabel = $("tools-label");
  const toolsInput = $("use-tools");
  const hint = $("attach-hint");

  if (fileBtn) fileBtn.hidden = engine === "multimodal";
  if (imageBtn) imageBtn.hidden = engine === "files" || engine === "agent";

  if (toolsLabel && toolsInput) {
    const span = toolsLabel.querySelector("span");
    if (engine === "multimodal") {
      toolsLabel.hidden = true;
      toolsInput.checked = false;
      toolsInput.disabled = true;
    } else {
      toolsLabel.hidden = false;
      const locked = engine === "agent" || engine === "files";
      toolsInput.disabled = locked;
      if (locked) {
        toolsInput.checked = local ? true : !direct;
        if (span) {
          span.textContent =
            engine === "files" ? "Leer archivos (solo lectura)" : "Leer y escribir archivos";
        }
        toolsLabel.title = local
          ? "La carpeta es de tu PC: las herramientas se ejecutan en el navegador, no en el servidor."
          : direct
            ? "Con llamada directa no hay acceso a los proyectos del servidor."
            : engine === "files"
              ? "Motor Archivos: solo lectura del proyecto."
              : "Motor Agente: puede leer y escribir en el proyecto.";
      } else {
        toolsInput.checked = Boolean(state.toolsPreference);
        if (span) span.textContent = "Acceso a archivos del proyecto";
        toolsLabel.title = "El modelo podrá leer y escribir en tu proyecto";
      }
    }
  }

  if (hint) {
    if (local && engine === "chat") {
      hint.textContent = "🖥 Carpeta del PC · cambia el motor a Archivos o Agente para que el modelo la use";
    } else if (local && engine === "files") {
      hint.textContent = "🖥 Carpeta del PC · el modelo puede leer (solo lectura)";
    } else if (local && engine === "agent") {
      hint.textContent = "🖥 Carpeta del PC · el modelo puede leer y escribir en tu disco";
    } else if (!model || engine === "chat") {
      hint.textContent = "Texto, código o imágenes · no hace falta abrir un proyecto";
    } else if (engine === "multimodal") {
      hint.textContent = "Motor multimodal · adjunta imágenes para analizarlas";
    } else if (engine === "files") {
      hint.textContent = "Motor Archivos · adjunta texto o activa un proyecto para leerlo";
    } else if (engine === "agent") {
      hint.textContent = "Motor Agente · lee y escribe en el proyecto activo";
    }
  }
}

function selectModel(model, collapseOnMobile = true) {
  state.selected = model;
  const grp = modelGroupId(model);
  if (state.group !== "all" && state.group !== grp) {
    state.group = grp;
    savePrefs();
    syncTabs();
    renderProviders();
  }
  state.collapsedProviders.delete(model.provider);
  state.collapsedGroups.delete(`${model.provider}:${grp}`);
  localStorage.setItem("aihub.model", `${model.provider}::${model.uid}`);
  savePrefs();
  renderModels();
  renderDetail();
  renderCenterMode();
  updateConvContext();
  const toolsBox = $("tools-label");
  if (model.category !== "code") toolsBox.style.opacity = "0.45";
  else toolsBox.style.opacity = "1";
  applyEngineUi();
  if (collapseOnMobile && isPhone()) {
    $("layout").classList.add("collapsed");
    updateBackdrop();
  }
}

function renderDetail() {
  const root = $("model-detail");
  const model = state.selected;
  if (!model) {
    root.innerHTML = `<small class="empty">Elige un modelo para ver su precio y detalles.</small>`;
    $("usage-text").textContent = "Elige un modelo para ver su consumo.";
    $("quota-text").textContent = "";
    if ($("usage-bars")) $("usage-bars").innerHTML = "";
    return;
  }
  const isFavorite = (state.favorites || []).includes(`${model.provider}:${model.uid}`);
  const downloadable = isModelDownloadable(model);
  const tags = dedupeDetailTags(model)
    .map((tag) => `<span class="tag">${esc(tag)}</span>`)
    .join("");
  const isAdmin = state.user?.role === "admin";
  const isPullingThis = Boolean(
    state.activePull &&
    state.activePull.provider === model.provider &&
    state.activePull.uid === model.uid
  );
  const diskFree = Number(state.hardware?.disk_free_gb || 0);
  const diskTotal = Number(state.hardware?.disk_total_gb || 0);
  const modelGb = modelSizeGB(model);
  const notEnoughDisk = Boolean(diskFree > 0 && modelGb && modelGb + 0.5 > diskFree);
  const diskInfoHtml = diskFree > 0
    ? `<div class="usage-dim" style="${notEnoughDisk ? "color:var(--red)" : ""}">💾 Espacio en servidor: <strong>${esc(fmtGb(diskFree))}</strong> libres${diskTotal > 0 ? ` de ${esc(fmtGb(diskTotal))}` : ""}${modelGb ? ` · modelo ~${esc(fmtGb(modelGb))}` : ""}${notEnoughDisk ? " · ⚠ No cabe en disco" : ""}</div>`
    : "";
  const downloadNotice = downloadable
    ? `<div class="download-callout">
         <div><strong>⬇ Este modelo requiere descarga previa</strong> en el servidor antes de chatear con él.</div>
         ${diskInfoHtml}
         <code>ollama pull ${esc(model.uid)}</code>
         <div class="download-actions">
           ${isAdmin ? `<button type="button" id="btn-pull-server" class="btn primary mini"${state.pullingModel || notEnoughDisk ? " disabled" : ""}>${isPullingThis && state.pullingModel ? "Descargando…" : "⬇ Descargar en el servidor"}</button>` : ""}
           <button type="button" id="btn-copy-pull" class="btn ghost mini">📋 Copiar comando</button>
         </div>
         <div id="pull-progress-wrap" class="pull-progress-wrap"${isPullingThis ? "" : " hidden"}>
           <div class="pull-progress-head">
             <span id="pull-status">Preparando descarga…</span>
             <strong id="pull-pct">0%</strong>
           </div>
           <div class="pull-bar-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
             <div id="pull-bar-fill" class="pull-bar-fill" style="width:0%"></div>
           </div>
           <div id="pull-bytes" class="usage-dim"></div>
         </div>
       </div>`
    : "";
  root.innerHTML = `
    <div class="detail-title">
      <span class="model-glyph" style="color:${esc(model.provider_color)}">${esc(model.provider_glyph)}</span>
      <div>
        <strong>${esc(model.name)}</strong>
        <div class="usage-dim">${esc(model.provider_name)} · ${esc(model.uid)}</div>
      </div>
    </div>
    ${(() => {
      const engine = providerEngine(model.provider);
      return `<div class="engine-note" style="margin-top:8px">
        <span class="tag">${esc(ENGINE_LABELS[engine] || "Chat")}</span>
        <span class="usage-dim">${esc(engineHelpText(engine))}</span>
      </div>`;
    })()}
    <div class="detail-price ${model.free ? "" : "paid"}">${esc(model.price_text)}</div>
    <div class="usage-dim">${esc(model.price_detail)}</div>
    ${downloadNotice}
    <div class="detail-desc">${esc(model.desc || "")}</div>
    <div class="detail-tags">${tags}</div>
    <div class="usage-dim" style="margin-top:8px">${esc(model.context_text)} contexto · ${esc(model.unit)}</div>
    <div class="detail-actions">
      <button id="btn-favorite" class="btn ghost small">${isFavorite ? "★ Favorito" : "☆ Favorito"}</button>
      <button id="btn-copy-id" class="btn ghost small" title="Copiar el identificador del modelo">Copiar ID</button>
    </div>`;
  $("btn-favorite").addEventListener("click", toggleFavorite);
  $("btn-copy-id").addEventListener("click", () => copyText(model.uid));
  $("btn-copy-pull")?.addEventListener("click", () => copyText(`ollama pull ${model.uid}`));
  $("btn-pull-server")?.addEventListener("click", () => pullOllamaModelOnServer(model));
  $("conv-title").textContent = model.name;
  $("conv-sub").textContent = `${model.provider_name} · ${model.group_label || ""} · ${model.price_text}${downloadable ? " · ⬇ Requiere descarga" : ""}`;
  if (isPullingThis) updatePullProgressDom();
  loadUsage();
}

function formatBytesGB(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  return `${(bytes / 1e6).toFixed(0)} MB`;
}

function translatePullStatus(status) {
  const s = String(status || "").toLowerCase();
  if (!s) return "Descargando…";
  if (s.includes("pulling manifest")) return "Obteniendo manifiesto…";
  if (s.includes("verifying")) return "Verificando integridad…";
  if (s.includes("writing manifest")) return "Guardando modelo…";
  if (s.includes("removing")) return "Limpiando archivos temporales…";
  if (s === "success") return "Descarga completada";
  if (s.startsWith("pulling ")) return "Descargando modelo…";
  return status;
}

function updatePullProgressDom() {
  const p = state.activePull;
  const gBar = $("global-pull-bar");
  if (!p) {
    if (gBar) gBar.hidden = true;
    const wrapEl = $("pull-progress-wrap");
    if (wrapEl) wrapEl.hidden = true;
    return;
  }
  const clamped = Math.max(0, Math.min(100, Math.round(p.pct || 0)));
  if (gBar) {
    gBar.hidden = false;
    const gTitle = $("global-pull-title");
    const gPct = $("global-pull-pct");
    const gFill = $("global-pull-fill");
    const gStatus = $("global-pull-status");
    const gBytes = $("global-pull-bytes");
    const gClose = $("global-pull-close");
    const gTrack = gBar.querySelector(".pull-bar-track");
    if (gTitle) gTitle.textContent = p.done ? `✓ ${p.uid}` : `⬇ Descargando ${p.uid}`;
    if (gPct) gPct.textContent = p.indeterminate ? "…" : `${clamped}%`;
    if (gFill) {
      gFill.classList.toggle("indeterminate", Boolean(p.indeterminate));
      gFill.style.width = p.indeterminate ? "35%" : `${clamped}%`;
    }
    if (gTrack) gTrack.setAttribute("aria-valuenow", String(clamped));
    if (gStatus) gStatus.textContent = p.label || "";
    if (gBytes) gBytes.textContent = p.bytesText || "";
    if (gClose) gClose.hidden = Boolean(state.pullingModel);
  }
  const selected = state.selected;
  if (selected && selected.provider === p.provider && selected.uid === p.uid) {
    const wrapEl = $("pull-progress-wrap");
    const statusEl = $("pull-status");
    const pctEl = $("pull-pct");
    const fillEl = $("pull-bar-fill");
    const bytesEl = $("pull-bytes");
    const trackEl = wrapEl?.querySelector(".pull-bar-track");
    if (wrapEl) wrapEl.hidden = false;
    if (statusEl) statusEl.textContent = p.label || "";
    if (pctEl) pctEl.textContent = p.indeterminate ? "…" : `${clamped}%`;
    if (fillEl) {
      fillEl.classList.toggle("indeterminate", Boolean(p.indeterminate));
      fillEl.style.width = p.indeterminate ? "35%" : `${clamped}%`;
    }
    if (trackEl) trackEl.setAttribute("aria-valuenow", String(clamped));
    if (bytesEl) bytesEl.textContent = p.bytesText || "";
  }
}

async function pullOllamaModelOnServer(model) {
  if (!model || state.pullingModel) return;
  if (state.activePull?.hideTimer) {
    clearTimeout(state.activePull.hideTimer);
  }

  const setBar = (pct, label, bytesText = "", indeterminate = false, done = false) => {
    state.activePull = {
      ...(state.activePull || {}),
      uid: model.uid,
      provider: model.provider,
      pct: Math.max(0, Math.min(100, Math.round(pct))),
      label,
      bytesText,
      indeterminate,
      done,
    };
    updatePullProgressDom();
  };

  state.pullingModel = true;
  const gTitle = $("global-pull-title");
  if (gTitle) {
    gTitle.onclick = () => {
      const target = state.models.find((m) => m.provider === model.provider && m.uid === model.uid);
      if (target) selectModel(target, true);
    };
  }
  const gClose = $("global-pull-close");
  if (gClose) {
    gClose.onclick = () => {
      if (state.pullingModel) return;
      state.activePull = null;
      updatePullProgressDom();
    };
  }

  const btn = $("btn-pull-server");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Descargando…";
  }
  setBar(0, `Conectando con Ollama (${model.uid})…`, "", true, false);

  const layers = new Map();
  let lastPct = 0;

  try {
    const res = await fetch("/api/ollama/pull", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: model.uid, size_gb: modelSizeGB(model) || 0 }),
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `Error HTTP ${res.status}`);
    }
    const reader = res.body?.getReader();
    if (!reader) throw new Error("No se recibió progreso del servidor.");
    const decoder = new TextDecoder();
    let buffer = "";
    let finished = false;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";
      for (const raw of lines) {
        const line = raw.trim();
        if (!line.startsWith("data:")) continue;
        let evt = {};
        try { evt = JSON.parse(line.slice(5).trim()); } catch { continue; }
        if (evt.error) throw new Error(evt.error);
        if (evt.done) {
          finished = true;
          if (evt.success === false) {
            throw new Error("Ollama terminó la descarga sin completarla. Comprueba el espacio en disco del servidor e inténtalo de nuevo.");
          }
          break;
        }
        const total = Number(evt.total || 0);
        const completed = Number(evt.completed || 0);
        const label = translatePullStatus(evt.status);
        if (total > 0) {
          const key = evt.digest || "_single";
          layers.set(key, {
            completed: Math.min(total, Math.max(0, completed)),
            total,
          });
          let sumDone = 0;
          let sumTotal = 0;
          for (const entry of layers.values()) {
            sumDone += entry.completed;
            sumTotal += entry.total;
          }
          const pct = sumTotal > 0 ? Math.min(100, Math.round((sumDone / sumTotal) * 100)) : 0;
          lastPct = Math.max(lastPct, pct);
          setBar(lastPct, label, `${formatBytesGB(sumDone)} / ${formatBytesGB(sumTotal)}`, false, false);
        } else if (evt.status) {
          const isPost = /verifying|writing|success/i.test(String(evt.status));
          if (evt.status === "success") {
            setBar(100, label, state.activePull?.bytesText || "", false, false);
          } else {
            setBar(
              isPost ? Math.max(lastPct, 99) : lastPct,
              label,
              state.activePull?.bytesText || "",
              !isPost && lastPct === 0,
              false
            );
          }
        }
      }
    }
    if (finished || state.activePull) {
      state.pullingModel = false;
      setBar(100, "Descarga completada. Catálogo actualizado.", state.activePull?.bytesText || "", false, true);
      if (!state.busy) {
        await refreshCatalog(false, [model.provider]);
      }
      await checkOllamaStatus();
      toast(`Modelo ${model.uid} descargado en el servidor.`, "ok");
      if (state.activePull) {
        state.activePull.hideTimer = setTimeout(() => {
          if (!state.pullingModel && state.activePull?.done) {
            state.activePull = null;
            updatePullProgressDom();
          }
        }, 6000);
      }
    }
  } catch (exc) {
    state.pullingModel = false;
    toast(exc.message || "No se pudo descargar el modelo en el servidor.", "error");
    setBar(lastPct, exc.message || "Error al descargar.", "", false, false);
  } finally {
    state.pullingModel = false;
    updatePullProgressDom();
    if ($("btn-pull-server")) {
      $("btn-pull-server").disabled = false;
      $("btn-pull-server").textContent = "⬇ Descargar en el servidor";
    }
  }
}

async function copyText(value) {
  try {
    await navigator.clipboard.writeText(String(value));
    toast("Copiado.", "ok");
  } catch {
    toast("No se pudo copiar.", "error");
  }
}

function renderUsageBarHtml({ label, pct, usedText, remainingText }) {
  const clamped = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
  const tone = clamped >= 85 ? "danger" : clamped >= 60 ? "warn" : "";
  return `
    <div class="usage-meter">
      <div class="usage-meter-head">
        <strong>${esc(label)}</strong>
        <span>${clamped}%</span>
      </div>
      <div class="usage-bar">
        <div class="usage-progress ${tone}" style="width:${clamped}%"></div>
      </div>
      <div class="usage-meter-sub">
        <span>Lleva: ${esc(usedText)}</span>
        <span>Queda: ${esc(remainingText)}</span>
      </div>
    </div>`;
}

async function getOpenRouterQuotaCached(apiKey) {
  if (!apiKey) return null;
  const cached = state.quotaCache.get(apiKey);
  if (cached && Date.now() - cached.ts < 120_000) return cached.data;
  try {
    const data = await api("/api/check", { method: "POST", body: { openrouter_api_key: apiKey } });
    if (data && data.ok) {
      state.quotaCache.set(apiKey, { ts: Date.now(), data });
      return data;
    }
  } catch {
    /* ignore */
  }
  return null;
}

async function loadUsage(refreshQuota = false) {
  const model = state.selected;
  if (!model) return;
  const stats = getLocalUsage(model.provider, model.uid);
  $("usage-text").textContent = describeLocalUsage(stats);
  const today = stats.today || {};
  const bits = [];
  if (today.requests) bits.push(`${today.requests} petición${today.requests === 1 ? "" : "es"} hoy`);
  if (today.cost) bits.push(`$${Number(today.cost).toFixed(4)} hoy`);
  if (today.images) bits.push(`${today.images} imagen${today.images === 1 ? "" : "es"} hoy`);
  if (today.videos) bits.push(`${today.videos} vídeo${today.videos === 1 ? "" : "s"} hoy`);
  $("quota-text").textContent = bits.join(" · ");

  const barsEl = $("usage-bars");
  if (!barsEl) return;

  const bars = [];
  // 1. Barra de contexto actual del chat (tokens usados / restantes en la ventana del modelo)
  if (model.category === "code") {
    const ctxLimit = modelContextLimit(model);
    const ctxUsed = historyTokens();
    const ctxRem = Math.max(0, ctxLimit - ctxUsed);
    const ctxPct = ctxLimit > 0 ? (ctxUsed / ctxLimit) * 100 : 0;
    bars.push(
      renderUsageBarHtml({
        label: "Contexto del chat",
        pct: ctxPct,
        usedText: `~${fmtTokens(ctxUsed)} tokens`,
        remainingText: `~${fmtTokens(ctxRem)} de ${fmtTokens(ctxLimit)}`,
      })
    );
  }

  // 2. Barra de cuota real del proveedor (OpenRouter gratis/créditos si hay clave)
  const auth = getClientAuth(model.provider);
  const isOr =
    model.provider === "openrouter" ||
    Boolean(auth && auth.base && auth.base.toLowerCase().includes("openrouter.ai"));
  if (isOr && auth && auth.api_key) {
    if (refreshQuota) state.quotaCache.delete(auth.api_key);
    barsEl.innerHTML = bars.join("");
    const quota = await getOpenRouterQuotaCached(auth.api_key);
    if (!state.selected || state.selected.provider !== model.provider || state.selected.uid !== model.uid) {
      return;
    }
    if (quota) {
      if (model.free && quota.free_limit != null && Number(quota.free_limit) > 0) {
        const lim = Number(quota.free_limit);
        const rem = Math.max(0, Number(quota.free_remaining ?? lim));
        const used = Math.max(0, Number(quota.free_used ?? (lim - rem)));
        bars.push(
          renderUsageBarHtml({
            label: "Cuota gratis hoy (OpenRouter)",
            pct: (used / lim) * 100,
            usedText: `${used} pet.`,
            remainingText: `${rem} de ${lim}`,
          })
        );
      } else if (quota.limit != null && Number(quota.limit) > 0) {
        const lim = Number(quota.limit);
        const rem = Math.max(0, Number(quota.remaining ?? 0));
        const used = Math.max(0, lim - rem);
        bars.push(
          renderUsageBarHtml({
            label: "Límite de clave (OpenRouter)",
            pct: (used / lim) * 100,
            usedText: `$${used.toFixed(3)}`,
            remainingText: `$${rem.toFixed(3)} de $${lim.toFixed(2)}`,
          })
        );
      } else if (quota.credits != null && quota.total_usage != null) {
        const rem = Math.max(0, Number(quota.credits));
        const used = Math.max(0, Number(quota.total_usage));
        const total = used + rem;
        if (total > 0) {
          bars.push(
            renderUsageBarHtml({
              label: "Saldo OpenRouter",
              pct: (used / total) * 100,
              usedText: `$${used.toFixed(3)}`,
              remainingText: `$${rem.toFixed(3)}`,
            })
          );
        }
      }
    }
  } else {
    // Barra orientativa de consumo diario local (tokens de hoy frente a la ventana del modelo)
    const todayTokens = (today.prompt || 0) + (today.completion || 0);
    const refCap = Math.max(modelContextLimit(model), 32768);
    if (todayTokens > 0 || today.requests > 0) {
      const rem = Math.max(0, refCap - todayTokens);
      bars.push(
        renderUsageBarHtml({
          label: "Consumo hoy (modelo)",
          pct: (todayTokens / refCap) * 100,
          usedText: `${fmtTokens(todayTokens)} tok · ${today.requests || 0} pet.`,
          remainingText: todayTokens >= refCap ? "Límite orientativo superado" : `${fmtTokens(rem)} tok`,
        })
      );
    }
  }

  barsEl.innerHTML = bars.join("");
}

async function toggleFavorite() {
  const model = state.selected;
  if (!model || !state.vault) return;
  const key = `${model.provider}:${model.uid}`;
  let favs = [...(state.vault.favorite_models || [])];
  if (favs.includes(key)) favs = favs.filter((item) => item !== key);
  else favs.push(key);
  state.vault.favorite_models = favs;
  state.favorites = favs;
  await saveUserVault();
  renderDetail();
  renderModels();
}

function renderCenterMode() {
  const model = state.selected;
  const isGenerator = model && (model.category === "image" || model.category === "video");
  // Mantener el row de adjuntos visible para chat sin proyecto
  $("generator").hidden = !isGenerator;
  if (!isGenerator) return;
  const isVideo = model.category === "video";
  $("gen-title").textContent = isVideo ? "Generar vídeo" : "Generar imagen";
  $("gen-model").textContent = `${model.name} · ${model.price_text}`;
  $("gen-duration-wrap").hidden = !isVideo;
  $("gen-resolution-wrap").hidden = !isVideo;
  $("gen-aspect").hidden = false;
  $("gen-result").innerHTML = "";
}

/* ------------------------------------------------------------------ chat */

function addMessage(kind, text, extras = null) {
  const root = $("messages");
  const item = document.createElement("div");
  item.className = "msg " + kind;
  if (kind === "user" || kind === "assistant") {
    item.dataset.raw = text || "";
    item.innerHTML = `<div class="msg-body"></div>`;
    const body = item.querySelector(".msg-body");
    if (kind === "user") {
      const full = String(text || "");
      if (full.length > 1200) {
        // Mensajes largos (por ejemplo, un archivo adjunto): vista previa + botón.
        const span = document.createElement("span");
        span.textContent = full.slice(0, 1200) + "…";
        body.appendChild(span);
        const more = document.createElement("button");
        more.type = "button";
        more.className = "msg-expand";
        more.textContent = `Mostrar todo (${fmtBytes(full.length)})`;
        more.addEventListener("click", () => {
          span.textContent = full;
          more.remove();
        });
        body.appendChild(more);
      } else if (full) {
        body.innerHTML = esc(full);
      }
      if (Array.isArray(extras) && extras.length) {
        const images = extras.filter((file) => file && file.kind === "image" && file.dataUrl);
        const files = extras.filter((file) => file && file.kind !== "image");
        if (files.length) {
          const tagBox = document.createElement("div");
          tagBox.className = "msg-files";
          for (const file of files) {
            const tag = document.createElement("span");
            tag.className = "msg-file-tag";
            tag.textContent = `📄 ${file.name}`;
            tagBox.appendChild(tag);
          }
          body.appendChild(tagBox);
        }
        if (images.length) {
          const imgBox = document.createElement("div");
          imgBox.className = "msg-images";
          for (const file of images) {
            const img = document.createElement("img");
            img.src = file.dataUrl;
            img.alt = file.name;
            img.title = `${file.name}${file.width ? ` · ${file.width}×${file.height}` : ""}`;
            imgBox.appendChild(img);
          }
          body.appendChild(imgBox);
        }
      }
    } else {
      body.innerHTML = markdown(text);
    }
    if (text) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "msg-copy-btn";
      btn.dataset.copyMsg = "";
      btn.title = "Copiar";
      btn.innerHTML = `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;
      body.appendChild(btn);
    }
  } else if (kind === "error" && /ajustes|clave/i.test(String(text || ""))) {
    item.innerHTML = `<span>${esc(text)}</span><button type="button" class="btn ghost mini error-action error-open-settings">Abrir Ajustes</button>`;
  } else {
    item.textContent = text;
  }
  root.appendChild(item);
  root.scrollTop = root.scrollHeight;
  return item;
}

function modelKey() {
  return state.selected ? `${state.selected.provider}:${state.selected.uid}` : "";
}

function renderMessages() {
  const root = $("messages");
  root.innerHTML = "";
  for (const item of state.messages || []) {
    const role = item.role;
    if (role !== "user" && role !== "assistant") continue;
    const text = textOf(item.content);
    if (!text.trim()) continue;
    addMessage(role, text);
  }
  updateConvContext();
}

function updateConvContext(context) {
  const el = $("conv-context");
  if (!el) return;
  if (context && context.limit) {
    el.textContent = `${context.turns || 0} turno${context.turns === 1 ? "" : "s"} · ~${fmtTokens(context.tokens)} de ${fmtTokens(context.limit)} tokens`;
    return;
  }
  const turns = (state.messages || []).filter((item) => item.role === "user").length;
  if (!turns) {
    el.textContent = "";
    return;
  }
  const chars = state.messages.reduce((total, item) => total + textOf(item.content).length, 0);
  const est = fmtTokens(Math.round(chars / 4));
  const limit = state.selected ? ` de ${fmtTokens(modelContextLimit(state.selected))}` : "";
  el.textContent = `${turns} turno${turns === 1 ? "" : "s"} · ~${est}${limit} tokens`;
}

async function loadHistory() {
  if (!state.vault) return;
  const hist = state.vault.history || { items: [], current: null };
  state.history = hist.items || [];
  if (hist.current && Array.isArray(hist.current.messages) && hist.current.messages.length) {
    applyConversation(hist.current);
    return;
  }
  restoreLocalConversation();
}

function applyConversation(record) {
  state.conversationId = record.id || null;
  state.messages = (record.messages || [])
    .filter((item) => item && ["user", "assistant", "tool"].includes(item.role))
    .map((item) => ({ role: item.role, content: textOf(item.content) }));
  renderMessages();
  renderModels();
  if (record.model) {
    const index = String(record.model).indexOf(":");
    if (index > 0) {
      const provider = record.model.slice(0, index);
      const uid = record.model.slice(index + 1);
      const found = state.models.find((item) => item.provider === provider && item.uid === uid);
      if (found) selectModel(found, false);
    }
  }
}

function restoreLocalConversation() {
  let messages = [];
  try {
    messages = JSON.parse(localStorage.getItem("aihub.conversation") || "[]");
  } catch {
    messages = [];
  }
  if (!Array.isArray(messages) || !messages.length) return;
  state.messages = messages
    .filter((item) => item && ["user", "assistant"].includes(item.role))
    .map((item) => ({ role: item.role, content: textOf(item.content) }));
  renderMessages();
  if (state.messages.length) saveConversation();
}

async function saveConversation() {
  try {
    // Las imágenes van en línea solo en la sesión actual; en disco se guarda el texto.
    const lightweight = (state.messages || []).map((msg) => {
      if (!Array.isArray(msg.content)) return msg;
      const text = textOf(msg.content);
      const images = msg.content.filter((part) => part && part.type === "image_url").length;
      return {
        role: msg.role,
        content: images
          ? `${text}${text ? "\n\n" : ""}🖼 ${images} imagen${images === 1 ? "" : "es"} adjunta${images === 1 ? "" : "s"}`
          : text,
      };
    });
    localStorage.setItem("aihub.conversation", JSON.stringify(lightweight));
  } catch {
    /* ignore */
  }
  if (!state.vault) return;
  if (!(state.messages || []).some((item) => item.role === "user")) return;
  if (!(state.messages || []).some((item) => item.role === "assistant" && textOf(item.content).trim())) return;
  const firstUser = textOf(state.messages.find((m) => m.role === "user")?.content || "").split(/\s+/).join(" ").trim();
  const title = firstUser.length > 60 ? `${firstUser.slice(0, 57)}…` : firstUser || "Chat sin título";
  const record = {
    id: state.conversationId || String(Date.now()),
    title,
    model: modelKey(),
    messages: state.messages.map((m) => ({ role: m.role, content: textOf(m.content) })),
    updated: Date.now() / 1000,
  };
  state.conversationId = record.id;
  const items = [record, ...(state.vault.history.items || []).filter((i) => i.id !== record.id)].slice(0, 50);
  state.vault.history = { items, current: record };
  state.history = items;
  await saveUserVault();
}

async function clearChat() {
  if (state.busy) {
    toast("Espera a que termine la respuesta actual.", "error");
    return;
  }
  state.messages = [];
  state.conversationId = null;
  clearAttachments();
  $("messages").innerHTML = "";
  updateConvContext();
  renderModels();
  try {
    localStorage.removeItem("aihub.conversation");
  } catch {
    /* ignore */
  }
  if (state.vault) {
    state.vault.history = { items: state.vault.history.items || [], current: null };
    await saveUserVault();
  }
  $("prompt").focus();
}

async function openHistory() {
  const hist = (state.vault && state.vault.history) || { items: [], current: null };
  state.history = hist.items || [];
  const currentId = hist.current && hist.current.id;
  const rows = state.history.length
    ? state.history.map((item) => `
      <div class="history-row${item.id === currentId ? " current" : ""}" data-id="${esc(item.id)}">
        <div class="history-main">
          <strong>${esc(item.title || "Chat sin título")}</strong>
          <small>${esc(item.model || "sin modelo")} · ${esc(fmtWhen(item.updated))}</small>
        </div>
        <div class="history-actions">
          <button class="btn ghost mini" data-open="${esc(item.id)}">Abrir</button>
          <button class="btn danger mini" data-remove="${esc(item.id)}">Borrar</button>
        </div>
      </div>`).join("")
    : '<p class="hint">Todavía no hay conversaciones guardadas en este equipo.</p>';
  openModal(`
    <div class="modal-head"><h2>Historial</h2><button class="icon-btn" data-close>Cerrar ✕</button></div>
    <section>
      <p class="hint">Tus conversaciones se guardan únicamente en tu propio disco duro${state.vaultFileName ? ` (vinculado a ${esc(state.vaultFileName)})` : ""}. Puedes exportar o vincular un archivo en ⚙ Ajustes.</p>
      <div class="history-list">${rows}</div>
      <div class="modal-actions">
        <button id="btn-history-new" class="btn ghost">＋ Nuevo chat</button>
      </div>
    </section>`);
  $("modal-root").querySelector("[data-close]").addEventListener("click", closeModal);
  $("btn-history-new").addEventListener("click", async () => {
    closeModal();
    await clearChat();
  });
  $("modal-root").querySelectorAll("[data-open]").forEach((button) => {
    button.addEventListener("click", async () => {
      const id = button.dataset.open;
      const found = (state.vault.history.items || []).find((item) => item.id === id);
      if (!found) {
        toast("Esa conversación no existe.", "error");
        return;
      }
      state.vault.history.current = found;
      await saveUserVault();
      applyConversation(found);
      closeModal();
      toast("Conversación abierta.", "ok");
    });
  });
  $("modal-root").querySelectorAll("[data-remove]").forEach((button) => {
    button.addEventListener("click", async () => {
      const ok = await confirmModal(
        "Borrar conversación",
        "¿Borrar esta conversación del historial local?",
        "Borrar",
        true
      );
      if (!ok) return;
      const id = button.dataset.remove;
      state.vault.history.items = (state.vault.history.items || []).filter((item) => item.id !== id);
      if (state.vault.history.current && state.vault.history.current.id === id) {
        state.vault.history.current = null;
      }
      if (state.conversationId === id) {
        state.conversationId = null;
        state.messages = [];
        $("messages").innerHTML = "";
        updateConvContext();
      }
      await saveUserVault();
      await openHistory();
    });
  });
}

function renderShortcutKeys(combos) {
  return combos
    .map((keys) => keys.map((k) => `<kbd>${esc(k)}</kbd>`).join(`<span class="kbd-sep">+</span>`))
    .join(`<span class="kbd-sep">o</span>`);
}

function openShortcuts() {
  const mod = isMacPlatform() ? "⌘" : "Ctrl";
  const groups = [
    {
      title: "CONVERSACIÓN",
      items: [
        { label: "Nuevo chat", note: "Limpia el hilo actual para empezar de cero", keys: [[mod, "N"]] },
        { label: "Enfocar el mensaje", note: "Coloca el cursor en el compositor o generador", keys: [[mod, "I"]] },
        { label: "Enviar consulta", note: "Dentro del campo de texto", keys: [["Enter"], [mod, "Enter"]] },
        { label: "Salto de línea", note: "Añade una línea sin enviar", keys: [["Shift", "Enter"]] },
      ],
    },
    {
      title: "NAVEGACIÓN Y MODELOS",
      items: [
        { label: "Mostrar u ocultar barra lateral", note: "Pliega o despliega el panel de modelos", keys: [[mod, "B"]] },
        { label: "Buscar modelo", note: "Abre el panel y enfoca el buscador", keys: [[mod, "F"]] },
        { label: "Usar primer resultado", note: "Con el foco en el buscador de modelos", keys: [["Enter"]] },
        { label: "Actualizar catálogos", note: "Vuelve a descargar modelos y precios", keys: [["F5"]] },
      ],
    },
    {
      title: "INTERFAZ",
      items: [
        { label: "Abrir o cerrar esta guía", note: "También pulsando ? fuera de un campo de texto", keys: [[mod, "/"], ["?"]] },
        { label: "Cerrar ventanas y paneles", note: "Cierra modales, menús y cajones laterales", keys: [["Esc"]] },
      ],
    },
  ];
  const groupsHtml = groups
    .map(
      (group) => `
      <div class="shortcut-group">
        <h3>${esc(group.title)}</h3>
        ${group.items
          .map(
            (item) => `
          <div class="shortcut-row">
            <div class="shortcut-desc">
              ${esc(item.label)}
              ${item.note ? `<small>${esc(item.note)}</small>` : ""}
            </div>
            <div class="shortcut-keys">${renderShortcutKeys(item.keys)}</div>
          </div>`
          )
          .join("")}
      </div>`
    )
    .join("");
  openModal(
    `
    <div class="modal-head"><h2>⌨ Atajos de teclado</h2><button class="icon-btn" data-close>Cerrar ✕</button></div>
    <p class="shortcuts-intro">Usa estas combinaciones desde cualquier pantalla de AI Hub para moverte más rápido.</p>
    <div class="shortcut-groups">${groupsHtml}</div>
    <div class="shortcuts-foot">
      <span class="hint">${isMacPlatform() ? "También funcionan con Ctrl." : "En macOS puedes usar ⌘ en lugar de Ctrl."}</span>
      <button type="button" class="btn ghost small" data-close>Entendido</button>
    </div>`,
    "shortcuts"
  );
}

function toggleShortcuts() {
  if (activeModalName() === "shortcuts") closeModal();
  else openShortcuts();
}

async function openHelp() {
  try {
    const data = await api("/api/help");
    const body = String(data.text || "")
      .split("\n\n")
      .map((block) => `<p>${esc(block).replace(/\n/g, "<br>")}</p>`)
      .join("");
    openModal(`
      <div class="modal-head"><h2>Cómo funciona la conversación</h2><button class="icon-btn" data-close>Cerrar ✕</button></div>
      <section class="help-text">${body}</section>
      <div class="modal-actions">
        <button type="button" id="btn-help-shortcuts" class="btn ghost small">⌨ Ver atajos de teclado</button>
        <button type="button" class="btn primary small" data-close>Cerrar</button>
      </div>`);
    $("btn-help-shortcuts")?.addEventListener("click", openShortcuts);
  } catch (exc) {
    toast(exc.message, "error");
  }
}

function isQuotaOrLimitError(message) {
  const low = String(message || "").toLowerCase();
  return /(429|402|rate[\s_-]?limit|too many requests|quota|cuota|l[ií]mite|agotado|sin saldo|cr[eé]dito|credit|exhausted|exceeded|insufficient_quota|free-models-per-day|demasiadas peticiones)/i.test(
    low
  );
}

/** Los «free» de OpenCode solo valen dentro de su app; su API los rechaza. */
function isOpenCodeFreeRestriction(message) {
  return /free models work in opencode|subscribe to opencode go|opencode\.ai\/go/i.test(String(message || ""));
}

/**
 * Límites que no se arreglan cambiando de modelo del mismo proveedor:
 * cuenta sin saldo o modelos gratis restringidos a la app del proveedor.
 */
function isTerminalProviderLimit(message) {
  const low = String(message || "").toLowerCase();
  return (
    isOpenCodeFreeRestriction(low) ||
    /insufficient_quota|billing hard limit|no credits|credit balance|saldo agotado|cuenta sin saldo/.test(low)
  );
}

function findNextFreeModel(providerId, excludeUids = []) {
  const excluded = new Set(excludeUids);
  const candidates = state.models.filter(
    (m) =>
      m.provider === providerId &&
      m.category === "code" &&
      m.free &&
      !excluded.has(m.uid) &&
      !isModelDownloadable(m)
  );
  if (!candidates.length) return null;
  const currentGroup = state.selected ? modelGroupId(state.selected) : null;
  const sameGroup = currentGroup
    ? candidates.filter((m) => modelGroupId(m) === currentGroup)
    : [];
  const pool = sortFreeModels(sameGroup.length ? sameGroup : candidates);
  return pool[0] || null;
}

/* ------------------------------------------------------------------ adjuntos del mensaje */

const ATTACH_MAX_FILES = 8;
const ATTACH_MAX_BYTES = 256 * 1024;
const ATTACH_MAX_TOTAL = 700 * 1024;
const ATTACH_MAX_IMAGES = 5;
const IMAGE_MAX_SIDE = 1600;
const IMAGE_MAX_CHARS = 3_500_000; // ~2,6 MB ya codificada en base64
const IMAGE_TOTAL_CHARS = 9_000_000; // ~7 MB en total

function fmtBytes(value) {
  const n = Number(value || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

// ¿El modelo elegido entiende imágenes? Mismo criterio que el catálogo.
function modelSeesImages(model) {
  if (!model) return false;
  if (model.group === "vision") return true;
  const tags = (model.tags || []).map((tag) => String(tag).toLowerCase());
  if (tags.some((tag) => tag.includes("visi") || tag.includes("vision") || tag.includes("multimodal"))) {
    return true;
  }
  const name = `${model.uid || ""} ${model.name || ""}`;
  return /vision|llava|pixtral|moondream|internvl|molmo|gemma3|(^|[^a-z])vl([^a-z]|$)|qwen[0-9.]*vl/i.test(name);
}

function attachmentCounts() {
  const list = state.attachments || [];
  return {
    files: list.filter((item) => item.kind !== "image").length,
    images: list.filter((item) => item.kind === "image").length,
    fileBytes: list.filter((item) => item.kind !== "image").reduce((sum, item) => sum + item.size, 0),
    imageChars: list.filter((item) => item.kind === "image").reduce((sum, item) => sum + (item.dataUrl || "").length, 0),
  };
}

function renderAttachments() {
  const box = $("attachments");
  if (!box) return;
  const list = state.attachments || [];
  box.innerHTML = "";
  box.hidden = !list.length;
  list.forEach((file, index) => {
    const chip = document.createElement("span");
    chip.className = "attach-chip" + (file.kind === "image" ? " image" : "");
    if (file.kind === "image" && file.dataUrl) {
      const thumb = document.createElement("img");
      thumb.className = "attach-thumb";
      thumb.src = file.dataUrl;
      thumb.alt = file.name;
      chip.appendChild(thumb);
    } else {
      const icon = document.createElement("span");
      icon.textContent = "📄";
      chip.appendChild(icon);
    }
    const name = document.createElement("span");
    name.className = "attach-name";
    name.title = file.name;
    name.textContent = file.name;
    chip.appendChild(name);
    const size = document.createElement("span");
    size.className = "attach-size";
    size.textContent = fmtBytes(file.size);
    chip.appendChild(size);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "attach-remove";
    remove.dataset.attachRemove = String(index);
    remove.title = "Quitar";
    remove.textContent = "✕";
    chip.appendChild(remove);
    box.appendChild(chip);
  });
}

async function addFileAttachment(file) {
  const counts = attachmentCounts();
  if (counts.files >= ATTACH_MAX_FILES) {
    toast(`Puedes adjuntar como máximo ${ATTACH_MAX_FILES} archivos.`, "error");
    return;
  }
  if (file.size > ATTACH_MAX_BYTES) {
    toast(`${file.name}: supera el máximo de ${fmtBytes(ATTACH_MAX_BYTES)}.`, "error");
    return;
  }
  if (file.size === 0) {
    toast(`${file.name}: está vacío.`, "error");
    return;
  }
  if (counts.fileBytes + file.size > ATTACH_MAX_TOTAL) {
    toast(`Los archivos de texto superan ${fmtBytes(ATTACH_MAX_TOTAL)} en total.`, "error");
    return;
  }
  let text = "";
  try {
    text = await file.text();
  } catch {
    toast(`${file.name}: no se pudo leer.`, "error");
    return;
  }
  if (text.includes("\u0000")) {
    toast(`${file.name}: parece binario. Para imágenes usa el botón 🖼 Imagen.`, "error");
    return;
  }
  state.attachments.push({ kind: "file", name: file.name, size: file.size, text });
}

function loadImageElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("no es una imagen válida"));
    };
    img.src = url;
  });
}

async function compressImage(file) {
  const img = await loadImageElement(file);
  const sourceW = img.naturalWidth || img.width;
  const sourceH = img.naturalHeight || img.height;
  if (!sourceW || !sourceH) throw new Error("imagen vacía");
  const attempts = [
    { side: IMAGE_MAX_SIDE, quality: 0.82 },
    { side: 1200, quality: 0.75 },
    { side: 900, quality: 0.7 },
  ];
  let last = null;
  for (const attempt of attempts) {
    const scale = Math.min(1, attempt.side / Math.max(sourceW, sourceH));
    const width = Math.max(1, Math.round(sourceW * scale));
    const height = Math.max(1, Math.round(sourceH * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    // Fondo blanco para que los PNG con transparencia no salgan en negro.
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const dataUrl = canvas.toDataURL("image/jpeg", attempt.quality);
    last = { dataUrl, width, height };
    if (dataUrl.length <= IMAGE_MAX_CHARS) break;
  }
  return last;
}

async function addImageAttachment(file) {
  const counts = attachmentCounts();
  if (counts.images >= ATTACH_MAX_IMAGES) {
    toast(`Puedes adjuntar como máximo ${ATTACH_MAX_IMAGES} imágenes por mensaje.`, "error");
    return;
  }
  let compressed = null;
  try {
    compressed = await compressImage(file);
  } catch {
    toast(`${file.name}: no se pudo leer como imagen.`, "error");
    return;
  }
  if (!compressed || !compressed.dataUrl) {
    toast(`${file.name}: no se pudo preparar la imagen.`, "error");
    return;
  }
  if (compressed.dataUrl.length > IMAGE_MAX_CHARS) {
    toast(`${file.name}: la imagen sigue siendo demasiado grande. Prueba con una más pequeña.`, "error");
    return;
  }
  if (counts.imageChars + compressed.dataUrl.length > IMAGE_TOTAL_CHARS) {
    toast(`Las imágenes superan el máximo total por mensaje.`, "error");
    return;
  }
  state.attachments.push({
    kind: "image",
    name: file.name,
    size: Math.round(compressed.dataUrl.length * 0.75),
    dataUrl: compressed.dataUrl,
    width: compressed.width,
    height: compressed.height,
    mime: "image/jpeg",
  });
}

// `kind` fuerza el tipo según el botón pulsado; si no, se deduce del archivo.
async function addAttachments(files, kind = null) {
  for (const file of Array.from(files || [])) {
    const isImage = kind === "image" || (kind !== "file" && String(file.type || "").startsWith("image/"));
    if (isImage) await addImageAttachment(file);
    else await addFileAttachment(file);
  }
  renderAttachments();
}

function clearAttachments() {
  state.attachments = [];
  renderAttachments();
}

// Texto que recibe el modelo: el mensaje y detrás cada archivo en un bloque de código.
function attachmentPrompt(text, list = state.attachments) {
  const blocks = (list || [])
    .filter((file) => file.kind !== "image")
    .map((file) => {
      const ext = (file.name.split(".").pop() || "txt").toLowerCase().replace(/[^a-z0-9]/g, "");
      return `📎 ${file.name}\n\`\`\`${ext}\n${file.text}\n\`\`\``;
    });
  return [text, ...blocks].filter(Boolean).join("\n\n");
}

// Contenido enviado al servidor: texto plano o piezas multimodales si hay imágenes.
function attachmentContent(text, list = state.attachments) {
  const files = attachmentPrompt(text, list);
  const images = (list || []).filter((file) => file.kind === "image" && file.dataUrl);
  if (!images.length) return files;
  return [
    { type: "text", text: files || "Describe la imagen." },
    ...images.map((file) => ({ type: "image_url", image_url: { url: file.dataUrl } })),
  ];
}

// Lo que se ve en la burbuja del chat (sin volcar el archivo ni la imagen).
function attachmentSummary(text, list = state.attachments) {
  const count = (list || []).length;
  if (text) return text;
  if (count === 1) return "1 archivo adjunto";
  return `${count} archivos adjuntos`;
}

async function sendChat(retryCtx = null) {
  if (state.busy) return;
  const model = state.selected;
  const engine = model ? providerEngine(model.provider) : "chat";
  const direct = model ? providerIsDirect(model.provider) : false;
  const localAgent = Boolean(state.localProject && (engine === "agent" || engine === "files"));
  const isRetry = Boolean(retryCtx);
  const text = isRetry ? retryCtx.text : $("prompt").value.trim();
  const pending = isRetry ? [] : (state.attachments || []).slice();
  if (!model) { toast("Elige un modelo primero.", "error"); return; }
  if (!text && !pending.length) return;
  if (!isRetry) {
    if ((engine === "files" || engine === "agent") && pending.some((item) => item.kind === "image")) {
      for (let i = pending.length - 1; i >= 0; i--) {
        if (pending[i].kind === "image") pending.splice(i, 1);
      }
      toast("El motor Archivos/Agente trabaja con texto, no con imágenes.", "error");
      if (!text && !pending.length) return;
    }
    const images = pending.filter((item) => item.kind === "image");
    if (images.length && !modelSeesImages(model)) {
      toast(`${model.name} no admite imágenes. Elige un modelo de la pestaña Visión.`, "error");
      return;
    }
    const content = pending.length ? attachmentContent(text, pending) : text;
    state.messages.push({ role: "user", content });
    addMessage("user", pending.length ? attachmentSummary(text, pending) : text, pending);
    $("prompt").value = "";
    $("prompt").style.height = "auto";
    clearAttachments();
    updateConvContext();
  }

  const tried = isRetry ? [...retryCtx.tried] : [model.uid];
  const attempts = isRetry ? retryCtx.attempts : 0;

  const assistant = addMessage("assistant", "");
  const body = assistant.querySelector(".msg-body");
  body.innerHTML = `<span class="cursor"></span>`;
  let answer = "";
  let streamErrorMsg = "";
  state.busy = true;
  state.controller = new AbortController();
  $("btn-send").disabled = true;
  $("btn-stop").hidden = false;
  $("chat-status").textContent = isRetry ? `Reintentando con ${model.name}…` : "Pensando…";

  try {
    // Carpetas del PC: el modelo pide herramientas y el navegador las ejecuta
    // contra el disco local (nada de esto pasa por los proyectos del servidor).
    if (localAgent) {
      await runLocalProjectChat(model, engine, direct, assistant, body);
      return;
    }
    const project = state.project;
    const payload = {
      stateless: true,
      provider: model.provider,
      uid: model.uid,
      category: model.category,
      model_context: model.context || null,
      client_auth: getClientAuth(model.provider),
      project: project,
      use_tools:
        (engine === "agent" || engine === "files"
          ? true
          : engine === "multimodal"
            ? false
            : $("use-tools").checked) &&
        !!project &&
        !direct,
      messages: state.messages,
    };
    const res = await fetch("/api/chat", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: state.controller.signal,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Error ${res.status}`);
    }
    // El servidor responde JSON solo cuando indica modo directo (Ollama en el PC).
    // Cualquier otra respuesta es SSE (`data: ...`), NO se debe parsear como JSON.
    const contentType = res.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const jsonData = await res.json().catch(() => null);
      if (jsonData && jsonData.direct && jsonData.base_url) {
        await runDirectChat(jsonData.base_url, model, payload, assistant, body);
        return; // sendChat.finally se encarga de limpiar estado
      }
      throw new Error((jsonData && jsonData.error) || "Respuesta inesperada del servidor.");
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const cursor = () => `<span class="cursor"></span>`;
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let index;
      while ((index = buffer.indexOf("\n\n")) !== -1) {
        const raw = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        for (const line of raw.split("\n")) {
          if (!line.startsWith("data:")) continue;
          let event;
          try { event = JSON.parse(line.slice(5).trim()); } catch { continue; }
          if (event.type === "delta") {
            answer += event.text;
            body.innerHTML = markdown(answer) + cursor();
            $("messages").scrollTop = $("messages").scrollHeight;
          } else if (event.type === "tool") {
            addMessage("tool", `${event.status === "error" ? "⚠" : event.status === "done" ? "✓" : "⚙"} ${event.name} · ${event.detail || ""}`);
          } else if (event.type === "system") {
            addMessage("system", event.message);
          } else if (event.type === "done") {
            // Las líneas de herramientas se añaden después de la burbuja; al
            // terminar, bajamos la respuesta para que se lea tools → respuesta.
            $("messages").appendChild(assistant);
            const localStats = recordLocalUsage(model.provider, model.uid, event.usage || {});
            const uText = describeLocalUsage(localStats);
            $("chat-status").textContent = `Listo en ${event.elapsed}s · ${uText}`;
            updateConvContext(event.context);
            loadUsage(true);
            loadFiles();
          } else if (event.type === "error") {
            streamErrorMsg = String(event.message || "Error al responder.");
          }
        }
      }
    }
    if (streamErrorMsg && !answer.trim()) {
      throw new Error(streamErrorMsg);
    }
    if (answer.trim()) {
      state.messages.push({ role: "assistant", content: answer });
      assistant.dataset.raw = answer;
      body.innerHTML = markdown(answer);
      const actions = document.createElement("span");
      actions.className = "msg-copy-inline";
      actions.innerHTML = `<button type="button" class="msg-copy-btn" data-copy-msg title="Copiar respuesta"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button>`;
      body.appendChild(actions);
    } else {
      assistant.remove();
    }
    if (streamErrorMsg && answer.trim()) {
      addMessage("error", streamErrorMsg);
    }
  } catch (exc) {
    if (exc.name !== "AbortError") {
      if (!answer.trim()) assistant.remove();
      const errMsg = exc.message || "Error inesperado.";
      const autoEnabled = Boolean($("auto-switch-free") ? $("auto-switch-free").checked : state.autoSwitchFree);
      const terminal = isTerminalProviderLimit(errMsg);
      // En el agente de carpeta hay varias peticiones por respuesta: cambiar de
      // modelo en cadena solo multiplica los 429. Mejor parar y explicarlo.
      if (!answer.trim() && autoEnabled && !terminal && !localAgent && isQuotaOrLimitError(errMsg) && attempts < 3) {
        const nextModel = findNextFreeModel(model.provider, tried);
        if (nextModel) {
          addMessage(
            "system",
            `↻ ${model.name} alcanzó el límite de consumo. Cambiando automáticamente a ${nextModel.name}…`
          );
          toast(`Cambiado automáticamente a ${nextModel.name} (gratis)`, "ok");
          selectModel(nextModel, false);
          state.busy = false;
          state.controller = null;
          $("btn-send").disabled = false;
          $("btn-stop").hidden = true;
          await sendChat({ text, tried: [...tried, nextModel.uid], attempts: attempts + 1 });
          return;
        }
        addMessage(
          "system",
          `⚠ ${model.name} alcanzó el límite y no quedan más modelos gratuitos en ${model.provider_name}.`
        );
      }
      if (isOpenCodeFreeRestriction(errMsg)) {
        addMessage(
          "system",
          "Los modelos «free» de OpenCode solo funcionan dentro de la app de OpenCode; por API responden 429. " +
            "Para el agente de carpeta elige un modelo de pago de OpenCode o un proveedor como OpenRouter, Groq, DeepSeek u Ollama."
        );
      } else if (terminal) {
        addMessage(
          "system",
          "El proveedor rechaza la petición por saldo o límite de cuenta. Revisa el plan o la clave en Ajustes."
        );
      } else if (localAgent && isQuotaOrLimitError(errMsg)) {
        addMessage(
          "system",
          "El agente de carpeta hace varias peticiones por respuesta, así que un modelo gratuito puede agotar su límite enseguida. " +
            "Espera un poco o cambia a otro modelo/proveedor."
        );
      }
      addMessage("error", errMsg);
      $("chat-status").textContent = "";
    } else {
      if (answer.trim()) {
        state.messages.push({ role: "assistant", content: answer });
        assistant.dataset.raw = answer;
        body.innerHTML = markdown(answer);
      } else {
        assistant.remove();
      }
      $("chat-status").textContent = "Detenido.";
    }
  } finally {
    state.busy = false;
    state.controller = null;
    $("btn-send").disabled = false;
    $("btn-stop").hidden = true;
    await saveConversation();
    renderModels();
    loadUsage();
  }
}

/* ------------------------------------------------------------------ chat directo (Ollama-PC) */

/** Devuelve la base compatible con OpenAI: .../v1 */
function openAiBaseUrl(base) {
  const clean = String(base || "").replace(/\/+$/, "");
  if (!clean) return "";
  return /\/v1$/.test(clean) ? clean : clean + "/v1";
}

/**
 * Chat directo navegador → Ollama del PC (formato OpenAI SSE).
 * Reutiliza la burbuja `assistant`/`body` que ya creó sendChat y deja que su
 * `finally` restaure el estado. Lanza errores para que sendChat los muestre.
 */
async function runDirectChat(base, model, payload, assistant, body) {
  const endpoint = openAiBaseUrl(base) + "/chat/completions";
  $("chat-status").textContent = `Conectando directo a ${base}…`;
  let res;
  try {
    res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: model.uid, messages: payload.messages, stream: true }),
      signal: state.controller.signal,
    });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new Error(
      `No se pudo conectar con Ollama en ${base}. Revisa que Ollama esté encendido ` +
      `y que acepte este origen; en el PC ejecuta: set OLLAMA_ORIGINS=https://aistudio.marinweb.org && ollama serve`
    );
  }
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    let detail = txt.slice(0, 200);
    try {
      const parsed = JSON.parse(txt);
      if (parsed && parsed.error && parsed.error.message) detail = parsed.error.message;
    } catch { /* no es JSON */ }
    if (res.status === 404 && /not found/i.test(detail)) {
      throw new Error(
        `El modelo "${model.uid}" no está instalado en tu Ollama del PC. ` +
        `Ejecuta en el PC: ollama pull ${model.uid}`
      );
    }
    throw new Error(`Ollama directo (HTTP ${res.status}): ${detail || "sin detalle"}`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let answer = "";
  let streamError = "";
  const cursor = `<span class="cursor"></span>`;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    let index;
    while ((index = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      let event;
      try { event = JSON.parse(data); } catch { continue; }
      if (event.error) { streamError = (event.error && event.error.message) || String(event.error); continue; }
      const delta = event.choices && event.choices[0] && event.choices[0].delta && event.choices[0].delta.content;
      if (delta) {
        answer += delta;
        body.innerHTML = markdown(answer) + cursor;
        $("messages").scrollTop = $("messages").scrollHeight;
      }
    }
  }
  if (streamError && !answer.trim()) throw new Error(streamError);
  if (answer.trim()) {
    state.messages.push({ role: "assistant", content: answer });
    assistant.dataset.raw = answer;
    body.innerHTML = markdown(answer);
    const actions = document.createElement("span");
    actions.className = "msg-copy-inline";
    actions.innerHTML = `<button type="button" class="msg-copy-btn" data-copy-msg title="Copiar respuesta"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button>`;
    body.appendChild(actions);
    $("chat-status").textContent = `Listo (directo ${base})`;
  } else {
    assistant.remove();
  }
}

/* ------------------------------------------ agente local sobre una carpeta del PC */

function messageText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .filter((part) => part && part.type === "text")
      .map((part) => String(part.text || ""))
      .join("\n");
  }
  return "";
}

/** Una ronda del modelo con herramientas (sin streaming). */
async function localProviderStep(model, direct, engine, messages, tools) {
  const auth = getClientAuth(model.provider) || {};
  if (direct) {
    const endpoint = openAiBaseUrl(auth.base) + "/chat/completions";
    let res;
    try {
      res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: model.uid, messages, tools, stream: false }),
        signal: state.controller.signal,
      });
    } catch (err) {
      if (err.name === "AbortError") throw err;
      throw new Error(
        `No se pudo conectar con Ollama en ${auth.base}. Revisa que esté encendido y que acepte este origen.`
      );
    }
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      let detail = txt.slice(0, 200);
      try {
        const parsed = JSON.parse(txt);
        if (parsed && parsed.error && parsed.error.message) detail = parsed.error.message;
      } catch { /* no es JSON */ }
      throw new Error(`Ollama directo (HTTP ${res.status}): ${detail || "sin detalle"}`);
    }
    const data = await res.json().catch(() => ({}));
    const message = (data.choices && data.choices[0] && data.choices[0].message) || {};
    return {
      content: messageText(message.content),
      tool_calls: Array.isArray(message.tool_calls) ? message.tool_calls : [],
    };
  }
  const res = await fetch("/api/chat/tool-step", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: model.provider,
      uid: model.uid,
      client_auth: auth,
      engine,
      messages,
    }),
    signal: state.controller.signal,
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Error ${res.status} al consultar el modelo.`);
  }
  const data = await res.json().catch(() => ({}));
  recordLocalUsage(model.provider, model.uid, {
    requests: 1,
    prompt: Number((data.usage && data.usage.prompt_tokens) || 0),
    completion: Number((data.usage && data.usage.completion_tokens) || 0),
    cost: Number((data.usage && data.usage.cost) || 0),
  });
  const message = data.message || {};
  return {
    content: messageText(message.content),
    tool_calls: Array.isArray(message.tool_calls) ? message.tool_calls : [],
  };
}

/**
 * Bucle de agente sobre la carpeta del PC: el modelo pide herramientas y el
 * navegador las ejecuta contra el FileSystemDirectoryHandle. Nada se sube al
 * servidor; solo viajan los mensajes de texto y los resultados de las tools.
 */
async function runLocalProjectChat(model, engine, direct, assistant, body) {
  const project = state.localProject;
  if (!project) throw new Error("No hay ninguna carpeta del PC seleccionada.");
  if (!(await localPermission(project.handle, "readwrite", true))) {
    throw new Error("Permiso denegado. Abre «Proyectos» y pulsa «Usar» en la carpeta para autorizarla.");
  }
  const readOnly = engine === "files";
  const tools = readOnly ? LOCAL_READ_TOOLS : LOCAL_TOOL_DEFS;
  const allowed = new Set(tools.map((tool) => tool.function.name));
  const systemPrompt =
    `Eres un asistente que trabaja sobre una carpeta del PC del usuario llamada "${project.name}".\n` +
    'Usa rutas relativas con separador "/" y no inventes archivos: usa list_files y read_file antes de responder.\n' +
    (readOnly
      ? "Solo puedes LEER (list_files, read_file). No puedes crear, modificar ni borrar archivos.\n"
      : "Puedes crear y modificar archivos con write_file y replace_in_file.\n") +
    "Responde en el mismo idioma que el usuario y cita las rutas que uses.";

  const history = (state.messages || [])
    .slice(-20)
    .map((msg) => ({
      role: msg.role === "assistant" ? "assistant" : "user",
      content: messageText(msg.content),
    }))
    .filter((msg) => msg.content.trim());
  const messages = [{ role: "system", content: systemPrompt }, ...history];
  // No volcar más texto del que cabe en la ventana del modelo (los pequeños
  // suelen tener 4K de contexto y un archivo de 20K caracteres no cabría).
  const contextWindow = Number(model.context) > 0 ? Number(model.context) : 8192;
  const readLimit = Math.max(4000, Math.min(LOCAL_MAX_READ, Math.floor(contextWindow * 1.5)));
  const cursor = `<span class="cursor"></span>`;
  let answer = "";
  let finished = false;

  for (let round = 0; round < 8 && !finished; round++) {
    $("chat-status").textContent = `🖥 ${project.name} · paso ${round + 1}…`;
    const message = await localProviderStep(model, direct, engine, messages, tools);
    const content = String(message.content || "").trim();
    const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];

    if (content) {
      answer += (answer ? "\n\n" : "") + content;
      body.innerHTML = markdown(answer) + (calls.length ? cursor : "");
      $("messages").scrollTop = $("messages").scrollHeight;
    }
    if (!calls.length) {
      finished = true;
      break;
    }

    messages.push({
      role: "assistant",
      content,
      tool_calls: calls.map((call, index) => ({
        id: call.id || `call_${round}_${index}`,
        type: "function",
        function: {
          name: String((call.function && call.function.name) || ""),
          arguments:
            typeof (call.function && call.function.arguments) === "string"
              ? call.function.arguments
              : JSON.stringify((call.function && call.function.arguments) || {}),
        },
      })),
    });

    for (let index = 0; index < calls.length; index++) {
      const call = calls[index];
      const name = String((call.function && call.function.name) || "");
      const callId = call.id || `call_${round}_${index}`;
      let args = {};
      try {
        const rawArgs = call.function && call.function.arguments;
        args = typeof rawArgs === "string" ? JSON.parse(rawArgs || "{}") : rawArgs || {};
      } catch {
        args = {};
      }
      if (!args || typeof args !== "object") args = {};
      let result;
      if (!allowed.has(name)) {
        result = `Error: herramienta no permitida por este motor (${name}).`;
        addMessage("tool", `⚠ ${name} · no permitida por el motor`);
      } else {
        addMessage("tool", `⚙ ${name} · ${describeLocalTool(name, args)}`);
        try {
          result = await runLocalTool(project.handle, name, args, readLimit);
          addMessage("tool", `✓ ${name} · ${String(result).split("\n")[0].slice(0, 120)}`);
        } catch (err) {
          result = `Error: ${err.message}`;
          addMessage("tool", `⚠ ${name} · ${err.message}`);
        }
      }
      messages.push({ role: "tool", tool_call_id: callId, content: String(result) });
    }
  }

  if (!answer.trim()) {
    throw new Error("El modelo no devolvió respuesta. Prueba con un modelo que admita herramientas.");
  }
  state.messages.push({ role: "assistant", content: answer });
  assistant.dataset.raw = answer;
  body.innerHTML = markdown(answer);
  const actions = document.createElement("span");
  actions.className = "msg-copy-inline";
  actions.innerHTML = `<button type="button" class="msg-copy-btn" data-copy-msg title="Copiar respuesta"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button>`;
  body.appendChild(actions);
  // Las herramientas se registraron después de esta burbuja: la bajamos al
  // final para que el orden sea «herramientas → respuesta».
  $("messages").appendChild(assistant);
  $("messages").scrollTop = $("messages").scrollHeight;
  $("chat-status").textContent = `Listo · 🖥 ${project.name}`;
  await loadFiles();
  return answer;
}

/* ------------------------------------------------------------------ imagen y vídeo */

async function generate() {
  const model = state.selected;
  if (!model || state.generating) return;
  const prompt = $("gen-prompt").value.trim();
  if (!prompt) { toast("Describe lo que quieres generar.", "error"); return; }
  state.generating = true;
  state.controller = new AbortController();
  $("btn-generate").disabled = true;
  $("btn-gen-cancel").hidden = false;
  $("gen-result").innerHTML = `<span class="gen-note">Generando… esto puede tardar unos segundos.</span>`;
  try {
    const payload = {
      stateless: true,
      provider: model.provider,
      uid: model.uid,
      prompt,
      aspect_ratio: $("gen-aspect").value || null,
      client_auth: getClientAuth(model.provider),
    };
    let data;
    if (model.category === "video") {
      payload.duration = $("gen-duration").value ? Number($("gen-duration").value) : null;
      payload.resolution = $("gen-resolution").value || null;
      data = await api("/api/video", { method: "POST", body: payload, signal: state.controller.signal });
      recordLocalUsage(model.provider, model.uid, data.usage || { videos: 1 });
    } else {
      data = await api("/api/image", { method: "POST", body: payload, signal: state.controller.signal });
      recordLocalUsage(model.provider, model.uid, data.usage || { images: 1, cost: data.cost || 0 });
    }
    const note = data.cost ? ` · coste $${Number(data.cost).toFixed(6)}` : "";
    $("gen-result").innerHTML =
      (model.category === "video"
        ? `<video controls autoplay src="${esc(data.url)}"></video>`
        : `<img src="${esc(data.url)}" alt="Imagen generada">`) +
      `<div class="gen-note">Generado${note}</div>`;
    loadUsage();
  } catch (exc) {
    if (exc.name === "AbortError") {
      $("gen-result").innerHTML = `<span class="gen-note">Generación cancelada.</span>`;
    } else {
      $("gen-result").innerHTML = `<span class="gen-note" style="color:var(--red)">${esc(exc.message)}</span>`;
    }
  } finally {
    state.generating = false;
    state.controller = null;
    $("btn-generate").disabled = false;
    $("btn-gen-cancel").hidden = true;
  }
}

/* ------------------------------------------------------------------ proyectos y archivos */

/* Carpetas del PC (File System Access API): el navegador pide permiso y el
 * agente lee/escribe directamente en el disco, sin subir los archivos. */

const LOCAL_MAX_READ = 20_000;
const LOCAL_MAX_LIST = 300;
const LOCAL_SKIP_DIRS = new Set([
  ".git", ".hg", ".svn", "node_modules", "__pycache__", ".venv", "venv", "env",
  ".next", ".nuxt", "build", "dist", ".gradle", ".idea", ".vscode",
]);

const LOCAL_TOOL_DEFS = [
  {
    type: "function",
    function: {
      name: "list_files",
      description: "Lista archivos y carpetas dentro del proyecto.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Subcarpeta relativa al proyecto. Vacío o '.' para la raíz." },
        },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Lee un archivo de texto del proyecto.",
      parameters: {
        type: "object",
        properties: { path: { type: "string", description: "Ruta relativa del archivo." } },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description:
        "Crea o reemplaza un archivo con el contenido indicado. Úsalo para archivos nuevos o reescrituras completas.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Ruta relativa del archivo." },
          content: { type: "string", description: "Contenido completo del archivo." },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "replace_in_file",
      description:
        "Reemplaza un fragmento de texto exacto dentro de un archivo existente. Mejor para cambios pequeños.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Ruta relativa del archivo." },
          old: { type: "string", description: "Texto exacto que ya existe." },
          new: { type: "string", description: "Texto nuevo que lo sustituye." },
        },
        required: ["path", "old", "new"],
      },
    },
  },
];
const LOCAL_READ_TOOLS = LOCAL_TOOL_DEFS.filter(
  (tool) => tool.function.name === "list_files" || tool.function.name === "read_file"
);

const supportsLocalProjects = () =>
  typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";

async function localPermission(handle, mode = "readwrite", interactive = false) {
  if (!handle || typeof handle.queryPermission !== "function") return true;
  try {
    if ((await handle.queryPermission({ mode })) === "granted") return true;
    if (!interactive) return false;
    return (await handle.requestPermission({ mode })) === "granted";
  } catch {
    return false;
  }
}

async function refreshLocalProjects() {
  try {
    const all = await idbGetAll(LOCAL_PROJECTS_STORE);
    state.localProjects = all
      .map((rec) => ({ id: rec.id, name: rec.name, addedAt: rec.addedAt || 0 }))
      .sort((a, b) => b.addedAt - a.addedAt);
  } catch {
    state.localProjects = [];
  }
}

async function saveLocalProject(handle) {
  const rec = {
    id: `lp_${Date.now().toString(36)}`,
    name: handle.name || "Carpeta del PC",
    handle,
    addedAt: Date.now(),
  };
  await idbSet(LOCAL_PROJECTS_STORE, rec.id, rec);
  await refreshLocalProjects();
  return rec;
}

async function clearLocalProject(rerender = true) {
  state.localProject = null;
  localStorage.removeItem("aihub.localProject");
  renderProjectChip();
  applyEngineUi();
  if (rerender) await loadFiles();
}

async function selectLocalProject(id) {
  const rec = await idbGet(LOCAL_PROJECTS_STORE, id);
  if (!rec || !rec.handle) throw new Error("Esa carpeta ya no está disponible. Vuelve a abrirla.");
  const ok = await localPermission(rec.handle, "readwrite", true);
  if (!ok) throw new Error("Necesito permiso para leer y escribir en esa carpeta.");
  state.project = "";
  state.localProject = { id: rec.id, name: rec.name, handle: rec.handle };
  state.filePath = "";
  localStorage.setItem("aihub.localProject", rec.id);
  localStorage.removeItem("aihub.project");
  renderProjectChip();
  applyEngineUi();
  await loadFiles();
  toast(`Carpeta del PC: ${rec.name}`, "ok");
}

async function removeLocalProject(id) {
  await idbDelete(LOCAL_PROJECTS_STORE, id);
  if (state.localProject && state.localProject.id === id) await clearLocalProject(false);
  await refreshLocalProjects();
}

async function restoreLocalProject() {
  await refreshLocalProjects();
  const saved = localStorage.getItem("aihub.localProject");
  if (!saved) return;
  const rec = await idbGet(LOCAL_PROJECTS_STORE, saved).catch(() => null);
  if (!rec || !rec.handle) {
    localStorage.removeItem("aihub.localProject");
    return;
  }
  if (await localPermission(rec.handle, "readwrite", false)) {
    state.localProject = { id: rec.id, name: rec.name, handle: rec.handle };
    state.project = "";
    state.filePath = "";
  }
}

function localPathParts(raw) {
  const clean = String(raw || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!clean || clean === ".") return [];
  const parts = clean.split("/").filter(Boolean);
  if (parts.some((part) => part === "." || part === "..")) throw new Error("Ruta no válida.");
  return parts;
}

async function localDir(handle, parts, create = false) {
  let dir = handle;
  for (const part of parts) dir = await dir.getDirectoryHandle(part, { create });
  return dir;
}

async function localEntries(handle, rel) {
  const dir = await localDir(handle, localPathParts(rel));
  const found = [];
  let scanned = 0;
  for await (const [name, entry] of dir.entries()) {
    if (++scanned > 4000) break; // carpetas enormes: no bloquear el navegador
    if (name.startsWith(".") || LOCAL_SKIP_DIRS.has(name)) continue;
    found.push({ name, dir: entry.kind === "directory", entry });
  }
  found.sort((a, b) => (b.dir ? 1 : 0) - (a.dir ? 1 : 0) || a.name.localeCompare(b.name));
  const capped = found.slice(0, LOCAL_MAX_LIST);
  for (const item of capped) {
    if (item.dir) {
      item.size = 0;
      continue;
    }
    try {
      item.size = (await item.entry.getFile()).size;
    } catch {
      item.size = 0;
    }
    delete item.entry;
  }
  return { entries: capped, total: found.length };
}

async function localList(handle, rel) {
  const { entries, total } = await localEntries(handle, rel);
  const lines = entries.map((e) => (e.dir ? `[dir] ${e.name}` : `${e.name} (${e.size} B)`));
  if (total > entries.length) lines.push(`… ${total - entries.length} más`);
  return lines.join("\n") || "(carpeta vacía)";
}

async function localReadRaw(handle, rel) {
  const parts = localPathParts(rel);
  if (!parts.length) throw new Error("Indica un archivo.");
  const name = parts.pop();
  const dir = await localDir(handle, parts);
  const fileHandle = await dir.getFileHandle(name);
  const file = await fileHandle.getFile();
  if (file.size > 2_000_000) throw new Error("Archivo demasiado grande (máx. 2 MB).");
  const text = await file.text();
  if (text.includes("\u0000")) throw new Error("El archivo parece binario.");
  return text;
}

async function localRead(handle, rel, maxChars = LOCAL_MAX_READ) {
  const text = await localReadRaw(handle, rel);
  return text.length > maxChars ? `${text.slice(0, maxChars)}\n… (recortado)` : text;
}

async function localWrite(handle, rel, content) {
  const parts = localPathParts(rel);
  if (!parts.length) throw new Error("Indica un archivo.");
  const name = parts.pop();
  const dir = await localDir(handle, parts, true);
  const fileHandle = await dir.getFileHandle(name, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(String(content ?? ""));
  await writable.close();
  return `Escrito ${rel} (${String(content ?? "").length} caracteres).`;
}

async function localReplace(handle, rel, oldText, newText) {
  if (!oldText) throw new Error("El texto a sustituir está vacío.");
  let text = await localReadRaw(handle, rel);
  let search = oldText;
  let replacement = newText;
  // En Windows los archivos suelen tener CRLF: comparamos en LF y restauramos.
  const crlf = text.includes("\r\n");
  if (crlf) {
    text = text.replace(/\r\n/g, "\n");
    search = search.replace(/\r\n/g, "\n");
    replacement = replacement.replace(/\r\n/g, "\n");
  }
  const count = text.split(search).length - 1;
  if (!count) throw new Error("No se encontró el texto indicado en el archivo.");
  let updated = text.split(search).join(replacement);
  if (crlf) updated = updated.replace(/\n/g, "\r\n");
  await localWrite(handle, rel, updated);
  return `Actualizado ${rel}: ${count} sustitución(es).`;
}

function describeLocalTool(name, args) {
  if (name === "list_files") return `listar ${args.path || "."}`;
  if (name === "read_file") return `leer ${args.path || ""}`;
  if (name === "write_file") return `escribir ${args.path || ""} (${String(args.content || "").length} car.)`;
  if (name === "replace_in_file") return `editar ${args.path || ""}`;
  return name;
}

async function runLocalTool(handle, name, args, readLimit = LOCAL_MAX_READ) {
  if (name === "list_files") return localList(handle, String(args.path || ""));
  if (name === "read_file") return localRead(handle, String(args.path || ""), readLimit);
  if (name === "write_file") return localWrite(handle, String(args.path || ""), args.content);
  if (name === "replace_in_file") {
    return localReplace(handle, String(args.path || ""), String(args.old ?? ""), String(args.new ?? ""));
  }
  throw new Error(`Herramienta no permitida: ${name}`);
}

async function loadLocalFiles() {
  const list = $("file-list");
  const project = state.localProject;
  if (!project) return;
  if (!(await localPermission(project.handle, "readwrite", false))) {
    $("files-project").textContent = `🖥 ${project.name}`;
    $("btn-file-up").hidden = true;
    list.innerHTML =
      `<small class="usage-dim">Permiso pendiente. Abre «Proyectos» y pulsa «Usar» en esta carpeta para volver a autorizarla.</small>`;
    return;
  }
  try {
    const { entries } = await localEntries(project.handle, state.filePath);
    $("files-project").textContent = state.filePath
      ? `🖥 ${project.name} / ${state.filePath}`
      : `🖥 ${project.name} (tu PC)`;
    $("btn-file-up").hidden = !state.filePath;
    if (!entries.length) {
      list.innerHTML = `<small class="usage-dim">Carpeta vacía.</small>`;
      return;
    }
    const base = state.filePath ? `${state.filePath}/` : "";
    list.innerHTML = entries.map((item) => `
      <div class="file-row" data-path="${esc(base + item.name)}" data-dir="${item.dir ? "1" : "0"}">
        <span>${item.dir ? "📁" : "📄"}</span>
        <span class="file-name">${esc(item.name)}</span>
        <small>${item.dir ? "carpeta" : fmtSize(item.size)}</small>
      </div>`).join("");
  } catch (exc) {
    list.innerHTML = `<small class="usage-dim">${esc(exc.message)}</small>`;
  }
}

function renderProjectChip() {
  if (state.localProject) {
    $("btn-project").textContent = `🖥 ${state.localProject.name}`;
    $("btn-project").title = "Carpeta de tu PC (el agente lee y escribe con permiso del navegador)";
    return;
  }
  const active = (state.projects || []).find((item) => item.active);
  const label = active ? (active.root ? "Todos los proyectos" : active.name) : "Proyecto";
  $("btn-project").textContent = label;
  $("btn-project").title = "";
}

function applyProjects(projects) {
  if (!Array.isArray(projects)) return;
  state.projects = projects;
  const active = projects.find((item) => item.active);
  state.project = active ? active.id : "";
  renderProjectChip();
}

function openProjects() {
  const rows = (state.projects || []).map((item) => `
    <tr>
      <td>${esc(item.name)}${item.outside ? ' <small class="usage-dim">(fuera de proyectos)</small>' : ""}</td>
      <td>${esc((item.kinds || []).join(", ") || "carpeta")}</td>
      <td>${item.count}</td>
      <td class="user-actions">
        ${item.active && !state.localProject ? '<span class="usage-dim">actual</span>' : `<button class="btn ghost mini" data-select="${esc(item.id)}">Usar</button>`}
      </td>
    </tr>`).join("");
  const canOpen = state.user.role === "admin" || state.user.desktop;
  const isAdmin = state.user.role === "admin";
  const localRows = (state.localProjects || []).map((item) => `
    <tr>
      <td>🖥 ${esc(item.name)}</td>
      <td>tu PC</td>
      <td>—</td>
      <td class="user-actions">
        ${state.localProject && state.localProject.id === item.id ? '<span class="usage-dim">actual</span>' : `<button class="btn ghost mini" data-local-select="${esc(item.id)}">Usar</button>`}
        <button class="btn ghost mini" data-local-remove="${esc(item.id)}">Quitar</button>
      </td>
    </tr>`).join("");
  openModal(`
    <div class="modal-head"><h2>Proyectos</h2><button class="icon-btn" data-close>Cerrar ✕</button></div>
    <section>
      <p class="hint">Tus proyectos del servidor se guardan en la carpeta de proyectos de Oracle. También puedes abrir una carpeta de tu PC: el navegador pedirá permiso y el agente trabajará directamente sobre ella.</p>
      <div class="table-wrap">
        <table class="user-table"><thead><tr><th>Proyecto</th><th>Tipo</th><th>Elementos</th><th></th></tr></thead>
        <tbody>${rows || '<tr><td colspan="4">Todavía no hay proyectos en el servidor.</td></tr>'}</tbody></table>
      </div>
      <div class="local-projects">
        <div class="local-projects-head">
          <strong>🖥 Carpetas de tu PC</strong>
          <button id="btn-open-pc-folder" class="btn ghost mini" type="button" ${supportsLocalProjects() ? "" : "disabled"}>📁 Abrir carpeta</button>
        </div>
        <p class="hint">Los archivos no se suben al servidor: el agente los lee y escribe en tu disco con el permiso del navegador. Con el motor «Archivos» solo lee; con «Agente» puede modificar.</p>
        <div class="table-wrap">
          <table class="user-table"><thead><tr><th>Carpeta</th><th>Tipo</th><th>Elementos</th><th></th></tr></thead>
          <tbody>${localRows || `<tr><td colspan="4">${supportsLocalProjects() ? "Todavía no has abierto ninguna carpeta del PC." : "Tu navegador no permite abrir carpetas. Usa Chrome o Edge en el ordenador."}</td></tr>`}</tbody></table>
        </div>
      </div>
      <div class="modal-row">
        <input id="new-project" type="text" placeholder="Nombre del proyecto nuevo" autocomplete="off">
        <button id="btn-create-project" class="btn primary" style="flex:0 0 auto">Crear</button>
      </div>
      ${isAdmin ? `
      <div class="github-new">
        <label class="check"><input type="checkbox" id="new-project-github"> Crear también el repositorio en GitHub</label>
        <label class="check"><input type="checkbox" id="new-project-private"> Repositorio privado</label>
        <p class="hint" id="github-hint">Comprobando la cuenta de GitHub…</p>
      </div>` : ""}
      ${canOpen ? `
      <div class="modal-row">
        <input id="open-path" type="text" placeholder="Ruta de carpeta en el servidor (p. ej. C:\\Proyectos\\Mi carpeta o /home/usuario)" autocomplete="off">
        <button id="btn-open-path" class="btn ghost" style="flex:0 0 auto">Abrir</button>
        ${isAdmin ? '<button id="btn-browse-folder" class="btn ghost" style="flex:0 0 auto">📁 Explorar</button>' : ""}
      </div>` : ""}
      <div class="modal-actions">
        <button class="btn ghost" id="btn-no-project">Sin proyecto</button>
      </div>
    </section>`);
  $("modal-root").querySelector("[data-close]").addEventListener("click", closeModal);
  $("modal-root").querySelectorAll("[data-select]").forEach((button) => {
    button.addEventListener("click", async () => {
      await chooseProject(button.dataset.select);
      closeModal();
    });
  });
  $("btn-open-pc-folder")?.addEventListener("click", async () => {
    if (!supportsLocalProjects()) {
      toast("Tu navegador no permite abrir carpetas. Usa Chrome o Edge en el ordenador.", "error");
      return;
    }
    try {
      const handle = await window.showDirectoryPicker({ mode: "readwrite", id: "aihub-local-project" });
      const rec = await saveLocalProject(handle);
      await selectLocalProject(rec.id);
      closeModal();
    } catch (exc) {
      if (exc && exc.name !== "AbortError") toast(exc.message || "No se pudo abrir la carpeta.", "error");
    }
  });
  $("modal-root").querySelectorAll("[data-local-select]").forEach((button) => {
    button.addEventListener("click", async () => {
      try {
        await selectLocalProject(button.dataset.localSelect);
        closeModal();
      } catch (exc) {
        toast(exc.message, "error");
      }
    });
  });
  $("modal-root").querySelectorAll("[data-local-remove]").forEach((button) => {
    button.addEventListener("click", async () => {
      await removeLocalProject(button.dataset.localRemove);
      closeModal();
      openProjects();
    });
  });
  $("btn-no-project").addEventListener("click", async () => {
    await chooseProject("");
    await clearLocalProject(false);
    closeModal();
  });
  $("btn-create-project").addEventListener("click", async () => {
    const name = $("new-project").value.trim();
    if (!name) return;
    const btn = $("btn-create-project");
    const wantsRepo = isAdmin && $("new-project-github")?.checked === true;
    const isPrivate = wantsRepo && $("new-project-private")?.checked === true;
    btn.disabled = true;
    btn.textContent = "Creando…";
    try {
      const data = await api("/api/project/create", {
        method: "POST",
        body: { name, create_repo: wantsRepo, private: isPrivate },
      });
      applyProjects(data.projects);
      state.filePath = "";
      localStorage.setItem("aihub.project", state.project);
      await loadFiles();
      if (data.repo || data.repo_error) {
        showProjectCreated(data);
      } else {
        toast(`Proyecto creado en ${data.workdir}`, "ok");
        closeModal();
      }
    } catch (exc) {
      toast(exc.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "Crear";
    }
  });
  if (isAdmin) {
    const gh = $("new-project-github");
    const priv = $("new-project-private");
    const syncPrivate = () => {
      if (!priv) return;
      const enabled = Boolean(gh && gh.checked);
      priv.disabled = !enabled;
      if (!enabled) priv.checked = false;
    };
    gh?.addEventListener("change", syncPrivate);
    syncPrivate();
    api("/api/github/status").then((status) => {
      const hint = $("github-hint");
      if (!hint) return;
      hint.textContent = status.available
        ? `GitHub: ${status.login || status.owner} · ${status.message}`
        : `GitHub no disponible: ${status.message}`;
      hint.style.color = status.available ? "" : "var(--warn)";
    }).catch(() => {
      const hint = $("github-hint");
      if (hint) hint.textContent = "No se pudo comprobar la cuenta de GitHub.";
    });
  }
  if (canOpen) {
    $("btn-open-path")?.addEventListener("click", async () => {
      const targetPath = $("open-path").value.trim();
      if (!targetPath) return;
      try {
        const data = await api("/api/project/select", { method: "POST", body: { path: targetPath } });
        applyProjects(data.projects);
        state.filePath = "";
        localStorage.setItem("aihub.project", state.project);
        await loadFiles();
        toast(`Carpeta: ${data.name}`, "ok");
        closeModal();
      } catch (exc) { toast(exc.message, "error"); }
    });
    $("btn-browse-folder")?.addEventListener("click", async () => {
      const start = $("open-path")?.value.trim() || "";
      await openFolderBrowser(start);
    });
  }
}

async function openFolderBrowser(startPath = "") {
  let currentData = null;
  const loadDir = async (dirPath = "") => {
    const q = dirPath ? `?path=${encodeURIComponent(dirPath)}` : "";
    currentData = await api(`/api/project/dirs${q}`);
    renderBrowser();
  };
  const renderBrowser = () => {
    const d = currentData;
    const rootsHtml = (d.roots || []).map((r) =>
      `<button type="button" class="btn ghost mini" data-jump-dir="${esc(r.path)}">${esc(r.label)}</button>`
    ).join("");
    const rowsHtml = (d.dirs || []).map((item) => `
      <button type="button" class="folder-row" data-open-dir="${esc(item.path)}">
        <span>📁 ${esc(item.name)}</span>
        <span class="usage-dim">Abrir ›</span>
      </button>`).join("");
    openModal(`
      <div class="modal-head">
        <h2>Explorar carpetas del servidor</h2>
        <button class="icon-btn" data-close>Cerrar ✕</button>
      </div>
      <section>
        <div class="folder-roots">${rootsHtml}</div>
        <div class="folder-current-bar">
          ${d.parent ? `<button type="button" class="btn ghost mini" id="btn-folder-up">⬆ Subir</button>` : ""}
          <code class="folder-current-path" title="${esc(d.current)}">${esc(d.current)}</code>
        </div>
        <div class="folder-list">
          ${rowsHtml || '<p class="hint" style="padding:10px">No hay subcarpetas dentro de esta ruta.</p>'}
        </div>
        <div class="modal-actions">
          <button type="button" class="btn ghost" id="btn-folder-back">Volver</button>
          <button type="button" class="btn primary" id="btn-folder-choose">Usar esta carpeta</button>
        </div>
      </section>`);
    const root = $("modal-root");
    root.querySelector("[data-close]")?.addEventListener("click", closeModal);
    root.querySelector("#btn-folder-back")?.addEventListener("click", () => openProjects());
    root.querySelector("#btn-folder-up")?.addEventListener("click", () => {
      if (d.parent) loadDir(d.parent).catch((exc) => toast(exc.message, "error"));
    });
    root.querySelectorAll("[data-jump-dir]").forEach((btn) => {
      btn.addEventListener("click", () => loadDir(btn.dataset.jumpDir).catch((exc) => toast(exc.message, "error")));
    });
    root.querySelectorAll("[data-open-dir]").forEach((btn) => {
      btn.addEventListener("click", () => loadDir(btn.dataset.openDir).catch((exc) => toast(exc.message, "error")));
    });
    root.querySelector("#btn-folder-choose")?.addEventListener("click", async () => {
      try {
        const data = await api("/api/project/select", { method: "POST", body: { path: d.current } });
        applyProjects(data.projects);
        state.filePath = "";
        localStorage.setItem("aihub.project", state.project);
        await loadFiles();
        toast(`Carpeta abierta: ${data.name}`, "ok");
        closeModal();
      } catch (exc) {
        toast(exc.message, "error");
      }
    });
  };
  try {
    await loadDir(startPath);
  } catch {
    try {
      await loadDir("");
    } catch (exc) {
      toast(exc.message, "error");
    }
  }
}

function showProjectCreated(data) {
  const repo = data.repo || null;
  const repoHtml = repo
    ? `<p class="hint">Repositorio: <a href="${esc(repo.url)}" target="_blank" rel="noopener">${esc(repo.full_name)}</a>${repo.pushed ? "" : " · contenido pendiente de subir"}</p>`
    : "";
  const warningHtml = repo && repo.warning
    ? `<p class="hint" style="color:var(--warn)">${esc(repo.warning)}</p>`
    : "";
  const errorHtml = data.repo_error
    ? `<p class="hint" style="color:var(--warn)">${esc(data.repo_error)}</p>`
    : "";
  openModal(`
    <div class="modal-head"><h2>Proyecto creado</h2><button class="icon-btn" data-close>Cerrar ✕</button></div>
    <section>
      <p class="hint">Carpeta: <code>${esc(data.workdir)}</code></p>
      ${repoHtml}
      ${warningHtml}
      ${errorHtml}
      <div class="modal-actions">
        ${repo ? '<button class="btn ghost" id="btn-copy-repo">Copiar enlace del repositorio</button>' : ""}
        <button class="btn primary" data-close>Listo</button>
      </div>
    </section>`);
  $("modal-root").querySelectorAll("[data-close]").forEach((button) => {
    button.addEventListener("click", closeModal);
  });
  $("btn-copy-repo")?.addEventListener("click", () => copyText(repo.url));
}

async function chooseProject(id) {
  try {
    const data = await api("/api/project/select", { method: "POST", body: { name: id } });
    applyProjects(data.projects);
    state.localProject = null;
    localStorage.removeItem("aihub.localProject");
    state.filePath = "";
    localStorage.setItem("aihub.project", state.project);
    renderProjectChip();
    applyEngineUi();
    await loadFiles();
    toast(data.workdir ? `Proyecto: ${data.name}` : "Sin proyecto.", "ok");
  } catch (exc) {
    toast(exc.message, "error");
  }
}

function openFileViewer(path, text) {
  openModal(`
    <div class="modal-head">
      <h2>${esc(path)}</h2>
      <div class="user-actions">
        <button class="btn ghost small" id="btn-copy-file">Copiar</button>
        <button class="icon-btn" data-close>Cerrar ✕</button>
      </div>
    </div>
    <section class="file-viewer"><pre>${esc(text)}</pre></section>`);
  $("btn-copy-file")?.addEventListener("click", () => copyText(text));
}

async function loadFiles() {
  if (state.localProject) {
    await loadLocalFiles();
    return;
  }
  const list = $("file-list");
  if (!state.project) {
    list.innerHTML = `<small class="usage-dim">Elige un proyecto para ver sus archivos.</small>`;
    $("files-project").textContent = "Sin proyecto";
    $("btn-file-up").hidden = true;
    return;
  }
  try {
    const data = await api(`/api/files?project=${encodeURIComponent(state.project)}&path=${encodeURIComponent(state.filePath)}`);
    const entries = data.entries || [];
    $("files-project").textContent = state.filePath ? `Carpeta: ${state.filePath}` : "Raíz del proyecto";
    $("btn-file-up").hidden = !state.filePath;
    if (!entries.length) {
      list.innerHTML = `<small class="usage-dim">Carpeta vacía.</small>`;
      return;
    }
    list.innerHTML = entries.map((item) => `
      <div class="file-row" data-path="${esc(item.path)}" data-dir="${item.dir ? "1" : "0"}">
        <span>${item.dir ? "📁" : "📄"}</span>
        <span class="file-name">${esc(item.name)}</span>
        <small>${item.dir ? "carpeta" : fmtSize(item.size)}</small>
      </div>`).join("");
  } catch (exc) {
    list.innerHTML = `<small class="usage-dim">${esc(exc.message)}</small>`;
  }
}

$("file-list")?.addEventListener?.("click", async (event) => {
  const row = event.target.closest(".file-row");
  const local = state.localProject;
  if (!row || (!local && !state.project)) return;
  if (row.dataset.dir === "1") {
    state.filePath = row.dataset.path;
    await loadFiles();
    return;
  }
  try {
    if (local) {
      const text = await localReadRaw(local.handle, row.dataset.path);
      openFileViewer(row.dataset.path, text);
      return;
    }
    const data = await api(`/api/file?project=${encodeURIComponent(state.project)}&path=${encodeURIComponent(row.dataset.path)}`);
    openFileViewer(data.path, data.text);
  } catch (exc) {
    toast(exc.message, "error");
  }
});

/* ------------------------------------------------------------------ ajustes y usuarios */

function formatCodeStatus(item) {
  if (item.revoked) return `<span class="code-status revoked">Revocado</span>`;
  if (item.expired) return `<span class="code-status revoked">Caducado</span>`;
  if (item.exhausted) return `<span class="code-status used">Usado (${item.uses}/${item.max_uses})</span>`;
  return `<span class="code-status active">Activo</span>`;
}

function formatCodePack(item) {
  if (!item.has_pack) return `<span class="usage-dim">—</span>`;
  const parts = [];
  if (item.pack_providers > 0) parts.push(`${item.pack_providers} prov.`);
  if (item.pack_has_keys) parts.push("claves");
  return `<span class="tag">${esc(parts.join(" + ") || "paquete")}</span>`;
}

function openCodeRevealModal(code, record) {
  const url = window.location.origin;
  const inviteText = `Hola ${record.label}, te invito a usar AI Hub:\n\n1. Abre: ${url}\n2. Introduce tu código personal: ${code}\n\nTus claves, proveedores e historial se guardarán solo en tu propio equipo.`;
  openModal(`
    <div class="modal-head">
      <h2>🔑 Código creado para ${esc(record.label)}</h2>
      <button class="icon-btn" data-close>Cerrar ✕</button>
    </div>
    <div class="code-reveal">
      <div class="usage-dim">Copia y envía este código ahora. Por seguridad no se volverá a mostrar completo.</div>
      <div class="code-reveal-value">${esc(code)}</div>
      <div class="modal-row" style="margin:0">
        <button id="btn-copy-raw-code" class="btn primary small">📋 Copiar código</button>
        <button id="btn-copy-invite-msg" class="btn ghost small">💬 Copiar mensaje de invitación</button>
        <button id="btn-back-to-codes" class="btn ghost small">Volver a Accesos</button>
      </div>
    </div>
    <p class="hint" style="margin-top:12px">Cuando ${esc(record.label)} introduzca este código, entrará directamente sin usuario ni contraseña. Puedes revocarlo en cualquier momento desde <strong>🔑 Accesos</strong> y su sesión se cerrará al instante.</p>
  `);
  $("btn-copy-raw-code")?.addEventListener("click", () => copyText(code));
  $("btn-copy-invite-msg")?.addEventListener("click", () => copyText(inviteText));
  $("btn-back-to-codes")?.addEventListener("click", () => openSettings("admin"));
}

async function openSettings(tab = "main") {
  let users = [];
  let codes = [];
  let githubSyncStatus = null;
  try {
    if (state.user.role === "admin") {
      const [usersRes, codesRes, syncRes] = await Promise.all([
        api("/api/admin/users"),
        api("/api/admin/codes"),
        api("/api/admin/github-sync").catch(() => null),
      ]);
      users = usersRes.users || [];
      codes = codesRes.codes || [];
      githubSyncStatus = syncRes;
    }
  } catch (exc) {
    toast(exc.message, "error");
    return;
  }
  const vault = state.vault || defaultVault();
  const customProviders = vault.custom_providers || [];
  const presets = state.presets || (state.settings && state.settings.presets) || [];
  const cachedCount = state.models.length;
  const histCount = (vault.history && vault.history.items ? vault.history.items.length : 0);
  const favCount = (vault.favorite_models || []).length;
  const isCodeSession = String(state.user.id || "").startsWith("code-");

  const providerRows = customProviders.map((item) => {
    const isOr = String(item.base || "").toLowerCase().includes("openrouter.ai");
    return `
    <tr>
      <td><span style="color:${esc(item.color)}">${esc(item.glyph)}</span> ${esc(item.name)}${item.client_direct ? ' <span class="tag">directo</span>' : ""} <span class="tag" title="${esc(engineHelpText(item.engine || "chat"))}">${esc(ENGINE_LABELS[item.engine] || "Chat")}</span></td>
      <td>${esc(item.base)}</td>
      <td>${item.key ? "guardada en tu disco" : "sin clave"}</td>
      <td class="user-actions">
        ${isOr ? `<button class="btn ghost mini" data-check-openrouter="${esc(item.id)}">Comprobar</button>` : ""}
        <button class="btn ghost mini" data-edit-provider="${esc(item.id)}">Editar</button>
        <button class="btn danger mini" data-delete-provider="${esc(item.id)}">Quitar</button>
      </td>
    </tr>`;
  }).join("");

  const codeRows = codes.map((item) => {
    const usesText = item.max_uses > 0 ? `${item.uses}/${item.max_uses}` : `${item.uses}/∞`;
    const expText = item.expires_at ? new Date(item.expires_at * 1000).toLocaleDateString("es-ES") : "—";
    return `
    <tr>
      <td><strong>${esc(item.label)}</strong>${item.role === "admin" ? ' <span class="tag">admin</span>' : ""}</td>
      <td><code>${esc(item.hint)}</code></td>
      <td>${esc(usesText)}</td>
      <td>${formatCodePack(item)}</td>
      <td>${formatCodeStatus(item)}${item.expires_at ? `<div class="usage-dim" style="font-size:11px">hasta ${esc(expText)}</div>` : ""}</td>
      <td class="user-actions">
        ${item.revoked ? "" : `<button class="btn ghost mini" data-revoke-code="${esc(item.id)}">Revocar</button>`}
        <button class="btn danger mini" data-delete-code="${esc(item.id)}">Borrar</button>
      </td>
    </tr>`;
  }).join("");

  const packProviderInputs = customProviders.map((p) => `
    <div class="code-pack-row">
      <label><span style="color:${esc(p.color)}">${esc(p.glyph)}</span> ${esc(p.name)}</label>
      <input type="password" data-pack-provider-key="${esc(p.id)}" placeholder="Clave dedicada para esta persona (opcional)" autocomplete="off">
    </div>`).join("");

  const userRows = users.map((item) => `
    <tr>
      <td>${esc(item.name)}</td><td>${esc(item.id)}</td><td>${esc(item.role)}</td>
      <td>${item.desktop ? '<span class="tag">escritorio</span>' : '<span class="usage-dim">propia</span>'}
        ${item.data_dir ? `<div class="usage-dim data-path">${esc(item.data_dir)}</div>` : ""}</td>
      <td class="user-actions">
        <button class="btn ghost mini" data-user-data="${esc(item.id)}" data-dir="${esc(item.data_dir || "")}">Datos</button>
        <button class="btn ghost mini" data-reset-user="${esc(item.id)}">Contraseña</button>
        ${item.id === state.user.id ? "" : `<button class="btn danger mini" data-delete-user="${esc(item.id)}">Borrar</button>`}
      </td>
    </tr>`).join("");
  const diskBadge = state.vaultFileName
    ? state.vaultDiskSynced
      ? `<span class="vault-badge">● Sincronizado con ${esc(state.vaultFileName)}</span>`
      : `<span class="vault-badge warn">● Archivo vinculado (${esc(state.vaultFileName)}) · pulsa Guardar para reactivar permiso</span>`
    : state.vaultServerSynced
      ? `<span class="vault-badge">● Sincronizado entre PC y móvil</span>`
      : `<span class="vault-badge">● Guardado en tu disco duro local</span>`;

  openModal(`
    <div class="modal-head"><h2>Ajustes</h2><button class="icon-btn" data-close>Cerrar ✕</button></div>
    <section id="settings-vault">
      <h3>MIS DATOS Y SINCRONIZACIÓN</h3>
      <div class="vault-box">
        <div class="vault-head">
          <div>
            <strong>Tus proveedores, claves, modelos e historial se sincronizan entre tus dispositivos (PC y móvil) en tu propio servidor</strong>
            <div class="vault-meta">${customProviders.length} proveedor${customProviders.length === 1 ? "" : "es"} añadido${customProviders.length === 1 ? "" : "s"} · ${cachedCount} modelos en caché · ${histCount} conversacion${histCount === 1 ? "" : "es"} · ${favCount} favoritos</div>
          </div>
          ${diskBadge}
        </div>
        <div class="vault-actions">
          <button id="btn-vault-sync-now" class="btn primary small">🔄 Sincronizar dispositivos ahora</button>
          ${supportsDiskFileSync() ? `
            <button id="btn-vault-link" class="btn ghost small">📁 ${state.vaultFileName ? "Cambiar archivo en disco" : "Vincular archivo en mi disco"}</button>
            <button id="btn-vault-open" class="btn ghost small">📂 Abrir archivo del disco</button>
          ` : ""}
          <button id="btn-vault-export" class="btn ghost small">⬇ Exportar copia (.json)</button>
          <button id="btn-vault-import" class="btn ghost small">⬆ Importar copia (.json)</button>
          ${state.vaultLegacyOnServer ? `<button id="btn-vault-wipe-server" class="btn danger small">🗑 Borrar copia antigua del servidor</button>` : ""}
        </div>
        <p class="hint" style="margin:0">Al iniciar sesión con el mismo usuario desde el móvil u otro navegador, tus proveedores y modelos se sincronizan automáticamente. También puedes exportar o vincular una copia local (.json).</p>
      </div>
    </section>
    <section id="settings-main">
      <h3>PROVEEDORES</h3>
      <p class="hint">Todos los proveedores se añaden aquí (OpenRouter, Ollama, OpenCode, OpenAI, Gemini, Groq, DeepSeek, Mistral, Together, LM Studio o cualquier API compatible con OpenAI) y se guardan solo en tu disco duro.</p>
      <div class="table-wrap">
        <table class="user-table"><thead><tr><th>Nombre</th><th>URL</th><th>Clave</th><th></th></tr></thead>
        <tbody>${providerRows || '<tr><td colspan="4">Sin proveedores añadidos. Elige uno abajo para empezar.</td></tr>'}</tbody></table>
      </div>
      <div class="modal-row">
        <select id="preset" class="select">
          ${presets.map((item) => `<option value="${esc(item.id)}">${esc(item.name)}${item.free_tier ? " · gratis" : ""}</option>`).join("")}
        </select>
        <input id="custom-name" name="aihub_provider_name" type="text" placeholder="Nombre" autocomplete="off" data-lpignore="true" data-1p-ignore="true">
        <input id="custom-base" name="aihub_provider_endpoint" type="text" placeholder="URL base (p. ej. https://openrouter.ai/api/v1)" autocomplete="off" data-lpignore="true" data-1p-ignore="true">
        <input id="custom-key" name="aihub_provider_token" type="password" placeholder="Clave API (vacío si es local)" autocomplete="new-password" readonly data-lpignore="true" data-1p-ignore="true">
      </div>
      <p id="preset-help" class="hint"></p>
      <div class="modal-row">
        <input id="custom-tpm" type="number" min="0" step="500" placeholder="Tokens por minuto (TPM) de tu plan · vacío = automático" autocomplete="off">
        <label class="check"><input type="checkbox" id="custom-direct" ${!state.vault || !state.vault.custom_providers || state.vault.custom_providers.some((p) => p.id === "ollama") ? "checked" : ""}> Llamada directa (navegador → Ollama-PC)</label>
      </div>
      <div class="modal-row">
        <label class="select"><span>Motor</span>
          <select id="custom-engine">
            <option value="chat" selected>Chat puro</option>
            <option value="files">Chat + Archivos</option>
            <option value="agent">Agente (shell + tools)</option>
            <option value="multimodal">Multimodal (imágenes/vídeo)</option>
          </select>
        </label>
        <small id="engine-help" class="usage-dim">${esc(engineHelpText("chat"))}</small>
      </div>
      <div class="provider-checks-row">
        <label class="check"><input type="checkbox" id="only-free" checked> Solo los modelos que sean gratuitos</label>
        <label class="check"><input type="checkbox" id="all-free"> Todos los modelos son gratuitos</label>
        <label class="check"><input type="checkbox" id="cat-code"> Programación</label>
        <label class="check"><input type="checkbox" id="cat-media"> Imagen y vídeo</label>
        <button id="btn-add-provider" class="btn primary">Añadir y leer modelos</button>
      </div>
    </section>
    <section>
      <h3>MI CUENTA</h3>
      <div class="account-data">
        <div>
          <strong>Sesión de acceso</strong>
          <div class="usage-dim">${esc(state.user.name)} (${isCodeSession ? "código personal" : esc(state.user.id)})</div>
        </div>
        <div class="user-actions">
          <button id="btn-clear-usage" class="btn ghost small">Reiniciar consumo local</button>
        </div>
      </div>
      ${isCodeSession ? `<p class="hint" style="margin-top:8px">Entraste con un código personal sin contraseña. Si necesitas cambiar o renovar tu acceso, pídeselo al administrador.</p>` : `
      <div class="modal-row">
        <input id="pw-current" type="password" placeholder="Código maestro / contraseña actual" autocomplete="off">
        <input id="pw-new" type="password" placeholder="Nuevo código maestro (mínimo 6)" autocomplete="off">
        <button id="btn-change-password" class="btn primary" style="flex:0 0 auto">Cambiar</button>
      </div>`}
    </section>
    ${state.user.role === "admin" ? `
    <section id="settings-admin">
      <h3>🔑 CÓDIGOS DE ACCESO (INVITACIONES PERSONALES)</h3>
      <p class="hint">Crea un código personal para cada persona que quieras autorizar. Entrarán directamente sin usuario ni contraseña y podrás revocar su acceso al instante en cualquier momento.</p>
      <div class="table-wrap">
        <table class="user-table"><thead><tr><th>Persona</th><th>Código</th><th>Usos</th><th>Paquete</th><th>Estado</th><th></th></tr></thead>
        <tbody>${codeRows || '<tr><td colspan="6">Todavía no has creado ningún código de invitación.</td></tr>'}</tbody></table>
      </div>
      <div class="modal-row">
        <input id="new-code-label" type="text" placeholder="Nombre de la persona (ej. Ana)">
        <select id="new-code-uses" class="select" style="flex:0 0 auto">
          <option value="1" selected>1 dispositivo (un solo uso)</option>
          <option value="2">Hasta 2 dispositivos</option>
          <option value="3">Hasta 3 dispositivos</option>
          <option value="5">Hasta 5 dispositivos</option>
          <option value="0">Sin límite de dispositivos</option>
        </select>
        <select id="new-code-days" class="select" style="flex:0 0 auto">
          <option value="">Sin caducidad</option>
          <option value="7">Caduca en 7 días</option>
          <option value="30">Caduca en 30 días</option>
          <option value="90">Caduca en 90 días</option>
          <option value="365">Caduca en 1 año</option>
        </select>
        <label class="check" style="flex:0 0 auto"><input type="checkbox" id="new-code-admin"> Admin</label>
      </div>
      <div class="code-pack-box">
        <label class="check">
          <input type="checkbox" id="new-code-include-providers" ${customProviders.length ? "checked" : ""}>
          <span><strong>Incluir mi lista de proveedores (${customProviders.length})</strong> para que vea los mismos proveedores y modelos al entrar (tus claves personales NO se copian)</span>
        </label>
        ${packProviderInputs || '<p class="hint" style="margin:0">Añade primero tus proveedores arriba si quieres incluirlos en el paquete inicial.</p>'}
        <p class="hint" style="margin:0">Las claves dedicadas que escribas aquí se transferirán una sola vez al disco duro de esa persona cuando canjee su código y después se borrarán del servidor.</p>
      </div>
      <div class="modal-row" style="margin-top:10px">
        <button id="btn-create-code" class="btn primary">🔑 Generar código de acceso</button>
      </div>

      <div class="vault-box" style="margin-top:18px">
        <div class="vault-head">
          <div>
            <strong>🔄 Sincronización automática GitHub → carpeta del servidor</strong>
            <div class="vault-meta">
              Destino: <code>${esc(githubSyncStatus?.target_dir || "C:\\Proyectos\\AI_Hub_Aistudio")}</code>
              · Utilidad: <code>${esc(githubSyncStatus?.utility || "robocopy")}</code>
              · Rama: <code>${esc(githubSyncStatus?.branch || "main")}</code>
            </div>
          </div>
          <span class="vault-badge ${githubSyncStatus?.last_run && !githubSyncStatus.last_run.ok ? "warn" : ""}">
            ${githubSyncStatus?.running
              ? "● Sincronizando…"
              : githubSyncStatus?.last_run
                ? githubSyncStatus.last_run.ok
                  ? `● ${esc(githubSyncStatus.last_run.commit || "OK")} · ${esc(githubSyncStatus.last_run.summary)}`
                  : `● ${esc(githubSyncStatus.last_run.summary)}`
                : githubSyncStatus?.auto_sync_enabled
                  ? `● Automática cada ${esc(String(githubSyncStatus.interval_seconds || 60))}s`
                  : "● Lista"}
          </span>
        </div>
        ${githubSyncStatus?.last_run?.error ? `<p class="hint" style="margin:0;color:var(--warn)">${esc(githubSyncStatus.last_run.error)}</p>` : ""}
        <div class="vault-actions" style="align-items:center">
          <button id="btn-github-sync-now" class="btn primary small" ${githubSyncStatus?.running ? "disabled" : ""}>🔄 Sincronizar GitHub → carpeta ahora</button>
          <label class="check" style="margin:0">
            <input type="checkbox" id="chk-github-auto-sync" ${githubSyncStatus?.auto_sync_enabled ? "checked" : ""} ${githubSyncStatus && !githubSyncStatus.supported_on_host ? "disabled" : ""}>
            <span>Comprobar cada ${esc(String(githubSyncStatus?.interval_seconds || 60))} s automáticamente</span>
          </label>
        </div>
        <p class="hint" style="margin:0">Descarga los últimos cambios de GitHub y copia los archivos automáticamente con <code>robocopy</code> (en Windows) o <code>rsync</code> (en Linux/macOS) excluyendo <code>.env</code>, <code>.git</code>, <code>node_modules</code> y datos locales.</p>
      </div>

      <details style="margin-top:18px">
        <summary class="hint" style="cursor:pointer;font-weight:600">Cuentas clásicas con usuario y contraseña (${users.length})</summary>
        <div class="table-wrap" style="margin-top:8px">
          <table class="user-table"><thead><tr><th>Nombre</th><th>Usuario</th><th>Rol</th><th>Datos</th><th></th></tr></thead>
          <tbody>${userRows || '<tr><td colspan="5">Sin usuarios.</td></tr>'}</tbody></table>
        </div>
        <div class="modal-row">
          <input id="new-user-name" type="text" placeholder="Nombre">
          <input id="new-user-id" type="text" placeholder="Usuario (para entrar)">
          <input id="new-user-password" type="password" placeholder="Contraseña" autocomplete="off">
          <label class="check" style="flex:0 0 auto"><input type="checkbox" id="new-user-admin"> Admin</label>
          <button id="btn-add-user" class="btn ghost" style="flex:0 0 auto">Crear</button>
        </div>
      </details>
    </section>` : ""}
  `);
  if (tab === "admin") $("settings-admin")?.scrollIntoView();
  if (tab === "account") $("pw-current")?.focus();

  const root = $("modal-root");
  const keyInput = $("custom-key");
  if (keyInput) {
    keyInput.value = "";
    const unlockKey = () => keyInput.removeAttribute("readonly");
    keyInput.addEventListener("focus", unlockKey, { once: true });
    keyInput.addEventListener("pointerdown", unlockKey, { once: true });
  }
  const syncPreset = () => {
    const presetObj = presets.find((p) => p.id === $("preset").value);
    if (!presetObj) return;
    $("custom-name").value = presetObj.id === "custom" ? "" : presetObj.name;
    $("custom-base").value = presetObj.base || "";
    if ($("custom-key")) $("custom-key").value = "";
    $("preset-help").textContent = (presetObj.help || "") +
      (presetObj.free_tier
        ? " · Tiene modelos gratuitos por API (con límites de uso)."
        : " · Requiere saldo o créditos de prueba.");
    if ($("cat-media")) $("cat-media").checked = presetObj.id === "openrouter";
    // Motor y opciones según el proveedor; se pueden cambiar a mano después.
    if ($("custom-engine") && presetObj.engine) $("custom-engine").value = presetObj.engine;
    if ($("engine-help")) $("engine-help").textContent = engineHelpText($("custom-engine")?.value || "chat");
    if ($("only-free")) $("only-free").checked = Boolean(presetObj.free_tier);
    if ($("custom-direct")) {
      let local = false;
      try { local = isLocalDirectBase(presetObj.base || ""); } catch { local = false; }
      $("custom-direct").checked = local;
    }
  };
  $("preset").addEventListener("change", syncPreset);
  $("custom-engine")?.addEventListener("change", () => {
    if ($("engine-help")) $("engine-help").textContent = engineHelpText($("custom-engine").value);
  });
  syncPreset();

  root.querySelector("#btn-vault-sync-now")?.addEventListener("click", async () => {
    const mode = await syncVaultWithServer(false);
    syncStateFromVault();
    renderProviders();
    renderModels();
    renderDetail();
    if (mode === "pulled") {
      toast("Proveedores y modelos descargados desde tu cuenta.", "ok");
    } else if (mode === "pushed") {
      toast("Proveedores y modelos subidos para sincronizar con tus otros dispositivos.", "ok");
    } else if (mode === "same") {
      await pushVaultToServerNow();
      toast("Tus dispositivos ya están sincronizados.", "ok");
    } else {
      toast("No se pudo sincronizar ahora mismo.", "error");
    }
    await openSettings("main");
  });
  root.querySelector("#btn-vault-link")?.addEventListener("click", async () => {
    const ok = await linkHardDriveFile();
    if (ok) await openSettings("main");
  });
  root.querySelector("#btn-vault-open")?.addEventListener("click", async () => {
    const ok = await openHardDriveFile();
    if (ok) await openSettings("main");
  });
  root.querySelector("#btn-vault-export")?.addEventListener("click", exportVaultBackup);
  root.querySelector("#btn-vault-import")?.addEventListener("click", async () => {
    const ok = await triggerJsonImportInput();
    if (ok) await openSettings("main");
  });
  root.querySelector("#btn-vault-wipe-server")?.addEventListener("click", async () => {
    const ok = await confirmModal(
      "Borrar copia antigua del servidor",
      "Se eliminarán config.json, cache.json y conversations.json del servidor para tu cuenta. Tus datos locales en este equipo NO se borran.",
      "Borrar del servidor",
      true
    );
    if (!ok) return;
    try {
      await api("/api/vault/wipe-server", { method: "POST", body: {} });
      state.vaultLegacyOnServer = false;
      toast("Copia antigua eliminada del servidor.", "ok");
      await openSettings("main");
    } catch (exc) { toast(exc.message, "error"); }
  });

  root.querySelector("#btn-clear-usage").addEventListener("click", async () => {
    const ok = await confirmModal(
      "Reiniciar consumo",
      "¿Poner a cero los contadores de consumo guardados en tu disco duro?",
      "Reiniciar",
      true
    );
    if (!ok) return;
    state.vault.usage = {};
    await saveUserVault();
    toast("Consumo reiniciado.", "ok");
    loadUsage();
  });
  root.querySelector("#btn-add-provider").addEventListener("click", async () => {
    const presetId = $("preset").value;
    const presetObj = presets.find((p) => p.id === presetId) || { name: "Proveedor", base: "", glyph: "◆", color: "#9aa4b2" };
    const name = $("custom-name").value.trim() || presetObj.name;
    const base = ($("custom-base").value.trim() || presetObj.base || "").replace(/\/+$/, "");
    const key = $("custom-key").value.trim();
    const categories = [$("cat-code").checked ? "code" : "", $("cat-media").checked ? "media" : ""].filter(Boolean);
    if (!categories.length) categories.push("code");
    if (!/^https?:\/\//.test(base)) {
      toast("La URL debe empezar por http:// o https://", "error");
      return;
    }
    if (base.startsWith("http://") && !/localhost|127\.0\.0\.1/.test(base)) {
      toast("⚠ La URL no usa HTTPS. Las claves pueden ser interceptadas.", "error");
    }
    const record = {
      id: uniqueCustomProviderId(presetId),
      name,
      base,
      key,
      glyph: presetObj.glyph || "◆",
      color: presetObj.color || "#9aa4b2",
      categories,
      only_free: Boolean($("only-free")?.checked),
      all_free: Boolean($("all-free")?.checked),
      tpm: Number($("custom-tpm")?.value) > 0 ? Math.floor(Number($("custom-tpm").value)) : null,
      engine: $("custom-engine") ? $("custom-engine").value : "chat",
      client_direct: Boolean($("custom-direct")?.checked),
    };
    state.vault.custom_providers.push(record);
    await saveUserVault();
    syncStateFromVault();
    await refreshCatalog(true, [record.id]);
    await openSettings("main");
  });
  root.querySelector("#btn-change-password")?.addEventListener("click", async () => {
    try {
      await api("/api/account/password", {
        method: "POST",
        body: { current: $("pw-current").value, new: $("pw-new").value },
      });
      toast("Código maestro actualizado.", "ok");
      closeModal();
    } catch (exc) { toast(exc.message, "error"); }
  });
  root.querySelector("#btn-create-code")?.addEventListener("click", async () => {
    const label = $("new-code-label").value.trim();
    if (label.length < 2) {
      toast("Escribe el nombre de la persona (mínimo 2 caracteres).", "error");
      $("new-code-label").focus();
      return;
    }
    const maxUses = Number($("new-code-uses").value);
    const expiresDaysRaw = $("new-code-days").value;
    const role = $("new-code-admin").checked ? "admin" : "user";
    const includeProviders = $("new-code-include-providers")?.checked;

    const perProviderKeys = new Map();
    root.querySelectorAll("[data-pack-provider-key]").forEach((input) => {
      const val = input.value.trim();
      if (val) perProviderKeys.set(input.dataset.packProviderKey, val);
    });

    const packProviders = [];
    if (includeProviders || perProviderKeys.size > 0) {
      for (const p of customProviders) {
        const dedicatedKey = perProviderKeys.get(p.id) || "";
        if (!includeProviders && !dedicatedKey) continue;
        packProviders.push({
          id: p.id,
          name: p.name,
          base: p.base,
          key: dedicatedKey,
          glyph: p.glyph || "◆",
          color: p.color || "#9aa4b2",
          categories: p.categories || ["code"],
        });
      }
    }

    const bootstrapPack = packProviders.length
      ? { custom_providers: packProviders }
      : null;

    try {
      const res = await api("/api/admin/codes", {
        method: "POST",
        body: {
          label,
          role,
          max_uses: maxUses,
          expires_days: expiresDaysRaw ? Number(expiresDaysRaw) : null,
          bootstrap_pack: bootstrapPack,
        },
      });
      openCodeRevealModal(res.code, res.record);
    } catch (exc) {
      toast(exc.message, "error");
    }
  });
  root.querySelector("#btn-add-user")?.addEventListener("click", async () => {
    try {
      const displayName = $("new-user-name").value.trim();
      const username = $("new-user-id").value.trim();
      await api("/api/admin/users", {
        method: "POST",
        body: {
          name: displayName || username,
          username,
          password: $("new-user-password").value,
          role: $("new-user-admin").checked ? "admin" : "user",
        },
      });
      toast("Usuario creado.", "ok");
      await openSettings("admin");
    } catch (exc) { toast(exc.message, "error"); }
  });
  root.querySelector("#btn-github-sync-now")?.addEventListener("click", async () => {
    const btn = $("btn-github-sync-now");
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Sincronizando…";
    }
    try {
      const res = await api("/api/admin/github-sync", { method: "POST" });
      toast(res.run?.summary || "Sincronización completada.", "ok");
    } catch (exc) {
      toast(exc.message, "error");
    }
    await openSettings("admin");
  });
  root.querySelector("#chk-github-auto-sync")?.addEventListener("change", async (e) => {
    try {
      const enabled = Boolean(e.target.checked);
      await api("/api/admin/github-sync/config", {
        method: "POST",
        body: { enabled },
      });
      toast(enabled ? "Sincronización automática activada." : "Sincronización automática pausada.", "ok");
      await openSettings("admin");
    } catch (exc) {
      toast(exc.message, "error");
      await openSettings("admin");
    }
  });
  root.onclick = async (event) => {
    const revokeCode = event.target.closest("[data-revoke-code]");
    if (revokeCode) {
      const cid = revokeCode.dataset.revokeCode;
      const ok = await confirmModal(
        "Revocar código de acceso",
        "La persona que use este código perderá el acceso al instante en su próxima petición y el código no podrá volver a usarse.",
        "Revocar ahora",
        true
      );
      if (!ok) return;
      try {
        await api("/api/admin/codes/revoke", { method: "POST", body: { id: cid } });
        toast("Código revocado. Acceso cortado al instante.", "ok");
        await openSettings("admin");
      } catch (exc) { toast(exc.message, "error"); }
      return;
    }
    const deleteCode = event.target.closest("[data-delete-code]");
    if (deleteCode) {
      const cid = deleteCode.dataset.deleteCode;
      const ok = await confirmModal(
        "Borrar código de acceso",
        "¿Eliminar este código de la lista? Si todavía estaba activo, la persona perderá el acceso de inmediato.",
        "Borrar",
        true
      );
      if (!ok) return;
      try {
        await api("/api/admin/codes/delete", { method: "POST", body: { id: cid } });
        toast("Código borrado.", "ok");
        await openSettings("admin");
      } catch (exc) { toast(exc.message, "error"); }
      return;
    }
    const dataUser = event.target.closest("[data-user-data]");
    if (dataUser) {
      const current = dataUser.dataset.dir || "";
      const value = await promptModal(
        "Carpeta de proyectos del servidor",
        "· Vacío: carpeta propia\n· __desktop__: carpeta principal del servidor\n· O una ruta absoluta existente",
        current,
        "text",
        "Vacío, __desktop__ o ruta absoluta"
      );
      if (value === null) return;
      try {
        await api("/api/admin/users/data", {
          method: "POST",
          body: { id: dataUser.dataset.userData, data_dir: value.trim() },
        });
        toast("Carpeta actualizada.", "ok");
        if (dataUser.dataset.userData === state.user.id) location.reload();
        else await openSettings("admin");
      } catch (exc) { toast(exc.message, "error"); }
      return;
    }
    const checkOr = event.target.closest("[data-check-openrouter]");
    if (checkOr) {
      const pid = checkOr.dataset.checkOpenrouter;
      const provider = (state.vault.custom_providers || []).find((item) => item.id === pid);
      const key = String(provider?.key || "").trim();
      if (!key) {
        toast("Edita este proveedor OpenRouter y añade su clave para comprobarla.", "error");
        return;
      }
      try {
        const result = await api("/api/check", { method: "POST", body: { openrouter_api_key: key } });
        if (!result.ok) throw new Error(result.message || "Clave de OpenRouter no válida.");
        const bits = ["Clave válida"];
        if (result.free_remaining != null) bits.push(`${result.free_remaining} gratis hoy`);
        if (result.credits != null) bits.push(`créditos $${result.credits}`);
        else if (result.remaining != null) bits.push(`saldo $${result.remaining}`);
        toast(bits.join(" · "), "ok");
      } catch (exc) { toast(exc.message, "error"); }
      return;
    }
    const editProvider = event.target.closest("[data-edit-provider]");
    if (editProvider) {
      closeModal();
      await openEditProvider(editProvider.dataset.editProvider);
      return;
    }
    const deleteProvider = event.target.closest("[data-delete-provider]");
    if (deleteProvider) {
      const pid = deleteProvider.dataset.deleteProvider;
      state.vault.custom_providers = (state.vault.custom_providers || []).filter((item) => item.id !== pid);
      delete state.vault.models_by_provider[pid];
      await saveUserVault();
      syncStateFromVault();
      renderProviders();
      renderModels();
      toast("Proveedor eliminado de tu disco duro.", "ok");
      await openSettings("main");
      return;
    }
    const resetUser = event.target.closest("[data-reset-user]");
    if (resetUser) {
      const password = await promptModal(
        "Cambiar contraseña",
        "Nueva contraseña para " + resetUser.dataset.resetUser + " (mínimo 6 caracteres):",
        "",
        "password",
        "Mínimo 6 caracteres"
      );
      if (!password) return;
      try {
        await api("/api/admin/users/password", { method: "POST", body: { id: resetUser.dataset.resetUser, password } });
        toast("Contraseña actualizada.", "ok");
      } catch (exc) { toast(exc.message, "error"); }
      return;
    }
    const deleteUser = event.target.closest("[data-delete-user]");
    if (deleteUser) {
      const ok = await confirmModal(
        "Borrar usuario",
        "¿Borrar este usuario de acceso? Los datos locales en el disco de cada usuario no se ven afectados.",
        "Borrar",
        true
      );
      if (!ok) return;
      try {
        await api("/api/admin/users/delete", { method: "POST", body: { id: deleteUser.dataset.deleteUser } });
        await openSettings("admin");
      } catch (exc) { toast(exc.message, "error"); }
    }
  };
}

async function openEditProvider(id) {
  const provider = ((state.vault && state.vault.custom_providers) || []).find((item) => item.id === id);
  if (!provider) { toast("Proveedor no encontrado.", "error"); return; }
  openModal(`
    <div class="modal-head"><h2>Editar proveedor</h2><button class="icon-btn" data-close>Cerrar ✕</button></div>
    <section>
      <div class="modal-row">
        <input id="edit-name" name="aihub_edit_provider_name" type="text" value="${esc(provider.name)}" placeholder="Nombre" autocomplete="off" data-lpignore="true" data-1p-ignore="true">
        <input id="edit-base" name="aihub_edit_provider_endpoint" type="text" value="${esc(provider.base)}" placeholder="URL base" autocomplete="off" data-lpignore="true" data-1p-ignore="true">
        <input id="edit-key" name="aihub_edit_provider_token" type="password" placeholder="${provider.key ? "Clave guardada · escribe una nueva para cambiarla" : "Pega aquí la clave"}" autocomplete="new-password" readonly data-lpignore="true" data-1p-ignore="true">
      </div>
      ${provider.key ? `<div class="modal-row"><label class="check"><input type="checkbox" id="edit-clear-key"> Borrar la clave guardada</label></div>` : ""}
      <div class="modal-row">
        <input id="edit-tpm" type="number" min="0" step="500" value="${provider.tpm ? provider.tpm : ""}" placeholder="Tokens por minuto (TPM) de tu plan · vacío = automático" autocomplete="off">
        <label class="check"><input type="checkbox" id="edit-direct" ${provider.client_direct ? "checked" : ""}> Llamada directa (navegador → Ollama-PC)</label>
      </div>
      <div class="modal-row">
        <label class="select"><span>Motor</span>
          <select id="edit-engine">
            <option value="chat" ${provider.engine === "chat" || !provider.engine ? "selected" : ""}>Chat puro</option>
            <option value="files" ${provider.engine === "files" ? "selected" : ""}>Chat + Archivos</option>
            <option value="agent" ${provider.engine === "agent" ? "selected" : ""}>Agente (shell + tools)</option>
            <option value="multimodal" ${provider.engine === "multimodal" ? "selected" : ""}>Multimodal (imágenes/vídeo)</option>
          </select>
        </label>
        <small id="edit-engine-help" class="usage-dim">${esc(engineHelpText(provider.engine || "chat"))}</small>
        ${String(provider.base || "").includes("opencode.ai/zen")
          ? '<p class="hint">Los modelos «free» de OpenCode solo funcionan dentro de la app de OpenCode; por API responden 429, así que no se muestran. Usa un modelo de pago o otro proveedor.</p>'
          : ""}
      </div>
      <div class="provider-checks-row">
        <label class="check"><input type="checkbox" id="edit-only-free" ${provider.only_free ? "checked" : ""}> Solo los modelos que sean gratuitos</label>
        <label class="check"><input type="checkbox" id="edit-all-free" ${provider.all_free ? "checked" : ""}> Todos los modelos son gratuitos</label>
        <label class="check"><input type="checkbox" id="edit-cat-code" ${(provider.categories || []).includes("code") ? "checked" : ""}> Programación</label>
        <label class="check"><input type="checkbox" id="edit-cat-media" ${(provider.categories || []).includes("media") ? "checked" : ""}> Imagen y vídeo</label>
        <button id="btn-save-provider" class="btn primary">Guardar y leer modelos</button>
      </div>
    </section>`);
  const editKey = document.querySelector("#edit-key");
  if (editKey) {
    editKey.value = "";
    const unlockEditKey = () => editKey.removeAttribute("readonly");
    editKey.addEventListener("focus", unlockEditKey, { once: true });
    editKey.addEventListener("pointerdown", unlockEditKey, { once: true });
  }
  document.querySelector("#edit-engine")?.addEventListener("change", (ev) => {
    const help = document.querySelector("#edit-engine-help");
    if (help) help.textContent = engineHelpText(ev.target.value);
  });
  document.querySelector("#modal-root [data-close]").addEventListener("click", closeModal);
  document.querySelector("#btn-save-provider").addEventListener("click", async () => {
    const name = document.querySelector("#edit-name").value.trim();
    const base = document.querySelector("#edit-base").value.trim().replace(/\/+$/, "");
    const key = document.querySelector("#edit-key")?.value.trim() || "";
    const clearKey = Boolean(document.querySelector("#edit-clear-key")?.checked);
    if (!/^https?:\/\//.test(base)) {
      toast("La URL debe empezar por http:// o https://", "error");
      return;
    }
    if (name) provider.name = name;
    provider.base = base;
    // Vacío = conservar la clave actual. Solo se borra si se marca la casilla explícita.
    if (clearKey) provider.key = "";
    else if (key) provider.key = key;
    provider.engine = document.querySelector("#edit-engine") ? document.querySelector("#edit-engine").value : "chat";
    provider.client_direct = Boolean(document.querySelector("#edit-direct")?.checked);
    const cats = [
      document.querySelector("#edit-cat-code").checked ? "code" : "",
      document.querySelector("#edit-cat-media").checked ? "media" : "",
    ].filter(Boolean);
    provider.categories = cats.length ? cats : ["code"];
    provider.only_free = Boolean(document.querySelector("#edit-only-free")?.checked);
    provider.all_free = Boolean(document.querySelector("#edit-all-free")?.checked);
    const editTpm = Number(document.querySelector("#edit-tpm")?.value);
    provider.tpm = Number.isFinite(editTpm) && editTpm > 0 ? Math.floor(editTpm) : null;
    await saveUserVault();
    syncStateFromVault();
    closeModal();
    await refreshCatalog(true, [provider.id]);
    await openSettings("main");
  });
}

/* ------------------------------------------------------------------ sesión */

async function logout() {
  if (state.vaultSyncTimer) {
    clearTimeout(state.vaultSyncTimer);
    state.vaultSyncTimer = null;
    try { await pushVaultToServerNow(); } catch {}
  }
  try { await api("/api/logout", { method: "POST", body: {} }); } catch {}
  localStorage.removeItem("aihub.model");
  localStorage.removeItem("aihub.conversation");
  localStorage.removeItem("aihub.project");
  location.reload();
}

/* ------------------------------------------------------------------ arranque */

document.addEventListener("DOMContentLoaded", () => {
  $("code-view")?.addEventListener("submit", (event) => {
    event.preventDefault();
    doAuth("/api/access/redeem", { code: $("access-code-input").value });
  });
  $("btn-toggle-classic")?.addEventListener("click", () => showLogin("classic"));
  $("btn-toggle-code")?.addEventListener("click", () => showLogin("code"));
  $("login-view").addEventListener("submit", (event) => {
    event.preventDefault();
    doAuth("/api/login", { name: $("login-name").value, password: $("login-password").value });
  });
  $("setup-view").addEventListener("submit", (event) => {
    event.preventDefault();
    doAuth("/api/setup", { name: $("setup-name").value, password: $("setup-password").value });
  });
  boot();
});
