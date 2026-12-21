# `trivy-operator`

> Kubernetes-native security scanner for vulnerabilities, misconfigurations, exposed secrets, and compliance

Source Code: https://github.com/aquasecurity/trivy-operator
Chart: https://github.com/aquasecurity/trivy-operator/tree/main/deploy/helm

## Installing/upgrading

```sh
# Register / update the Application resource
kubectl apply -f application.yaml

# Then sync the workload - via ArgoCD UI or:
argocd app sync trivy-operator
```

### Manual Helm (without ArgoCD)

```sh
helm repo add aquasecurity https://aquasecurity.github.io/helm-charts/
helm repo update aquasecurity
helm upgrade --install trivy-operator aquasecurity/trivy-operator \
  --namespace monitoring --create-namespace \
  -f values.yaml
```

### Helm values

| chart            | values.yaml                                                                      |
| ---------------- | -------------------------------------------------------------------------------- |
| `trivy-operator` | https://github.com/aquasecurity/trivy-operator/blob/main/deploy/helm/values.yaml |

### Notes

- Scans all namespaces except `kube-system`, `kube-public`, `kube-node-lease`, and `longhorn-system`.
- Results are stored as Kubernetes custom resources (`VulnerabilityReport`, `ConfigAuditReport`, `ExposedSecretReport`, `RbacAssessmentReport`, …).
- Metrics are scraped by Prometheus via the chart's `ServiceMonitor`; the [Trivy Operator Grafana dashboard](https://grafana.com/grafana/dashboards/17813) can be imported into Grafana.
- No secrets are required unless private registries are scanned.
