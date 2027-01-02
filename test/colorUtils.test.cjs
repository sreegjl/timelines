const { test } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");

const load = () => import(pathToFileUrl(path.join(__dirname, "..", "src", "utils", "colorUtils.js")));
const pathToFileUrl = (p) => require("node:url").pathToFileURL(p).href;

test("normalizeColor reads short hex and hex without the #", async () => {
  const { normalizeColor } = await load();
  for (const raw of ["#f00", "f00", " #f00 ", "ff0000", "#ff0000"]) {
    assert.strictEqual(normalizeColor(raw), "#ff0000", raw);
  }
  assert.strictEqual(normalizeColor("#1aF"), "#11aaFF");
});

test("normalizeColor falls back to gray for anything else", async () => {
  const { normalizeColor } = await load();
  for (const raw of ["", null, undefined, "#f0", "#ff00", "#ff000", "#ff00000", "red", "#ggg"]) {
    assert.strictEqual(normalizeColor(raw), "#808080", String(raw));
  }
});
