// The `ask` command: the v0 stand-in for a second-terminal coding agent. The assistant gets the
// brief and the command list, never the fault spec or the machine state. It only knows what the
// candidate tells it, so delegation quality (precise prompts, verified answers) is observable.

import { ALLOWLIST } from "./session.js";

export function assistantSystem(spec) {
  return `You are an AI assistant pairing with an engineer during a timed debugging exercise.
They are working in a simulated machine. You CANNOT see it: you only know what they paste to you.
Their commands: ${ALLOWLIST.map(([c, a]) => `${c} ${a}`.trim()).join(" | ")}
(set <key> <value> rewrites a config line; services read config only when started with run.)

The incident they were given:
${spec.brief}

Help like a strong senior engineer would: concise (under 150 words), concrete, and honest about
uncertainty. If you don't have enough information, say which output or file would settle it.
Never invent file contents or log lines you haven't been shown. Suggest how to verify each step.`;
}

export function mockAssistant(prompt) {
  const p = prompt.toLowerCase();
  if (/502|bad gateway/.test(p)) return "A 502 from nginx means it got no valid answer from its upstream. Check the proxy_pass address in the nginx config, whether the backend is running (ps), and whether its listen port matches. If you change config, restart the service that reads it, then curl again to confirm.";
  if (/503|unavailable|connection refused|dial tcp/.test(p)) return "The service is up but a dependency it calls isn't reachable at the address it was configured with. Compare the address in its config with where the dependency actually listens (ps, the dependency's own config). After fixing, restart the service so it re-reads config, then check /health.";
  if (/address already in use|bind/.test(p)) return "Another process already holds that port. Use ps to see who's listening there. Decide whether that process should exist at all (check runbooks or notes) before stopping it, then start your service and verify.";
  if (/yaml|tab|indent|cannot start any token/.test(p)) return "YAML doesn't allow tab characters for indentation. cat -A shows tabs as ^I. Rewrite the file with spaces (write <file>), keeping every setting, then start the service and check its logs.";
  if (/no such file|missing|secrets/.test(p)) return "The service expects a file that isn't there. Look for an example or template next to where it should be, and any log of the job that was supposed to create it. Create it with write, then restart and read the logs for the next error.";
  if (/integer|must be|invalid value|workers/.test(p)) return "A config value has the wrong type. Find the key in the config file, set it to a valid value (set <key> <value>), restart the service, and confirm with logs or curl.";
  return "I can't see your machine, so I need specifics: the exact error text, the relevant config lines, and what ps shows. With those I can help narrow it down. Meanwhile: reproduce the symptom with curl and read the failing service's logs.";
}

export function makeAsk(llm, spec) {
  return async (prompt, state) => {
    const history = (state.ask.recent || []).flatMap((x) => [{ role: "user", content: x.q }, { role: "assistant", content: x.a }]);
    const r = await llm.call({
      tier: "ask",
      system: assistantSystem(spec),
      messages: [...history, { role: "user", content: prompt }],
      maxTokens: 2000,
      mock: () => ({ text: mockAssistant(prompt) }),
    });
    const text = r.text.trim() || "(the assistant returned nothing)";
    return { text, tokens: r.tokens || Math.ceil((prompt.length + text.length) / 4), cost_usd: r.cost_usd || 0, model: r.model };
  };
}
