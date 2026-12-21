---
name: trivy-remediation
description: Investigate and fix container vulnerability findings from Trivy Operator in the Kubernetes cluster. Use when asked to show, triage, clear, or remediate critical, high, medium, low, or unknown Trivy vulnerabilities, or when stale vulnerability reports, image tag bumps, or Argo CD drift affect vulnerability cleanup.
---

# Trivy Remediation

Trivy Operator runs in this cluster and stores findings as `aquasecurity.github.io`
`VulnerabilityReport` resources. Raw report counts are misleading: reports outlive
old ReplicaSets and removed containers, and live Argo CD Applications can lag the
manifests in this repo. Follow this workflow instead of trusting the summary alone.

## 1. Snapshot the active findings

Run the bundled summarizer against the target cluster context:

```sh
python3 .claude/skills/trivy-remediation/scripts/trivy-report.py \
  --context talos --severity CRITICAL,HIGH
```

Useful variants:

- `--severity all` to include medium/low/unknown
- `--show-stale` to list excluded reports and why they were excluded
- `--json` for machine-readable output
- `--details` to print every active CVE

The script groups reports by workload/image, deduplicates multi-container rows,
marks fixability from `fixedVersion`, and separates reports that no longer match
running pods. Always check its "stale reports" section before clearing anything.

## 2. Clear genuinely stale reports

Only delete a report when the script proves it is stale: the owning ReplicaSet has
`replicas=0`/is gone, no running pods exist for that workload, or the reported
container is not in the running pods. Do not delete reports just because an image
tag is old; verify the running pod first.

```sh
kubectl delete vulnerabilityreports.aquasecurity.github.io -n <ns> <report-name>
```

After replacing a drifted workload, Trivy may keep reports for containers that no
longer exist. Remove those stale reports after the rollout completes. Do not
assume a report reflects the currently running image: compare
`.report.artifact.tag` and `.report.updateTimestamp` with the live pod spec. If a
report is old for the same workload, wait for the next scan or trigger a rescan
rather than treating old data as current.

## 3. Check repo and live desired state before touching images

Trivy findings often come from chart drift that is already fixed in Git but not in
the cluster:

```sh
npm run argocd-drift -- --context <context>
argocd app get <app> -o json
argocd app manifests <app>
kubectl get application <app> -n argocd -o json
```

Remember: `apps/*/*/application.yaml` changes are not auto-applied by the root
app-of-apps. Apply the manifest after confirming the diff, then sync and watch the
rollout:

```sh
kubectl apply -f apps/<category>/<app>/application.yaml
argocd app sync <app>
kubectl rollout status <workload> -n <namespace>
```

A live resource can show Argo CD `Synced` while still carrying containers from an
older Helm/server-side-apply field manager. If the desired manifest and live object
disagree, replace the live workload with the desired manifest or delete it and sync
the Application. Verify the running pod's actual container images, not just the
Deployment/DaemonSet metadata.

## 4. Check whether an upgrade can actually fix the CVE

Do not assume "newer tag" means "fixed package". For each affected workload:

1. Map the report's repository/image to the app's `values.yaml` / `application.yaml`
   in `apps/`.
2. Find the actual latest upstream release or registry tag with `gh api` or the
   registry API; check whether a newer tag exists for the exact image repo.
3. If a candidate image exists, verify its contents before recommending a bump.
   Release notes are not proof; inspect package versions in the image layers or run
   a scan on the candidate. A newer upstream version can still ship the same
   vulnerable base packages.
4. Check chart-level updates separately from image-level updates. Some components
   (Prometheus, kube-state-metrics, Dex) move with the Helm chart, not an app value.
5. If the current image is already the latest upstream release and no patched image
   exists, report it as blocked upstream instead of proposing a no-op tag change.

For Go stdlib, Alpine/Debian packages, npm/Python dependencies bundled in an app
image, or mutable LinuxServer tags, a tag bump only helps if the upstream image was
actually rebuilt with the fixed dependency. Otherwise remediation needs an upstream
release or a custom built/published image pinned in `values.yaml`.

## 5. Report honestly

Always include a **Fixable by us?** column in any severity table. The reader should
not have to infer actionability from raw `fixedVersion` counts. Use one of these
verdicts per workload:

- `Yes — apply manifest / sync` when repo already has a newer chart/manifest or
  Argo CD drift is hiding a fix
- `Yes — image/chart bump` when a newer upstream image/chart tag actually contains
  the fixed packages and is compatible
- `Already applied — rescan pending` when the fix is live but Trivy still shows the
  old report
- `No — upstream blocked` when the workload is already on the latest upstream
  release/tag and no patched image exists
- `Only custom rebuild` when upstream has not rebuilt/fixed but the vulnerability
  is inside the image (OS packages, bundled npm/Python/Go deps)

Separate findings into:

- Fixed or fixable by us (apply manifest/chart/image bump)
- Fixable only with a custom rebuilt image
- Blocked upstream (already on latest upstream version/tag)
- Stale reports excluded from active findings

State which checks were performed (live cluster reports, repo drift, upstream
release/tag lookup, candidate image package check) and confirm the final live image
after any rollout. Run the repo validation required by `AGENTS.md` if you changed
files.
