# Selfhosted

[![CI](https://github.com/hobroker/selfhosted/actions/workflows/ci.yml/badge.svg)](https://github.com/hobroker/selfhosted/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Run your own media server, backups, monitoring, automation, and more — on hardware you control. This repository contains a collection of self-hosted apps, deployable on any Kubernetes cluster via [Helm](https://helm.sh/) or [ArgoCD](https://argo-cd.readthedocs.io/).

> [!NOTE]
> **Personal Setup:** This repository reflects a personal homelab setup. Domains, host paths, and secret names are specific to this environment. If you're adapting it for your own use, update the `values.yaml` in each app you deploy.

## Table of Contents

- [Overview](#overview)
- [Prerequisites](#prerequisites)
- [Getting Started](#getting-started)
  - [1. Set up a Kubernetes cluster](#1-set-up-a-kubernetes-cluster)
  - [2. Clone this repo](#2-clone-this-repo)
  - [3. Bootstrap ArgoCD (optional)](#3-bootstrap-argocd-optional)
  - [4. Deploy an app](#4-deploy-an-app)
- [How It Works](#how-it-works)
- [System App Order](#system-app-order)
- [Host Directories](#host-directories)
- [Secrets](#secrets)
- [Deploying an App](#deploying-an-app)
- [Apps](#apps)
  - [Automation](#automation)
  - [Backup](#backup)
  - [Development](#development)
  - [Media](#media)
  - [Monitoring](#monitoring)
  - [Network](#network)
  - [System](#system)
- [Troubleshooting](#troubleshooting)
- [References](#references)
- [Contributing](#contributing)

## Overview

**<!-- stats:start -->34 self-hosted apps across 7 categories<!-- stats:end -->**, all deployed with GitOps. Apps use their upstream Helm chart where it fits, falling back to a shared chart otherwise. The stack:

- **[Kubernetes](https://kubernetes.io/)** — runs everything (distribution-agnostic: Talos, k3s, …)
- **[bjw-s app-template](https://bjw-s-labs.github.io/helm-charts/docs/app-template/)** — the shared Helm chart for apps without a suitable upstream chart, so configs stay consistent
- **[ArgoCD](https://argo-cd.readthedocs.io/)** — GitOps controller; continuously syncs this repo to the cluster
- **[Traefik](https://traefik.io/)** — ingress / reverse proxy (`<app>.<domain>`)
- **[Infisical](https://infisical.com/)** — injects secrets into pods at deploy time
- **[Reloader](https://github.com/stakater/Reloader)** — restarts pods when their config or secrets change

Every app lives in `apps/<category>/<app>/` with its own Helm values, ArgoCD manifest, and README. Browse the full list under [Apps](#apps).

## Prerequisites

- A Kubernetes cluster (any distribution — [Talos](https://www.talos.dev/), [k3s](https://k3s.io/), etc.)
- [Helm](https://helm.sh/docs/intro/install/) — Kubernetes package manager
- [kubectl](https://kubernetes.io/docs/tasks/tools/) — Kubernetes CLI
- [ArgoCD](https://argo-cd.readthedocs.io/en/stable/getting_started/) — optional GitOps controller (see [apps/system/argocd](apps/system/argocd))
- [Node.js](https://nodejs.org/) + npm — optional, for regenerating the [Apps](#apps) table (see [CONTRIBUTING.md](CONTRIBUTING.md))

## Getting Started

### 1. Set up a Kubernetes cluster

Bring up any Kubernetes cluster and export a working kubeconfig. If this is your first cluster, [k3s](https://k3s.io/) is the easiest way to start:

```sh
curl -sfL https://get.k3s.io | sh -
```

[Talos](https://www.talos.dev/), kind, and other distributions work just as well.

### 2. Clone this repo

```sh
git clone https://github.com/hobroker/selfhosted.git
cd selfhosted
```

### 3. Bootstrap ArgoCD (optional)

ArgoCD watches this Git repo and syncs changes from it to your cluster — no manual `helm install` needed. It also provides a web UI to monitor and manage all your deployments. See [apps/system/argocd](apps/system/argocd) for bootstrap instructions.

### 4. Deploy an app

> On a fresh cluster, bring up the [system apps](#system-app-order) first (storage, ingress, secrets) — workload apps depend on them.

Pick an app and follow its `README.md` — each one has copy-paste commands for both ArgoCD and plain Helm. For example, to deploy [Syncthing](apps/backup/syncthing) with ArgoCD:

```sh
kubectl apply -f apps/backup/syncthing/application.yaml
```

Prefer plain Helm? Each app's README lists the exact `helm upgrade --install` commands. Apps install from a remote chart — `app-template` or an upstream chart where suitable, never a local one — so there's no `helm install <path>`. See [Deploying an App](#deploying-an-app) for details.

## How It Works

```mermaid
flowchart LR
    dev([git push]) --> repo[(Git repo)]
    repo -->|watches & syncs| argo[ArgoCD]
    argo -->|applies Helm manifests| cluster{{Kubernetes cluster}}
    infisical[Infisical] -. injects secrets .-> cluster
    storage[(Host / NFS storage)] -. mounts volumes .-> cluster
    cluster --> apps[Apps]
    user([You]) -->|request| traefik[Traefik]
    traefik -->|routes by domain| apps
```

In short: you push a change, ArgoCD applies the updated Helm charts to your cluster, and Traefik routes each incoming request to the right app by domain. Infisical injects secrets into pods at deploy time, and volumes are mounted from the host or NFS.

This is simplified — real external access also depends on your DNS and (if enabled) TLS setup.

Not using ArgoCD? You can install any app directly with Helm (`helm upgrade --install`) — the same `values.yaml` drives both paths.

## System App Order

System apps must be running before any workload apps. A root **app-of-apps** ([`bootstrap/system.yaml`](bootstrap/system.yaml)) handles this — apply it once and ArgoCD deploys every system app in [sync-wave](https://argo-cd.readthedocs.io/en/stable/user-guide/sync-waves/) order, waiting for each wave to become healthy before starting the next:

```sh
kubectl apply -f bootstrap/system.yaml
```

The resulting order (apps in the same wave deploy in parallel):

1. [metallb](apps/system/metallb) — load balancer (assigns external IPs)
2. [longhorn](apps/system/longhorn) · [traefik](apps/system/traefik) — persistent storage + ingress
3. [infisical-operator](apps/system/infisical-operator) — secret injection
4. [reloader](apps/system/reloader) — rolling restarts on config/secret changes
5. [tuppr](apps/system/tuppr) — automated Talos Linux and Kubernetes upgrades

> Every app — system and workload alike — sets `syncPolicy.automated`, so ArgoCD deploys changes as soon as they are pushed; for system apps it also lets the app-of-apps drive them in order. Two system apps sit outside the wave and their Application is applied manually: [argocd](apps/system/argocd) (bootstrapped separately, manages itself) and [rancher](apps/system/rancher) (an optional management UI).

## Host Directories

Apps use host-mounted volumes for persistent data. The paths are defined in each app's `config/pv.yaml` and must exist on the host before deploying.

The defaults below reflect this homelab's setup — update them to match your own environment:

- `/var/local/<app>` — per-app config and database (hostPath on the node)
- `/mnt/nebula` — media library (movies, TV shows, downloads), mounted via NFS

To customize paths, edit the `config/pv.yaml` in each app you deploy.

Longhorn also provides a `longhorn-retain` StorageClass, whose `Retain` reclaim policy keeps your data even if a PVC is deleted — see [longhorn](apps/system/longhorn).

## Secrets

Secrets are managed via [Infisical](https://infisical.com/) using the [infisical-operator](apps/system/infisical-operator). Each app's `README.md` lists the required secrets and the Infisical secret name they are sourced from.

If you don't use Infisical, remove or skip every `InfisicalSecret` manifest in the app's `config/` (filenames vary — e.g. prometheus-operator uses `infisical-grafana-secret.yaml`) and its entry in `config/kustomization.yaml`, if present. With ArgoCD, commit that removal to a repository you control and point the Application's `repoURL` sources there before syncing; otherwise ArgoCD keeps reading the upstream `HEAD`. Then create Kubernetes Secrets manually — make sure the Secret names and keys match what the app's templates expect.

## Deploying an App

Before deploying any app, review its `values.yaml` and update domains, paths, and other environment-specific values to match your setup. Some apps contain hardcoded domains (e.g. `jellyfin.hobroker.me`) that must be changed.

Also make sure the required host directories ([Host Directories](#host-directories)) and secrets ([Secrets](#secrets)) exist first — a missing secret prevents the container from starting; check pod events with `kubectl describe pod <pod>`.

Each app's `README.md` includes instructions for both **ArgoCD** and **plain Helm** deployment, along with any extra steps required (secrets, host volumes, config files).

**Quick start with ArgoCD:**

```sh
kubectl apply -f apps/<category>/<name>/application.yaml
```

Then sync it in the ArgoCD UI or with `argocd app sync <name>`.

## Apps

<!-- apps:start -->

### Automation

| App                                                          | Description                                                                        | Source Code                                        |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------- | -------------------------------------------------- |
| [hermes](apps/automation/hermes)                             | Personal AI agent that connects to messaging platforms and runs tasks autonomously | <https://github.com/NousResearch/hermes-agent>     |
| [n8n](apps/automation/n8n)                                   | Workflow automation platform                                                       | <https://github.com/n8n-io/n8n>                    |
| [openclaw](apps/automation/openclaw)                         | AI assistant that connects to messaging platforms and executes tasks autonomously  | <https://github.com/openclaw/openclaw>             |
| [samsung-remote-remap](apps/automation/samsung-remote-remap) | Remaps the NETFLIX and Prime Video buttons on the Samsung TV remote to another app | <https://github.com/hobroker/samsung-remote-remap> |

### Backup

| App                                | Description                                             | Source Code                                |
| ---------------------------------- | ------------------------------------------------------- | ------------------------------------------ |
| [backrest](apps/backup/backrest)   | A web-accessible backup solution built on top of restic | <https://github.com/garethgeorge/backrest> |
| [syncthing](apps/backup/syncthing) | Continuous file synchronization                         | <https://github.com/syncthing/syncthing>   |

### Development

| App                                                 | Description                                                        | Source Code                                         |
| --------------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------- |
| [code-server](apps/development/code-server)         | VS Code running on a remote server, accessible through the browser | <https://github.com/linuxserver/docker-code-server> |
| [http-https-echo](apps/development/http-https-echo) | App that echoes request data as JSON (useful for debugging)        | <https://github.com/mendhak/docker-http-https-echo> |

### Media

| App                                     | Description                                                                               | Source Code                                    |
| --------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------- |
| [bazarr](apps/media/bazarr)             | Companion application to Sonarr and Radarr that manages and downloads subtitles.          | <https://github.com/morpheus65535/bazarr>      |
| [fileflows](apps/media/fileflows)       | File processing application                                                               | <https://github.com/revenz/FileFlows>          |
| [flaresolverr](apps/media/flaresolverr) | Proxy server to bypass Cloudflare protection                                              | <https://github.com/FlareSolverr/FlareSolverr> |
| [jellyfin](apps/media/jellyfin)         | An open-source media server                                                               | <https://github.com/jellyfin/jellyfin>         |
| [plex](apps/media/plex)                 | A media server that organizes and streams video and audio content across devices.         | <https://www.plex.tv/>                         |
| [prowlarr](apps/media/prowlarr)         | Indexer manager/proxy built on the popular \*arr stack to integrate with various PVR apps | <https://github.com/Prowlarr/Prowlarr>         |
| [qbittorrent](apps/media/qbittorrent)   | Bittorrent client with a feature rich Web UI for remote access                            | <https://github.com/qbittorrent/qBittorrent>   |
| [radarr](apps/media/radarr)             | A movie tracking and automation tool that downloads movies as they become available.      | <https://github.com/Radarr/Radarr>             |
| [recyclarr](apps/media/recyclarr)       | Automatically sync TRaSH Guide settings to Radarr and Sonarr.                             | <https://github.com/recyclarr/recyclarr>       |
| [seerr](apps/media/seerr)               | A modern media request and discovery tool.                                                | <https://github.com/seerr-team/seerr>          |
| [sonarr](apps/media/sonarr)             | A TV series tracking and automation tool for downloading episodes as they air.            | <https://github.com/Sonarr/Sonarr>             |
| [tautulli](apps/media/tautulli)         | A monitoring and analytics tool for Plex                                                  | <https://github.com/Tautulli/Tautulli>         |
| [threadfin](apps/media/threadfin)       | An M3U proxy for Kernel/Plex/Jellyfin/Emby based on xTeVe                                 | <https://github.com/Threadfin/Threadfin>       |

### Monitoring

| App                                                        | Description                                                                                                | Source Code                                                  |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| [grafana-backup](apps/monitoring/grafana-backup)           | Cron job to backup Grafana settings by using the Grafana API                                               | <https://github.com/ysde/grafana-backup-tool>                |
| [prometheus-operator](apps/monitoring/prometheus-operator) | Operator that manages Prometheus, Grafana, and related monitoring components in K8s                        | <https://github.com/prometheus-operator/prometheus-operator> |
| [scraparr](apps/monitoring/scraparr)                       | Prometheus Exporter for various components of the \*arr Suite.                                             | <https://github.com/thecfu/scraparr>                         |
| [trivy-operator](apps/monitoring/trivy-operator)           | Kubernetes-native security scanner for vulnerabilities, misconfigurations, exposed secrets, and compliance | <https://github.com/aquasecurity/trivy-operator>             |

### Network

| App                                     | Description                                      | Source Code                                  |
| --------------------------------------- | ------------------------------------------------ | -------------------------------------------- |
| [adguardhome](apps/network/adguardhome) | A network-wide DNS ad blocker and privacy filter | <https://github.com/AdguardTeam/AdGuardHome> |

### System

| App                                                  | Description                                                                            | Source Code                                |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------ |
| [argocd](apps/system/argocd)                         | Declarative GitOps CD for Kubernetes                                                   | <https://github.com/argoproj/argo-cd>      |
| [infisical-operator](apps/system/infisical-operator) | Operator to fetch secrets from Infisical.                                              | <https://github.com/Infisical/infisical>   |
| [longhorn](apps/system/longhorn)                     | Cloud-native distributed block storage for Kubernetes.                                 | <https://github.com/longhorn/longhorn>     |
| [metallb](apps/system/metallb)                       | Layer 2 load balancer for bare-metal Kubernetes clusters                               | <https://github.com/metallb/metallb>       |
| [rancher](apps/system/rancher)                       | Container management platform                                                          | <https://github.com/rancher/rancher>       |
| [reloader](apps/system/reloader)                     | K8s controller that triggers rolling upgrades when ConfigMaps or Secrets change        | <https://github.com/stakater/Reloader>     |
| [traefik](apps/system/traefik)                       | HTTP reverse proxy and load balancer                                                   | <https://github.com/traefik/traefik>       |
| [tuppr](apps/system/tuppr)                           | Kubernetes controller for automated, orchestrated Talos Linux and Kubernetes upgrades. | <https://github.com/home-operations/tuppr> |

<!-- apps:end -->

---

## Troubleshooting

- **Pod stuck in `Pending`** — check that the PersistentVolume exists and the host directory has been created (`kubectl describe pod <name>` will show the exact error)
- **ArgoCD sync failed** — run `argocd app get <name>` or check the ArgoCD UI for error details
- **Ingress not reachable** — verify Traefik is running (`kubectl get pods -n kube-system`) and that your domain's DNS points to the cluster's external IP
- **Secrets missing** — ensure the Infisical operator is synced, or create the required Kubernetes Secrets manually (check the app's `README.md` for the expected Secret names)

## References

- [Helm docs](https://helm.sh/docs/) — Kubernetes package manager documentation
- [kubectl cheat sheet](https://kubernetes.io/docs/reference/kubectl/quick-reference/) — quick reference for common commands
- [k3s](https://k3s.io/) — lightweight Kubernetes distribution
- [Talos Linux](https://www.talos.dev/) — Kubernetes-focused Linux
- [ArgoCD](https://argo-cd.readthedocs.io/) — GitOps continuous delivery
- [Infisical](https://infisical.com/) — Secret management

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

Using a coding agent? Point it at [AGENTS.md](AGENTS.md) — the agent entrypoint that routes to the docs relevant to its task.

If you find this useful:

[![Buy Me A Coffee](https://www.buymeacoffee.com/assets/img/guidelines/download-assets-sm-2.svg)](https://www.buymeacoffee.com/hobroker)
