# `samsung-remote-remap`

> Remaps the NETFLIX and Prime Video buttons on the Samsung TV remote to another app

Source Code: https://github.com/hobroker/samsung-remote-remap
Chart: https://bjw-s-labs.github.io/helm-charts/docs/app-template/

Polls the TV's local API (ports 8001/8002). When a remapped app (e.g. Netflix)
becomes the visible app, it launches the target app (e.g. Plex), waits until the
target is on screen, then closes the original app. A remapped app can't be used
on the TV, but apps you don't remap keep working.

No ingress or storage. It runs as a single replica with the `Recreate` strategy,
because two pods would both react to the same button.

## Installing/upgrading

```sh
# Register / update the Application resource
kubectl apply -f application.yaml

# Then sync the workload - via ArgoCD UI or:
argocd app sync samsung-remote-remap
```

### Manual Helm (without ArgoCD)

```sh
kubectl apply -f config
helm repo add bjw-s https://bjw-s-labs.github.io/helm-charts
helm repo update bjw-s
helm upgrade --install samsung-remote-remap bjw-s/app-template -f values.yaml
```

### Secrets & config

Every key in the Infisical folder `/samsung-remote-remap` is loaded into the
pod as an environment variable (via `infisical-samsung-remote-remap-secret`).
Enter values without quotes, since Infisical stores them exactly as typed:

| name           | required | description                                                                        |
| -------------- | -------- | ---------------------------------------------------------------------------------- |
| `TV_IP`        | yes      | TV address on the LAN, e.g. `192.168.50.61`                                        |
| `TV_TOKEN`     | yes      | Pairing token for the TV (see [Getting a token](#getting-a-token))                 |
| `REMAP`        | no       | Which buttons go where, e.g. `netflix=plex,prime=youtube` (default `netflix=plex`) |
| `POLL_SECONDS` | no       | Poll interval (default `0.7`)                                                      |

`REMAP` takes `source=target` rules separated by commas. Each side is a known
app name (`netflix`, `prime`, `disney`, `youtube`, `plex`) or a raw Tizen app
ID. See the
[app README](https://github.com/hobroker/samsung-remote-remap#choosing-what-to-remap)
for details and how to list app IDs.

The pod restarts automatically when the secret changes (Reloader).

### Getting a token

Run the image once without `TV_TOKEN` on any machine on the LAN, accept the
**Allow** prompt on the TV with the remote, and copy the token from the log:

```sh
docker run --rm -e TV_IP=192.168.50.61 ghcr.io/hobroker/samsung-remote-remap:latest
# WARNING Paired. Set this as TV_TOKEN to skip pairing next time: 12345678
```

If no prompt appears, enable it at TV Settings > General > External Device
Manager > Device Connect Manager > Access Notification.

## Metrics & health

The app serves Prometheus metrics and a health check on port `9090`:

- **`/metrics`**: a ServiceMonitor scrapes it every minute. Metrics are prefixed
  `samsung_remote_remap_` and cover redirects by outcome, launch attempts,
  switch duration and whether the TV is reachable. See the
  [app README](https://github.com/hobroker/samsung-remote-remap#metrics) for the
  full list.
- **`/healthz`**: the liveness probe. It returns `503` once the poll loop has
  gone 120 seconds without completing an iteration, and Kubernetes restarts the
  pod. A TV that's off doesn't fail it.

## Troubleshooting

```sh
kubectl logs -n default deployment/samsung-remote-remap -f
# INFO netflix opened -> switching to plex
# INFO plex is on screen (attempt 1)
```
