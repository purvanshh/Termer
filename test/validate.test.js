import { test } from "node:test";
import assert from "node:assert/strict";
import config from "../termer.config.js";
import { rules, checks } from "../src/render.js";
import { makeValidator } from "../src/validate.js";
import { scriptLibrary, bash } from "./helpers.js";

// A config with free-text questions, so the prose checks are exercised too.
const prose = {
  ...config,
  questions: [
    ...config.questions,
    { key: "proud", type: "text", label: "Proudest fix", prompt: "The bug you're proudest of fixing?", max: 280, min: 30, words: 5 },
    { key: "depth", type: "text", label: "Know deeply", prompt: "One topic you know deeply?", max: 100, min: 3, words: 1 },
    { key: "city", type: "name", label: "City", prompt: "City?", max: 60, min: 2, words: 1 },
  ],
};
const RULES = rules(prose);
const validate = makeValidator(RULES);

const good = {
  name: "Ada Lovelace", email: "ada@example.com", links: "github.com/ada @ada https://ada.dev/post", experience: "3–6 years",
  proud: "A memory leak in our queue consumer that only showed up under real traffic.", depth: "Postgres internals", city: "Bengaluru",
};

test("a real intake passes", () => assert.equal(validate(good), ""));

test("the server refuses junk with a reason", () => {
  const cases = {
    name: ["test", "12", "Ada 12345", "ada@x.com"],
    email: ["nope", "a b@c.com", "x@mailinator.com"],
    proud: ["asdf asdf asdf asdf asdf asdf asdf asdf asdf", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa b c d e f", "short"],
    links: ["not a link!", "a.com b.com c.com d.com e.com f.com g.com h.com i.com"],
    experience: ["Forever"],
  };
  for (const [key, values] of Object.entries(cases)) {
    for (const v of values) {
      const msg = validate({ ...good, [key]: v });
      assert.ok(msg.startsWith(RULES[key].label + ":"), `${key}=${JSON.stringify(v)} → ${JSON.stringify(msg)}`);
    }
  }
  assert.match(validate({ ...good, proud: "" }), /needs an answer/);
  assert.equal(validate({ ...good, links: "" }), "");
  assert.match(validate({ ...good, depth: good.proud.slice(0, 80), proud: good.proud.slice(0, 80) }), /same answer/);
});

// The script checks answers as people type, and the server checks them again.
// They must agree, or people get refused at the end for answers the script accepted.
const custom = { ...prose, checks: { extraJunk: ["tbd", "wip"], extraDisposableDomains: ["spam.example"], maxLinks: 2 } };
for (const [name, cfg] of [["termer.config.js", config], ["with prose questions", prose], ["custom checks", custom]]) {
  test(`${name}: the script and the server accept and refuse the same answers`, () => {
    const R = rules(cfg);
    const lib = scriptLibrary(cfg);
    const inputs = [
      "Ada Lovelace", "x", "test", "tbd", "wip", "12345", "Ada 12345", "http://ada.dev", "Bengaluru", "São Paulo",
      "ada@example.com", "ada@mailinator.com", "ada@spam.example", "not an email", "github.com/ada @ada",
      "github.com/ada @ada ada.dev", "not a link!",
      "Found a race in our cache invalidation that only happened under load", "asdf is my favourite word here",
      "zzzz qqqq xxxx ppppp tttt rrrr", "aaaaaa and more words here", "=SUM(A1:A9) + 1 * 2", "idk",
      "Shipped a thing", "one two", "Postgres", "🚀🚀🚀 shipped it for real this time",
    ];
    const keys = cfg.questions.filter((q) => q.type !== "choice").map((q) => q.key);
    const pairs = [];
    for (const key of keys) for (const v of inputs) if ([...v].length <= R[key].max) pairs.push([key, v]);

    const script = pairs.map(([key, v]) => {
      const i = cfg.questions.findIndex((q) => q.key === key);
      return `if check_answer ${i} ${JSON.stringify(v).replace(/\$/g, "\\$").replace(/`/g, "\\`")} >/dev/null; then echo pass; else echo fail; fi`;
    }).join("\n");
    const fromBash = bash(lib, script).trim().split("\n");
    assert.equal(fromBash.length, pairs.length);
    assert.ok(fromBash.includes("pass") && fromBash.includes("fail"));

    const ck = checks(cfg);
    pairs.forEach(([key, v], n) => {
      const server = makeValidator({ [key]: R[key] }, ck)({ [key]: v }) === "" ? "pass" : "fail";
      assert.equal(fromBash[n], server, `${key}=${JSON.stringify(v)}: script says ${fromBash[n]}, server says ${server}`);
    });
  });
}

test("custom checks: extra junk, extra inboxes, fewer links", () => {
  const R = rules(custom);
  const one = (key, value) => makeValidator({ [key]: R[key] }, checks(custom))({ [key]: value });
  assert.match(one("depth", "TBD"), /placeholder/);
  assert.match(one("email", "a@spam.example"), /temporary inboxes/);
  assert.match(one("links", "a.com b.com c.com"), /limit is 2/);
});
