import { Command } from "commander";
import { parse } from "yaml";
import { analyzeDrift, buildHints } from "./analyze";
import { formatDiffPath, normalizeManifest } from "./manifest";
import { defaultRunner, GitRepo, Kubectl } from "./runtime";
import type { RepoApp } from "./types";

function displayValue(value: unknown): string {
  if (value === undefined) return "undefined";
  const serialized = JSON.stringify(value);
  return serialized ?? String(value);
}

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

  console.log(`Comparing live Argo CD Applications with ${baseRef} (${baseSha.slice(0, 12)})\n`);
  console.log("== Application manifests ==");
  for (const drift of analysis.manifestDrifts) {
    console.log(`  DRIFT ${drift.name} (${drift.path})`);
    for (const diff of drift.diffs) {
      console.log(
        `    ${formatDiffPath(diff.path)}: live=${displayValue(diff.live)} master=${displayValue(diff.master)}`,
      );
    }
  }
  for (const app of analysis.notDeployed) {
    console.log(`  not deployed: ${app.name} (${app.path})`);
  }
  if (analysis.counts.manifestDrift === 0) {
    console.log("  no drift");
  }
  for (const name of analysis.liveOnly) {
    console.log(`  LIVE ONLY: ${name}`);
  }

  console.log("\n== Sync state ==");
  for (const issue of analysis.statusIssues) {
    console.log(`  STATUS ${issue.name}: sync=${issue.sync} health=${issue.health}`);
  }
  for (const issue of analysis.revisionIssues) {
    console.log(
      `  REVISION ${issue.name}: sources[${issue.sourceIndex}] synced=${issue.synced} expected=${issue.expected}`,
    );
  }
  if (analysis.counts.statusIssues === 0 && analysis.counts.revisionIssues === 0) {
    console.log("  no issues");
  }

  let manifestApplied = 0;
  let applyFailed = 0;
  if (options.apply) {
    console.log("\n== Applying manifest changes ==");
    if (analysis.manifestDrifts.length === 0) {
      console.log("  nothing to apply");
    }
    for (const drift of analysis.manifestDrifts) {
      const result = kubectl.applyManifest(git.showFile(baseRef, drift.path));
      if (result.status === 0) {
        console.log(`  applied ${drift.name} (${drift.path})`);
        manifestApplied += 1;
      } else {
        console.log(`  FAILED ${drift.name} (${drift.path})`);
        applyFailed += 1;
        const output = `${result.stdout}\n${result.stderr}`.trim();
        if (output.length > 0) {
          for (const line of output.split(/\r?\n/)) {
            console.log(`    ${line}`);
          }
        }
      }
    }
  }

  const { counts } = analysis;
  const remainingIssues =
    counts.manifestDrift -
    manifestApplied +
    counts.liveOnly +
    counts.statusIssues +
    counts.revisionIssues;

  console.log(
    `\nSummary: ${counts.manifestDrift} manifest drift (${manifestApplied} applied, ${applyFailed} failed), ${counts.liveOnly} live-only, ${counts.statusIssues} sync/health issue(s), ${counts.revisionIssues} revision mismatch(es), ${counts.notDeployed} not deployed (informational)`,
  );

  if (remainingIssues === 0) {
    if (manifestApplied > 0) {
      console.log(`OK: applied ${manifestApplied} Application manifest change(s) from ${baseRef}`);
      console.log(
        "Argo CD will sync the updated Applications; re-run the script after sync to verify.",
      );
    } else {
      console.log(`OK: live Argo CD Applications match ${baseRef}`);
    }
    process.exitCode = 0;
    return;
  }

  console.log(`DRIFT DETECTED: ${remainingIssues} issue(s) remaining`);
  const hints = buildHints({ baseRef, counts, manifestApplied, applyFailed });
  if (hints.length > 0) {
    console.log("\nHint:");
    for (const hint of hints) {
      console.log(`  ${hint}`);
    }
  }
  process.exitCode = 1;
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
