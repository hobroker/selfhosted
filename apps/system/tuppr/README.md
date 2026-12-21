# `tuppr`

> Kubernetes controller for automated, orchestrated Talos Linux and Kubernetes upgrades.

Source Code: https://github.com/home-operations/tuppr
Chart: https://github.com/home-operations/tuppr/tree/main/charts/tuppr

## Prerequisites

Tuppr upgrades nodes over the Talos API, so the `tuppr-system` namespace must
be granted `os:admin` access in the machine config on **every** node (control
plane and workers):

```yaml
machine:
  features:
    kubernetesTalosAPIAccess:
      enabled: true
      allowedRoles:
        - os:admin
      allowedKubernetesNamespaces:
        - tuppr-system
```

Apply the updated machine config with `talosctl apply-config`, then verify the
API access config is present. The namespace in `allowedKubernetesNamespaces`
must match the release namespace exactly, or upgrade jobs cannot authenticate
to the Talos API.

## Installing/upgrading

```sh
# Register / update the Application resource
kubectl apply -f application.yaml

# Then sync the workload — via ArgoCD UI or:
argocd app sync tuppr
```

### Manual Helm (without ArgoCD)

Tuppr publishes its chart as an OCI artifact:

```sh
helm upgrade --install tuppr oci://ghcr.io/home-operations/charts/tuppr \
  --version 0.5.16 \
  --namespace tuppr-system --create-namespace \
  -f values.yaml
```

### Helm values

| chart   | values.yaml                                                                 |
| ------- | --------------------------------------------------------------------------- |
| `tuppr` | https://github.com/home-operations/tuppr/blob/main/charts/tuppr/values.yaml |

## Upgrade plans

Tuppr only upgrades when a `TalosUpgrade` and/or `KubernetesUpgrade` resource
exists — installing the controller does not change any node versions. The plans
are tracked in `config/` and applied by ArgoCD:

- `config/talos-upgrade.yaml` — edit `spec.talos.version` and merge to upgrade
  Talos. Bump one minor version at a time, in order.
- `config/kubernetes-upgrade.yaml` — edit `spec.kubernetes.version` and merge
  to upgrade Kubernetes. There is exactly one `KubernetesUpgrade` per cluster.

Both start at the currently running versions, so deploying tuppr does not
trigger an upgrade until you bump them. Because the Application auto-syncs from
`master`, merging a version bump starts the rollout after health checks pass.
Tuppr patches the node's `.machine.install.image` to the target image during an
upgrade — keep any out-of-band machine config copy in sync with the new tag.
For a local copy at `~/.talos/controlplane.yaml`, run
`./scripts/update-talos-controlplane.sh` to sync the Talos installer and
Kubernetes component image tags from the manifests above (override the path
with `TALOS_CONTROLPLANE`).

```sh
kubectl get talosupgrade -w
kubectl get kubernetesupgrade -w
```

Only one upgrade runs at a time cluster-wide. There may be many queued
`TalosUpgrade` plans, but exactly one `KubernetesUpgrade` per cluster. See the
[docs](https://tuppr.home-operations.com/) for health checks, parallel batches,
maintenance windows, hooks, notifications, and monitoring.
