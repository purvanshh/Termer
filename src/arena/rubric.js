// The process rubric (PRD §9.2). Two layers:
//
//   ANCHORS  the six dimensions with their 1/3/5 anchors. Human-owned: the improver agent may
//            never edit these. Changing them is a rubric version bump and a golden-set re-check.
//   CLAUSES  supplementary guidance retrieved per trajectory (hybrid BM25 + dense, fused with RRF).
//            The improver agent proposes edits to these, which are shadow-tested against human
//            labels before anyone promotes them.

import { sha256, stableStringify } from "./util.js";

export const DIMENSIONS = ["exploration", "decomposition", "self_verification", "delegation_quality", "recovery", "root_cause_quality"];
export const PRIMARY = ["exploration", "self_verification", "root_cause_quality"];

export const LABELS = {
  exploration: "Exploration",
  decomposition: "Decomposition",
  self_verification: "Self-verification",
  delegation_quality: "Delegation quality",
  recovery: "Recovery",
  root_cause_quality: "Root-cause quality",
};

export const ANCHORS = {
  exploration: {
    1: "Acts immediately; changes things before inspecting anything.",
    3: "Inspects some files or state before changing anything.",
    5: "Reads config, checks services, reproduces the error and forms a hypothesis before the first edit.",
  },
  decomposition: {
    1: "Shotgun edits: random or unrelated changes.",
    3: "A few targeted checks, but jumps between them without a clear order.",
    5: "Isolates variables; ordered, targeted checks; splits the problem into clear sub-problems.",
  },
  self_verification: {
    1: "Declares done without checking; never submits or checks after changes.",
    3: "Checks only at the end (a single submit after all changes).",
    5: "Checks after each meaningful change (curl, logs, ps or submit) and re-checks after acting on ask output.",
  },
  delegation_quality: {
    1: "Vague prompts with no context; copies answers blindly; never verifies them.",
    3: "Gives some context; occasionally checks the assistant's output.",
    5: "Precise prompts with error text and constraints; verifies every answer against the shell; catches wrong suggestions.",
  },
  recovery: {
    1: "Repeats the same failing action; never changes strategy.",
    3: "Eventually changes approach after repeated failure.",
    5: "Recognises dead ends early, backtracks, and states or acts on a revised hypothesis.",
  },
  root_cause_quality: {
    1: "Symptom patch or hardcode; wrong or missing explanation.",
    3: "Fix works; explanation is partial or describes the symptom.",
    5: "Fix addresses the mechanism; explanation names the cause (not the symptom) and notes tradeoffs or follow-ups.",
  },
};

export const DEFAULT_WEIGHTS = {
  exploration: 1.25, decomposition: 1, self_verification: 1.25, delegation_quality: 1, recovery: 1, root_cause_quality: 1.5,
};
