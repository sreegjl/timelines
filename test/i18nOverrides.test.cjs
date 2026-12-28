const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");
const { createTranslationStore, parseCatalogPath } = require("../electron/translations.cjs");

const repoRoot = path.join(__dirname, "..");
const loadOverrides = () => import(pathToFileURL(path.join(repoRoot, "src", "i18n", "overrides.js")).href);
const loadConfig = () => import(pathToFileURL(path.join(repoRoot, "src", "i18n", "config.js")).href);
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "timelines-i18n-"));

test("filterCompatible keeps only strings whose English source is unchanged", async () => {
  const { filterCompatible } = await loadOverrides();
  const localEn = { home: { title: "Timelines", open: "Open", events_one: "{{count}} event", events_other: "{{count}} events" } };
  const remoteEn = { home: { title: "Timelines", open: "Open timeline", events_one: "{{count}} event", events_other: "{{count}} events", added: "New" } };
  const translation = {
    home: {
      title: "Linhas do tempo",
      open: "Abrir linha do tempo",
      events_one: "{{count}} evento",
      events_many: "{{count}} de eventos",
      added: "Novo",
      empty: "",
    },
  };
  assert.deepStrictEqual(filterCompatible(translation, remoteEn, localEn), {
    "home.title": "Linhas do tempo",
    "home.events_one": "{{count}} evento",
    // A plural form English lacks is accepted when every English form of its base matches.
    "home.events_many": "{{count}} de eventos",
  });
});

test("a plural is dropped when any English form changed", async () => {
  const { filterCompatible } = await loadOverrides();
  const localEn = { a_one: "{{count}} item", a_other: "{{count}} items" };
  const remoteEn = { a_one: "{{count}} item", a_other: "{{count}} entries" };
  assert.deepStrictEqual(filterCompatible({ a_many: "x", a_one: "y" }, remoteEn, localEn), { a_one: "y" });
});

test("flatten and unflatten round-trip and drop non-string leaves", async () => {
  const { flatten, unflatten, cleanOverride } = await loadOverrides();
  const catalog = { a: { b: "1", c: { d: "2" } }, e: 3, f: "" };
  assert.deepStrictEqual(flatten(catalog), { "a.b": "1", "a.c.d": "2", f: "" });
  assert.deepStrictEqual(unflatten(cleanOverride(catalog)), { a: { b: "1", c: { d: "2" } } });
});

test("external locales join the picker and resolve, invalid codes are ignored", async () => {
  const { registerExternalLocales, getAvailableLocales, resolveLocale } = await loadConfig();
  registerExternalLocales(["de", "pt-BR", "en", "../etc", "de"]);
  const codes = getAvailableLocales().map((l) => l.code);
  assert.strictEqual(codes.filter((c) => c === "de").length, 1);
  assert.strictEqual(codes.filter((c) => c === "pt-BR").length, 1);
  assert.ok(!codes.includes("../etc"));
  assert.strictEqual(resolveLocale("de-AT"), "de");
});

test("parseCatalogPath accepts <code>/<namespace>.json and rejects anything else", () => {
  assert.deepStrictEqual(parseCatalogPath("pt-BR/app.json"), { code: "pt-BR", namespace: "app" });
  assert.strictEqual(parseCatalogPath("src/locales/nl/common.json"), null);
  assert.strictEqual(parseCatalogPath("app.json"), null);
  assert.strictEqual(parseCatalogPath("../app.json"), null);
  assert.strictEqual(parseCatalogPath("de/notes.txt"), null);
});

test("update downloads changed catalogs only and records the check", async () => {
  const downloadedDir = tempDir();
  let tree = [
    { type: "blob", path: "src/locales/en/app.json", sha: "e1" },
    { type: "blob", path: "src/locales/de/app.json", sha: "d1" },
    { type: "blob", path: "src/other/file.json", sha: "x" },
  ];
  const fetched = [];
  const fetch = async (url) => {
    fetched.push(url);
    if (new URL(url).hostname === "api.github.com") return { ok: true, json: async () => ({ tree }) };
    return { ok: true, text: async () => JSON.stringify({ url }) };
  };
  const store = createTranslationStore({ localDir: tempDir(), downloadedDir, fetch, userAgent: "test" });

  const first = await store.update({ force: true });
  assert.strictEqual(first.success, true);
  assert.deepStrictEqual(first.updated, ["de"]);
  assert.strictEqual(fetched.length, 3);

  const skipped = await store.update({ maxAgeMs: 60_000 });
  assert.strictEqual(skipped.skipped, true);

  fetched.length = 0;
  tree = [{ type: "blob", path: "src/locales/en/app.json", sha: "e2" }];
  const second = await store.update({ force: true });
  // English changed and German was removed upstream; only the tree and English were fetched.
  assert.deepStrictEqual(second.updated, ["de"]);
  assert.strictEqual(fetched.length, 2);
  assert.ok(!fs.existsSync(path.join(downloadedDir, "de", "app.json")));

  const read = await store.read({ locale: "de", namespaces: ["app"] });
  assert.deepStrictEqual(read.downloaded, {});
});

test("a failed download reports an error instead of throwing", async () => {
  const fetch = async () => ({ ok: false, status: 403 });
  const store = createTranslationStore({ localDir: tempDir(), downloadedDir: tempDir(), fetch, userAgent: "test" });
  const result = await store.update({ force: true });
  assert.strictEqual(result.success, false);
  assert.match(result.error, /403/);
});
