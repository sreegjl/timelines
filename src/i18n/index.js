import i18next from "i18next";
import { initReactI18next } from "react-i18next";
import { FALLBACK_LOCALE, resolveLocale, registerExternalLocales } from "./config";
import { cleanOverride, filterCompatible, unflatten } from "./overrides";

// Vite splits each locale JSON into its own chunk so a bundle only fetches what it uses.
const localeModules = import.meta.glob("../locales/*/*.json");

const modulePath = (locale, namespace) => `../locales/${locale}/${namespace}.json`;

const loadBundled = async (locale, namespace) => {
  const loader = localeModules[modulePath(locale, namespace)];
  if (!loader) return null;
  try {
    const mod = await loader();
    return mod.default || mod;
  } catch (error) {
    console.error(`Failed to load locale ${locale}/${namespace}:`, error);
    return null;
  }
};

// Only the desktop app can read external translations; the viewer always uses the bundle.
const loadExternal = async (locale, namespaces) => {
  const api = window.electron;
  if (!api?.readExternalTranslations || locale === FALLBACK_LOCALE) return null;
  try {
    return await api.readExternalTranslations({ locale, namespaces });
  } catch (error) {
    console.error(`Failed to read external translations for ${locale}:`, error);
    return null;
  }
};

// Layers, lowest first: bundled, downloaded update, translations folder. Each layer only
// replaces keys it actually translates, so gaps fall through to the layer below, then English.
const loadLocaleLayers = async (locale, namespaces, { force = false } = {}) => {
  const pending = namespaces.filter((ns) => force || !i18next.hasResourceBundle(locale, ns));
  if (pending.length === 0) return;
  const external = await loadExternal(locale, pending);
  await Promise.all(pending.map(async (ns) => {
    const bundled = await loadBundled(locale, ns);
    let flat = cleanOverride(bundled || {});
    const downloaded = external?.downloaded?.[ns];
    const remoteEnglish = external?.downloadedEnglish?.[ns];
    if (downloaded && remoteEnglish) {
      const localEnglish = await loadBundled(FALLBACK_LOCALE, ns);
      flat = { ...flat, ...filterCompatible(downloaded, remoteEnglish, localEnglish || {}) };
    }
    const local = external?.local?.[ns];
    if (local) flat = { ...flat, ...cleanOverride(local) };
    if (Object.keys(flat).length === 0 && !bundled) return;
    if (force) i18next.removeResourceBundle(locale, ns);
    i18next.addResourceBundle(locale, ns, unflatten(flat), true, true);
  }));
};

// English is always loaded alongside so a partial translation falls back key by key.
const loadLocale = async (locale, namespaces, options) => {
  const wanted = locale === FALLBACK_LOCALE ? [locale] : [locale, FALLBACK_LOCALE];
  await Promise.all(wanted.map((l) => loadLocaleLayers(l, namespaces, options)));
};

const loadExternalLocaleList = async () => {
  const api = window.electron;
  if (!api?.listExternalTranslations) return;
  try {
    const { local = [], downloaded = [] } = (await api.listExternalTranslations()) || {};
    registerExternalLocales([...local, ...downloaded]);
  } catch (error) {
    console.error("Failed to list external translations:", error);
  }
};

// Browser preference is only a first guess; an explicit setting always wins.
export const detectLocale = (saved) => resolveLocale(saved || navigator.language || FALLBACK_LOCALE);

export async function initI18n({ namespaces, locale }) {
  await loadExternalLocaleList();
  const resolved = resolveLocale(locale);
  await i18next.use(initReactI18next).init({
    lng: resolved,
    fallbackLng: FALLBACK_LOCALE,
    ns: namespaces,
    defaultNS: "common",
    resources: {},
    interpolation: { escapeValue: false },
    returnEmptyString: false,
    react: { useSuspense: false },
  });
  await loadLocale(resolved, namespaces);
  document.documentElement.lang = resolved;
  return i18next;
}

const currentNamespaces = () => {
  const namespaces = i18next.options.ns || [];
  return Array.isArray(namespaces) ? namespaces : [namespaces];
};

export async function changeLocale(locale) {
  const resolved = resolveLocale(locale);
  await loadLocale(resolved, currentNamespaces());
  await i18next.changeLanguage(resolved);
  document.documentElement.lang = resolved;
  return resolved;
}

// Re-reads external files after an update or a folder change. Other loaded locales are
// dropped so they pick up new files the next time they are selected. preferred is the saved
// language setting, which may only now resolve if the update added that language.
export async function reloadExternalTranslations(preferred) {
  await loadExternalLocaleList();
  const target = resolveLocale(preferred || i18next.language);
  const namespaces = currentNamespaces();
  for (const code of Object.keys(i18next.store?.data || {})) {
    if (code !== target && code !== FALLBACK_LOCALE) {
      namespaces.forEach((ns) => i18next.removeResourceBundle(code, ns));
    }
  }
  await loadLocale(target, namespaces, { force: true });
  await i18next.changeLanguage(target);
  document.documentElement.lang = target;
}

export default i18next;
