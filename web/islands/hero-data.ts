// The landing hero's content, read from the engine-generated fixtures by the page generator and written
// into the page as JSON (the island bundle carries no fixtures): the recorded session the figure shows,
// the judge's citations the ink spotlight reveals, the live challenges on the runbook carousel and the
// rationale the judge's note types out.
import data from "../lib/api/mocks/sessions.json" with { type: "json" };

export type TermLine = { seq: number; kind: "cmd" | "out" | "fail" | "ask" | "reply" | "pass"; text: string };
export type Cite = { seq: number; dims: string; score: string };
export type HeroChallenge = { id: string; title: string; fault: "networking" | "process" | "file_config"; faultLabel: string; difficulty: number; brief: string; symptom: string };
export type HeroData = { session: string; challenge: string; lines: TermLine[]; cites: Cite[]; rationale: string[]; challenges: HeroChallenge[] };

const LABELS: Record<string, string> = {
  exploration: "Exploration", decomposition: "Decomposition", self_verification: "Self-verification",
  delegation_quality: "Delegation", recovery: "Recovery", root_cause_quality: "Root cause",
};
const LONG: Record<string, string> = { ...LABELS, delegation_quality: "Delegation quality", root_cause_quality: "Root-cause quality" };
const FAULT_LABEL = { networking: "Networking", process: "Process", file_config: "Config" } as const;

const firstSentence = (s: string) => {
  const flat = s.replace(/\s+/g, " ").trim();
  const m = flat.match(/^.*?[.!?](\s|$)/);
  return (m ? m[0] : flat).trim();
};

// a book page holds about a hundred characters: longer briefs end at a word, with an ellipsis
const clip = (s: string, n: number) => (s.length <= n ? s : s.slice(0, s.lastIndexOf(" ", n)).replace(/[,;:]$/, "") + "…");

export function heroData(): HeroData {
  const s = data.sessions.find((x) => x.id === "ses_8f2c41")!;
  const log = data.heroLog;
  const lines: TermLine[] = [];
  for (const e of log) {
    if (e.type === "cmd" && e.content.startsWith("explain")) break; // the session ends at the verifier
    const first = e.content.split("\n")[0]!.trimEnd();
    if (e.type === "cmd") lines.push({ seq: e.seq, kind: "cmd", text: first });
    else if (e.type === "ask_prompt") lines.push({ seq: e.seq, kind: "ask", text: "ask why does nginx return 502?" });
    else if (e.type === "ask_response") lines.push({ seq: e.seq, kind: "reply", text: "Restart nginx with run nginx, then curl again." });
    else if (e.type === "submit") {
      lines.push({ seq: e.seq, kind: "cmd", text: "submit" });
      lines.push({ seq: e.seq, kind: "pass", text: "PASS  The system is healthy." });
    } else if (e.type === "output") {
      const prev = log.find((x) => x.seq === e.seq - 1);
      if (prev?.content === "ps") for (const l of e.content.split("\n").slice(0, 4)) lines.push({ seq: e.seq, kind: "out", text: l });
      else lines.push({ seq: e.seq, kind: /50[0-9]|refused|failed/.test(first) ? "fail" : "out", text: first.replace(/\s+\(written to.*$/, "") });
    }
  }
  // two scores can cite one command: they share its margin note
  const bySeq = new Map<number, { dims: string[]; scores: number[] }>();
  for (const r of s.judge.rationale) {
    const c = bySeq.get(r.seq) ?? { dims: [], scores: [] };
    c.dims.push(LABELS[r.dimension]!);
    c.scores.push(r.score);
    bySeq.set(r.seq, c);
  }
  const cites = [...bySeq].map(([seq, c]) => ({ seq, dims: c.dims.join(" · "), score: c.scores.map((x) => `${x}/5`).join(" · ") }));
  const rationale = s.judge.rationale.map((r) => `${LONG[r.dimension]} ${r.score}/5. ${r.evidence} (#${r.seq})`);
  const challenges = data.challenges
    .filter((c): c is typeof c & { faultClass: keyof typeof FAULT_LABEL } => c.faultClass in FAULT_LABEL)
    .map((c) => ({
      id: c.id, title: c.title, fault: c.faultClass, faultLabel: FAULT_LABEL[c.faultClass], difficulty: c.difficulty,
      brief: clip(firstSentence(c.brief), 96), symptom: firstSentence(c.brief).replace(/^.*?, /, ""),
    }));
  return { session: s.id.replace("ses_", ""), challenge: data.challenges.find((c) => c.id === s.challengeId)!.title, lines, cites, rationale, challenges };
}
