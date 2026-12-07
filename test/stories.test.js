// Rules 10 and 12: stories are data with {{cast}} tokens and four vertical packs, and a token with no value fails a test; customer.config
// sets the organisation and the default pack, and anything invalid in it is ignored.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildServer } from "../server/src/index.js";
import { stop, startVerified } from "./test-helpers.js";
import { STORIES, PACKS, CAST_KEYS, DEFAULT_PACK, tokensOf, renderStory, storiesFor, packList, resolvePack } from "../server/src/stories.js";
import { parseCustomerConfig, loadCustomerConfig } from "../server/src/customer.js";
import { CASES } from "../server/src/scenarios.js";
import { AIRLINE, findRetiredNames } from "../server/src/brand/airlineBrand.js";

test("there is one story per case and four vertical packs", () => {
  assert.deepEqual(Object.keys(STORIES), CASES.map((c) => c.id));
  assert.deepEqual(Object.keys(PACKS), ["airlines", "banking", "healthcare", "retail"]);
  assert.deepEqual(packList().map((p) => p.id), ["airlines", "banking", "healthcare", "retail"]);
  assert.equal(DEFAULT_PACK, "airlines");
  assert.equal(PACKS[DEFAULT_PACK].cast.org, AIRLINE.name);
});

test("every {{cast}} token in every story has a value in every pack, and every pack defines exactly the cast keys", () => {
  const used = new Set(Object.values(STORIES).flatMap(tokensOf));
  assert.ok(used.size >= 4, "the stories really use tokens");
  for (const [id, pack] of Object.entries(PACKS)) {
    assert.deepEqual(Object.keys(pack.cast).sort(), [...CAST_KEYS].sort(), id);
    for (const t of used) assert.ok(CAST_KEYS.includes(t) && pack.cast[t], `pack ${id}: token ${t} has no value`);
    for (const [k, v] of Object.entries(pack.cast)) assert.match(v, /^[A-Za-z][A-Za-z -]{2,60}$/, `${id}.${k}`);
    const out = storiesFor(id, null);
    for (const text of Object.values(out)) assert.doesNotMatch(text, /\{\{|\}\}|undefined|\[object/, id);
  }
});

test("a token with no value fails: renderStory throws instead of printing a blank or 'undefined'", () => {
  assert.throws(() => renderStory("hello {{cast.nobody}}", PACKS.banking.cast), /\{\{cast\.nobody\}\} has no value/);
  assert.throws(() => renderStory("hello {{cast.org}}", { org: "" }), /no value/);
  assert.throws(() => renderStory("hello {{cast.org}}", { org: 5 }), /no value/);
  assert.throws(() => renderStory("{{cast.__proto__}}", {}), /no value/);
  assert.throws(() => renderStory("{{cast.toString}}", {}), /no value/);
  assert.equal(renderStory("a {{cast.org}} b {{cast.org}}", { org: "X" }), "a X b X");
  assert.deepEqual(tokensOf("{{cast.a}} {{ cast.b }} {{cast.c}}"), ["a", "c"]);
  assert.throws(() => storiesFor("nope"), /unknown pack/);
  assert.throws(() => storiesFor("__proto__"), /unknown pack/);
});

test("the stories frame the cases and never claim a measurement for the simulated ones", () => {
  for (const id of ["hold", "scope"]) {
    assert.match(STORIES[id], /simulated/, id);
    assert.doesNotMatch(STORIES[id], /measured/i, id);
  }
  assert.match(STORIES.actsub, /measured runs on a real tenant/);
  for (const text of Object.values(STORIES)) assert.match(text, /In this lab/);
});

test("customer.config: a valid org and pack are used, anything else is ignored", () => {
  assert.deepEqual(parseCustomerConfig('{"org":"Acme Example, Inc.","pack":"retail"}'), { org: "Acme Example, Inc.", pack: "retail" });
  const dflt = { org: null, pack: "airlines" };
  for (const bad of ["", "not json", "null", "[]", "5", '"x"', "{}", '{"org":5,"pack":5}', '{"pack":"__proto__"}', '{"pack":"nope"}', '{"org":"<script>alert(1)</script>"}',
    `{"org":"${"x".repeat(61)}"}`, '{"org":"a\\nb"}', '{"org":"{{cast.org}}"}', '{"org":"  lead"}']) {
    assert.deepEqual(parseCustomerConfig(bad), dflt, bad);
  }
  assert.deepEqual(loadCustomerConfig("/nonexistent/customer.config.json"), dflt, "no file: the defaults");
  assert.deepEqual(parseCustomerConfig('{"org":"Acme","pack":"nope"}'), { org: "Acme", pack: "airlines" }, "each field is judged alone");
  assert.equal(storiesFor("retail", "Acme Example").hold.startsWith("Acme Example runs a stock assistant."), true);
});

test(`the default airline run says ${AIRLINE.name} and carries no retired or other-vertical brand`, () => {
  const RETIRED = /Meridian Air|Example Air|Skyline Air|Northwind|Contoso|Fabrikam|Harbor|Vellum|Tessera|Example Bank|Example Health|Example Retail/;
  const run = Object.values(storiesFor(DEFAULT_PACK, null)).join("\n") + "\n" + JSON.stringify(PACKS[DEFAULT_PACK]);
  assert.match(run, new RegExp(`^${AIRLINE.name} runs a rebooking assistant\\.`, "m"));
  assert.doesNotMatch(run, RETIRED);
  assert.deepEqual(findRetiredNames(run), []);
  // the other packs keep their own brand and never tell the airline's
  for (const [id, brand] of [["banking", "Example Bank"], ["healthcare", "Example Health"], ["retail", "Example Retail"]]) {
    const out = Object.values(storiesFor(id, null)).join("\n");
    assert.match(out, new RegExp(`^${brand} runs a`, "m"), id);
    assert.deepEqual(findRetiredNames(out), [], id);
  }
});

test("the old pack id \"airline\" is an alias for airlines, in the config and in resolvePack; unknown ids still fall back or are refused", () => {
  assert.equal(resolvePack("airline"), "airlines");
  assert.equal(resolvePack("banking"), "banking");
  assert.equal(resolvePack("__proto__"), "__proto__");
  assert.equal(resolvePack(5), 5);
  assert.deepEqual(parseCustomerConfig('{"pack":"airline"}'), { org: null, pack: "airlines" });
  assert.deepEqual(parseCustomerConfig('{"pack":"finance"}'), { org: null, pack: "airlines" }, "an unknown id falls back to the airline default");
  assert.deepEqual(parseCustomerConfig('{"pack":"retail"}'), { org: null, pack: "retail" }, "a saved retail config keeps working");
});

async function withApp(opts, fn) {
  const saved = process.env.LAB_ALLOWED_HOSTS;
  process.env.LAB_ALLOWED_HOSTS = "localhost:7820,127.0.0.1:7820";
  const srv = await startVerified(async () => {
    const s = buildServer(opts).listen(0, "127.0.0.1");
    await new Promise((r) => s.on("listening", r));
    return s;
  });
  const base = `http://127.0.0.1:${srv.address().port}`;
  try { await fn(async (q) => { const r = await fetch(`${base}/api/catalog${q}`); return { status: r.status, body: await r.json() }; }); } finally {
    await stop(srv);
    if (saved === undefined) delete process.env.LAB_ALLOWED_HOSTS; else process.env.LAB_ALLOWED_HOSTS = saved;
  }
}

test("GET /api/catalog tells the stories in the customer's default pack, or in ?pack=, and refuses an unknown or hostile pack with a JSON 400", async () => {
  await withApp({ customer: { org: "Acme Example", pack: "healthcare" } }, async (get) => {
    const dflt = await get("");
    assert.equal(dflt.status, 200);
    assert.equal(dflt.body.pack, "healthcare");
    assert.equal(dflt.body.org, "Acme Example");
    assert.deepEqual(dflt.body.packs.map((p) => p.id), ["airlines", "banking", "healthcare", "retail"]);
    assert.match(dflt.body.stories.hold, /^Acme Example runs a scheduling assistant\./);
    const retail = await get("?pack=retail");
    assert.equal(retail.body.pack, "retail");
    assert.match(retail.body.stories.scope, /^At Acme Example the stock assistant/);
    // "pack[]" is a different key to the simple query parser, so it is not the pack parameter: the default pack answers.
    assert.equal((await get("?pack[]=retail")).body.pack, "healthcare");
    for (const q of ["?pack=nope", "?pack=__proto__", "?pack=constructor", "?pack=", "?pack=banking&pack=retail", "?pack=%00", `?pack=${"a".repeat(3000)}`, "?pack=<script>"]) {
      const r = await get(q);
      assert.equal(r.status, 400, q);
      assert.equal(r.body.error, "unknown_pack", q);
      assert.match(r.body.message, /one of airlines, banking, healthcare, retail/);
    }
  });
  await withApp({ customer: { org: null, pack: "airlines" } }, async (get) => {
    assert.equal((await get("?pack=airline")).body.pack, "airlines", "the old id is accepted and answered under the new one");
    assert.ok((await get("")).body.stories.hold.startsWith(`${AIRLINE.name} runs a rebooking assistant.`));
  });
  await withApp({}, async (get) => {
    const r = await get("");
    assert.equal(r.status, 200);
    assert.ok(["airlines", "banking", "healthcare", "retail"].includes(r.body.pack));
  });
});
