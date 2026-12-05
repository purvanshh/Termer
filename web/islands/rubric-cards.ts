// The rubric cards' content, shared by the island and the static fallback the page generator writes:
// the six scores of the recorded session the hero replays, each with the command it cites.
import data from "../lib/api/mocks/sessions.json" with { type: "json" };
import type { DealItem } from "./rubric-copy.ts";

export { DEAL_HEADING, DEAL_LINE, type DealItem } from "./rubric-copy.ts";

const LABELS: Record<string, string> = {
  exploration: "Exploration", decomposition: "Decomposition", self_verification: "Self-verification",
  delegation_quality: "Delegation quality", recovery: "Recovery", root_cause_quality: "Root-cause quality",
};

export function dealCards(): DealItem[] {
  const s = data.sessions.find((x) => x.id === "ses_8f2c41")!;
  const log = data.logs.ses_8f2c41;
  return s.judge.rationale.map((r) => {
    let e = log.find((x) => x.seq === r.seq);
    // a citation on an output line shows the command that printed it
    if (e && e.type === "output") e = log.find((x) => x.seq === r.seq - 1);
    const command = !e ? "" : e.type === "ask_prompt" ? "ask nginx returns 502 and the log says connect() failed…" : e.content.split("\n")[0]!;
    return { dimension: LABELS[r.dimension]!, score: r.score, seq: r.seq, command, evidence: r.evidence };
  });
}
