import pc from "picocolors";
import { buildHints } from "./analyze";
import { formatDiffPath } from "./manifest";
import type { Analysis } from "./types";

export interface Palette {
  bold: (text: string) => string;
  dim: (text: string) => string;
  red: (text: string) => string;
  green: (text: string) => string;
  yellow: (text: string) => string;
  cyan: (text: string) => string;
  blue: (text: string) => string;
}

export interface AppliedManifest {
  name: string;
  path: string;
}

export interface FailedManifest {
  name: string;
  path: string;
  output: string;
}

export interface ReportModel {
  baseRef: string;
  baseSha: string;
  argoCdUrl?: string | null;
  analysis: Analysis;
  applyRequested: boolean;
  applied: AppliedManifest[];
  failed: FailedManifest[];
}

function displayValue(value: unknown): string {
  if (value === undefined) return "undefined";
  const serialized = JSON.stringify(value);
  return serialized ?? String(value);
}

export function remainingIssueCount(model: ReportModel): number {
  return (
    model.analysis.counts.manifestDrift -
    model.applied.length +
    model.analysis.counts.liveOnly +
    model.analysis.counts.statusIssues +
    model.analysis.counts.revisionIssues
  );
}

export function reportExitCode(model: ReportModel): number {
  return remainingIssueCount(model) === 0 ? 0 : 1;
}

export function renderReport(model: ReportModel, colors: Palette = pc): string {
  const { analysis, baseRef, baseSha } = model;
  const { counts } = analysis;
  const lines: string[] = [];

  lines.push(
    `${colors.cyan(colors.bold("Comparing live Argo CD Applications with"))} ${colors.bold(baseRef)} ${colors.dim(`(${baseSha.slice(0, 12)})`)}`,
  );
  if (model.argoCdUrl) {
    lines.push(`${colors.dim("Argo CD:")} ${colors.cyan(model.argoCdUrl)}`);
  }

  lines.push("", colors.blue(colors.bold("▸ Application manifests")));
  for (const drift of analysis.manifestDrifts) {
    lines.push(
      `  ${colors.red("✖")} ${colors.red(colors.bold(`DRIFT ${drift.name}`))} ${colors.dim(`(${drift.path})`)}`,
    );
    for (const diff of drift.diffs) {
      lines.push(`    ${colors.yellow(formatDiffPath(diff.path))}`);
      lines.push(`      ${colors.dim("live:")}   ${displayValue(diff.live)}`);
      lines.push(`      ${colors.dim("master:")} ${displayValue(diff.master)}`);
    }
  }
  for (const app of analysis.notDeployed) {
    lines.push(`  ${colors.dim("○")} ${colors.dim(`not deployed  ${app.name} (${app.path})`)}`);
  }
  if (counts.manifestDrift === 0) {
    lines.push(`  ${colors.green("✓")} ${colors.green("no drift")}`);
  }
  for (const name of analysis.liveOnly) {
    lines.push(`  ${colors.red(`✖ LIVE ONLY: ${name}`)}`);
  }

  lines.push("", colors.blue(colors.bold("▸ Sync state")));
  for (const issue of analysis.statusIssues) {
    lines.push(
      `  ${colors.red("✖")} ${colors.bold(issue.name)}  ${colors.dim("sync=")}${colors.red(issue.sync)}  ${colors.dim("health=")}${colors.red(issue.health)}`,
    );
  }
  for (const issue of analysis.revisionIssues) {
    lines.push(
      `  ${colors.yellow("✖")} ${colors.bold(issue.name)}  ${colors.yellow(`sources[${issue.sourceIndex}] synced=${issue.synced} expected=${issue.expected}`)}`,
    );
  }
  if (counts.statusIssues === 0 && counts.revisionIssues === 0) {
    lines.push(`  ${colors.green("✓")} ${colors.green("no issues")}`);
  }

  if (model.applyRequested) {
    lines.push("", colors.blue(colors.bold("▸ Applying manifest changes")));
    if (analysis.manifestDrifts.length === 0) {
      lines.push(`  ${colors.dim("nothing to apply")}`);
    }
    for (const applied of model.applied) {
      lines.push(
        `  ${colors.green("✓")} ${colors.green(`applied ${applied.name}`)} ${colors.dim(`(${applied.path})`)}`,
      );
    }
    for (const failed of model.failed) {
      lines.push(
        `  ${colors.red("✖")} ${colors.red(colors.bold(`FAILED ${failed.name}`))} ${colors.dim(`(${failed.path})`)}`,
      );
      const output = failed.output.trim();
      if (output.length > 0) {
        for (const line of output.split(/\r?\n/)) {
          lines.push(`    ${colors.dim(line)}`);
        }
      }
    }
  }

  const manifestApplied = model.applied.length;
  const applyFailed = model.failed.length;
  const driftSummary = model.applyRequested
    ? `${counts.manifestDrift} manifest drift (${manifestApplied} applied, ${applyFailed} failed)`
    : `${counts.manifestDrift} manifest drift`;

  lines.push(
    "",
    `${colors.bold("Summary:")} ${driftSummary} · ${counts.liveOnly} live-only · ${counts.statusIssues} sync/health issues · ${counts.revisionIssues} revision mismatches · ${counts.notDeployed} not deployed`,
  );

  const remaining = remainingIssueCount(model);
  if (remaining === 0) {
    if (manifestApplied > 0) {
      lines.push(
        `${colors.green(colors.bold(`✓ OK: applied ${manifestApplied} Application manifest change(s) from ${baseRef}`))}`,
      );
      lines.push(
        colors.dim(
          "  Argo CD will sync the updated Applications; re-run the script after sync to verify.",
        ),
      );
    } else {
      lines.push(
        `${colors.green(colors.bold(`✓ OK: live Argo CD Applications match ${baseRef}`))}`,
      );
    }
  } else {
    lines.push(`${colors.red(colors.bold(`DRIFT DETECTED: ${remaining} issue(s) remaining`))}`);
    const hints = buildHints({ baseRef, counts, manifestApplied, applyFailed });
    if (hints.length > 0) {
      lines.push("", colors.cyan(colors.bold("Hint:")));
      for (const hint of hints) {
        lines.push(`  ${colors.cyan(`→ ${hint}`)}`);
      }
    }
  }

  return lines.join("\n");
}
