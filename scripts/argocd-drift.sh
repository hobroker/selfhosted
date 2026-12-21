#!/usr/bin/env bash
# Compare live Argo CD Applications with the Application manifests committed to
# a git ref (default: origin/master).
#
# Reports:
#   - Application spec/metadata drift against apps/**/application.yaml and
#     bootstrap/system.yaml
#   - Applications present only in the cluster or only in git (missing in git
#     is reported as informational)
#   - Self-hosted git source revisions not synced to the target ref commit
#   - Applications whose sync status is not Synced or health is not Healthy
#
# Usage: scripts/argocd-drift.sh [--apply] [git-ref]
#        --apply  apply drifted Application manifests with kubectl apply.
#                 Existing deployed Applications are updated from git-ref;
#                 apps not deployed are not created and live-only apps are
#                 not deleted.
# Env:   KUBECTL_CONTEXT=<context>  Optional kubectl context to use.
#
# Exit codes: 0 = no drift (or all drift applied), 1 = drift remains, 2 = usage/cluster error.
set -euo pipefail

usage() {
  cat <<'EOF'
Usage: scripts/argocd-drift.sh [--apply] [git-ref]

Compare live Argo CD Applications in namespace "argocd" with Application
manifests on the given git ref (default: origin/master).

Options:
  --apply  Apply the manifests from git-ref to Applications with manifest drift
           (does not create not-deployed apps or delete live-only apps)

Environment:
  KUBECTL_CONTEXT  Optional kubectl context to use (default: current context)
EOF
}

APPLY=false
BASE_REF="origin/master"
BASE_REF_SET=false
while [ $# -gt 0 ]; do
  case "$1" in
    -h | --help)
      usage
      exit 0
      ;;
    --apply)
      APPLY=true
      shift
      ;;
    -*)
      echo "error: unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
    *)
      if [ "$BASE_REF_SET" = true ]; then
        echo "error: too many arguments" >&2
        usage >&2
        exit 2
      fi
      BASE_REF="$1"
      BASE_REF_SET=true
      shift
      ;;
  esac
done

for cmd in git kubectl jq; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "error: required command not found: $cmd" >&2
    exit 2
  fi
done

if ! git rev-parse --verify --quiet "${BASE_REF}^{commit}" >/dev/null; then
  echo "error: git ref not found: $BASE_REF" >&2
  exit 2
fi
BASE_SHA=$(git rev-parse "${BASE_REF}^{commit}")

KUBECTL=(kubectl)
if [ -n "${KUBECTL_CONTEXT:-}" ]; then
  KUBECTL+=("--context" "$KUBECTL_CONTEXT")
fi

TMPDIR=$(mktemp -d)
trap 'rm -rf "$TMPDIR"' EXIT

LIVE_JSON="$TMPDIR/live.json"
if ! "${KUBECTL[@]}" get applications.argoproj.io -n argocd -o json >"$LIVE_JSON"; then
  echo "error: failed to list Argo CD Applications in namespace argocd" >&2
  exit 2
fi

NORMALIZE_FILTER='
def clean_annotations:
  ((. // {}) | with_entries(
    select(.key != "kubectl.kubernetes.io/last-applied-configuration")
    | select(.key | test("^argocd\\.argoproj\\.io/(hydrate|tracking-id)") | not)
  ));
