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

export function extractIngressUrls(values: unknown): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();

  const addHost = (raw: string): void => {
    const trimmed = raw.trim();
    if (trimmed.length === 0 || trimmed.includes("{{")) return;
    const url = /^https?:\/\//i.test(trimmed)
      ? trimmed.replace(/\/+$/, "")
      : `https://${trimmed.replace(/\/+$/, "")}`;
    if (!seen.has(url)) {
      seen.add(url);
      urls.push(url);
    }
  };

  const walk = (value: unknown, inIngress: boolean): void => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item, inIngress);
      return;
    }
    if (!isRecord(value)) return;

    if (inIngress) {
      if (value.enabled === false) return;
      if (typeof value.host === "string") addHost(value.host);
      if (typeof value.hostname === "string") addHost(value.hostname);
      if (Array.isArray(value.hosts)) {
        for (const host of value.hosts) {
          if (typeof host === "string") {
            addHost(host);
          } else {
            walk(host, true);
          }
        }
      }
    }

    for (const [key, child] of Object.entries(value)) {
      if (key === "hosts" && inIngress) continue;
      walk(child, inIngress || key.toLowerCase().includes("ingress"));
    }
  };

  walk(values, false);
  if (isRecord(values) && typeof values.hostname === "string") {
    addHost(values.hostname);
  }
  return urls;
}

export function normalizeRepoUrl(url: string): string {
  let normalized = url.trim();
  const sshMatch = /^git@github\.com:(.+)$/.exec(normalized);
  if (sshMatch?.[1]) {
    normalized = `https://github.com/${sshMatch[1]}`;
  }
  return normalized.replace(/\.git$/, "");
}
