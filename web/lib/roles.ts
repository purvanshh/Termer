// One typed config for every role Termer hires for: the fault classes its challenges draw from and the
// default weights of the six process dimensions in the overall score (a weighted mean of the dimensions
// that apply). A role created in the app starts from these and can be adjusted.
//
// Only three fault classes run on the v0 backend. The others are the roadmap: shown with a
// "Coming soon" badge and never selectable.
import type { Dimension, FaultClass, RoleType } from "@/lib/api/types";

export const LIVE_FAULTS = ["networking", "process", "file_config"] as const satisfies readonly FaultClass[];
export type LiveFault = (typeof LIVE_FAULTS)[number];
export const isLive = (f: FaultClass): f is LiveFault => (LIVE_FAULTS as readonly string[]).includes(f);

export const FAULTS: Record<FaultClass, { label: string; example: string }> = {
  networking: { label: "Networking", example: "nginx proxies to a port nothing listens on; a service can't reach its database after a migration" },
  process: { label: "Process", example: "a deprecated service autostarts after a reboot and takes the new one's port" },
  file_config: { label: "File and config", example: "a tab in YAML stops a service booting; a deploy never rendered a secrets file" },
  dependency: { label: "Dependency", example: "a lockfile drifts and a transitive package breaks the build" },
  build: { label: "Build", example: "a bundler config change ships an empty chunk to production" },
  pipeline: { label: "Pipeline", example: "a scheduled job writes duplicates after a retry" },
  schema: { label: "Schema", example: "a migration renames a column a downstream view still reads" },
  query: { label: "Query", example: "a report times out after an index is dropped" },
  service_mesh: { label: "Service mesh", example: "an mTLS policy blocks traffic between two namespaces" },
  environment: { label: "Environment", example: "a training job picks up the wrong CUDA runtime" },
  gpu_alloc: { label: "GPU allocation", example: "jobs queue forever because a node advertises no GPUs" },
};

type Weights = Record<Dimension, number>;

export const ROLES: Record<RoleType, { label: string; short: string; faults: FaultClass[]; weights: Weights; why: string }> = {
  backend: {
    label: "Backend engineer", short: "Backend",
    faults: ["networking", "process", "file_config"],
    weights: { exploration: 1.0, decomposition: 1.0, self_verification: 1.3, delegation_quality: 1.0, recovery: 1.0, root_cause_quality: 1.3 },
    why: "Backend work fails in production, so checking a fix and finding the real cause count most.",
  },
  frontend: {
    label: "Frontend engineer", short: "Frontend",
    faults: ["file_config", "dependency", "build"],
    weights: { exploration: 1.0, decomposition: 1.3, self_verification: 1.1, delegation_quality: 1.0, recovery: 1.3, root_cause_quality: 1.0 },
    why: "Build and dependency faults reward splitting the problem and backing out of dead ends quickly.",
  },
  data: {
    label: "Data engineer", short: "Data",
    faults: ["pipeline", "schema", "query"],
    weights: { exploration: 1.2, decomposition: 1.1, self_verification: 1.3, delegation_quality: 0.9, recovery: 1.0, root_cause_quality: 1.2 },
    why: "Bad data passes silently, so verifying results outweighs speed of delegation.",
  },
  sre: {
    label: "SRE / DevOps", short: "SRE",
    faults: ["networking", "process", "service_mesh"],
    weights: { exploration: 1.3, decomposition: 1.0, self_verification: 1.2, delegation_quality: 0.9, recovery: 1.3, root_cause_quality: 1.2 },
    why: "Incidents start with reading the system and recovering when the first theory is wrong.",
  },
  ml: {
    label: "ML engineer", short: "ML",
    faults: ["environment", "dependency", "gpu_alloc"],
    weights: { exploration: 1.2, decomposition: 1.1, self_verification: 1.1, delegation_quality: 1.2, recovery: 1.0, root_cause_quality: 1.1 },
    why: "ML stacks lean on assistants for unfamiliar tooling, so prompt quality and verification carry more.",
  },
  fullstack: {
    label: "Full-stack engineer", short: "Full-stack",
    faults: ["networking", "file_config", "build"],
    weights: { exploration: 1.1, decomposition: 1.1, self_verification: 1.1, delegation_quality: 1.0, recovery: 1.1, root_cause_quality: 1.1 },
    why: "Balanced: full-stack work spans every layer, so no dimension leads.",
  },
};

export const ROLE_TYPES = Object.keys(ROLES) as RoleType[];

export const DIMENSION_LABELS: Record<Dimension, string> = {
  exploration: "Exploration",
  decomposition: "Decomposition",
  self_verification: "Self-verification",
  delegation_quality: "Delegation quality",
  recovery: "Recovery",
  root_cause_quality: "Root-cause quality",
};

export const DIMENSION_HELP: Record<Dimension, string> = {
  exploration: "Inspects before acting: reads config, checks services, reproduces the error.",
  decomposition: "Isolates variables and checks one thing at a time.",
  self_verification: "Checks after each change instead of declaring done.",
  delegation_quality: "Precise prompts to the assistant, and verifies what comes back. N/A if ask is never used.",
  recovery: "Notices a dead end early and changes approach.",
  root_cause_quality: "Fixes the mechanism, not the symptom, and explains why.",
};

export function weightedOverall(scores: Partial<Record<Dimension, number | "N/A">>, weights: Weights): number | null {
  let num = 0;
  let den = 0;
  for (const d of Object.keys(weights) as Dimension[]) {
    const v = scores[d];
    if (typeof v !== "number") continue;
    num += v * weights[d];
    den += weights[d];
  }
  return den ? Math.round((num / den) * 100) / 100 : null;
}
