import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import config from "../termer.config.js";
import { checkConfig, renderScript, runCommand } from "../src/render.js";
import { TEMPLATE, BASH, scriptLibrary, bash } from "./helpers.js";

const clone = (c) => ({ ...structuredClone({ ...c, logo: undefined }), logo: c.logo });

test("termer.config.js passes checkConfig and renders valid bash", () => {
  checkConfig(config);
  for (const role of ["", "backend"]) {
    const file = join(mkdtempSync(join(tmpdir(), "termer-")), "termer.sh");
    writeFileSync(file, renderScript(TEMPLATE, config, "https://termer.example.com", { role }));
    execFileSync(BASH, ["-n", file]);
  }
});

test("the script carries the Termer header and no template markers", () => {
  const s = renderScript(TEMPLATE, config, "https://termer.example.com");
  assert.match(s, /Termer by purvansh/);
  assert.doesNotMatch(s, /__HEADER__|__CONFIG__|^#: /m);
  assert.match(s, /TERMER_API:-https:\/\/termer\.example\.com/);
});

test("config text can't run as code in the script", () => {
  const c = clone(config);
  const nasty = `it's $(touch /tmp/pwned) \`id\` "quoted" $HOME \\ | ; & ${"'"}`;
  c.pages[0].body = nasty;
  c.hiddenCommands = [{ run: "x", reply: nasty }];
  c.role.details = nasty;
  const lib = scriptLibrary(checkConfig(c));
  assert.equal(bash(lib, `page how`), nasty + "\n");
  assert.equal(bash(lib, `hidden x; echo "$EGGS"`), nasty + "\nx\n");
  assert.equal(bash(lib, `printf '%s' "$DETAILS"`), nasty);
});

test("hidden commands: lists, trailing wildcards, case", () => {
  const lib = scriptLibrary(config);
  assert.equal(bash(lib, `hidden 'sudo make me a sandwich'; echo "$EGGS"`), "No root here. You won't need it. Type challenge.\nsudo\n");
  assert.equal(bash(lib, `hidden 'ls -la'; echo "$EGGS"`), ".  ..  .note  challenge  practice  how  scoring  privacy  about\nls-a\n");
  assert.equal(bash(lib, `hidden 'rmdir' || echo none`), "none\n");
});

test("help lists challenge, practice and the pages", () => {
  const out = bash(scriptLibrary(config), "page help");
  assert.match(out, /^challenge +start the arena challenge/);
  assert.match(out, /\npractice +a practice session/);
  assert.match(out, /\nhow +how the challenge works/);
  assert.match(out, /a few more/);
  const c = clone(config);
  c.arena = { ...c.arena, practice: false };
  assert.doesNotMatch(bash(scriptLibrary(checkConfig(c)), "page help"), /practice/);
});

test("consent text includes the retention window", () => {
  const out = bash(scriptLibrary(config), "consent_text");
  assert.match(out, /SIMULATED/);
});

test("runCommand drops https:// but keeps http://localhost, and adds role paths", () => {
  assert.equal(runCommand("https://termer.example.com"), "curl -sL termer.example.com | bash");
  assert.equal(runCommand("http://localhost:8787"), "curl -sL http://localhost:8787 | bash");
  assert.equal(runCommand("https://t.example.com", "backend"), "curl -sL t.example.com/r/backend | bash");
});

test("begin line highlights the commands", () => {
  const lib = scriptLibrary(config);
  assert.equal(bash(lib, `A='<'; N='>'; begin_line`), "Type <challenge> to begin, <practice> to warm up, or <help> to look around.\n");
});

test("http helper parses status and body", () => {
  const lib = scriptLibrary(config);
  const out = bash(lib, `curl() { printf 'line one\\nline two\\n201'; }; http 5 x; printf '%s|%s' "$CODE" "$BODY"`);
  assert.equal(out, "201|line one\nline two");
  const down = bash(lib, `curl() { return 7; }; http 5 x; printf '%s|%s' "$CODE" "$BODY"`);
  assert.equal(down, "000|");
});

test("proof of work: the bash solver finds a valid answer", async () => {
  const lib = scriptLibrary(config);
  const out = bash(lib, `curl() { printf 'abc.0123456789abcdef 2\\n200'; }; solve_pow && printf '%s' "$POW"`);
  const { createHash } = await import("node:crypto");
  assert.match(out, /^abc\.0123456789abcdef:\d+$/);
  assert.ok(createHash("sha256").update(out).digest("hex").startsWith("00"));
});

test("checkConfig explains mistakes", () => {
  const bad = clone(config);
  bad.questions = [...bad.questions, { key: "email", type: "choice", label: "Again", prompt: "?", options: ["a|b", "c"] }];
  bad.idPrefix = "trm";
  bad.pages = [...bad.pages, { command: "challenge", body: "" }];
  bad.theme = { accent: 300, glow: 1 };
  bad.messages = { recieved: "typo", begin: "two\nlines" };
  bad.checks = { maxLinks: 0, extraJunk: ["two words"] };
  bad.arena = { roles: [{ id: "Bad Id", name: "", faultClasses: ["quantum"] }], defaultRole: "nope", powDigits: 9 };
  assert.throws(() => checkConfig(bad), (e) => {
    for (const bit of ["idPrefix", "used twice", 'without "|"', "built in", "theme.accent", "theme.glow",
      "messages.recieved", "messages.begin", "checks.maxLinks", "checks.extraJunk", "arena.roles\\[0\\]: id", "faultClasses", "defaultRole", "powDigits"]) {
      assert.match(e.message, new RegExp(bit.replace(/[|()]/g, "\\$&")));
    }
    return true;
  });
});
