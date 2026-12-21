import { reportExitCode, renderReport } from "./output";
import type { Analysis } from "./types";

const plain = {
  bold: (text: string) => text,
  dim: (text: string) => text,
  red: (text: string) => text,
  green: (text: string) => text,
  yellow: (text: string) => text,
  cyan: (text: string) => text,
  blue: (text: string) => text,
};

function analysis(overrides: Partial<Analysis> = {}): Analysis {
  return {
    manifestDrifts: [],
    notDeployed: [],
    liveOnly: [],
    statusIssues: [],
    revisionIssues: [],
    counts: {
      manifestDrift: 0,
      liveOnly: 0,
      statusIssues: 0,
      revisionIssues: 0,
      notDeployed: 0,
    },
    ...overrides,
  };
}

function withCounts(overrides: Partial<Analysis>): Analysis {
  const result = analysis(overrides);
  result.counts = {
    manifestDrift: result.manifestDrifts.length,
    liveOnly: result.liveOnly.length,
    statusIssues: result.statusIssues.length,
    revisionIssues: result.revisionIssues.length,
    notDeployed: result.notDeployed.length,
  };
  return result;
}

describe("renderReport", () => {
  it("renders a clean comparison with informational not-deployed apps", () => {
    const report = renderReport(
      {
        baseRef: "origin/master",
        baseSha: "f19547924a80",
        argoCdUrl: "https://argo.example.com",
        analysis: withCounts({
          notDeployed: [{ name: "openclaw", path: "apps/automation/openclaw/application.yaml" }],
        }),
        applyRequested: false,
        applied: [],
        failed: [],
      },
      plain,
    );

    expect(report).toContain(
      "Comparing live Argo CD Applications with origin/master (f19547924a80)",
    );
    expect(report).toContain("Argo CD: https://argo.example.com");
    expect(report).toContain("▸ Application manifests");
    expect(report).toContain(
      "  ○ not deployed  openclaw (apps/automation/openclaw/application.yaml)",
    );
    expect(report).toContain("  ✓ no drift");
    expect(report).toContain("▸ Sync state");
    expect(report).toContain("  ✓ no issues");
    expect(report).toContain(
      "Summary: 0 manifest drift · 0 live-only · 0 sync/health issues · 0 revision mismatches · 1 not deployed",
    );
    expect(report).toContain("✓ OK: live Argo CD Applications match origin/master");
    expect(
      reportExitCode({
        baseRef: "origin/master",
        baseSha: "f19547924a80",
        analysis: withCounts({}),
        applyRequested: false,
        applied: [],
        failed: [],
      }),
    ).toBe(0);
  });

  it("renders manifest drift, sync issues, revisions, and fix hints", () => {
    const report = renderReport(
      {
        baseRef: "origin/master",
        baseSha: "b488266edcbd",
        analysis: withCounts({
          manifestDrifts: [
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
          ],
          liveOnly: ["mystery"],
          statusIssues: [{ name: "prometheus-operator", sync: "OutOfSync", health: "Degraded" }],
          revisionIssues: [
            { name: "traefik", sourceIndex: 0, synced: "missing", expected: "b488266edcbd" },
          ],
        }),
        applyRequested: false,
        applied: [],
        failed: [],
      },
      plain,
    );

    expect(report).toContain("  ✖ DRIFT backrest (apps/backup/backrest/application.yaml)");
    expect(report).toContain("    spec.sources.1.targetRevision");
    expect(report).toContain('      live:   "5.1.0"');
    expect(report).toContain('      master: "5.3.0"');
    expect(report).toContain("  ✖ LIVE ONLY: mystery");
    expect(report).toContain("  ✖ prometheus-operator  sync=OutOfSync  health=Degraded");
    expect(report).toContain("  ✖ traefik  sources[0] synced=missing expected=b488266edcbd");
    expect(report).toContain("DRIFT DETECTED: 4 issue(s) remaining");
    expect(report).toContain("Hint:");
    expect(report).toContain(
      "→ Apply drifted Application manifests: npm run argocd-drift -- --apply",
    );
    expect(report).toContain(
      "→ Wait for Argo CD auto-sync, or force sync an app: argocd app sync <app>",
    );
    expect(report).toContain(
      "→ Live-only Applications: add their manifest to master, or remove them if unused.",
    );
  });

  it("renders apply results, including failures", () => {
    const model = {
      baseRef: "origin/master",
      baseSha: "b488266edcbd",
      analysis: withCounts({
        manifestDrifts: [
          { name: "backrest", path: "apps/backup/backrest/application.yaml", diffs: [] },
          { name: "traefik", path: "apps/system/traefik/application.yaml", diffs: [] },
        ],
      }),
      applyRequested: true,
      applied: [{ name: "backrest", path: "apps/backup/backrest/application.yaml" }],
      failed: [
        {
          name: "traefik",
          path: "apps/system/traefik/application.yaml",
          output: "error: invalid manifest",
        },
      ],
    };
    const report = renderReport(model, plain);

    expect(report).toContain("▸ Applying manifest changes");
    expect(report).toContain("  ✓ applied backrest (apps/backup/backrest/application.yaml)");
    expect(report).toContain("  ✖ FAILED traefik (apps/system/traefik/application.yaml)");
    expect(report).toContain("    error: invalid manifest");
    expect(report).toContain("2 manifest drift (1 applied, 1 failed)");
    expect(report).toContain("DRIFT DETECTED: 1 issue(s) remaining");
    expect(report).toContain("→ Fix the kubectl apply errors above, then re-run with --apply.");
    expect(reportExitCode(model)).toBe(1);
  });

  it("reports successful apply and exit 0 when no issues remain", () => {
    const model = {
      baseRef: "origin/master",
      baseSha: "b488266edcbd",
      analysis: withCounts({
        manifestDrifts: [
          { name: "backrest", path: "apps/backup/backrest/application.yaml", diffs: [] },
        ],
      }),
      applyRequested: true,
      applied: [{ name: "backrest", path: "apps/backup/backrest/application.yaml" }],
      failed: [],
    };
    const report = renderReport(model, plain);

    expect(report).toContain("  ✓ applied backrest (apps/backup/backrest/application.yaml)");
    expect(report).toContain("✓ OK: applied 1 Application manifest change(s) from origin/master");
    expect(reportExitCode(model)).toBe(0);
  });
});
