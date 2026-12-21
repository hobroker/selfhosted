import { Command } from "commander";
import { parse } from "yaml";
import { analyzeDrift } from "./analyze";
import { extractIngressUrls, normalizeManifest } from "./manifest";
import { renderReport, reportExitCode } from "./output";
import type { AppliedManifest, FailedManifest } from "./output";
import { defaultRunner, GitRepo, Kubectl } from "./runtime";
import type { RepoApp } from "./types";

function parseRepoApp(path: string, content: string): RepoApp {
  const parsed: unknown = parse(content);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`manifest ${path} is not a YAML object`);
  }

  const metadata = (parsed as Record<string, unknown>).metadata;
  const name =
    typeof metadata === "object" &&
    metadata !== null &&
    !Array.isArray(metadata) &&
    typeof (metadata as Record<string, unknown>).name === "string"
      ? ((metadata as Record<string, unknown>).name as string)
      : "";

  if (name.length === 0) {
    throw new Error(`manifest ${path} has no metadata.name`);
  }

  return { name, path, manifest: normalizeManifest(parsed) };
}

function argoCdUrlFor(git: GitRepo, baseRef: string): string | null {
  const content = git.readFileIfExists(baseRef, "apps/system/argocd/values.yaml");
  if (content === null) return null;
  try {
    return extractIngressUrls(parse(content))[0] ?? null;
  } catch {
    return null;
  }
}

function run(gitRef: string, options: { apply: boolean; context?: string }): void {
  const context = (options.context ?? process.env.KUBECTL_CONTEXT) || undefined;
  const git = new GitRepo();
  const kubectl = new Kubectl(defaultRunner, context);

  const baseRef = gitRef;
  const baseSha = git.resolveCommit(baseRef);
  const manifestPaths = git.listManifestPaths(baseRef);
  if (manifestPaths.length === 0) {
    throw new Error(`no Application manifests found on ${baseRef}`);
  }

  const repoApps = manifestPaths.map((path) => parseRepoApp(path, git.showFile(baseRef, path)));
  const liveApps = kubectl.getApplications();
  const analysis = analyzeDrift({
    baseSha,
    selfUrl: git.remoteUrl(),
    repoApps,
    liveApps,
  });
  const argoCdUrl = argoCdUrlFor(git, baseRef);

  const applied: AppliedManifest[] = [];
  const failed: FailedManifest[] = [];
  if (options.apply) {
    for (const drift of analysis.manifestDrifts) {
      const result = kubectl.applyManifest(git.showFile(baseRef, drift.path));
      if (result.status === 0) {
        applied.push({ name: drift.name, path: drift.path });
      } else {
        failed.push({
          name: drift.name,
          path: drift.path,
          output: `${result.stdout}\n${result.stderr}`,
        });
      }
    }
  }

  const model = {
    baseRef,
    baseSha,
    argoCdUrl,
    analysis,
    applyRequested: options.apply,
    applied,
    failed,
  };
  console.log(renderReport(model));
  process.exitCode = reportExitCode(model);
}

const program = new Command();

program
  .name("argocd-drift")
  .description(
    "Compare live Argo CD Applications with the Application manifests committed to a git ref",
  )
  .argument("[git-ref]", "Git ref to compare against", "origin/master")
  .option("--apply", "Apply drifted Application manifests with kubectl apply", false)
  .option(
    "--context <context>",
    "kubectl context to use (defaults to KUBECTL_CONTEXT or current context)",
  )
  .action((gitRef: string, options: { apply: boolean; context?: string }) => {
    try {
      run(gitRef, options);
    } catch (error) {
      console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 2;
    }
  });

program.parseAsync(process.argv);
