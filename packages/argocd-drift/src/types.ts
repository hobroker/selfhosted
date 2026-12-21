export interface ArgoSource {
  repoURL?: string;
  chart?: string;
  targetRevision?: string;
  path?: string;
  ref?: string;
  helm?: unknown;
  [key: string]: unknown;
}

export interface ArgoApplication {
  apiVersion?: string;
  kind?: string;
  metadata: {
    name: string;
    namespace?: string;
    labels?: Record<string, unknown>;
    annotations?: Record<string, unknown>;
    [key: string]: unknown;
  };
  spec?: {
    sources?: ArgoSource[];
    source?: ArgoSource;
    [key: string]: unknown;
  };
  status?: {
    sync?: {
      status?: string;
      revision?: string;
      revisions?: string[];
    };
    health?: {
      status?: string;
    };
  };
  [key: string]: unknown;
}

export interface NormalizedManifest {
  apiVersion?: unknown;
  kind?: unknown;
  metadata: {
    name: string;
    namespace?: unknown;
    labels: Record<string, unknown>;
    annotations: Record<string, unknown>;
  };
  spec?: unknown;
}

export type DiffPathSegment = string | number;

export interface ValueDiff {
  path: DiffPathSegment[];
  live: unknown;
  master: unknown;
}

export interface RepoApp {
  name: string;
  path: string;
  manifest: NormalizedManifest;
}

export interface ManifestDrift {
  name: string;
  path: string;
  diffs: ValueDiff[];
}

export interface NotDeployedApp {
  name: string;
  path: string;
}

export interface StatusIssue {
  name: string;
  sync: string;
  health: string;
}

export interface RevisionIssue {
  name: string;
  sourceIndex: number;
  synced: string;
  expected: string;
}

export interface AnalysisCounts {
  manifestDrift: number;
  liveOnly: number;
  statusIssues: number;
  revisionIssues: number;
  notDeployed: number;
}

export interface Analysis {
  manifestDrifts: ManifestDrift[];
  notDeployed: NotDeployedApp[];
  liveOnly: string[];
  statusIssues: StatusIssue[];
  revisionIssues: RevisionIssue[];
  counts: AnalysisCounts;
}

export interface AnalyzeInput {
  baseSha: string;
  selfUrl: string;
  repoApps: RepoApp[];
  liveApps: ArgoApplication[];
}

export interface HintInput {
  baseRef: string;
  counts: AnalysisCounts;
  manifestApplied?: number;
  applyFailed?: number;
}
