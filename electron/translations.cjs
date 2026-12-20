// Translations loaded from outside the app bundle: a folder the user manages, and copies
// downloaded from the repository's main branch. The renderer decides which downloaded strings
// are compatible with this release (src/i18n/overrides.js), so this side only moves files.
const path = require('path');
const fs = require('fs').promises;

const REPO = 'sreegjl/timelines';
const BRANCH = 'main';
const LOCALE_CODE_PATTERN = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const NAMESPACE_PATTERN = /^[a-z][a-z0-9-]*$/;
const MAX_CATALOG_BYTES = 2 * 1024 * 1024;
const MANIFEST = 'manifest.json';

// "pt-BR/app.json" -> { code: "pt-BR", namespace: "app" }
const parseCatalogPath = (relPath) => {
  const parts = String(relPath || '').split('/');
  if (parts.length !== 2) return null;
  const [code, file] = parts;
  if (!file.endsWith('.json')) return null;
  const namespace = file.slice(0, -'.json'.length);
  if (!LOCALE_CODE_PATTERN.test(code) || !NAMESPACE_PATTERN.test(namespace)) return null;
  return { code, namespace };
};

const parseCatalog = (text) => {
  if (typeof text !== 'string' || text.length > MAX_CATALOG_BYTES) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

async function writeFileAtomic(filePath, content) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  await fs.writeFile(tmpPath, content, 'utf8');
  await fs.rename(tmpPath, filePath);
}

async function listLocaleCodes(dir) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const codes = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !LOCALE_CODE_PATTERN.test(entry.name)) continue;
    const files = await fs.readdir(path.join(dir, entry.name)).catch(() => []);
    if (files.some((f) => f.endsWith('.json'))) codes.push(entry.name);
  }
  return codes.sort();
}

async function readCatalogs(dir, code, namespaces) {
  const out = {};
  for (const ns of namespaces) {
    if (!NAMESPACE_PATTERN.test(ns)) continue;
    try {
      const catalog = parseCatalog(await fs.readFile(path.join(dir, code, `${ns}.json`), 'utf8'));
      if (catalog) out[ns] = catalog;
      else console.error(`Ignoring invalid translation file ${code}/${ns}.json`);
    } catch (error) {
      if (error.code !== 'ENOENT') console.error(`Error reading ${code}/${ns}.json:`, error);
    }
  }
  return out;
}

function createTranslationStore({ localDir, downloadedDir, fetch, userAgent }) {
  const readManifest = async () => {
    try {
      return JSON.parse(await fs.readFile(path.join(downloadedDir, MANIFEST), 'utf8')) || {};
    } catch {
      return {};
    }
  };

  const list = async () => ({
    local: (await listLocaleCodes(localDir)).filter((c) => c !== 'en'),
    downloaded: (await listLocaleCodes(downloadedDir)).filter((c) => c !== 'en'),
  });

  const read = async ({ locale, namespaces }) => {
    if (!LOCALE_CODE_PATTERN.test(String(locale || '')) || !Array.isArray(namespaces)) return {};
    const downloaded = await readCatalogs(downloadedDir, locale, namespaces);
    const downloadedEnglish = await readCatalogs(downloadedDir, 'en', Object.keys(downloaded));
    return {
      local: await readCatalogs(localDir, locale, namespaces),
      downloaded,
      downloadedEnglish,
    };
  };

  const getJson = async (url) => {
    const response = await fetch(url, { headers: { 'User-Agent': userAgent, Accept: 'application/vnd.github+json' } });
    if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
    return response.json();
  };

  const getText = async (url) => {
    const response = await fetch(url, { headers: { 'User-Agent': userAgent } });
    if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
    return response.text();
  };

  let running = null;

  // One tree request finds every catalog and its blob sha, so unchanged files are never re-fetched.
  const runUpdate = async ({ force = false, maxAgeMs = 0 } = {}) => {
    const manifest = await readManifest();
    if (!force && manifest.checkedAt && Date.now() - Date.parse(manifest.checkedAt) < maxAgeMs) {
      return { success: true, skipped: true, updated: [] };
    }
    const tree = await getJson(`https://api.github.com/repos/${REPO}/git/trees/${BRANCH}?recursive=1`);
    const remote = {};
    for (const item of tree?.tree || []) {
      if (item.type !== 'blob' || !item.path.startsWith('src/locales/')) continue;
      const rel = item.path.slice('src/locales/'.length);
      if (!parseCatalogPath(rel)) continue;
      remote[rel] = item.sha;
    }
    if (Object.keys(remote).length === 0) throw new Error('No translations found in the repository');

    const previous = manifest.files || {};
    const updated = new Set();
    // Fetch everything before writing anything, so a failed download never leaves a
    // translation next to an English copy from a different commit.
    const fetched = [];
    for (const [rel, sha] of Object.entries(remote)) {
      const filePath = path.join(downloadedDir, ...rel.split('/'));
      const exists = await fs.access(filePath).then(() => true, () => false);
      if (exists && previous[rel] === sha) continue;
      const text = await getText(`https://raw.githubusercontent.com/${REPO}/${BRANCH}/src/locales/${rel}`);
      if (!parseCatalog(text)) throw new Error(`Invalid translation file ${rel}`);
      fetched.push([filePath, text]);
      updated.add(parseCatalogPath(rel).code);
    }
    for (const [filePath, text] of fetched) await writeFileAtomic(filePath, text);
    for (const rel of Object.keys(previous)) {
      if (remote[rel]) continue;
      await fs.rm(path.join(downloadedDir, ...rel.split('/')), { force: true });
      updated.add(parseCatalogPath(rel).code);
    }
    const manifestJson = JSON.stringify({ checkedAt: new Date().toISOString(), files: remote }, null, 2);
    await writeFileAtomic(path.join(downloadedDir, MANIFEST), manifestJson);
    updated.delete('en');
    return { success: true, updated: [...updated].sort() };
  };

  const update = (options) => {
    if (!running) {
      running = runUpdate(options)
        .catch((error) => ({ success: false, error: error.message }))
        .finally(() => { running = null; });
    }
    return running;
  };

  return { list, read, update };
}

module.exports = { createTranslationStore, parseCatalogPath };
