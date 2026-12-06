const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function route(fetchMock) {
  const source = fs.readFileSync(require.resolve("../functions/api/drive-storage.js"), "utf8")
    .replace(/^import .*;\r?\n/, "")
    .replace("export async function onRequest", "async function onRequest") + "\nglobalThis.onRequest = onRequest;";
  const context = {
    AbortSignal,
    fetch: fetchMock,
    adminToken: (request) => request.headers.get("x-booking-edit-token") || "",
    json: (body, status = 200) => Response.json(body, { status }),
    options: () => new Response(null, { status: 204 }),
    forward: async (response) => new Response(await response.text(), { status: response.status }),
  };
  vm.runInNewContext(source, context);
  return context.onRequest;
}

test("Cloudflare storage route requires a PIN before contacting the bot", async () => {
  let contacted = false;
  const response = await route(async () => { contacted = true; return Response.json({}); })({
    request: new Request("https://example.pages.dev/api/drive-storage"), env: {},
  });
  assert.equal(response.status, 403);
  assert.equal(contacted, false);
});

test("Cloudflare storage route forwards authorized usage", async () => {
  let destination;
  const response = await route(async (url, options) => {
    destination = { url, token: options.headers["x-booking-edit-token"] };
    return Response.json({ usage: "100", limit: "200", usageInDrive: "80" });
  })({
    request: new Request("https://example.pages.dev/api/drive-storage", { headers: { "x-booking-edit-token": "test-pin" } }),
    env: { RENDER_BOT_URL: "https://bot.example" },
  });
  assert.equal(response.status, 200);
  assert.equal(destination.url, "https://bot.example/admin/drive-storage");
  assert.equal(destination.token, "test-pin");
  assert.deepEqual(await response.json(), { usage: "100", limit: "200", usageInDrive: "80" });
});
