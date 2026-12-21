# Contributing

Using a coding agent? Start it at [`AGENTS.md`](AGENTS.md); it routes to the
relevant sections of this file and the repo docs.

## Project Structure

```
apps/
  <category>/           # automation, backup, development, media, monitoring, network, system
    <app>/
      application.yaml  # ArgoCD Application manifest
      values.yaml       # Helm values overrides (upstream chart if suitable, else bjw-s-labs/app-template)
      README.md         # Install instructions, secrets, host volumes — parsed by the doc generator
      config/           # Optional: extra manifests (ArgoCD applies this dir)
        pv.yaml                        # PersistentVolume (hostPath)
        infisical-<app>-secret.yaml    # secret reference via the Infisical operator
        kustomization.yaml             # optional: only if you use kustomize to apply config/
bootstrap/
  system.yaml           # root app-of-apps: deploys apps/system in sync-wave order
packages/
  catalog/              # TypeScript CLI that generates the apps table in the main README.md
  argocd-drift/         # TypeScript CLI that checks live Argo CD Applications against master
.github/workflows/
  ci.yml                # lint + typecheck + test + kubeconform manifest validation
  docs.yml              # checks `npm run generate` output is up to date
```

## Adding a new App

### 1. Create the app directory

```
apps/<category>/<app-name>/
```

Use an existing category (listed under Project Structure above) or add a new one.

### 2. Add the required files

**`application.yaml`** — ArgoCD Application manifest:

```yaml
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: <app-name>
  namespace: argocd
  finalizers:
    - resources-finalizer.argocd.argoproj.io
  labels:
    category: <category>
spec:
  project: default
  sources:
    - repoURL: https://github.com/hobroker/selfhosted.git
      targetRevision: HEAD
      path: apps/<category>/<app-name>/config
    - repoURL: https://bjw-s-labs.github.io/helm-charts
      chart: app-template
      targetRevision: 5.0.1 # match existing apps
      helm:
        valueFiles:
          - $values/apps/<category>/<app-name>/values.yaml
    - repoURL: https://github.com/hobroker/selfhosted.git
      targetRevision: HEAD
      ref: values
  destination:
    server: https://kubernetes.default.svc
    namespace: default
  revisionHistoryLimit: 3
  syncPolicy:
    automated: {}
    syncOptions:
      - CreateNamespace=true
      - ServerSideApply=true
```

> **Sync mode:** every app auto-syncs — ArgoCD deploys a change as soon as it
> lands in Git, because of the `syncPolicy.automated` block. Keep it. The
> `syncOptions` tune _how_ a sync applies, not _whether_ it runs; without
> `automated` the app would only sync manually.

> **System apps are different:** anything under `apps/system/` is auto-discovered
> by the root app-of-apps ([`bootstrap/system.yaml`](bootstrap/system.yaml)) via
> its `*/application.yaml` glob. To slot a new system app into the ordered
> bring-up, give it an `argocd.argoproj.io/sync-wave` annotation (choose a wave relative to the
> existing ones). To keep it out of the wave and deploy it manually — like
> `argocd` and `rancher` — add it to the root's `exclude` instead.

> **CRDs installed by another app:** if an app's chart or `config/` manifests
> create a custom resource whose CRD is installed by a different Application
> (for example Prometheus Operator `ServiceMonitor`, `PrometheusRule`, or
> `PodMonitor`, or an `InfisicalSecret`), add
> `argocd.argoproj.io/sync-options: SkipDryRunOnMissingResource=true` to the
> resource — or set `SkipDryRunOnMissingResource=true` in the Application's
> `spec.syncPolicy.syncOptions` when the chart does not expose resource
> annotations. Otherwise Argo CD's pre-sync dry run fails while the CRD is
> missing. The annotation only skips the dry run; the CRD must still exist
> before the resource is applied, so order system apps' sync waves in
> `bootstrap/system.yaml` so CRD-owning apps (like `infisical-operator`) sync
> before their dependents.

