import { analyzeDrift, buildHints } from "./analyze";
import { normalizeManifest } from "./manifest";
import type { ArgoApplication, RepoApp } from "./types";

function repoApp(name: string, path: string, manifest: ArgoApplication): RepoApp {
  return { name, path, manifest: normalizeManifest(manifest) };
}

function liveApp(overrides: Partial<ArgoApplication> & { name: string }): ArgoApplication {
  const { name, ...rest } = overrides;
  return {
    apiVersion: "argoproj.io/v1alpha1",
    kind: "Application",
    metadata: { name, namespace: "argocd", ...overrides.metadata },
    spec: { ...overrides.spec },
    ...rest,
  };
}

const baseSha = "b488266edcbd1277c68646ddd3546c3321c71ec2";
const selfUrl = "https://github.com/hobroker/selfhosted.git";

const backrestManifest: ArgoApplication = {
  apiVersion: "argoproj.io/v1alpha1",
  kind: "Application",
  metadata: { name: "backrest", namespace: "argocd", labels: { category: "backup" } },
  spec: {
    project: "default",
    sources: [
      {
        repoURL: selfUrl,
        targetRevision: "HEAD",
        path: "apps/backup/backrest/config",
      },
      {
        repoURL: "https://bjw-s-labs.github.io/helm-charts",
        chart: "app-template",
        targetRevision: "5.3.0",
      },
      { repoURL: selfUrl, targetRevision: "HEAD", ref: "values" },
    ],
  },
};

describe("analyzeDrift", () => {
  it("reports manifest drift and live-only apps", () => {
    const live = liveApp({
      name: "backrest",
      metadata: { name: "backrest", namespace: "argocd", labels: { category: "backup" } },
      spec: {
        project: "default",
        sources: [
          {
            repoURL: selfUrl,
            targetRevision: "HEAD",
            path: "apps/backup/backrest/config",
          },
          {
            repoURL: "https://bjw-s-labs.github.io/helm-charts",
            chart: "app-template",
            targetRevision: "5.1.0",
          },
          { repoURL: selfUrl, targetRevision: "HEAD", ref: "values" },
        ],
      },
      status: {
        sync: { status: "Synced", revisions: [baseSha, "5.1.0", baseSha] },
        health: { status: "Healthy" },
      },
    });

    const analysis = analyzeDrift({
      baseSha,
      selfUrl,
      repoApps: [repoApp("backrest", "apps/backup/backrest/application.yaml", backrestManifest)],
      liveApps: [live, liveApp({ name: "mystery" })],
    });

    expect(analysis.manifestDrifts).toEqual([
      {
        name: "backrest",
        path: "apps/backup/backrest/application.yaml",
        diffs: [
          {
            path: ["spec", "sources", 1, "targetRevision"],
            live: "5.1.0",
            master: "5.3.0",
          },
        ],
      },
    ]);
    expect(analysis.liveOnly).toEqual(["mystery"]);
    expect(analysis.notDeployed).toEqual([]);
    expect(analysis.counts).toEqual({
      manifestDrift: 1,
      liveOnly: 1,
      statusIssues: 0,
      revisionIssues: 0,
      notDeployed: 0,
    });
  });

  it("reports not-deployed repo apps without treating them as failures", () => {
    const analysis = analyzeDrift({
      baseSha,
      selfUrl,
      repoApps: [repoApp("backrest", "apps/backup/backrest/application.yaml", backrestManifest)],
      liveApps: [],
    });

    expect(analysis.notDeployed).toEqual([
      { name: "backrest", path: "apps/backup/backrest/application.yaml" },
    ]);
    expect(analysis.counts.notDeployed).toBe(1);
    expect(analysis.counts.manifestDrift).toBe(0);
  });

  it("reports sync/health status and stale self-hosted git revisions", () => {
    const live = liveApp({
      name: "backrest",
      metadata: { name: "backrest", namespace: "argocd", labels: { category: "backup" } },
      spec: backrestManifest.spec,
      status: {
        sync: {
          status: "OutOfSync",
          revisions: [baseSha, "5.3.0", "oldsha"],
        },
        health: { status: "Degraded" },
      },
    });

    const analysis = analyzeDrift({
      baseSha,
      selfUrl,
      repoApps: [repoApp("backrest", "apps/backup/backrest/application.yaml", backrestManifest)],
      liveApps: [live],
    });

    expect(analysis.statusIssues).toEqual([
      { name: "backrest", sync: "OutOfSync", health: "Degraded" },
    ]);
    expect(analysis.revisionIssues).toEqual([
      { name: "backrest", sourceIndex: 2, synced: "oldsha", expected: baseSha },
    ]);
  });

  it("handles single-source apps with status.sync.revision", () => {
    const manifest: ArgoApplication = {
      apiVersion: "argoproj.io/v1alpha1",
      kind: "Application",
      metadata: { name: "single", namespace: "argocd" },
      spec: {
        project: "default",
        source: { repoURL: selfUrl, targetRevision: "HEAD", path: "config" },
      },
    };
    const live = liveApp({
      name: "single",
      metadata: { name: "single", namespace: "argocd" },
      spec: manifest.spec,
      status: {
        sync: { status: "Synced", revision: "oldsha" },
        health: { status: "Healthy" },
      },
    });

    const analysis = analyzeDrift({
      baseSha,
      selfUrl,
      repoApps: [repoApp("single", "bootstrap/system.yaml", manifest)],
      liveApps: [live],
    });

    expect(analysis.revisionIssues).toEqual([
      { name: "single", sourceIndex: 0, synced: "oldsha", expected: baseSha },
    ]);
  });
});

describe("buildHints", () => {
  const baseCounts = {
    manifestDrift: 0,
    liveOnly: 0,
    statusIssues: 0,
    revisionIssues: 0,
    notDeployed: 0,
  };

  it("suggests --apply for unapplied manifest drift", () => {
    expect(
      buildHints({ baseRef: "origin/master", counts: { ...baseCounts, manifestDrift: 2 } }),
    ).toEqual(["Apply drifted Application manifests: npm run argocd-drift -- --apply"]);
  });

  it("includes a custom git ref in the apply hint", () => {
    expect(buildHints({ baseRef: "v1.0.0", counts: { ...baseCounts, manifestDrift: 1 } })).toEqual([
      "Apply drifted Application manifests: npm run argocd-drift -- --apply v1.0.0",
    ]);
  });

  it("omits apply hint when all manifest drift was applied", () => {
    expect(
      buildHints({
        baseRef: "origin/master",
        counts: { ...baseCounts, manifestDrift: 2, statusIssues: 1 },
        manifestApplied: 2,
      }),
    ).toEqual(["Wait for Argo CD auto-sync, or force sync an app: argocd app sync <app>"]);
  });

  it("suggests retry after apply failures and cleanup for live-only apps", () => {
    expect(
      buildHints({
        baseRef: "origin/master",
        counts: { ...baseCounts, manifestDrift: 1, liveOnly: 1 },
        applyFailed: 1,
      }),
    ).toEqual([
      "Apply drifted Application manifests: npm run argocd-drift -- --apply",
      "Fix the kubectl apply errors above, then re-run with --apply.",
      "Live-only Applications: add their manifest to master, or remove them if unused.",
    ]);
  });
});
