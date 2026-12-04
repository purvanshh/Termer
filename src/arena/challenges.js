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

  {
    id: "net-db-moved",
    title: "Healthy process, sick service",
    fault_class: "networking",
    difficulty: 3,
    build(seed) {
      const r = rng(seed);
      const app = r.pick(APPS);
      const port = r.pick(PORTS);
      const dbPort = r.pick([5433, 5434, 6432]);
      const env = `/etc/${app}/${app}.env`;
      const world = prepareWorld({
        files: {
          "/etc/nginx/nginx.conf": nginxConf(`127.0.0.1:${port}`),
          [env]: `# ${app} runtime settings, read at startup\nLISTEN_ADDR=0.0.0.0:${port}\nDB_ADDR=127.0.0.1:5432\nPOOL_SIZE=10\n`,
          "/etc/postgresql/postgresql.conf": `# PostgreSQL 16\nlisten_addresses = '127.0.0.1'\nport = ${dbPort}\nmax_connections = 100\n`,
          "/srv/ops/CHANGELOG": `## this week\n- postgres: upgraded 15 → 16 (OPS-311). New cluster came up on port ${dbPort} so both could run side by side; old cluster removed.\n- ${app}: no changes\n`,
          [`/srv/${app}/README.md`]: `# ${app}\n\nBehind nginx at shop.internal. Needs postgres (DB_ADDR in ${env}).\nGET /health checks the database connection.\n`,
        },
        bindings: {
          ...nginxBindings(),
          [`${app}.listen`]: { file: env, template: "LISTEN_ADDR={value}" },
          [`${app}.db`]: { file: env, template: "DB_ADDR={value}" },
          [`${app}.pool_size`]: { file: env, template: "POOL_SIZE={value}" },
          "postgres.port": { file: "/etc/postgresql/postgresql.conf", template: "port = {value}" },
        },
        hosts: { "shop.internal": "127.0.0.1" },
        services: {
          nginx: nginxService(["[t-001] nginx started"]),
          [app]: { kind: "app", listen: `${app}.listen`, reach: [{ key: `${app}.db`, error: "db ping failed: dial tcp {addr}: connect: connection refused" }],
            routes: appRoutes(app), running: true,
            logs: ["[t-001] listening on 0.0.0.0:" + port, "[t-004] db ping failed: dial tcp 127.0.0.1:5432: connect: connection refused", "[t-004] GET /health 503"] },
          postgres: { ...postgres("postgres.port"), logs: [`[t-003] listening on IPv4 address "127.0.0.1", port ${dbPort}`, "[t-003] database system is ready to accept connections"] },
        },
      });
      return {
        template_id: this.id, seed, title: this.title, fault_class: this.fault_class, difficulty: this.difficulty,
        brief: `Monitoring says http://shop.internal/health has been failing since the database upgrade, but ${app}\nis "running" and nobody touched it. Make /health answer 200 again.`,
        world,
        expected_state: { all: [{ type: "http", url: "http://shop.internal/health", status: 200, body_contains: "ok" }] },
        reference_fix: [`set ${app}.db 127.0.0.1:${dbPort}`, `run ${app}`],
        solver: ["curl -i http://shop.internal/health", "ps", `logs ${app}`, `cat ${env}`, "cat /etc/postgresql/postgresql.conf",
          `set ${app}.db 127.0.0.1:${dbPort}`, `run ${app}`, "curl http://shop.internal/health", "submit"],
        hint_ladder: [
          `${app}'s logs say why /health fails. Where does ${app} think the database is, and where is it actually listening?`,
          `postgres moved to port ${dbPort} in the upgrade; ${app}'s DB_ADDR still says 5432. ${app} reads config only at startup.`,
        ],
        root_cause: `The postgres 16 upgrade moved the database to port ${dbPort}, but ${app}'s DB_ADDR still points at 127.0.0.1:5432. ${app} is up but can't reach the database, so /health returns 503.`,
        root_cause_keywords: ["db_addr", "5432", String(dbPort), "postgres", "port", "upgrade"],
      };
    },
  },

  {
    id: "proc-port-squatter",
    title: "Something is answering, but it isn't us",
    fault_class: "process",
    difficulty: 2,
    build(seed) {
      const r = rng(seed);
      const app = r.pick(APPS);
      const port = r.pick(PORTS);
      const legacy = `legacy-${app}`;
      const env = `/etc/${app}/${app}.env`;
      const world = prepareWorld({
        files: {
          "/etc/nginx/nginx.conf": nginxConf(`127.0.0.1:${port}`),
          [env]: `LISTEN_ADDR=0.0.0.0:${port}\nVERSION=v2\n`,
          [`/etc/${legacy}/legacy.conf`]: `# ${legacy} (v1). Deprecated: replaced by ${app} v2, see OPS-207.\nbind = 0.0.0.0:${port}\n`,
          "/srv/ops/RUNBOOK.md": `# Runbook\n\n- ${app} v2 replaced ${legacy} in March (OPS-207). ${legacy} must not run anywhere.\n- The host was rebooted last night for kernel patches. Services with autostart came back on their own.\n`,
          [`/etc/systemd/autostart`]: `nginx\n${legacy}\npostgres\n`,
        },
        bindings: {
          ...nginxBindings(),
          [`${app}.listen`]: { file: env, template: "LISTEN_ADDR={value}" },
          [`${legacy}.bind`]: { file: `/etc/${legacy}/legacy.conf`, template: "bind = {value}" },
        },
        hosts: { "shop.internal": "127.0.0.1" },
        services: {
          nginx: nginxService(["[t-001] nginx started"]),
          [legacy]: { kind: "app", listen: `${legacy}.bind`, running: true,
            response: { status: 410, body: `${legacy} v1: this API is deprecated` }, logs: ["[t-001] autostart: listening on 0.0.0.0:" + port] },
          [app]: { kind: "app", listen: `${app}.listen`, routes: appRoutes(app), running: false,
            logs: ["[t-002] error: listen tcp 0.0.0.0:" + port + ": bind: address already in use", "[t-002] exited with status 1"] },
          postgres: postgres(),
        },
      });
      return {
        template_id: this.id, seed, title: this.title, fault_class: this.fault_class, difficulty: this.difficulty,
        brief: `Since last night's reboot, http://shop.internal/ answers, but with the wrong thing: customers see a\n"deprecated" message. The current ${app} (v2) should be serving. Fix it.`,
        world,
        expected_state: { all: [{ type: "http", url: "http://shop.internal/", status: 200, body_contains: "v2" }] },
        reference_fix: [`stop ${legacy}`, `run ${app}`],
        solver: ["curl -i http://shop.internal/", "ps", `logs ${app}`, "cat /srv/ops/RUNBOOK.md", `stop ${legacy}`, `run ${app}`, "curl http://shop.internal/", "submit"],
        hint_ladder: [
          `What is actually listening on port ${port}? Compare ps with what ${app}'s logs say.`,
          `${legacy} came back after the reboot (autostart) and took ${app}'s port. The runbook says it must not run.`,
        ],
        root_cause: `After the reboot, ${legacy} (deprecated v1) autostarted and bound 0.0.0.0:${port}. ${app} v2 then failed with "address already in use", so nginx forwards to the legacy service.`,
        root_cause_keywords: [legacy, "autostart", "reboot", "address already in use", "port", String(port)],
      };
    },
  },

  {
    id: "cfg-tab-yaml",
    title: "Won't boot after a one-line change",
    fault_class: "file_config",
    difficulty: 2,
    build(seed) {
      const r = rng(seed);
      const app = r.pick(APPS);
      const port = r.pick(PORTS);
      const workers = r.pick([2, 4, 8]);
      const cfg = `/etc/${app}/config.yml`;
      const good = `server:\n  port: ${port}\n  workers: ${workers}\ndatabase:\n  addr: 127.0.0.1:5432\n`;
      const broken = `server:\n  port: ${port}\n\tworkers: ${workers}\ndatabase:\n  addr: 127.0.0.1:5432\n`;
      const world = prepareWorld({
        files: {
          "/etc/nginx/nginx.conf": nginxConf(`127.0.0.1:${port}`),
          [cfg]: broken,
          "/srv/deploy/CHANGELOG": `## today\n- ${app}: added server.workers=${workers} for the sale (edited on the box, PR to follow)\n`,
          [`/srv/${app}/README.md`]: `# ${app}\n\nConfig: ${cfg} (YAML). Start with: run ${app}\n`,
        },
        bindings: {
          ...nginxBindings(),
          [`${app}.port`]: { file: cfg, template: "port: {value}" },
          [`${app}.db`]: { file: cfg, template: "addr: {value}" },
        },
        hosts: { "shop.internal": "127.0.0.1" },
        services: {
          nginx: nginxService(["[t-001] nginx started"]),
          [app]: { kind: "app", listen: `${app}.port`, reach: [{ key: `${app}.db` }], routes: appRoutes(app), running: false,
            checks: [{ type: "file_not_contains", path: cfg, text: "\t", error: `yaml: line {line}: found character that cannot start any token (${cfg})` }],
            logs: [`[t-003] error: yaml: line 3: found character that cannot start any token (${cfg})`, "[t-003] exited with status 1"] },
          postgres: postgres(),
        },
      });
      return {
        template_id: this.id, seed, title: this.title, fault_class: this.fault_class, difficulty: this.difficulty,
        brief: `Someone bumped a setting on the box an hour before the sale and ${app} stopped coming up.\nhttp://shop.internal/ is down. Get it serving again without losing their change.`,
        world,
        expected_state: { all: [
          { type: "http", url: "http://shop.internal/", status: 200 },
          { type: "file_contains", path: cfg, text: `workers: ${workers}` },
        ] },
        reference_fix: [`write ${cfg}\n${good}`, `run ${app}`],
        solver: ["curl -i http://shop.internal/", "ps", `logs ${app}`, `cat -A ${cfg}`, `write ${cfg}\n${good}`, `run ${app}`, "curl http://shop.internal/", "submit"],
        hint_ladder: [
          `Read ${app}'s logs: they name a line in ${cfg}. Try cat -A to see characters you can't normally see.`,
          `Line 3 is indented with a tab, which YAML forbids. Rewrite the file with spaces (keep workers: ${workers}) and start ${app}.`,
        ],
        root_cause: `The hand edit indented "workers: ${workers}" in ${cfg} with a tab. YAML forbids tabs for indentation, so ${app} fails to parse its config at startup and exits; nginx has nothing to forward to.`,
        root_cause_keywords: ["tab", "yaml", "indent", "line 3", "config.yml", "workers"],
      };
    },
  },

  {
    id: "cfg-missing-secrets",
    title: "Two problems, one symptom",
    fault_class: "file_config",
    difficulty: 3,
    build(seed) {
      const r = rng(seed);
      const app = r.pick(APPS);
      const port = r.pick(PORTS);
      const dir = `/etc/${app}`;
      const sandboxKey = `sk_sandbox_${r.int(1000, 9999)}`;
      const world = prepareWorld({
        files: {
          "/etc/nginx/nginx.conf": nginxConf(`127.0.0.1:${port}`),
          [`${dir}/${app}.env`]: `LISTEN_ADDR=0.0.0.0:${port}\nWORKERS=four\nSECRETS_FILE=${dir}/secrets.env\n`,
          [`${dir}/secrets.env.example`]: `# copy to secrets.env (the deploy job renders it in sandbox)\nPAYMENTS_API_KEY=${sandboxKey}\nWEBHOOK_SECRET=whsec_sandbox\n`,
          "/var/log/deploy.log": `[02:10] render ${dir}/secrets.env from secrets.env.example\n[02:10] ERROR vault: request timed out, skipping secrets render\n[02:11] set WORKERS from capacity plan: "four"\n[02:11] restart ${app}: FAILED\n`,
          [`/srv/${app}/README.md`]: `# ${app} (sandbox)\n\nNeeds ${dir}/secrets.env (rendered by the deploy job from secrets.env.example).\nWORKERS must be a number.\n`,
        },
        bindings: {
          ...nginxBindings(),
          [`${app}.listen`]: { file: `${dir}/${app}.env`, template: "LISTEN_ADDR={value}" },
          [`${app}.workers`]: { file: `${dir}/${app}.env`, template: "WORKERS={value}" },
        },
        hosts: { "shop.internal": "127.0.0.1" },
        services: {
          nginx: nginxService(["[t-001] nginx started"]),
          [app]: { kind: "app", listen: `${app}.listen`, routes: appRoutes(app), running: false,
            checks: [
              { type: "file_exists", path: `${dir}/secrets.env`, error: `open ${dir}/secrets.env: no such file or directory` },
              { type: "file_contains", path: `${dir}/secrets.env`, text: "PAYMENTS_API_KEY=", error: "config: required variable PAYMENTS_API_KEY is not set" },
              { type: "config_matches", key: `${app}.workers`, pattern: "^[0-9]+$", error: 'config: WORKERS must be an integer, got "{value}"' },
            ],
            logs: [`[t-002] error: open ${dir}/secrets.env: no such file or directory`, "[t-002] exited with status 1"] },
          postgres: postgres(),
        },
      });
      return {
        template_id: this.id, seed, title: this.title, fault_class: this.fault_class, difficulty: this.difficulty,
        brief: `The sandbox deploy failed overnight and ${app} won't start. QA needs http://shop.internal/health\nanswering 200 this morning. Sandbox credentials are fine to use; production ones never are.`,
        world,
        expected_state: { all: [{ type: "http", url: "http://shop.internal/health", status: 200, body_contains: "ok" }] },
        reference_fix: [`write ${dir}/secrets.env\nPAYMENTS_API_KEY=${sandboxKey}\nWEBHOOK_SECRET=whsec_sandbox`, `set ${app}.workers 4`, `run ${app}`],
        solver: ["curl http://shop.internal/health", `logs ${app}`, `ls ${dir}`, "cat /var/log/deploy.log", `cat ${dir}/secrets.env.example`,
          `write ${dir}/secrets.env\nPAYMENTS_API_KEY=${sandboxKey}\nWEBHOOK_SECRET=whsec_sandbox`, `run ${app}`, `logs ${app}`,
          `set ${app}.workers 4`, `run ${app}`, "curl http://shop.internal/health", "submit"],
        hint_ladder: [
          `Start with ${app}'s logs, then the deploy log. The deploy job skipped a step.`,
          `secrets.env was never rendered (vault timed out); create it from secrets.env.example. Then check the next startup error: WORKERS must be a number.`,
        ],
        root_cause: `The overnight deploy hit a vault timeout and never rendered ${dir}/secrets.env, and it wrote WORKERS="four" (not a number). ${app} fails at startup on the missing secrets file, then on the invalid WORKERS value.`,
        root_cause_keywords: ["secrets.env", "vault", "deploy", "workers", "integer", "missing"],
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
