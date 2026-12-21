import type { DiffPathSegment, NormalizedManifest, ValueDiff } from "./types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanAnnotations(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return {};

  const cleaned: Record<string, unknown> = {};
  for (const [key, annotation] of Object.entries(value)) {
    if (key === "kubectl.kubernetes.io/last-applied-configuration") continue;
    if (/^argocd\.argoproj\.io\/(hydrate|tracking-id)/.test(key)) continue;
    cleaned[key] = annotation;
  }
  return cleaned;
}

export function normalizeManifest(app: unknown): NormalizedManifest {
  const record = isRecord(app) ? app : {};
  const metadata = isRecord(record.metadata) ? record.metadata : {};

  return {
    apiVersion: record.apiVersion,
    kind: record.kind,
    metadata: {
      name: typeof metadata.name === "string" ? metadata.name : "",
      namespace: metadata.namespace,
      labels: isRecord(metadata.labels) ? metadata.labels : {},
      annotations: cleanAnnotations(metadata.annotations),
    },
    spec: record.spec,
  };
}

function valueType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

export function diffValues(
  live: unknown,
  master: unknown,
  path: DiffPathSegment[] = [],
): ValueDiff[] {
  const liveType = valueType(live);
  const masterType = valueType(master);

  if (liveType !== masterType) {
    return [{ path, live, master }];
  }

  if (liveType === "object") {
    const liveRecord = live as Record<string, unknown>;
    const masterRecord = master as Record<string, unknown>;
    const keys = [...new Set([...Object.keys(liveRecord), ...Object.keys(masterRecord)])].sort();
    return keys.flatMap((key) => diffValues(liveRecord[key], masterRecord[key], [...path, key]));
  }

  if (liveType === "array") {
    const liveArray = live as unknown[];
    const masterArray = master as unknown[];
    if (liveArray.length !== masterArray.length) {
      return [{ path, live, master }];
    }
    return liveArray.flatMap((item, index) =>
      diffValues(item, masterArray[index], [...path, index]),
    );
  }

  if (Object.is(live, master)) {
    return [];
  }

  return [{ path, live, master }];
}

export function formatDiffPath(path: DiffPathSegment[]): string {
  return path.join(".");
}

export function normalizeRepoUrl(url: string): string {
  let normalized = url.trim();
  const sshMatch = /^git@github\.com:(.+)$/.exec(normalized);
  if (sshMatch?.[1]) {
    normalized = `https://github.com/${sshMatch[1]}`;
  }
  return normalized.replace(/\.git$/, "");
}
