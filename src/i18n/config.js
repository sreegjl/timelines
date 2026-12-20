import { LOCALE_CODE_PATTERN, nativeLanguageName } from "./overrides.js";

export const FALLBACK_LOCALE = "en";

// Locales the app ships. nativeName is what the language picker shows.
export const SUPPORTED_LOCALES = [
  { code: "en", nativeName: "English" },
  { code: "pt-BR", nativeName: "Português (Brasil)" },
  { code: "nl", nativeName: "Nederlands" },
  { code: "fr", nativeName: "Français" },
];

// The viewer shares components with the app, so their strings live in common/timeline.
// "app" and "settings" are desktop-only and never reach the viewer bundle.
export const APP_NAMESPACES = ["common", "app", "settings", "timeline"];
export const VIEWER_NAMESPACES = ["common", "timeline", "viewer"];

// Locales found only in the translations folder or a downloaded update, not in the bundle.
const externalLocales = [];

export const registerExternalLocales = (codes) => {
  for (const code of codes) {
    if (!LOCALE_CODE_PATTERN.test(code) || code === FALLBACK_LOCALE || isSupportedLocale(code)) continue;
    externalLocales.push({ code, nativeName: nativeLanguageName(code) });
  }
};

export const getAvailableLocales = () => [...SUPPORTED_LOCALES, ...externalLocales];

export const isSupportedLocale = (code) => getAvailableLocales().some((l) => l.code === code);

// "pt-BR" exact, else "pt-PT" falls back to a shipped "pt", else English.
export const resolveLocale = (requested) => {
  if (!requested || typeof requested !== "string") return FALLBACK_LOCALE;
  if (isSupportedLocale(requested)) return requested;
  const base = requested.split("-")[0];
  if (isSupportedLocale(base)) return base;
  const sibling = getAvailableLocales().find((l) => l.code.split("-")[0] === base);
  return sibling ? sibling.code : FALLBACK_LOCALE;
};
