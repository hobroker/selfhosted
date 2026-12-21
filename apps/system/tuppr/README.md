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

Tuppr only upgrades when you create a `TalosUpgrade` and/or `KubernetesUpgrade`
resource — installing the controller does not change any node versions.
Examples (replace the versions with the targets you want; tuppr upgrades to
exactly the version specified and does not enforce Talos's sequential upgrade
path):

```yaml
apiVersion: tuppr.home-operations.com/v1alpha1
kind: TalosUpgrade
metadata:
  name: cluster
spec:
  talos:
    version: v1.14.8
---
apiVersion: tuppr.home-operations.com/v1alpha1
kind: KubernetesUpgrade
metadata:
  name: kubernetes
spec:
  kubernetes:
    version: v1.38.0
```

```sh
kubectl apply -f upgrades.yaml
kubectl get talosupgrade -w
kubectl get kubernetesupgrade -w
```

Only one upgrade runs at a time cluster-wide. There may be many queued
`TalosUpgrade` plans, but exactly one `KubernetesUpgrade` per cluster — edit its
`spec.kubernetes.version` to upgrade again. See the
[docs](https://tuppr.home-operations.com/) for health checks, parallel batches,
maintenance windows, hooks, notifications, and monitoring.
