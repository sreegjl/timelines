// Pure helpers for translations loaded from outside the bundle. No Vite or DOM imports,
// so node tests can load this file directly.

export const LOCALE_CODE_PATTERN = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

export const flatten = (obj, prefix = "", out = {}) => {
  if (!obj || typeof obj !== "object") return out;
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) flatten(value, path, out);
    else if (typeof value === "string") out[path] = value;
  }
  return out;
};

export const unflatten = (flat) => {
  const out = {};
  for (const [path, value] of Object.entries(flat)) {
    const parts = path.split(".");
    let node = out;
    for (let i = 0; i < parts.length - 1; i += 1) {
      if (!node[parts[i]] || typeof node[parts[i]] !== "object") node[parts[i]] = {};
      node = node[parts[i]];
    }
    node[parts[parts.length - 1]] = value;
  }
  return out;
};

// Empty strings mean "untranslated"; overlaying them would erase a bundled translation.
export const cleanOverride = (catalog) => {
  const flat = flatten(catalog);
  for (const key of Object.keys(flat)) {
    if (flat[key] === "") delete flat[key];
  }
  return flat;
};

// A plural form like events_many has no English twin, so compare every English form of the base.
const sourceMatches = (key, localEn, remoteEn) => {
  if (key in localEn) return localEn[key] === remoteEn[key];
  if (!PLURAL_SUFFIX.test(key)) return false;
  const base = key.replace(PLURAL_SUFFIX, "");
  const forms = Object.keys(localEn).filter((k) => k.replace(PLURAL_SUFFIX, "") === base && PLURAL_SUFFIX.test(k));
  return forms.length > 0 && forms.every((k) => localEn[k] === remoteEn[k]);
};

// Keeps only translations whose English source text is identical in the installed app and in the
// downloaded copy. That is the compatibility check: a key renamed, removed or reworded since this
// release is dropped and falls back to the bundled translation, so no version numbers are needed.
export const filterCompatible = (translation, remoteEnglish, localEnglish) => {
  const localEn = flatten(localEnglish);
  const remoteEn = flatten(remoteEnglish);
  const flat = cleanOverride(translation);
  const kept = {};
  for (const [key, value] of Object.entries(flat)) {
    if (sourceMatches(key, localEn, remoteEn)) kept[key] = value;
  }
  return kept;
};

export const nativeLanguageName = (code) => {
  try {
    const name = new Intl.DisplayNames([code], { type: "language" }).of(code);
    if (name && name !== code) return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
  } catch {
    // Unknown tag; the code itself is still a usable label.
  }
  return code;
};
