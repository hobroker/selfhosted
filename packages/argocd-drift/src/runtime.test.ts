import { GitRepo, Kubectl } from "./runtime";
import type { CommandRunner } from "./runtime";

const baseSha = "b488266edcbd1277c68646ddd3546c3321c71ec2";

function fakeRunner(outputs: Record<string, { status: number; stdout: string; stderr: string }>) {
  const calls: { command: string; args: string[]; input?: string }[] = [];
  const runner: CommandRunner = (command, args, options) => {
    calls.push({ command, args, input: options?.input });
    const key = [command, ...args].join(" ");
    const result = outputs[key];
    if (result === undefined) {
      throw new Error(`unexpected command: ${key}`);
    }
    return result;
  };
  return { runner, calls };
}

describe("GitRepo", () => {
  it("resolves refs, lists Application manifests, and reads files from a ref", () => {
    const { runner, calls } = fakeRunner({
      "git rev-parse --verify --quiet origin/master^{commit}": {
        status: 0,
        stdout: "b488266edcbd1277c68646ddd3546c3321c71ec2\n",
        stderr: "",
      },
      "git ls-tree -r --name-only origin/master": {
        status: 0,
        stdout: [
          "apps/backup/backrest/application.yaml",
          "apps/backup/backrest/values.yaml",
          "apps/media/bazarr/application.yaml",
          "bootstrap/system.yaml",
          "README.md",
        ].join("\n"),
        stderr: "",
      },
      "git show origin/master:bootstrap/system.yaml": {
        status: 0,
        stdout: "kind: Application\n",
        stderr: "",
      },
      "git remote get-url origin": {
        status: 0,
        stdout: "git@github.com:hobroker/selfhosted.git\n",
        stderr: "",
      },
      "git show origin/master:apps/backup/backrest/values.yaml": {
        status: 0,
        stdout: "ingress:\n  main:\n    enabled: true\n",
        stderr: "",
      },
      "git show origin/master:apps/media/bazarr/values.yaml": {
        status: 128,
        stdout: "",
        stderr: "fatal: path does not exist",
      },
    });
    const repo = new GitRepo(runner);

    expect(repo.resolveCommit("origin/master")).toBe(baseSha);
    expect(repo.listManifestPaths("origin/master")).toEqual([
      "apps/backup/backrest/application.yaml",
      "apps/media/bazarr/application.yaml",
      "bootstrap/system.yaml",
    ]);
    expect(repo.showFile("origin/master", "bootstrap/system.yaml")).toContain("Application");
    expect(repo.readFileIfExists("origin/master", "apps/backup/backrest/values.yaml")).toContain(
      "ingress:",
    );
    expect(repo.readFileIfExists("origin/master", "apps/media/bazarr/values.yaml")).toBeNull();
    expect(repo.remoteUrl()).toBe("git@github.com:hobroker/selfhosted.git");
    expect(calls.map((c) => [c.command, ...c.args])).toContainEqual([
      "git",
      "show",
      "origin/master:bootstrap/system.yaml",
    ]);
  });

  it("throws when a ref cannot be resolved", () => {
    const repo = new GitRepo((command, args) => {
      if (command === "git" && args[0] === "rev-parse") {
        return { status: 128, stdout: "", stderr: "fatal: bad revision" };
      }
      throw new Error("unexpected");
    });

    expect(() => repo.resolveCommit("missing")).toThrow("git ref not found: missing");
  });
});

describe("Kubectl", () => {
  it("passes the configured context and parses Application items", () => {
    const { runner, calls } = fakeRunner({
      "kubectl --context talos get applications.argoproj.io -n argocd -o json": {
        status: 0,
        stdout: JSON.stringify({ items: [{ metadata: { name: "argocd" } }] }),
        stderr: "",
      },
    });
    const kubectl = new Kubectl(runner, "talos");

    expect(kubectl.getApplications()).toEqual([{ metadata: { name: "argocd" } }]);
    expect(calls).toHaveLength(1);
  });

  it("pipes manifests to kubectl apply and returns failure details", () => {
    const { runner, calls } = fakeRunner({
      "kubectl apply -f -": {
        status: 1,
        stdout: "",
        stderr: "validation failed",
      },
    });
    const kubectl = new Kubectl(runner);

    const result = kubectl.applyManifest("kind: Application\n");

    expect(result).toEqual({ status: 1, stdout: "", stderr: "validation failed" });
    expect(calls[0]?.input).toBe("kind: Application\n");
  });

  it("throws when listing applications fails", () => {
    const kubectl = new Kubectl(() => ({
      status: 1,
      stdout: "",
      stderr: "connection refused",
    }));

    expect(() => kubectl.getApplications()).toThrow(
      "failed to list Argo CD Applications in namespace argocd",
    );
  });
});
