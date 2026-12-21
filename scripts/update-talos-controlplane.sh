#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="${SELFHOSTED_REPO:-$(cd "$SCRIPT_DIR/.." && pwd)}"
TALOS_UPGRADE_FILE="${1:-$REPO/apps/system/tuppr/config/talos-upgrade.yaml}"
KUBERNETES_UPGRADE_FILE="${2:-$REPO/apps/system/tuppr/config/kubernetes-upgrade.yaml}"
CONTROLPLANE="${TALOS_CONTROLPLANE:-$HOME/.talos/controlplane.yaml}"

die() {
  echo "error: $*" >&2
  exit 1
}

extract_version() {
  local file="$1"
  local section="$2"

  awk -v section="$section" '
    /^[[:space:]]*#/ { next }
    /^spec:[[:space:]]*(#.*)?$/ { in_spec = 1; next }
    in_spec && /^[^[:space:]]/ { in_spec = 0; in_section = 0 }
    in_spec && $0 ~ "^  " section ":[[:space:]]*(#.*)?$" { in_section = 1; next }
    in_section && /^  [^[:space:]]/ { in_section = 0 }
    in_section && /^[[:space:]]+version:/ {
      line = $0
      sub(/^[[:space:]]*version:[[:space:]]*/, "", line)
      sub(/[[:space:]]+#.*$/, "", line)
      gsub(/^["\047]|["\047]$/, "", line)
      print line
      exit
    }
  ' "$file"
}

validate_manifest() {
  local file="$1"
  local kind="$2"
  local section="$3"
  local variable="$4"

  [[ -f "$file" ]] || die "$kind manifest not found: $file"
  grep -q "^kind: ${kind}$" "$file" || die "$file is not a ${kind} manifest"

  local version
  version="$(extract_version "$file" "$section")"
  [[ -n "$version" ]] || die "could not find spec.${section}.version in $file"
  [[ "$version" =~ ^v[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || die "invalid $kind version: $version"
  printf -v "$variable" '%s' "$version"
}

image_ref() {
  local needle="$1"
  grep -F "$needle" "$CONTROLPLANE" | head -1 | awk '{print $2}'
}

[[ -f "$CONTROLPLANE" ]] || die "controlplane config not found: $CONTROLPLANE"

validate_manifest "$TALOS_UPGRADE_FILE" TalosUpgrade talos talos_version
validate_manifest "$KUBERNETES_UPGRADE_FILE" KubernetesUpgrade kubernetes kubernetes_version

# Validate every image reference up front before touching the file.
factory_ref="$(image_ref 'image: factory.talos.dev/installer/')"
[[ -n "$factory_ref" ]] || die "no factory.talos.dev installer image found in $CONTROLPLANE"
factory_base="${factory_ref%:*}"
factory_current="${factory_ref##*:}"

kube_repos=(
  ghcr.io/siderolabs/kubelet
  registry.k8s.io/kube-apiserver
  registry.k8s.io/kube-controller-manager
  registry.k8s.io/kube-proxy
  registry.k8s.io/kube-scheduler
)

declare -a kube_refs=()
for repo in "${kube_repos[@]}"; do
  ref="$(image_ref "image: ${repo}:")"
  [[ -n "$ref" ]] || die "no Kubernetes image found for $repo in $CONTROLPLANE"
  kube_refs+=("$ref")
done

# Build literal old/new replacement pairs for the temp mapping file.
map_file="$(mktemp)"
tmp_file="$(mktemp)"
trap 'rm -f "$map_file" "$tmp_file"' EXIT

add_replacement() {
  local old="$1"
  local new="$2"
  if [[ "$old" != "$new" ]]; then
    printf '%s\t%s\n' "$old" "$new" >> "$map_file"
  fi
}

add_replacement "$factory_ref" "${factory_base}:${talos_version}"
for ref in "${kube_refs[@]}"; do
  repo="${ref%:*}"
  add_replacement "$ref" "${repo}:${kubernetes_version}"
done

if [[ ! -s "$map_file" ]]; then
  echo "Already up to date: Talos ${factory_current}, Kubernetes ${kubernetes_version}"
  exit 0
fi

awk -v mapfile="$map_file" '
  BEGIN {
    while ((getline line < mapfile) > 0) {
      split(line, pair, "\t")
      olds[++count] = pair[1]
      news[count] = pair[2]
    }
    close(mapfile)
  }
  {
    for (i = 1; i <= count; i++) {
      old = olds[i]
      new = news[i]
      while ((pos = index($0, old)) > 0) {
        $0 = substr($0, 1, pos - 1) new substr($0, pos + length(old))
      }
    }
    print
  }
' "$CONTROLPLANE" > "$tmp_file"

chmod 600 "$tmp_file"
mv "$tmp_file" "$CONTROLPLANE"
trap 'rm -f "$map_file"' EXIT

echo "Updated $CONTROLPLANE:"
while IFS=$'\t' read -r old new; do
  echo "  $old -> $new"
done < "$map_file"
