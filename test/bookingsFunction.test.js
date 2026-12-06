const test = require("node:test");
const assert = require("node:assert/strict");

const { handler } = require("../netlify/functions/bookings");

test("does not use a Supabase service-role key for the public endpoint", async () => {
    const originalUrl = process.env.SUPABASE_URL;
    const originalAnonKey = process.env.SUPABASE_ANON_KEY;
    const originalServiceRoleKey =
        process.env.SUPABASE_SERVICE_ROLE_KEY;

    process.env.SUPABASE_URL = "https://example.supabase.co";
    delete process.env.SUPABASE_ANON_KEY;
    process.env.SUPABASE_SERVICE_ROLE_KEY = "must-not-be-used";

    try {
        const response = await handler({ httpMethod: "GET" });

        assert.equal(response.statusCode, 500);
        assert.match(response.body, /Missing Netlify Supabase/);
    } finally {
        if (originalUrl === undefined) delete process.env.SUPABASE_URL;
        else process.env.SUPABASE_URL = originalUrl;
        if (originalAnonKey === undefined) delete process.env.SUPABASE_ANON_KEY;
        else process.env.SUPABASE_ANON_KEY = originalAnonKey;
        if (originalServiceRoleKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
        else process.env.SUPABASE_SERVICE_ROLE_KEY = originalServiceRoleKey;
    }
});

test("booking list requires administrator code and reads through the authorized endpoint", async () => {
    const previousUrl = process.env.SUPABASE_URL;
    const previousKey = process.env.SUPABASE_ANON_KEY;
    const previousFetch = global.fetch;
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_ANON_KEY = "sb_publishable_test";
    const requests = [];
    global.fetch = async (url, options) => {
        requests.push({ url, options });
        return new Response(JSON.stringify([{ id: "booking-1" }]), { status: 200, headers: { "content-type": "application/json" } });
    };
    try {
        const denied = await handler({ httpMethod: "GET", headers: {} });
        assert.equal(denied.statusCode, 403);
        assert.equal(requests.length, 0);

        const allowed = await handler({ httpMethod: "GET", headers: { "x-booking-edit-token": "test-code" } });
        assert.equal(allowed.statusCode, 200);
        assert.deepEqual(JSON.parse(allowed.body), [{ id: "booking-1" }]);
        assert.equal(requests.length, 1);
        assert.equal(requests[0].url, "https://example.supabase.co/functions/v1/rental-admin/bookings");
        assert.equal(requests[0].options.headers["x-booking-edit-token"], "test-code");
        assert.equal(requests[0].options.headers.Authorization, undefined);
    } finally {
        global.fetch = previousFetch;
        if (previousUrl === undefined) delete process.env.SUPABASE_URL;
        else process.env.SUPABASE_URL = previousUrl;
        if (previousKey === undefined) delete process.env.SUPABASE_ANON_KEY;
        else process.env.SUPABASE_ANON_KEY = previousKey;
    }
});
