// Built-in challenge templates. Each one is a function of a seed, so every session can get
// its own variant (service names, ports) of the same fault: that stops answers leaking
// between candidates while keeping difficulty comparable.
//
// These are also the static fallback when the generator agent fails or is out of budget.
// Every template must pass the same validation the generator's output does (see validate.js).

import { rng } from "./util.js";
import { prepareWorld } from "./world.js";

const APPS = ["shop-api", "orders", "catalog", "ledger", "checkout", "billing"];
const PORTS = [3000, 4000, 5000, 7000, 8000, 8080, 9000];

function nginxConf(upstream, host = "shop.internal") {
  return `# managed by ops. Reload: run nginx
events {}
http {
  server {
    listen 80;
    server_name ${host};
    location / {
      proxy_pass http://${upstream};
      proxy_set_header Host $host;
    }
  }
}
`;
}

const nginxBindings = (file = "/etc/nginx/nginx.conf") => ({
  "nginx.upstream": { file, template: "proxy_pass http://{value};" },
  "nginx.listen": { file, template: "listen {value};" },
});

const nginxService = (logs = []) => ({
  kind: "proxy", listen: "nginx.listen", upstream: "nginx.upstream", running: true, logs,
});

const appRoutes = (app, version = "v2") => ({
  "/": { status: 200, body: `${app} ${version}: ok` },
  "/health": { status: 200, body: `{"status":"ok","service":"${app}"}` },
});

const postgres = (listen = "127.0.0.1:5432") => ({ kind: "db", listen, running: true, http: false, logs: ["[t-010] database system is ready to accept connections"] });

export const TEMPLATES = [
  {
    id: "net-edge-502",
    title: "502 at the edge",
    fault_class: "networking",
    difficulty: 2,
    build(seed) {
      const r = rng(seed);
      const app = r.pick(APPS);
      const port = r.pick(PORTS);
      const bad = port + r.pick([1, 10, 81]);
      const env = `/etc/${app}/${app}.env`;
      const world = prepareWorld({
        files: {
          "/etc/nginx/nginx.conf": nginxConf(`127.0.0.1:${bad}`),
          [env]: `# ${app} runtime settings, read at startup\nLISTEN_ADDR=0.0.0.0:${port}\nDB_ADDR=127.0.0.1:5432\nLOG_LEVEL=info\n`,
          [`/srv/${app}/README.md`]: `# ${app}\n\nServes the storefront API behind nginx (shop.internal → nginx :80 → ${app}).\nSettings live in ${env}. Start it with: run ${app}\nHealth check: GET /health\n`,
          "/srv/deploy/CHANGELOG": `## last night's deploy\n- ${app}: moved to the standard port from the env file (LISTEN_ADDR). Old port: ${bad}.\n- ${app}: restarted as part of the deploy\n- nginx: no changes\n`,
        },
        bindings: {
          ...nginxBindings(),
          [`${app}.listen`]: { file: env, template: "LISTEN_ADDR={value}" },
          [`${app}.db`]: { file: env, template: "DB_ADDR={value}" },
          [`${app}.log_level`]: { file: env, template: "LOG_LEVEL={value}" },
        },
        hosts: { "shop.internal": "127.0.0.1" },
        services: {
          nginx: nginxService(["[t-009] nginx started", "[t-001] connect() failed (111: Connection refused) while connecting to upstream"]),
          [app]: { kind: "app", listen: `${app}.listen`, reach: [{ key: `${app}.db` }], routes: appRoutes(app), running: false,
            logs: ["[t-005] deploy: stopping for upgrade", "[t-005] received SIGTERM, shutting down"] },
          postgres: postgres(),
        },
      });
      return {
        template_id: this.id, seed, title: this.title, fault_class: this.fault_class, difficulty: this.difficulty,
        brief: `After last night's deploy, http://shop.internal/ returns 502 Bad Gateway. Customers can't check out.\nFind out why and fix it. The storefront and its /health endpoint should both answer 200.`,
        world,
        expected_state: { all: [
          { type: "http", url: "http://shop.internal/", status: 200 },
          { type: "http", url: "http://shop.internal/health", status: 200, body_contains: "ok" },
        ] },
        reference_fix: [`set nginx.upstream 127.0.0.1:${port}`, `run ${app}`, "run nginx"],
        solver: ["curl -i http://shop.internal/", "ps", "cat /etc/nginx/nginx.conf", `cat ${env}`, "logs nginx",
          `set nginx.upstream 127.0.0.1:${port}`, `run ${app}`, "run nginx", "curl http://shop.internal/health", "submit"],
        hint_ladder: [
          "A 502 from nginx means nothing answered at its upstream address. What does nginx proxy to, and is anything listening there? (ps, cat)",
          `${app} is stopped, and nginx's proxy_pass port doesn't match ${app}'s LISTEN_ADDR. Fix both, and remember services only read config when they start.`,
        ],
        root_cause: `nginx proxies to 127.0.0.1:${bad}, but the deploy moved ${app} to port ${port} (LISTEN_ADDR in ${env}) and left ${app} stopped. Nothing answers at the upstream, so nginx returns 502.`,
        root_cause_keywords: ["upstream", "port", String(port), String(bad), "proxy_pass", "stopped"],
      };
    },
  },
];

export function templateById(id) {
  return TEMPLATES.find((t) => t.id === id);
}

export function instantiate(templateId, seed) {
  const t = templateById(templateId);
  if (!t) throw new Error(`unknown template ${templateId}`);
  return t.build(seed);
}
