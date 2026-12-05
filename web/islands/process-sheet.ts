// The process sheet's content, built by the page generator from the recorded session the hero replays: every
// step up to the verdict, the moments that show how the engineer worked marked on leader lines, and the one-line
// diff a take-home test would grade. The generator writes it into the page as JSON for the island, so the
// bundle carries no fixtures.
import data from "../lib/api/mocks/sessions.json" with { type: "json" };
import type { CommandEvent } from "../lib/api/types.ts";
import type { Sheet, SheetStep } from "./process-copy.ts";

export * from "./process-copy.ts";

const SESSION = "ses_8f2c41";

export function processSheet(demo: string): Sheet {
  const s = data.sessions.find((x) => x.id === SESSION)!;
  const ch = data.challenges.find((c) => c.id === s.challengeId)!;
  const log = data.heroLog as CommandEvent[];
  const submit = log.find((e) => e.type === "submit");
  const upto = log.filter((e) => !submit || e.seq <= submit.seq);
  const first = (t: string) => t.split("\n")[0]!.trim();
  // outputs as a reader scans them: the status, not the protocol; no trailing detail in brackets
  const short = (t: string) => first(t).replace(/^HTTP\/\d(\.\d)? /, "").replace(/\s+\(.*\)$/, "");
  const outOf = (seq: number) => upto.find((e) => e.seq === seq + 1 && e.type === "output");

  // what each moment shows (the same reading as the static timeline)
  const curls = upto.filter((e) => e.type === "cmd" && e.content.startsWith("curl"));
  const notes = new Map<number, string>();
  if (curls[0]) notes.set(curls[0].seq, "reproduced");
  const ask = upto.find((e) => e.type === "ask_prompt");
  if (ask) notes.set(ask.seq, "delegated");
  const recheck = curls.find((c) => ask && c.seq > ask.seq);
  if (recheck) notes.set(recheck.seq, "re-checked");
  const grep = upto.find((e) => e.type === "cmd" && e.content.startsWith("grep proxy_pass"));
  if (grep) notes.set(grep.seq, "new hypothesis");
  const set = upto.find((e) => e.type === "cmd" && e.content.startsWith("set "));
  if (set) notes.set(set.seq, "the fix");
  if (submit) notes.set(submit.seq, "verified");

  const steps: SheetStep[] = [];
  for (const e of upto) {
    if (e.type === "cmd") {
      const o = outOf(e.seq);
      steps.push({ seq: e.seq, kind: "cmd", text: first(e.content), out: o && short(o.content), fail: !!o && /\b5\d\d\b/.test(o.content), note: notes.get(e.seq), fix: e === set });
    } else if (e.type === "ask_prompt") {
      steps.push({ seq: e.seq, kind: "ask", text: "ask: 502, what first?", out: "restart nginx", note: notes.get(e.seq) });
    } else if (e.type === "submit") {
      steps.push({ seq: e.seq, kind: "pass", text: "submit", out: "PASS · the system is healthy", note: notes.get(e.seq) });
    }
  }

  const port = (t?: string) => t?.match(/:(\d+)/)?.[1] ?? "";
  return {
    session: SESSION.replace("ses_", ""),
    challenge: ch.title,
    fault: ch.faultClass,
    judge: "judge-1.1.0",
    events: log.length,
    commands: upto.filter((e) => e.type === "cmd").length,
    questions: upto.filter((e) => e.type === "ask_prompt").length,
    diff: {
      file: "nginx.conf",
      del: port(grep && outOf(grep.seq)?.content),
      add: port(set?.content),
    },
    steps,
    demo,
  };
}
