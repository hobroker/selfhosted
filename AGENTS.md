# AGENTS.md

Operating manual for coding agents working in this repo. Context lives in the
repo docs and is loaded on demand.

> **Use progressive disclosure:** start here, then read only the doc(s) routed
> for the task. Do not load all docs upfront.

## Rule 1 — Session startup

- Read this file first.
- Before changing code or config in an area, read the doc(s) routed to it in
  the table below.

## Rule 2 — Routing table

| Task / code domain                                                     | Read before changing                                    |
| ---------------------------------------------------------------------- | ------------------------------------------------------- |
| Adding a new app, templates, app README format, PR process             | `CONTRIBUTING.md` (relevant section)                    |
| Editing an existing app (`values.yaml`, `application.yaml`, `config/`) | `apps/<category>/<app>/README.md` and `values.yaml`     |
| Root app-of-apps, sync waves, bootstrap                                | `bootstrap/system.yaml` and Rules below                 |
| Conventions (chart, secrets, storage, ingress)                         | Rules below and `CONTRIBUTING.md` § Adding a new App    |
| Regenerating `README.md` Apps tables / catalog tool                    | `packages/catalog/` and run `npm run generate`          |
| Checking/fixing Argo CD drift from master                              | `packages/argocd-drift/` and run `npm run argocd-drift` |
| CI, manifest validation, Helm template checks                          | `.github/workflows/` and `scripts/helm-validate.sh`     |
| Triaging/fixing Trivy vulnerability reports                            | `.claude/skills/trivy-remediation/SKILL.md`             |
| Deploying on the cluster, watching a rollout                           | Deploy and inspect below                                |

When you add, rename, or remove a doc or convention, update this table and the
routes that point to it.

## Rule 3 — Keep docs in sync

Before finishing a task, in the same change:

1. Update `CONTRIBUTING.md` if the app README format, categories, templates,
   or PR process changed.
2. Update `README.md` via `npm run generate` — never edit the `## Apps`
   tables by hand.
3. Update this file if a route, rule, or command changed.

Docs that disagree with the code are bugs. Fix them, do not work around them.

## Commands

```shell
npm install          # install dependencies
npm run lint         # ESLint across the repo (root + packages)
npm run lint:fix     # auto-fix lint issues
npm run format       # Prettier on all files
npm run format:check # check formatting without writing
npm run typecheck    # TypeScript type-check all packages
npm run test         # Vitest unit tests
npm run generate     # regenerate the apps table in README.md
npm run generate -- --check  # verify README is up to date (CI)
```

`scripts/helm-validate.sh` renders every `app-template` app's `values.yaml`
and validates the result (needs `helm` and `kubeconform`).

`npm run argocd-drift -- [--apply] [--context <context>] [git-ref]` compares
live Argo CD Applications and their sync state with the Application manifests
on `git-ref` (default: `origin/master`). Pass `--apply` to `kubectl apply`
drifted Application manifests (existing apps only). It needs `kubectl`; pass
`--context` or set `KUBECTL_CONTEXT` to target a non-current context.

Validate before finishing, matching the change:

- Docs/README/catalog: `npm run format:check` and
  `npm run generate -- --check`; run lint, typecheck, and tests too if
  `packages/` changed.
- `values.yaml`, `config/`, or `application.yaml`: `npm run format:check`, and
  `scripts/helm-validate.sh` when `helm` and `kubeconform` are available.
- Before a PR, run all local CI checks:
  `npm run format:check && npm run lint && npm run typecheck && npm run test && npm run generate -- --check`
  (kubeconform and Helm validation run in CI; see `.github/workflows/ci.yml`).

## Repo map

- `apps/<category>/<app>/` — one dir per app: `application.yaml` (ArgoCD), `values.yaml` (Helm), `README.md` (doc-generator input), optional `config/` (PVs, Infisical secrets, kustomization).
- `bootstrap/system.yaml` — root app-of-apps deploying `apps/system` in sync-wave order.
- `packages/catalog/` — TypeScript CLI that generates the `README.md` apps table.
- `packages/argocd-drift/` — TypeScript CLI that reports/applies drift between live Argo CD Applications and `origin/master`.
- `scripts/helm-validate.sh` — renders and validates app-template manifests.
- `.github/workflows/` — CI: format, lint, typecheck, tests, kubeconform, helm-validate, docs check.

