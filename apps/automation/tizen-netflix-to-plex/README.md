# `tizen-netflix-to-plex`

> Makes the NETFLIX button on the Samsung TV remote open Plex instead

Source Code: https://github.com/hobroker/tizen-netflix-to-plex
Chart: https://bjw-s-labs.github.io/helm-charts/docs/app-template/

Polls the TV's local API (ports 8001/8002). When Netflix
becomes the visible app it launches Plex, waits until Plex is on screen, then
closes Netflix. While this runs, Netflix can't be used on the TV.

Outbound-only: no service, ingress or storage. It runs as a single replica
with the `Recreate` strategy, because two pods would both react to Netflix.

## Installing/upgrading

```sh
# Register / update the Application resource
kubectl apply -f application.yaml

# Then sync the workload - via ArgoCD UI or:
argocd app sync tizen-netflix-to-plex
```

### Manual Helm (without ArgoCD)

```sh
kubectl apply -f config
helm repo add bjw-s https://bjw-s-labs.github.io/helm-charts
helm repo update bjw-s
helm upgrade --install tizen-netflix-to-plex bjw-s/app-template -f values.yaml
```

### Secrets

The following environment variables are required and sourced from the `infisical-tizen-netflix-to-plex-secret`:

| name       | description                                                        |
| ---------- | ------------------------------------------------------------------ |
| `TV_IP`    | TV address on the LAN, e.g. `192.168.50.61`                        |
| `TV_TOKEN` | Pairing token for the TV (see [Getting a token](#getting-a-token)) |

The pod restarts automatically when the secret changes (Reloader).

### Getting a token

Run the image once without `TV_TOKEN` on any machine on the LAN, accept the
**Allow** prompt on the TV with the remote, and copy the token from the log:

```sh
docker run --rm -e TV_IP=192.168.50.61 ghcr.io/hobroker/tizen-netflix-to-plex:latest
# WARNING Paired. Set this as TV_TOKEN to skip pairing next time: 12345678
```

If no prompt appears, enable it at TV Settings > General > External Device
Manager > Device Connect Manager > Access Notification.

## Troubleshooting

```sh
kubectl logs -n default deployment/tizen-netflix-to-plex -f
# INFO Netflix opened -> switching to Plex
# INFO Plex is on screen (attempt 1)
```
