import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Perfil del equipo que ejecuta la app. Se usa para avisar de qué modelos
 * locales (Ollama) pueden cargarse y cuáles no, en lugar de dejar que el
 * usuario lo descubra con un error de memoria a los dos minutos.
 */
export interface HardwareProfile {
  platform: string;
  cpu: string;
  cores: number;
  total_ram_gb: number;
  free_ram_gb: number;
  gpu: string | null;
  vram_gb: number;
  /** Memoria que se puede dedicar de verdad a un modelo local. */
  capacity_gb: number;
  /** Memoria que se reserva al sistema operativo y al resto de programas. */
  reserved_gb: number;
  /** Espacio libre en disco para almacenar modelos locales de Ollama. */
  disk_free_gb: number;
  disk_total_gb: number;
  disk_path: string;
  checked_at: number;
}

const GB = 1024 ** 3;
const round1 = (n: number) => Math.round(n * 10) / 10;

// GPU y VRAM no cambian mientras la app está en marcha: se detecta una vez.
let gpuCache: { gpu: string | null; vram_gb: number } | null = null;

function looksIntegrated(name: string): boolean {
  return /(intel|uhd|iris|hd graphics|radeon graphics|vega \d+ graphics|apple m\d|integrated|apu)/i.test(
    name
  );
}

function detectGpu(): { gpu: string | null; vram_gb: number } {
  if (gpuCache) return gpuCache;

  // NVIDIA: la fuente más fiable cuando está disponible.
  try {
    const out = execFileSync(
      "nvidia-smi",
      ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
      { timeout: 2_000, encoding: "utf8", windowsHide: true }
    );
    const first = String(out).trim().split(/\r?\n/)[0] || "";
    const [name, mem] = first.split(",").map((s) => s.trim());
    const mb = Number(mem);
    if (name && Number.isFinite(mb) && mb > 0) {
      gpuCache = { gpu: name, vram_gb: round1(mb / 1024) };
      return gpuCache;
    }
  } catch {
    // nvidia-smi no está instalado: se sigue con el resto de sondeos.
  }

  // Windows: WMI. AdapterRAM es un UInt32, así que por encima de 4 GB el valor
  // se desborda y no es de fiar; en ese caso se deja la VRAM a 0.
  if (process.platform === "win32") {
    try {
      const script =
        "Get-CimInstance Win32_VideoController | ForEach-Object { \"$($_.Name)|$($_.AdapterRAM)\" }";
      const out = execFileSync(
        "powershell",
        ["-NoProfile", "-NonInteractive", "-Command", script],
        { timeout: 3_500, encoding: "utf8", windowsHide: true }
      );
      let bestName: string | null = null;
      let bestVram = 0;
      for (const line of String(out).split(/\r?\n/)) {
        const [rawName, rawMem] = line.split("|");
        const name = String(rawName || "").trim();
        if (!name) continue;
        const bytes = Number(rawMem);
        let gb = Number.isFinite(bytes) && bytes > 0 && bytes < 4_000_000_000 ? bytes / GB : 0;
        if (looksIntegrated(name)) gb = 0; // comparte la RAM del sistema
        if (gb >= bestVram) {
          bestVram = gb;
          bestName = name;
        }
      }
      gpuCache = { gpu: bestName, vram_gb: round1(bestVram) };
      return gpuCache;
    } catch {
      // Sin WMI disponible (equipos muy bloqueados): se asume CPU.
    }
  }

  gpuCache = { gpu: null, vram_gb: 0 };
  return gpuCache;
}

function findExistingAncestor(target: string): string | null {
  let cur = path.resolve(target);
  while (true) {
    try {
      if (fs.existsSync(cur)) return cur;
    } catch {
      // ignore permission errors
    }
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

export function detectDiskSpace(): { disk_free_gb: number; disk_total_gb: number; disk_path: string } {
  const candidates: string[] = [];
  if (process.env.OLLAMA_MODELS) candidates.push(process.env.OLLAMA_MODELS);
  if (process.platform !== "win32") {
    candidates.push("/usr/share/ollama/.ollama/models");
  }
  candidates.push(path.join(os.homedir(), ".ollama", "models"), process.cwd(), path.parse(process.cwd()).root);

  for (const raw of candidates) {
    const existing = findExistingAncestor(raw);
    if (!existing) continue;
    try {
      const stat = fs.statfsSync(existing);
      const bsize = Number(stat.bsize || 0);
      const total = Number(stat.blocks || 0) * bsize;
      const avail = Number(stat.bavail || 0) * bsize;
      if (total > 0 && Number.isFinite(avail)) {
        return {
          disk_free_gb: round1(avail / GB),
          disk_total_gb: round1(total / GB),
          disk_path: existing,
        };
      }
    } catch {
      // try next candidate
    }
  }
  return { disk_free_gb: 0, disk_total_gb: 0, disk_path: "" };
}

/**
 * Capacidad real para un modelo local: RAM total menos lo que necesita el
 * sistema, y como alternativa la VRAM dedicada si es mayor (Ollama descarga
 * capas en la GPU). En equipos con gráfica integrada la VRAM no cuenta porque
 * sale de la misma RAM.
 */
let profileCache: { data: HardwareProfile; ts: number } | null = null;
const PROFILE_TTL = 5 * 60 * 1000; // 5 minutes

export function profile(): HardwareProfile {
  const now = Date.now();
  const disk = detectDiskSpace();
  if (profileCache && now - profileCache.ts < PROFILE_TTL) {
    const cached = profileCache.data;
    return {
      ...cached,
      free_ram_gb: round1(os.freemem() / GB),
      disk_free_gb: disk.disk_free_gb,
      disk_total_gb: disk.disk_total_gb,
      disk_path: disk.disk_path,
      checked_at: now,
    };
  }
  const totalGb = os.totalmem() / GB;
  const freeGb = os.freemem() / GB;
  const reserved = Math.min(Math.max(2, totalGb * 0.2), 6);
  const usableRam = Math.max(1.5, totalGb - reserved);
  const { gpu, vram_gb } = detectGpu();
  const usableVram = vram_gb * 0.92;
  const capacity = Math.max(usableRam, usableVram);
  const cpus = os.cpus();
  const result: HardwareProfile = {
    platform: process.platform,
    cpu: cpus.length ? String(cpus[0].model || "").trim() : "",
    cores: cpus.length,
    total_ram_gb: round1(totalGb),
    free_ram_gb: round1(freeGb),
    gpu,
    vram_gb,
    capacity_gb: round1(capacity),
    reserved_gb: round1(reserved),
    disk_free_gb: disk.disk_free_gb,
    disk_total_gb: disk.disk_total_gb,
    disk_path: disk.disk_path,
    checked_at: Date.now(),
  };
  profileCache = { data: result, ts: Date.now() };
  return result;
}

/** Texto corto para explicar al usuario por qué un modelo no entra. */
export function describe(p: HardwareProfile): string {
  const bits = [`${p.total_ram_gb} GB de RAM`];
  if (p.gpu) bits.push(p.gpu);
  if (p.vram_gb) bits.push(`${p.vram_gb} GB VRAM`);
  if (p.disk_free_gb > 0) bits.push(`${p.disk_free_gb} GB libres en disco`);
  return bits.join(" · ");
}
