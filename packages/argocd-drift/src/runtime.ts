import { spawnSync } from "node:child_process";
import type { ArgoApplication } from "./types";

export interface CommandResult {
  status: number;
  stdout: string;
  stderr: string;
}

export interface CommandOptions {
  input?: string;
}

export type CommandRunner = (
  command: string,
  args: string[],
  options?: CommandOptions,
) => CommandResult;

export function defaultRunner(
  command: string,
  args: string[],
  options?: CommandOptions,
): CommandResult {
  const result = spawnSync(command, args, {
    input: options?.input,
    encoding: "utf8",
    maxBuffer: 50 * 1024 * 1024,
  });
  if (result.error !== undefined) {
    throw result.error;
  }
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

export class GitRepo {
  constructor(private readonly run: CommandRunner = defaultRunner) {}

  resolveCommit(ref: string): string {
    const result = this.run("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    if (result.status !== 0) {
      throw new Error(`git ref not found: ${ref}`);
    }
    return result.stdout.trim();
  }

  listManifestPaths(ref: string): string[] {
    const result = this.run("git", ["ls-tree", "-r", "--name-only", ref]);
    if (result.status !== 0) {
      throw new Error(`failed to list manifests on ${ref}`);
    }
    return result.stdout
      .split(/\r?\n/)
      .filter(
        (line) =>
          line === "bootstrap/system.yaml" || /^apps\/[^/]+\/[^/]+\/application\.yaml$/.test(line),
      )
      .sort();
  }

  showFile(ref: string, path: string): string {
    const result = this.run("git", ["show", `${ref}:${path}`]);
    if (result.status !== 0) {
      throw new Error(`failed to read ${ref}:${path}`);
    }
    return result.stdout;
  }

  readFileIfExists(ref: string, path: string): string | null {
    const result = this.run("git", ["show", `${ref}:${path}`]);
    return result.status === 0 ? result.stdout : null;
  }

  remoteUrl(): string {
    const result = this.run("git", ["remote", "get-url", "origin"]);
    return result.status === 0 ? result.stdout.trim() : "";
  }
}

export class Kubectl {
  constructor(
    private readonly run: CommandRunner = defaultRunner,
    private readonly context?: string,
  ) {}

  private withContext(args: string[]): string[] {
    return this.context ? ["--context", this.context, ...args] : args;
  }

  getApplications(): ArgoApplication[] {
    const result = this.run(
      "kubectl",
      this.withContext(["get", "applications.argoproj.io", "-n", "argocd", "-o", "json"]),
    );
    if (result.status !== 0) {
      throw new Error("failed to list Argo CD Applications in namespace argocd");
    }
    const parsed = JSON.parse(result.stdout) as { items?: ArgoApplication[] };
    return parsed.items ?? [];
  }

  applyManifest(manifest: string): CommandResult {
    return this.run("kubectl", this.withContext(["apply", "-f", "-"]), { input: manifest });
  }
}
