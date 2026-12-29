// Shared helpers for the daily update job.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DATA = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, "data");

const UA = "WoWForeverHub-DataCheck/1.0 (+https://github.com/; daily source check, 1 request per page per day)";

// FIXTURES=dir makes every fetch read from <dir>/<sha1(url)>.(json|txt) instead of the network.
// Used by `npm run test:update` so the pipeline can be tested offline.
const FIXTURES = process.env.FIXTURES ? path.resolve(process.env.FIXTURES) : null;

export function sha(s) {
  return createHash("sha256").update(s).digest("hex").slice(0, 16);
}
export function fixtureKey(url) {
  return createHash("sha1").update(url).digest("hex");
}

export async function fetchText(url, { timeoutMs = 30000 } = {}) {
  if (FIXTURES) {
    try {
      const body = await readFile(path.join(FIXTURES, fixtureKey(url) + ".txt"), "utf8");
      return { ok: true, status: 200, body };
    } catch {
      return { ok: false, status: 404, body: "", error: "no fixture for " + url };
    }
  }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "*/*" }, signal: ctrl.signal, redirect: "follow" });
    const body = await res.text();
    return { ok: res.ok, status: res.status, body };
  } catch (e) {
    return { ok: false, status: 0, body: "", error: String(e?.message || e) };
  } finally {
    clearTimeout(t);
  }
}

export async function fetchJson(url, opts) {
  const r = await fetchText(url, opts);
  if (!r.ok) return { ...r, json: null };
  try {
    return { ...r, json: JSON.parse(r.body) };
  } catch (e) {
    return { ...r, ok: false, json: null, error: "invalid JSON: " + e.message };
  }
}

export async function readJson(rel, fallback) {
  try {
    return JSON.parse(await readFile(path.join(DATA, rel), "utf8"));
  } catch {
    return fallback;
  }
}

export async function writeJson(rel, value) {
  const file = path.join(DATA, rel);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(value, null, 2) + "\n");
}

// Visible text of an HTML page, for change detection only (never republished).
export function pageText(html) {
  let h = html;
  const main = h.match(/<main[\s\S]*?<\/main>/i) || h.match(/<article[\s\S]*?<\/article>/i);
  if (main) h = main[0];
  return h
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// "Last updated ..." label, if the page shows one. A change here is a strong signal.
export function updatedLabel(html) {
  const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const m = text.match(/(Last Updated|Last updated|Updated on|Updated)\s*:?\s*([A-Z][a-z]{2,8}\.? \d{1,2},? \d{4}|\d{4}-\d{2}-\d{2}|\d{1,2} [A-Z][a-z]+ \d{4})/);
  return m ? m[2] : null;
}

export function today() {
  return new Date().toISOString().slice(0, 10);
}
