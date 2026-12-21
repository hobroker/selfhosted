import { diffValues, normalizeManifest, normalizeRepoUrl } from "./manifest";
import type {
  Analysis,
  AnalyzeInput,
  ArgoSource,
  HintInput,
  ManifestDrift,
  NotDeployedApp,
  RevisionIssue,
  StatusIssue,
} from "./types";

export function analyzeDrift(input: AnalyzeInput): Analysis {
  const liveByName = new Map(input.liveApps.map((app) => [app.metadata.name, app]));
  const repoNames = new Set(input.repoApps.map((app) => app.name));
  const selfUrl = normalizeRepoUrl(input.selfUrl);

  const manifestDrifts: ManifestDrift[] = [];
  const notDeployed: NotDeployedApp[] = [];
  const statusIssues: StatusIssue[] = [];
  const revisionIssues: RevisionIssue[] = [];

  for (const repoApp of input.repoApps) {
    const live = liveByName.get(repoApp.name);
    if (live === undefined) {
      notDeployed.push({ name: repoApp.name, path: repoApp.path });
      continue;
    }

    const diffs = diffValues(normalizeManifest(live), repoApp.manifest);
    if (diffs.length > 0) {
      manifestDrifts.push({ name: repoApp.name, path: repoApp.path, diffs });
    }

    const sync = live.status?.sync?.status ?? "Unknown";
    const health = live.status?.health?.status ?? "Unknown";
    if (sync !== "Synced" || health !== "Healthy") {
      statusIssues.push({ name: repoApp.name, sync, health });
    }

    const sources: ArgoSource[] =
      live.spec?.sources ?? (live.spec?.source !== undefined ? [live.spec.source] : []);
    const revisions: string[] =
      live.status?.sync?.revisions ??
      (live.status?.sync?.revision !== undefined ? [live.status.sync.revision] : []);

    sources.forEach((source, sourceIndex) => {
      if (typeof source.repoURL !== "string") return;
      if (normalizeRepoUrl(source.repoURL) !== selfUrl) return;
      if (source.targetRevision !== "HEAD" && source.targetRevision !== "master") return;

      const synced = revisions[sourceIndex] ?? "missing";
      if (synced !== input.baseSha) {
        revisionIssues.push({
          name: repoApp.name,
          sourceIndex,
          synced,
          expected: input.baseSha,
        });
      }
    });
  }

  const liveOnly = input.liveApps
    .map((app) => app.metadata.name)
    .filter((name) => !repoNames.has(name))
    .sort();

  return {
    manifestDrifts,
    notDeployed,
    liveOnly,
    statusIssues,
    revisionIssues,
    counts: {
      manifestDrift: manifestDrifts.length,
      liveOnly: liveOnly.length,
      statusIssues: statusIssues.length,
      revisionIssues: revisionIssues.length,
      notDeployed: notDeployed.length,
    },
  };
}

export function buildHints({
  baseRef,
  counts,
  manifestApplied = 0,
  applyFailed = 0,
}: HintInput): string[] {
  const hints: string[] = [];

  if (counts.manifestDrift - manifestApplied > 0) {
    hints.push(
      baseRef === "origin/master"
        ? "Apply drifted Application manifests: npm run argocd-drift -- --apply"
        : `Apply drifted Application manifests: npm run argocd-drift -- --apply ${baseRef}`,
    );
  }
  if (applyFailed > 0) {
    hints.push("Fix the kubectl apply errors above, then re-run with --apply.");
  }
  if (counts.statusIssues > 0 || counts.revisionIssues > 0) {
    hints.push("Wait for Argo CD auto-sync, or force sync an app: argocd app sync <app>");
  }
  if (counts.liveOnly > 0) {
    hints.push("Live-only Applications: add their manifest to master, or remove them if unused.");
  }

  return hints;
}