Full tree, categories, and file templates: `CONTRIBUTING.md` § Project Structure and § Adding a new App.

## Rules

- **Chart**: use an app's upstream Helm chart when it is a good fit; otherwise default workload apps to `bjw-s-labs/app-template`. System apps keep the upstream chart named in their `application.yaml`. Don't add custom charts.
- **Auto-sync**: every app sets `syncPolicy.automated: {}`; pushing to `master` deploys, so don't merge half-finished changes. `syncOptions` tune how a sync applies, not whether it runs; without `automated` an app syncs manually only.
- **Application resources aren't auto-synced**: new apps and `application.yaml` changes (e.g. chart `targetRevision` bumps) need `kubectl apply -f apps/<cat>/<app>/application.yaml`. System apps in the wave are the exception — the root app-of-apps applies their `application.yaml`.
- **App README**: line 1 is `` # `<app-name>` `` and must match the directory name exactly (or `npm run generate` logs an error and may produce wrong output); line 2 is a `> ` description; include a `Source Code:` line. Full format: `CONTRIBUTING.md` § App README format. The `README.md` `## Apps` tables are generated — always run `npm run generate`.
- **Secrets**: injected by the [Infisical operator](https://infisical.com/docs/integrations/platforms/kubernetes) via `InfisicalSecret` manifests in `config/` (usually `config/infisical-<app>-secret.yaml`). Secrets must already exist in Infisical (project `kira`, env `prod`, path `/<app>`) before deploying, or the container fails to start — check pod events with `kubectl describe pod`. Reference the Kubernetes Secret from `values.yaml` under `controllers.main.containers.main.env[].valueFrom.secretKeyRef`.
- **Cross-app CRDs**: a resource whose CRD is installed by another Application (e.g. Prometheus Operator `ServiceMonitor`/`PrometheusRule`/`PodMonitor`, `InfisicalSecret`) must set `argocd.argoproj.io/sync-options: SkipDryRunOnMissingResource=true` on the resource, or `SkipDryRunOnMissingResource=true` in the Application `spec.syncPolicy.syncOptions` when the chart does not expose resource annotations. Order system apps' sync waves so CRD-owning apps (e.g. `infisical-operator`) sync before dependents — see `CONTRIBUTING.md` § Adding a new App.
- **Storage**: host paths `/var/local/<app>` (config/db) and `/mnt/nebula` (media/NAS); StorageClass uses `Retain` reclaim policy.
- **Ingress**: all apps use Traefik; domain pattern `<app>.hobroker.me`.

## Deploy and inspect

1. Edit `values.yaml` or `config/` and commit/push → ArgoCD auto-syncs.
2. Sync immediately: ArgoCD UI → app → Sync, or `argocd app sync <app-name>`.
3. Watch rollout: `kubectl rollout status deploy/<app> -n default`.

System apps (metallb, infisical-operator, longhorn, traefik, reloader, tuppr)
auto-sync in sync-wave order via `bootstrap/system.yaml` and come up before
workload apps.
Apply it once after bootstrapping ArgoCD:
`kubectl apply -f bootstrap/system.yaml`. (`argocd` and `rancher` are excluded
from the wave — apply their Application manually, then they auto-sync.)

```shell
kubectl get pods -A                      # all pods, all namespaces
kubectl get pods -n default              # app pods
kubectl logs -n default <pod>            # pod logs
kubectl describe pod -n default <pod>    # events + config
kubectl apply -f apps/<cat>/<app>/application.yaml  # deploy an app
npm run argocd-drift               # check live Applications vs origin/master
npm run argocd-drift -- --apply    # apply drifted Application manifests
kubectl get ingress -A                   # check Traefik routes
kubectl get secret -n default            # list secrets
```

## CI and PRs

CI runs Prettier, ESLint, typecheck, Vitest, kubeconform, Helm render
validation, and `npm run generate -- --check`. PR titles must follow
conventional commits (`feat(<app>): …`, `fix(<app>): …`, `chore(<app>): …`);
the **Semantic PR** check validates the title only (`.github/semantic.yml`).
Branch, fork, and PR steps: `CONTRIBUTING.md` § Opening a Pull Request.
