#!/usr/bin/env python3
"""Summarize Trivy Operator VulnerabilityReports for active workloads.

The script separates reports that belong to running workloads from reports left
behind by old ReplicaSets or removed containers, then groups the remaining
findings by namespace/workload/image and severity.
"""

import argparse
import collections
import json
import subprocess
import sys

ALL_SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "UNKNOWN"]
SEVERITY_ALIASES = {"CRIT": "CRITICAL", "MED": "MEDIUM", "UNK": "UNKNOWN"}


def normalize_severity(value):
    value = value.strip().upper()
    return SEVERITY_ALIASES.get(value, value)


def kubectl(context, args):
    cmd = ["kubectl"]
    if context:
        cmd.extend(["--context", context])
    cmd.extend(args)
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(result.stderr.strip() or f"command failed: {' '.join(cmd)}")
    return json.loads(result.stdout)


def active_workloads(context):
    """Map (namespace, owner kind, owner name) to running container metadata."""
    pods = kubectl(context, ["get", "pods", "-A", "-o", "json"])
    owners = collections.defaultdict(lambda: {"containers": set(), "images": set()})
    for pod in pods.get("items", []):
        status = pod.get("status", {}).get("phase", "")
        if status in ("Succeeded", "Failed"):
            continue
        ns = pod["metadata"]["namespace"]
        containers = (
            pod.get("spec", {}).get("containers", [])
            + pod.get("spec", {}).get("initContainers", [])
            + pod.get("spec", {}).get("ephemeralContainers", [])
        )
        container_names = {c.get("name", "") for c in containers}
        images = {c.get("image", "") for c in containers}
        refs = pod.get("metadata", {}).get("ownerReferences", []) or []
        for ref in refs:
            key = (ns, ref.get("kind", ""), ref.get("name", ""))
            owners[key]["containers"].update(container_names)
            owners[key]["images"].update(images)
        # Pods without a direct workload owner (and Pod-kind reports) are keyed by pod name.
        pod_key = (ns, "Pod", pod["metadata"]["name"])
        owners[pod_key]["containers"].update(container_names)
        owners[pod_key]["images"].update(images)
    return owners


def replicaset_replicas(context):
    try:
        items = kubectl(context, ["get", "replicasets", "-A", "-o", "json"]).get("items", [])
    except RuntimeError:
        return {}
    result = {}
    for rs in items:
        ns = rs["metadata"]["namespace"]
        name = rs["metadata"]["name"]
        desired = rs.get("spec", {}).get("replicas", 1)
        result[(ns, name)] = desired if desired is not None else 1
    return result


def classify_report(report, owners, replicasets):
    meta = report.get("metadata", {})
    labels = meta.get("labels", {}) or {}
    ns = meta.get("namespace", "")
    kind = labels.get("trivy-operator.resource.kind", "")
    resource = labels.get("trivy-operator.resource.name", "")
    container = labels.get("trivy-operator.container.name", "")

    if not kind or not resource:
        return True, ""

    owner = owners.get((ns, kind, resource))
    if owner is not None:
        if container and container not in owner["containers"]:
            return False, f"container '{container}' not present in running pods"
        return True, ""

    if kind == "ReplicaSet":
        replicas = replicasets.get((ns, resource))
        if replicas == 0:
            return False, "ReplicaSet has replicas=0"
        if replicas is None:
            return False, "ReplicaSet no longer exists"
        return False, "ReplicaSet has no running pods"

    if kind in ("Deployment", "DaemonSet", "StatefulSet", "ReplicaSet", "Job", "CronJob"):
        return False, f"no running pods found for {kind}"

    return True, ""


def build_report(data, owners, replicasets, severities, include_stale):
    active = {}
    stale = []
    global_cves = set()
    workload_cves = set()
    severity_cves = collections.defaultdict(set)

    for item in data.get("items", []):
        meta = item.get("metadata", {})
        labels = meta.get("labels", {}) or {}
        report = item.get("report", {}) or {}
        artifact = report.get("artifact", {}) or {}
        vulns = report.get("vulnerabilities") or []
        if not vulns:
            continue

        is_active, reason = classify_report(item, owners, replicasets)
        ns = meta.get("namespace", "")
        resource = labels.get("trivy-operator.resource.name") or meta.get("name", "")
        container = labels.get("trivy-operator.container.name", "")
        repo = artifact.get("repository", "")
        tag = artifact.get("tag", "")
        image = f"{repo}:{tag}" if repo and tag else (repo or tag or "unknown")

        if not is_active:
            if include_stale:
                stale.append(
                    {
                        "namespace": ns,
                        "report": meta.get("name", ""),
                        "resource": resource,
                        "container": container,
                        "image": image,
                        "reason": reason,
                        "cves": sorted({v["vulnerabilityID"] for v in vulns}),
                    }
                )
            continue

        key = (ns, resource, image)
        group = active.setdefault(
            key,
            {
                "container_names": set(),
                "vulns": set(),
                "fixable": set(),
                "by_severity": collections.defaultdict(set),
                "packages": collections.defaultdict(set),
                "details": {},
            },
        )
        if container:
            group["container_names"].add(container)

        for vuln in vulns:
            severity = normalize_severity(vuln.get("severity", "UNKNOWN"))
            vid = vuln.get("vulnerabilityID", "")
            package = vuln.get("resource", "")
            if severity not in severities:
                continue
            if not vid:
                continue
            group["vulns"].add(vid)
            group["by_severity"][severity].add(vid)
            if package:
                group["packages"][package].add(vid)
            if vuln.get("fixedVersion"):
                group["fixable"].add(vid)
            group["details"].setdefault(
                vid,
                {
                    "severity": severity,
                    "package": package,
                    "installed": vuln.get("installedVersion", ""),
                    "fixed": vuln.get("fixedVersion", ""),
                    "title": vuln.get("title", ""),
                },
            )
            global_cves.add(vid)
            workload_cves.add((ns, resource, vid))
            severity_cves[severity].add(vid)

    active = {key: group for key, group in active.items() if group["vulns"]}

    return {
        "active": active,
        "stale": stale,
        "global_cves": global_cves,
        "workload_cves": workload_cves,
        "severity_cves": severity_cves,
    }


