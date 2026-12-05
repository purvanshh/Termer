// ArenaSession: one Durable Object per candidate session.
//
// Single-writer semantics give us durable execution for free: working state lives in memory
// during a command; durable state is checkpointed to DO storage after every command, together
// with the command's event and the idempotency record. A dropped connection resumes from the last
// checkpoint, and a retried command (same client sequence number) returns the same answer
// instead of running twice (exactly-once).
//
// Storage keys: info, spec, state, last (idempotency), saga, ev:<seq> (the command log), and byok: the
// candidate's own API key, sealed, kept only until the session is judged (src/arena/byok.js).

import config from "../../termer.config.js";
import { createSession, handle, welcome, DEFAULT_LIMITS } from "./session.js";
import { makeLLM } from "./llm.js";
import { makeAsk } from "./assistant.js";
import { arenaSettings, sessionLimits } from "./settings.js";
import { flush, judgeAndStore, publish, shadowScore, learn } from "./pipeline.js";
import { insertEvents, now as nowIso } from "./db.js";
import { summaryOf } from "./pipeline.js";
import { finalCheck } from "./session.js";
import { aiEnv, aiLine, seal, unseal } from "./byok.js";

const SAGA_RETRIES = 5;

export class ArenaSession {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.mem = null;
    this.settings = arenaSettings(config, env);
  }

  async load() {
    if (!this.mem) {
      const m = await this.ctx.storage.get(["info", "spec", "state", "last"]);
      this.mem = { info: m.get("info"), spec: m.get("spec"), state: m.get("state"), last: m.get("last") };
    }
    return this.mem;
  }

  async fetch(request) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/init") return this.init(await request.json());
      if (url.pathname === "/cmd") return this.cmd(await request.json());
      if (url.pathname === "/state") return this.snapshot();
      if (url.pathname === "/purge") { await this.ctx.storage.deleteAlarm(); await this.ctx.storage.deleteAll(); this.mem = null; return Response.json({ ok: true }); }
      if (url.pathname === "/rejudge") return this.rejudge(await request.json().catch(() => ({})));
      return new Response("not found", { status: 404 });
    } catch (e) {
      console.log(JSON.stringify({ evt: "do_error", path: url.pathname, error: String(e?.stack || e).slice(0, 500) }));
      return new Response("Something went wrong on our side. Your progress is saved; try the command again.\n", { status: 500 });
    }
  }

  async init({ info, spec, byok }) {
    const m = await this.load();
    if (m.state) {
      if (m.state.closed) return Response.json({ ok: false, resumed: false, closed: true }, { status: 409 });
      return Response.json({ ok: true, resumed: true, welcome: this.welcomeText(m.spec, m.info) });
    }
    if (!spec) return Response.json({ ok: false, error: "no such session" }, { status: 404 });
    const state = createSession(spec, { startedAt: nowIso() });
    const deadline = Date.now() + this.settings.timeLimitMinutes * 60_000;
    const fullInfo = { ...info, deadline };
    const put = { info: fullInfo, spec, state };
    if (byok && info.ai === "byok" && this.env.TERMER_SECRET) put.byok = await seal(this.env.TERMER_SECRET, byok);
    else if (info.ai === "byok") fullInfo.ai = "deterministic";
    await this.ctx.storage.put(put);
    await this.ctx.storage.setAlarm(deadline);
    this.mem = { info: fullInfo, spec, state, last: null };
    return Response.json({ ok: true, resumed: false, welcome: this.welcomeText(spec, fullInfo) });
  }

  welcomeText(spec, info) {
    return `${welcome(spec, this.limits())}\n${aiLine(info?.ai || "deterministic", info?.ai_note)}`;
  }

  // The env and breaker scope this session's model calls use: the operator's, the candidate's key, or mock
  async ai() {
    const key = this.mem?.info?.ai === "byok" ? await unseal(this.env.TERMER_SECRET, await this.ctx.storage.get("byok")) : null;
    const { env, source } = aiEnv(this.env, key);
    return { env, isolated: source === "byok", source };
  }

  limits() {
    return { ...DEFAULT_LIMITS, ...sessionLimits(this.settings) };
  }

  async cmd({ input, cseq }) {
    const m = await this.load();
    if (!m.state) return new Response("No such session. Start a new one with: challenge\n", { status: 404 });
    // Exactly-once: a retry of the last command returns the stored answer.
    if (cseq && m.last && m.last.cseq === cseq) return new Response(m.last.body, { status: m.last.status, headers: { "x-termer-replayed": "1" } });
    if (m.state.closed) return new Response(this.receipt(), { status: 410 });
    if (m.state.seq >= 2000) {
      await this.close("command_limit");
      return new Response(`That's the command limit for one session. It has been saved for review.\n${this.receipt()}`, { status: 410 });
    }

    if (Date.now() > m.info.deadline) {
      await this.close("timeout");
      return new Response(`Time's up (${this.settings.timeLimitMinutes} minutes). Your session has been saved for review.\n\n${this.receipt()}`, { status: 410 });
    }

    const ai = await this.ai();
    const llm = makeLLM(ai.env, { isolated: ai.isolated });
    const r = await handle(m.state, input, { spec: m.spec, ask: makeAsk(llm, m.spec), limits: this.limits(), now: nowIso });
    let body = r.output ? r.output + "\n" : "";
    let status = 200;
    const put = { state: m.state };
    if (r.event) put[`ev:${String(r.event.seq).padStart(6, "0")}`] = r.event;
    if (r.closed) {
      m.state.final_pass = m.state.passed ? finalCheck(m.state, m.spec) : false;
      body = this.receipt();
      status = 410;
    }
    m.last = { cseq: cseq || null, body, status };
    put.last = m.last;
    await this.ctx.storage.put(put); // checkpoint: state + event + idempotency record, atomically

    if (r.event) this.ctx.waitUntil(insertEvents(this.env, m.info.sid, [r.event]).catch((e) => console.log(JSON.stringify({ evt: "event_write_deferred", error: String(e).slice(0, 200) }))));
    if (r.closed) await this.ctx.storage.setAlarm(Date.now() + 100);
    return new Response(body, { status });
  }

  receipt() {
    const { info } = this.mem;
    const lines = ["", "Session closed. Thank you.", "", `Receipt: ${config.idPrefix}-${info.sid.replace(/-/g, "").slice(0, 8).toUpperCase()}`];
    if (info.mode === "practice") {
      lines.push("", "Your practice report will be ready in about a minute:", `  curl -s ${info.origin}/arena/report/${info.sid}?t=${info.report_token}`);
    } else {
      lines.push("", "A human reviews every session before any decision. You won't see a score here:",
        "that's deliberate. You can ask the hiring team for a copy of your session log.");
    }
    lines.push(`Recordings are kept for ${this.settings.retentionDays} days.`, "");
    return lines.join("\n");
  }

  async close(reason) {
    const m = await this.load();
    if (m.state.closed) return;
    m.state.closed = true;
    m.state.close_reason = reason;
    m.state.final_pass = m.state.passed ? finalCheck(m.state, m.spec) : false;
    await this.ctx.storage.put({ state: m.state });
    await this.ctx.storage.setAlarm(Date.now() + 100);
  }

  async events() {
    const list = await this.ctx.storage.list({ prefix: "ev:" });
    return [...list.values()];
  }

  // The close saga. Alarms retry automatically; we track attempts ourselves for the retry budget.
  async alarm() {
    const m = await this.load();
    if (!m.state) return;
    if (!m.state.closed) {
      if (Date.now() >= m.info.deadline) await this.close("timeout");
      return;
    }
    const saga = (await this.ctx.storage.get("saga")) || { step: "flush", attempts: 0 };
    if (saga.step === "done") return;
    const events = await this.events();
    const ctx = { sid: m.info.sid, info: m.info, spec: m.spec, state: m.state, events, settings: this.settings };
    try {
      if (saga.step === "flush") {
        await flush(this.env, m.info.sid, events);
        saga.step = "judge";
        await this.ctx.storage.put("saga", saga);
      }
      if (saga.step === "judge") {
        // a candidate's key gets one judge attempt: a retry could charge them again, so a failure falls
        // back to the heuristic judge (and the key is deleted below)
        if (saga.attempts >= 1 && m.info.ai === "byok") await this.ctx.storage.delete("byok");
        const forceHeuristic = saga.attempts >= SAGA_RETRIES - 1;
        const ai = await this.ai();
        const { result, deferred } = await judgeAndStore(this.env, { ...ctx, forceHeuristic, ai });
        await publish(this.env, { sid: m.info.sid, info: m.info, state: m.state, result, deferred, judgeFailed: forceHeuristic });
        saga.step = "learn";
        saga.status = result.status;
        await this.ctx.storage.put("saga", saga);
        await this.ctx.storage.delete("byok"); // judged: the candidate's key is no longer needed
        ctx.result = result;
      }
      if (saga.step === "learn") {
        if (!ctx.result) ctx.result = { status: saga.status };
        await shadowScore(this.env, ctx).catch(() => []);
        await learn(this.env, { info: m.info, state: m.state });
        saga.step = "done";
        saga.finished_at = nowIso();
        await this.ctx.storage.put("saga", saga);
      }
    } catch (e) {
      saga.attempts++;
      saga.last_error = String(e?.message || e).slice(0, 300);
      await this.ctx.storage.put("saga", saga);
      console.log(JSON.stringify({ evt: "saga_retry", session_id: m.info.sid, step: saga.step, attempts: saga.attempts, error: saga.last_error }));
      if (saga.attempts <= SAGA_RETRIES) await this.ctx.storage.setAlarm(Date.now() + Math.min(300_000, 5000 * 2 ** saga.attempts));
      else await this.ctx.storage.delete("byok");
    }
  }

  async snapshot() {
    const m = await this.load();
    if (!m.state) return Response.json({ ok: false }, { status: 404 });
    const saga = await this.ctx.storage.get("saga");
    return Response.json({ info: m.info, state: { ...m.state, world: undefined }, summary: summaryOf(m.state, m.spec), saga, spec: m.spec });
  }

  // Replay: re-judge the stored log (e.g. after a judge promotion), without touching the session.
  async rejudge({ heuristic = false } = {}) {
    const m = await this.load();
    if (!m.state?.closed) return Response.json({ ok: false, error: "session is still active" }, { status: 409 });
    const events = await this.events();
    const ctx = { sid: m.info.sid, info: m.info, spec: m.spec, state: m.state, events, settings: this.settings };
    const { result, deferred } = await judgeAndStore(this.env, { ...ctx, forceHeuristic: heuristic });
    await publish(this.env, { sid: m.info.sid, info: m.info, state: m.state, result, deferred });
    return Response.json({ ok: true, status: result.status, overall: result.overall, judge: result.judge });
  }
}
