// The process section's words and sheet shape, shared by the island and the page generator.
export type SheetStep = {
  seq: number;
  kind: "cmd" | "ask" | "pass";
  text: string; // the command, the question, or the verdict
  out?: string; // the first line it printed
  fail?: boolean; // the output is an error (a 5xx)
  note?: string; // what the step shows about the engineer, on a leader line
  fix?: boolean; // the step that made the one-line change
};

export type Sheet = {
  session: string; // short id, e.g. 8f2c41
  challenge: string;
  fault: string;
  judge: string;
  events: number;
  commands: number;
  questions: number;
  diff: { file: string; del: string; add: string }; // the upstream port, before and after
  steps: SheetStep[];
  demo: string; // the main action's link, from the page
};

export const PROCESS_START = "Judge the process,";
export const PROCESS_END = "not the diff.";
export const PROCESS_LEAD =
  "Most hiring tools grade the final change. Termer reads the whole session: what they inspected, what they asked the assistant, and whether they checked its answer.";

const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];
const count = (n: number, one: string, many: string) => `${(WORDS[n] ?? String(n)).toLowerCase()} ${n === 1 ? one : many}`;

// "Ten commands and one question behind a one-line fix."
export function sheetHeading(s: Sheet) {
  const c = count(s.commands, "command", "commands");
  const q = s.questions ? ` and ${count(s.questions, "question", "questions")}` : "";
  return `${c[0]!.toUpperCase()}${c.slice(1)}${q} behind a one-line fix.`;
}
