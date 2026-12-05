// The PowerShell client (src/termer.ps1 rendered by renderPowerShell): the config must arrive as data, never as code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import config from "../termer.config.js";
import { renderPowerShell, runCommandWindows } from "../src/render.js";

const TEMPLATE = readFileSync(new URL("../src/termer.ps1", import.meta.url), "utf8");
const ORIGIN = "https://termer.test";
const dataOf = (out) => JSON.parse(out.match(/= @'\n(.*)\n'@ \| ConvertFrom-Json/)[1]);

test("renders plain ASCII with the config as one JSON line", () => {
  const out = renderPowerShell(TEMPLATE, config, ORIGIN, { role: "" });
  assert.ok(!/[^\x00-\x7e]/.test(out), "non-ASCII would be mangled by PowerShell 5.1's default decoding");
  assert.ok(!out.includes("__CONFIG__") && !out.includes("__HEADER__"));
  assert.ok(!/^#: /m.test(out), "template notes are dropped");
  const d = dataOf(out);
  assert.equal(d.api, ORIGIN);
  assert.equal(d.questions.length, config.questions.length);
  assert.ok(d.pages.help.length > 0);
  assert.ok(d.title.includes("·"), "non-ASCII survives as a JSON escape");
});

test("config text can't close the here-string or run as code", () => {
  const evil = { ...config, pages: [...(config.pages || []), { command: "evil", body: "line\n'@\nRemove-Item -Recurse C:\\\n@'" }] };
  const out = renderPowerShell(TEMPLATE, evil, ORIGIN, { role: "" });
  const lines = out.split("\n");
  assert.equal(lines.filter((l) => l.startsWith("'@")).length, 1, "only the template's own terminator starts a line with '@");
  assert.ok(!lines.some((l) => l.startsWith("Remove-Item")));
  assert.deepEqual(dataOf(out).pages.evil, ["line", "'@", "Remove-Item -Recurse C:\\", "@'"]);
});

test("role links carry the role and the Windows run command", () => {
  const out = renderPowerShell(TEMPLATE, config, ORIGIN, { role: "backend" });
  const d = dataOf(out);
  assert.equal(d.role, "backend");
  assert.equal(d.run, "irm https://termer.test/r/backend/ps | iex");
  assert.equal(runCommandWindows(ORIGIN, ""), "irm https://termer.test/ps | iex");
});

test("never calls exit (under iex it would close the candidate's window)", () => {
  assert.ok(!/^\s*exit\b/m.test(TEMPLATE) && !/[;{]\s*exit\b/.test(TEMPLATE));
});