**`values.yaml`** — your Helm values overrides for the app's chart
(`controllers`, `containers`, `service`, `persistence`, `ingress`, …). Use the
upstream project's Helm chart when it is a good fit; otherwise use the
`app-template` chart shown in the template above. See the
[app-template docs](https://bjw-s-labs.github.io/helm-charts/docs/app-template/)
and the [fully-commented values reference](https://github.com/bjw-s-labs/helm-charts/blob/main/charts/library/common/values.yaml)
for every option, and any existing app under `apps/` for a working example.

**`README.md`** — must follow the format below exactly, as it is parsed by the doc generator.

**`config/` (optional)** — extra manifests for apps that need a host volume or
secrets. ArgoCD applies everything in this directory.

`config/pv.yaml` — a hostPath `PersistentVolume` + `PersistentVolumeClaim`. App
config/db lives at `/var/local/<app-name>`; media/NAS volumes instead use NFS to
`/mnt/nebula`. The PVC binds the PV by `volumeName`:

```yaml
apiVersion: v1
kind: PersistentVolume
metadata:
  name: <app-name>-config-pv
spec:
  capacity:
    storage: 1Gi
  accessModes:
    - ReadWriteOnce
  persistentVolumeReclaimPolicy: Retain
  storageClassName: ""
  hostPath:
    path: /var/local/<app-name>
    type: DirectoryOrCreate
---
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: <app-name>-config-pvc
  namespace: default
spec:
  accessModes:
    - ReadWriteOnce
  storageClassName: ""
  volumeName: <app-name>-config-pv
  resources:
    requests:
      storage: 1Gi
```

`config/infisical-<app-name>-secret.yaml` — maps Infisical secrets (project slug
`kira`, env `prod`, path `/<app-name>`) into a Kubernetes Secret. Reference the
resulting secret from `values.yaml` via `env[].valueFrom.secretKeyRef`. The
secrets must already exist in Infisical, or the pod will CrashLoopBackOff:

```yaml
apiVersion: secrets.infisical.com/v1alpha1
kind: InfisicalSecret
metadata:
  name: infisical-<app-name>-secret
  namespace: default
spec:
  resyncInterval: 60
  authentication:
    universalAuth:
      secretsScope:
        projectSlug: kira
        envSlug: prod
        secretsPath: "/<app-name>"
        recursive: true
      credentialsRef:
        secretName: universal-auth-credentials
        secretNamespace: infisical-operator-system
  managedKubeSecretReferences:
    - secretName: infisical-<app-name>-secret
      secretNamespace: default
      creationPolicy: "Owner"
      secretType: Opaque
      template:
        includeAllSecrets: true
```

`config/kustomization.yaml` — only needed if you apply `config/` with kustomize:

```yaml
resources:
  - pv.yaml
  - infisical-<app-name>-secret.yaml
```

### 3. App README format

The doc generator reads three fields from each app's `README.md`:

```markdown
# `<app-name>`

> <one-line description>

Source Code: <url>
```

- **Line 1** — name in backticks, must match the directory name exactly
- **Line 2** — description starting with `> `
- **`Source Code:`** — a line with this exact prefix followed by the upstream URL

The rest of the README is free-form. Use it to document install steps, required secrets, and host volumes. See any existing app for reference.

### 4. Update the main README

The `Apps` tables in `README.md` are auto-generated. After editing an app's `README.md`, regenerate them with:

```shell
npm run generate
```

This also runs automatically as a pre-commit hook whenever a `apps/**/README.md` is staged.

### 5. Register the app with ArgoCD

Once merged, apply the Application once — from then on, changes to its
`values.yaml` and `config/` auto-sync:

```shell
kubectl apply -f apps/<category>/<app-name>/application.yaml
```

The `Application` resource itself isn't synced from Git, so re-run this whenever
you change `application.yaml` (for example a chart `targetRevision` bump).
System apps in the sync wave are the exception — the root app-of-apps applies
them.

## Opening a Pull Request

1. Fork the repo and clone your fork
2. Create a branch from `master`
3. Make your changes
4. Run the same checks CI does: `npm run lint`, `npm run format`,
   `npm run typecheck`, `npm run test`, and `npm run generate -- --check`
   (manifests are additionally validated with kubeconform in CI)
5. Push your branch and open a PR targeting `master`

Give the PR a **conventional-commit title** (e.g. `feat(<app>): add <app>`,
`fix(<app>): …`, `chore(<app>): …`) — the **Semantic PR** check validates the
title and fails the PR otherwise.

## Keeping Docs in Sync

When you change a convention, the app README format, categories, or the PR process, update every doc that states it in the same change: this file, `AGENTS.md` (which `CLAUDE.md` imports), and `README.md` where it applies. `AGENTS.md` is the agent entrypoint and should route to this file rather than duplicate its templates.