def print_table(result, severities, details):
    active = result["active"]
    stale_count = len(result["stale"])

    print(
        f"Active: {len(active)} workload/image groups, "
        f"{len(result['global_cves'])} unique CVEs, "
        f"{len(result['workload_cves'])} workload/CVE pairs"
    )
    print(f"Stale reports shown: {stale_count}")

    if severities:
        parts = []
        for severity in severities:
            parts.append(f"{severity}={len(result['severity_cves'].get(severity, set()))}")
        print("Unique CVEs by severity: " + ", ".join(parts))

    if active:
        headers = ["NAMESPACE/WORKLOAD", "IMAGE"] + severities + ["FIXABLE"]
        rows = []
        for (ns, resource, image), group in active.items():
            row = [f"{ns}/{resource}", image]
            for severity in severities:
                row.append(str(len(group["by_severity"].get(severity, set()))))
            fixable = len(group["fixable"] & group["vulns"])
            row.append(str(fixable))
            rows.append(row)
        widths = [max(len(h), *(len(r[i]) for r in rows)) for i, h in enumerate(headers)]
        print("\nActive findings by workload/image:")
        print("  ".join(h.ljust(widths[i]) for i, h in enumerate(headers)))
        print("  ".join("-" * w for w in widths))
        for row in sorted(rows, key=lambda r: (-sum(int(x) for x in r[2 : 2 + len(severities)]), r[0], r[1])):
            print("  ".join(cell.ljust(widths[i]) for i, cell in enumerate(row)))

    if details and active:
        print("\nActive CVE details:")
        for (ns, resource, image), group in sorted(active.items()):
            print(f"  {ns}/{resource} [{image}]")
            for vid in sorted(group["details"]):
                d = group["details"][vid]
                fixed = d["fixed"] or "none"
                print(
                    f"    {d['severity']:8} {vid} {d['package']} "
                    f"{d['installed']} -> {fixed} | {d['title']}"
                )

    if result["stale"]:
        print("\nStale reports:")
        for s in sorted(result["stale"], key=lambda x: (x["namespace"], x["report"])):
            print(
                f"  {s['namespace']} {s['report']} "
                f"({s['resource']}/{s['container']}) [{s['image']}]: {s['reason']}"
            )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--context", help="kubectl context (defaults to current context)")
    parser.add_argument(
        "--severity",
        default="all",
        help="comma-separated severities, or 'all' (default: all)",
    )
    parser.add_argument("--show-stale", action="store_true", help="include stale report details")
    parser.add_argument("--details", action="store_true", help="print each active CVE")
    parser.add_argument("--json", action="store_true", help="emit JSON instead of text")
    args = parser.parse_args()

    if args.severity.lower() == "all":
        severities = ALL_SEVERITIES
    else:
        severities = [normalize_severity(s) for s in args.severity.split(",") if s.strip()]
    invalid = [s for s in severities if s not in ALL_SEVERITIES]
    if invalid:
        parser.error(f"unknown severity: {', '.join(invalid)}")

    try:
        data = kubectl(args.context, ["get", "vulnerabilityreports", "-A", "-o", "json"])
        owners = active_workloads(args.context)
        replicasets = replicaset_replicas(args.context)
    except RuntimeError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    result = build_report(data, owners, replicasets, set(severities), args.show_stale)

    if args.json:
        payload = {
            "active": {
                f"{ns}/{resource}": {
                    "image": image,
                    "containers": sorted(group["container_names"]),
                    "severities": {
                        severity: sorted(group["by_severity"].get(severity, set()))
                        for severity in severities
                    },
                    "fixable": sorted(group["fixable"] & group["vulns"]),
                    "details": group["details"],
                }
                for (ns, resource, image), group in sorted(result["active"].items())
            },
            "stale": result["stale"] if args.show_stale else [],
            "unique_cves": sorted(result["global_cves"]),
            "severity_cves": {
                severity: sorted(result["severity_cves"].get(severity, set()))
                for severity in severities
            },
        }
        print(json.dumps(payload, indent=2, sort_keys=True))
    else:
        print_table(result, severities, args.details)
    return 0


if __name__ == "__main__":
    sys.exit(main())
