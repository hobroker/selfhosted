# `homepage`

> A modern, highly customizable application dashboard with service integrations

Source Code: https://github.com/gethomepage/homepage
Chart: https://bjw-s-labs.github.io/helm-charts/docs/app-template/

Served on the apex domain: <https://hobroker.me>.

## Installing/upgrading

```sh
# Register / update the Application resource
kubectl apply -f application.yaml

# Then sync the workload - via ArgoCD UI or:
argocd app sync homepage
```

### Manual Helm (without ArgoCD)

```sh
kubectl apply -f config
helm repo add bjw-s https://bjw-s-labs.github.io/helm-charts
helm repo update bjw-s
helm upgrade --install homepage bjw-s/app-template -f values.yaml
```

## Configuration

All Homepage config (`settings.yaml`, `services.yaml`, `widgets.yaml`, …) is
inlined in `values.yaml` under `configMaps.config.data` and mounted into
`/app/config`. Editing it and pushing rolls the pod — no storage to manage.

`config/rbac.yaml` binds a read-only ClusterRole to the chart-created `homepage`
ServiceAccount, which powers the cluster/node widget and the per-service status
dots (`podSelector: app.kubernetes.io/instance=<app>`). Node/pod CPU and memory
need `metrics-server`; without it those numbers stay empty.

## DNS

`hobroker.me` itself (not just `*.hobroker.me`) must resolve to Traefik
(`192.168.50.201`). A wildcard DNS record or AdGuard rewrite for
`*.hobroker.me` does **not** match the bare domain — add one for
`hobroker.me` too.

If the hostname changes, update `HOMEPAGE_ALLOWED_HOSTS` in `values.yaml` —
Homepage rejects requests for hosts not listed there.