def normalize:
  {
    apiVersion: .apiVersion,
    kind: .kind,
    metadata: {
      name: .metadata.name,
      namespace: .metadata.namespace,
      labels: (.metadata.labels // {}),
      annotations: (.metadata.annotations | clean_annotations)
    },
    spec: .spec
  };
'

: >"$TMPDIR/repo-names.txt"
: >"$TMPDIR/repo-apps.tsv"
repo_count=0

while IFS= read -r path; do
  [ -n "$path" ] || continue
  if ! manifest_json=$(git show "${BASE_REF}:${path}" | "${KUBECTL[@]}" create --dry-run=client --validate=false -o json -f -); then
    echo "error: failed to parse manifest ${BASE_REF}:${path}" >&2
    exit 2
  fi
  name=$(printf '%s' "$manifest_json" | jq -r '.metadata.name')
  if [ -z "$name" ] || [ "$name" = "null" ]; then
    echo "error: manifest ${BASE_REF}:${path} has no metadata.name" >&2
    exit 2
  fi
  printf '%s' "$manifest_json" | jq "$NORMALIZE_FILTER"' normalize' >"$TMPDIR/repo-${name}.json"
  printf '%s\t%s\n' "$name" "$path" >>"$TMPDIR/repo-apps.tsv"
  printf '%s\n' "$name" >>"$TMPDIR/repo-names.txt"
  repo_count=$((repo_count + 1))
done < <(git ls-tree -r --name-only "$BASE_REF" |
  grep -E '^(apps/[^/]+/[^/]+/application\.yaml|bootstrap/system\.yaml)$' |
  sort)

if [ "$repo_count" -eq 0 ]; then
  echo "error: no Application manifests found on $BASE_REF" >&2
  exit 2
fi

printf 'Comparing live Argo CD Applications with %s (%s)\n\n' "$BASE_REF" "${BASE_SHA:0:12}"

manifest_drift=0
not_deployed=0
: >"$TMPDIR/apply.tsv"

printf '== Application manifests ==\n'
while IFS=$'\t' read -r name path; do
  if ! jq -e --arg n "$name" '.items[] | select(.metadata.name == $n)' "$LIVE_JSON" >/dev/null; then
    not_deployed=$((not_deployed + 1))
    printf '  not deployed: %s (%s)\n' "$name" "$path" >>"$TMPDIR/not-deployed.txt"
    continue
  fi

  live_norm="$TMPDIR/live-${name}.json"
  jq --arg n "$name" "$NORMALIZE_FILTER"' .items[] | select(.metadata.name == $n) | normalize' \
    "$LIVE_JSON" >"$live_norm"

  if ! jq -e -n --slurpfile l "$live_norm" --slurpfile m "$TMPDIR/repo-${name}.json" \
    '($l[0]) == ($m[0])' >/dev/null; then
    manifest_drift=$((manifest_drift + 1))
    printf '  DRIFT %s (%s)\n' "$name" "$path"
    printf '%s\t%s\n' "$name" "$path" >>"$TMPDIR/apply.tsv"
    jq -nr --slurpfile l "$live_norm" --slurpfile m "$TMPDIR/repo-${name}.json" '
      def diffs($live; $master; $path):
        if $live == $master then empty
        elif ($live | type) != ($master | type) then
          {path: $path, live: $live, master: $master}
        elif ($live | type) == "object" then
          (($live | keys) + ($master | keys) | unique[]) as $k
          | diffs($live[$k]; $master[$k]; $path + [$k])
        elif ($live | type) == "array" then
          if ($live | length) == ($master | length) then
            range(0; $live | length) as $i
            | diffs($live[$i]; $master[$i]; $path + [$i])
          else
            {path: $path, live: $live, master: $master}
          end
        else
          {path: $path, live: $live, master: $master}
        end;
      diffs($l[0]; $m[0]; [])
      | "    " + (.path | map(tostring) | join(".")) + ": live=" + (.live | tojson) + " master=" + (.master | tojson)
    '
  fi
done <"$TMPDIR/repo-apps.tsv"

if [ -f "$TMPDIR/not-deployed.txt" ]; then
  cat "$TMPDIR/not-deployed.txt"
fi
if [ "$manifest_drift" -eq 0 ]; then
  printf '  no drift\n'
fi

live_only=0
while IFS= read -r name; do
  [ -n "$name" ] || continue
  if ! grep -Fxq "$name" "$TMPDIR/repo-names.txt"; then
    printf '  LIVE ONLY: %s\n' "$name" >>"$TMPDIR/live-only.txt"
    live_only=$((live_only + 1))
  fi
done < <(jq -r '.items[].metadata.name' "$LIVE_JSON")

if [ -f "$TMPDIR/live-only.txt" ]; then
  cat "$TMPDIR/live-only.txt"
fi

printf '\n== Sync state ==\n'
status_issues=0
revision_issues=0

SELF_URL=$(git remote get-url origin 2>/dev/null || true)
case "$SELF_URL" in
  git@github.com:*) SELF_URL="https://github.com/${SELF_URL#git@github.com:}" ;;
esac
SELF_URL="${SELF_URL%.git}"

