const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "..", "web", "index.html"), "utf8");

test("Cloudflare build source matches the live dashboard entry", () => {
  const buildSource = fs.readFileSync(path.join(__dirname, "..", "web", "dashboard.source.html"), "utf8");
  assert.equal(buildSource, html);
});

test("dashboard starts without the large PDF export library and loads it on demand", () => {
  assert.doesNotMatch(html, /<script[^>]+src="\/assets\/rental-document-engine\.js"/);
  assert.match(html, /function loadHtml2Pdf\(\)[\s\S]*?document\.head\.appendChild\(script\)/);
  assert.match(html, /var makePdf = await loadHtml2Pdf\(\)/);
});

test("dashboard loads protected bookings directly and limits initial cards", () => {
  const load = html.match(/async function load\(silent\) \{[\s\S]*?(?=\r?\nfunction lockDataNow\()/);
  assert.ok(load);
  assert.doesNotMatch(load[0], /fetch\('\/api\/cars'/);
  assert.match(load[0], /fetchRows\(ctrl\.signal\)/);
  assert.match(html, /LIMIT = 40/);
  assert.match(html, /LIMIT \+= 40/);
});

test("dashboard inline JavaScript parses", () => {
  const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)];
  for (const script of scripts) new vm.Script(script[1]);
});
