const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = () => import(pathToFileURL(path.join(__dirname, "..", "src", "utils", "coordinates.js")).href);

test("parseCoordinates reads the formats Wikipedia and map tools copy", async () => {
  const { parseCoordinates } = await load();
  const london = { lat: 51.507222, lng: -0.1275 };
  assert.deepStrictEqual(parseCoordinates("51°30′26″N 0°7′39″W"), london);
  assert.deepStrictEqual(parseCoordinates("0°7′39″W 51°30′26″N"), london);
  assert.deepStrictEqual(parseCoordinates("51°30′26″N 0°7′39″W\ufeff / \ufeff51.50722°N 0.12750°W\ufeff / 51.50722; -0.12750"), london);
  assert.deepStrictEqual(parseCoordinates("51.50722°N 0.12750°W"), { lat: 51.50722, lng: -0.1275 });
  assert.deepStrictEqual(parseCoordinates("51.50722; -0.12750"), { lat: 51.50722, lng: -0.1275 });
  assert.deepStrictEqual(parseCoordinates("35.6762° N, 139.6503° E"), { lat: 35.6762, lng: 139.6503 });
  assert.deepStrictEqual(parseCoordinates("N 51° 30.433' W 0° 7.65'"), { lat: 51.507217, lng: -0.1275 });
});

test("parseCoordinates rejects single values, out-of-range and conflicting input", async () => {
  const { parseCoordinates } = await load();
  for (const raw of ["51.5", "95, 10", "51°N 10°N", "51°70′N 0°W", "", "London"]) {
    assert.strictEqual(parseCoordinates(raw), null, raw);
  }
});

test("parseCoordinate reads one value and its axis", async () => {
  const { parseCoordinate } = await load();
  assert.deepStrictEqual(parseCoordinate("51°30′26″N"), { value: 51.507222, axis: "lat" });
  assert.deepStrictEqual(parseCoordinate("0°7′39″W"), { value: -0.1275, axis: "lng" });
  assert.deepStrictEqual(parseCoordinate("-0.12"), { value: -0.12, axis: null });
  assert.strictEqual(parseCoordinate("51.5x"), null);
});