while IFS=$'\t' read -r name path; do
  if ! jq -e --arg n "$name" '.items[] | select(.metadata.name == $n)' "$LIVE_JSON" >/dev/null; then
    continue
  fi

  sync_status=$(jq -r --arg n "$name" \
    '.items[] | select(.metadata.name == $n) | (.status.sync.status // "Unknown")' "$LIVE_JSON")
  health_status=$(jq -r --arg n "$name" \
    '.items[] | select(.metadata.name == $n) | (.status.health.status // "Unknown")' "$LIVE_JSON")
  if [ "$sync_status" != "Synced" ] || [ "$health_status" != "Healthy" ]; then
    printf '  STATUS %s: sync=%s health=%s\n' "$name" "$sync_status" "$health_status"
    status_issues=$((status_issues + 1))
  fi

  jq -r --arg n "$name" --arg self "$SELF_URL" --arg expected "$BASE_SHA" '
    .items[]
    | select(.metadata.name == $n)
    | (.spec.sources // (if .spec.source then [.spec.source] else [] end)) as $sources
    | (.status.sync.revisions // (if .status.sync.revision then [.status.sync.revision] else [] end)) as $revs
    | range(0; $sources | length) as $i
    | $sources[$i] as $s
    | select((($s.repoURL // "") | sub("\\.git$"; "")) == $self)
    | select(($s.targetRevision // "") == "HEAD" or ($s.targetRevision // "") == "master")
    | if (($revs[$i] // "") != $expected)
      then "  REVISION \($n): sources[\($i)] synced=\($revs[$i] // "missing") expected=\($expected)"
      else empty
      end
  ' "$LIVE_JSON" >"$TMPDIR/revision-issues.txt"
  if [ -s "$TMPDIR/revision-issues.txt" ]; then
    cat "$TMPDIR/revision-issues.txt"
    revision_issues=$((revision_issues + $(wc -l <"$TMPDIR/revision-issues.txt" | tr -d ' ')))
  fi
done <"$TMPDIR/repo-apps.tsv"

if [ "$status_issues" -eq 0 ] && [ "$revision_issues" -eq 0 ]; then
  printf '  no issues\n'
fi

manifest_applied=0
apply_failed=0
if [ "$APPLY" = true ]; then
  printf '\n== Applying manifest changes ==\n'
  if [ -s "$TMPDIR/apply.tsv" ]; then
    while IFS=$'\t' read -r name path; do
      if git show "${BASE_REF}:${path}" | "${KUBECTL[@]}" apply -f - >"$TMPDIR/apply-${name}.out" 2>&1; then
        printf '  applied %s (%s)\n' "$name" "$path"
        manifest_applied=$((manifest_applied + 1))
      else
        printf '  FAILED %s (%s)\n' "$name" "$path"
        sed 's/^/    /' "$TMPDIR/apply-${name}.out"
        apply_failed=$((apply_failed + 1))
      fi
    done <"$TMPDIR/apply.tsv"
  else
    printf '  nothing to apply\n'
  fi
fi

remaining_issues=$((manifest_drift - manifest_applied + live_only + status_issues + revision_issues))

printf '\nSummary: %d manifest drift (%d applied, %d failed), %d live-only, %d sync/health issue(s), %d revision mismatch(es), %d not deployed (informational)\n' \
  "$manifest_drift" "$manifest_applied" "$apply_failed" "$live_only" "$status_issues" "$revision_issues" "$not_deployed"

if [ "$remaining_issues" -eq 0 ]; then
  if [ "$manifest_applied" -gt 0 ]; then
    printf 'OK: applied %d Application manifest change(s) from %s\n' "$manifest_applied" "$BASE_REF"
    printf 'Argo CD will sync the updated Applications; re-run the script after sync to verify.\n'
  else
    printf 'OK: live Argo CD Applications match %s\n' "$BASE_REF"
  fi
  exit 0
fi

printf 'DRIFT DETECTED: %d issue(s) remaining\n' "$remaining_issues"

printf '\nHint:\n'
if [ $((manifest_drift - manifest_applied)) -gt 0 ]; then
  if [ "$BASE_REF" = "origin/master" ]; then
    printf '  Apply drifted Application manifests: scripts/argocd-drift.sh --apply\n'
  else
    printf '  Apply drifted Application manifests: scripts/argocd-drift.sh --apply %s\n' "$BASE_REF"
  fi
fi
if [ "$apply_failed" -gt 0 ]; then
  printf '  Fix the kubectl apply errors above, then re-run with --apply.\n'
fi
if [ "$status_issues" -gt 0 ] || [ "$revision_issues" -gt 0 ]; then
  printf '  Wait for Argo CD auto-sync, or force sync an app: argocd app sync <app>\n'
fi
if [ "$live_only" -gt 0 ]; then
  printf '  Live-only Applications: add their manifest to master, or remove them if unused.\n'
fi
exit 1
