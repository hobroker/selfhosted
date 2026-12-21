import { diffValues, formatDiffPath, normalizeManifest, normalizeRepoUrl } from "./manifest";

describe("normalizeManifest", () => {
  it("strips Argo CD and kubectl annotations while keeping user annotations", () => {
    const normalized = normalizeManifest({
      apiVersion: "argoproj.io/v1alpha1",
      kind: "Application",
      metadata: {
        name: "argocd",
        namespace: "argocd",
        labels: { category: "system" },
        annotations: {
          "argocd.argoproj.io/sync-wave": "3",
          "argocd.argoproj.io/hydrate": "normal",
          "argocd.argoproj.io/hydrate-timestamp": "2026-12-21T10:00:00Z",
          "argocd.argoproj.io/tracking-id": "argocd:Application:argocd/argocd",
          "kubectl.kubernetes.io/last-applied-configuration": "{}",
        },
        finalizers: ["resources-finalizer.argocd.argoproj.io"],
        uid: "ignored",
      },
      spec: { project: "default" },
      status: { sync: { status: "Synced" } },
    });

    expect(normalized).toEqual({
      apiVersion: "argoproj.io/v1alpha1",
      kind: "Application",
      metadata: {
        name: "argocd",
        namespace: "argocd",
        labels: { category: "system" },
        annotations: { "argocd.argoproj.io/sync-wave": "3" },
      },
      spec: { project: "default" },
    });
  });

  it("defaults missing labels and annotations to empty objects", () => {
    const normalized = normalizeManifest({
      metadata: { name: "demo" },
      spec: {},
    });

    expect(normalized.metadata.labels).toEqual({});
    expect(normalized.metadata.annotations).toEqual({});
  });
});

describe("diffValues", () => {
  it("reports nested source field changes", () => {
    const diffs = diffValues(
      {
        spec: {
          sources: [{ path: "config" }, { chart: "app-template", targetRevision: "5.1.0" }],
        },
      },
      {
        spec: {
          sources: [{ path: "config" }, { chart: "app-template", targetRevision: "5.3.0" }],
        },
      },
    );

    expect(diffs).toEqual([
      {
        path: ["spec", "sources", 1, "targetRevision"],
        live: "5.1.0",
        master: "5.3.0",
      },
    ]);
  });

  it("reports whole arrays when lengths differ", () => {
    const diffs = diffValues({ spec: { valueFiles: ["a.yaml"] } }, { spec: { valueFiles: [] } });

    expect(diffs).toEqual([
      {
        path: ["spec", "valueFiles"],
        live: ["a.yaml"],
        master: [],
      },
    ]);
  });

  it("returns no diffs for equal objects regardless of key order", () => {
    expect(diffValues({ a: 1, b: 2 }, { b: 2, a: 1 })).toEqual([]);
  });
});

describe("formatDiffPath", () => {
  it("joins path segments with dots", () => {
    expect(formatDiffPath(["spec", "sources", 1, "targetRevision"])).toBe(
      "spec.sources.1.targetRevision",
    );
  });
});

describe("normalizeRepoUrl", () => {
  it("normalizes HTTPS and SSH GitHub URLs", () => {
    expect(normalizeRepoUrl("https://github.com/hobroker/selfhosted.git")).toBe(
      "https://github.com/hobroker/selfhosted",
    );
    expect(normalizeRepoUrl("git@github.com:hobroker/selfhosted.git")).toBe(
      "https://github.com/hobroker/selfhosted",
    );
  });
});
