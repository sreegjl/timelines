// Reads coordinates as Wikipedia, Google Maps and GPS tools write them:
// "51°30′26″N 0°7′39″W", "51.507°N 0.128°W", "51.507; -0.128", "N 51° 30.43' W 0° 7.65'".

const NUM = String.raw`(\d+(?:\.\d+)?)`;
const component = (suffix) =>
  String.raw`([NSEW])?\s*([-+]?)${NUM}\s*(?:°\s*(?:${NUM}\s*'\s*(?:${NUM}\s*"\s*)?)?)?(${suffix ? "[NSEW]" : ""})?`;
const COMPONENT = component(true);
const SINGLE_RE = new RegExp(`^${COMPONENT}$`, "i");
// a separator is required so "51.5" can't split into "5" and "1.5"
const SEPARATOR = String.raw`(?:\s*[,;]\s*|\s+|(?<=[NSEW°'"])\s*)`;
// "N 51° 30' W 0° 7'" needs its own pattern, or the first half would take the "W" as a suffix
const PAIR_RES = [
  new RegExp(`^${COMPONENT}${SEPARATOR}${COMPONENT}$`, "i"),
  new RegExp(`^${component(false)}${SEPARATOR}${component(false)}$`, "i"),
];

const normalize = (text) =>
  String(text ?? "")
    .replace(/[\u200b\u2060\ufeff]/g, "")
    .replace(/[\u00a0\u2009\u202f]/g, " ")
    .replace(/[º˚]/g, "°")
    .replace(/′′|''/g, '"')
    .replace(/[″”“]/g, '"')
    .replace(/[′’‘]/g, "'")
    .replace(/−/g, "-")
    .trim();

const round = (n) => Math.round(n * 1e6) / 1e6;

const readComponent = ([pre, sign, deg, min, sec, post]) => {
  if (pre && post && pre.toUpperCase() !== post.toUpperCase()) return null;
  const hemi = (pre || post || "").toUpperCase();
  const minutes = min === undefined ? 0 : Number(min);
  const seconds = sec === undefined ? 0 : Number(sec);
  if (minutes >= 60 || seconds >= 60) return null;
  if (hemi && sign === "-") return null;
  const magnitude = Number(deg) + minutes / 60 + seconds / 3600;
  const negative = sign === "-" || hemi === "S" || hemi === "W";
  return {
    value: round(negative ? -magnitude : magnitude),
    axis: hemi === "N" || hemi === "S" ? "lat" : hemi === "E" || hemi === "W" ? "lng" : null,
  };
};

const inRange = (lat, lng) => Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

const parsePair = (text) => {
  for (const re of PAIR_RES) {
    const match = re.exec(text);
    if (!match) continue;
    const a = readComponent(match.slice(1, 7));
    const b = readComponent(match.slice(7, 13));
    if (!a || !b || (a.axis && a.axis === b.axis)) continue;
    const [lat, lng] = a.axis === "lng" || b.axis === "lat" ? [b.value, a.value] : [a.value, b.value];
    if (inRange(lat, lng)) return { lat, lng };
  }
  return null;
};

// { lat, lng } or null. Wikipedia's widget copies as "DMS / decimal / plain", so each part is tried.
export const parseCoordinates = (input) => {
  for (const part of normalize(input).split("/")) {
    const pair = parsePair(part.trim());
    if (pair) return pair;
  }
  return null;
};

// One latitude or longitude; axis says which it is when a hemisphere letter was given.
export const parseCoordinate = (input) => {
  const match = SINGLE_RE.exec(normalize(input));
  if (!match) return null;
  const component = readComponent(match.slice(1, 7));
  if (!component) return null;
  const limit = component.axis === "lat" ? 90 : 180;
  return Math.abs(component.value) <= limit ? component : null;
};
