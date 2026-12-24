#!/usr/bin/env bash
# Build the sealed server image set `malm server up` builds today, for this
# runner's architecture, and write its per-architecture manifest.
#
#   .github/scripts/build-server-images.sh --version V --output FILE --subjects FILE [--push]
#
# It reuses the same scripts as apps/cli/src/server/controller-images.ts:
# runtime catalog -> controller with the catalog sealed in -> compute from the
# sealed artifact -> API. Every image is saved and copied with the pinned
# skopeo. Without --push the copy goes to a local directory, which yields the
# same manifest digest a push would, and nothing leaves the runner. With --push
# each image goes to ghcr.io/malmhq (the caller has already logged in
# to ghcr.io). --push refuses to overwrite a tag that already exists
# (IMAGE_TAG_EXISTS); a failed release ships the next patch.
set -euo pipefail
# A failed copy inside $(...) must stop the script, not yield an empty digest.
shopt -s inherit_errexit

owner=ghcr.io/malmhq
# The push tool, pinned by tag and digest. Skopeo copies a Docker archive or an
# OCI layout archive, reports the manifest digest a push would produce, and
# reads back the manifest for the compression check and the size report.
skopeo_image='quay.io/skopeo/stable:v1.19.0@sha256:77e6c8901f6976bdfa87b8b14c40b96de754794c492d8ed295f77fba1454a4ab'

version='' output='' subjects='' push=0
while [ $# -gt 0 ]; do
  case "$1" in
    --version) version=${2:?--version requires a value}; shift 2 ;;
    --output) output=${2:?--output requires a path}; shift 2 ;;
    --subjects) subjects=${2:?--subjects requires a path}; shift 2 ;;
    --push) push=1; shift ;;
    *) echo "error: unknown argument: $1" >&2; exit 2 ;;
  esac
done
[ -n "$version" ] && [ -n "$output" ] && [ -n "$subjects" ] || {
  echo 'error: pass --version, --output and --subjects.' >&2
  exit 2
}

case "$(uname -m)" in
  x86_64) arch=amd64 ;;
  aarch64 | arm64) arch=arm64 ;;
  *) echo "error: unsupported architecture $(uname -m)." >&2; exit 2 ;;
esac
platform=linux/$arch

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
cd "$root"

# Baked into the API and controller logs, and added as a second tag on each built image.
commit=$(git rev-parse HEAD)
export MALM_COMMIT=$commit

work=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/malm-server-images.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
mkdir -- "$work/images"
: > "$subjects"
: > "$subjects.layers"

# --- Copy helpers.
authfile=()
if [ "$push" = 1 ]; then
  authfile=(--volume "$HOME/.docker/config.json:/auth.json:ro")
  skopeo_auth=(--authfile /auth.json)
else
  skopeo_auth=()
fi
skopeo() {
  docker run --rm --network host --user "$(id -u):$(id -g)" \
    --volume "$work/images:/images" "${authfile[@]}" \
    "$skopeo_image" "$@"
}
source "$root/.github/scripts/image-tag-guard.sh"
source "$root/.github/scripts/layer-compression-guard.sh"
# copy_out REPOSITORY TAG SOURCE [skopeo flags...]: prints the copied manifest digest.
copy_out() {
  local repository=$1 tag=$2 source=$3 destination compress=()
  shift 3
  if [ "$push" = 1 ]; then
    refuse_existing_tag "$repository" "$tag"
    destination=docker://$owner/$repository:$tag
  else
    # A registry push gzips uncompressed layers; dir: needs the flag to do the same,
    # so the size report below matches what a push stores.
    destination=dir:/images/out
    compress=(--dest-compress)
  fi
  rm -rf -- "$work/images/out" "$work/images/digest"
  skopeo copy --quiet "${compress[@]}" "${skopeo_auth[@]}" --digestfile /images/digest "$@" "$source" "$destination"
  local copied
  copied=$(cat "$work/images/digest")
  [[ $copied =~ ^sha256:[a-f0-9]{64}$ ]] || { echo "error: no digest for $repository." >&2; exit 1; }
  # Without --push, record each layer's compressed size for the workflow's size report.
  [ "$push" = 1 ] || jq -r --arg name "$repository:$tag" '.layers[] | [$name, .digest, .size] | @tsv' \
    "$work/images/out/manifest.json" >> "$subjects.layers"
  rm -rf -- "$work/images/out" "$work/images/digest"
  printf '%s  %s/%s\n' "${copied#sha256:}" "$owner" "$repository" >> "$subjects"
  printf '%s\n' "$copied"
}
# copy_built NAME LOCAL_IMAGE: copy a locally built image, tagged <version>-<arch>.
# A push also tags it sha-<commit>-<arch>.
copy_built() {
  local digest
  docker save --output "$work/images/image.tar" "$2"
  digest=$(copy_out "malm-$1" "$version-$arch" docker-archive:/images/image.tar)
  rm -f -- "$work/images/image.tar"
  if [ "$push" = 1 ]; then
    skopeo copy --quiet --preserve-digests "${skopeo_auth[@]}" \
      "docker://$owner/malm-$1@$digest" "docker://$owner/malm-$1:sha-$commit-$arch" >&2
  fi
  printf '%s/malm-%s@%s\n' "$owner" "$1" "$digest"
}

# Fail before the long builds if a release tag is already published.
if [ "$push" = 1 ]; then
  for name in controller compute api; do refuse_existing_tag "malm-$name" "$version-$arch"; done
fi

# --- Runtime images. The bundle archives are OCI layout tarballs; each one is
# verified against the catalog identity it records, then copied to its
# destination exactly as a push stores it.
bundle=$work/runtime-bundle
bash apps/api/scripts/build-local-runtime.sh "$bundle"
catalog=$bundle/runtime-images.json
catalog_sha=$(sha256sum "$catalog" | cut -d' ' -f1)
[ "$(jq -r .platform "$catalog")" = "$platform" ] || { echo "error: catalog is not $platform." >&2; exit 1; }
runtime_images='[]'
# The CLI picks an eval's images by the agent CLIs each one carries.
while IFS=$'\t' read -r kind image_id installations archive_sha; do
  hex=${image_id#sha256:}
  # The catalog key names the object-storage location; the bundle stores the
  # same archive under the image directory itself.
  archive=$bundle/runtime-images/$archive_sha.tar.gz
  [ -f "$archive" ] || { echo "error: runtime archive $archive_sha is missing." >&2; exit 1; }
  identity=$(python3 infra/images/runtime_images.py inspect-archive "$archive" "$platform")
  [ "$identity" = "\"$image_id\"" ] || {
    echo "error: runtime archive $archive_sha does not match $image_id." >&2
    exit 1
  }
  # Fail before anything is pushed if a runtime layer is uncompressed (#122).
  gunzip --stdout "$archive" > "$work/images/image.tar"
  offenders=$(layer_offenders "$(skopeo inspect --raw oci-archive:/images/image.tar)")
  [ -z "$offenders" ] || {
    echo "error: LAYER_UNCOMPRESSED: $image_id has uncompressed layers: $offenders. Build with Docker's containerd image store, which keeps layers gzipped." >&2
    exit 1
  }
  digest=$(copy_out malm-runtime "$version-$arch-${hex:0:12}" oci-archive:/images/image.tar --preserve-digests)
  rm -f -- "$work/images/image.tar"
  [ "$digest" = "$image_id" ] || { echo "error: runtime image $image_id changed digest." >&2; exit 1; }
  runtime_images=$(jq -c --arg kind "$kind" --arg digest "$digest" --arg owner "$owner" \
    --arg installations "$installations" \
    '. + [{kind: $kind, reference: "\($owner)/malm-runtime@\($digest)", digest: $digest,
      installations: ($installations | split(","))}]' \
    <<< "$runtime_images")
done < <(jq -r '.images[] | [(if .kind == "agent" then "agent" else "reviewer" end), .image_id,
  (.installations | join(",")), .archive.sha256] | @tsv' "$catalog")

# --- Controller (catalog sealed) and compute.
artifacts=$work/artifacts
mkdir "$artifacts"
bash apps/api/scripts/build-controller-image.sh --image malm/controller:ci \
  --compute-image malm/eval/compute:ci --platform "$platform" \
  --runtime-images "$catalog" --artifact-dir "$artifacts"
cmp "$artifacts/.local/eval-artifact/dist/eval-runtime/preparation/runtime/runtime-images.json" "$catalog"
eval_artifact=$artifacts/.local/eval-artifact
runtime_sha=$(tr -d '[:space:]' < "$eval_artifact/build-manifest.sha256")
[[ $runtime_sha =~ ^[a-f0-9]{64}$ ]]

# --- API.
bash apps/api/scripts/build-local-artifacts.sh api "$work/api"
docker build --file apps/api/Dockerfile --tag malm/api:ci "$work/api/api-artifact"

# --- Copy the built images and write this architecture's manifest.
controller=$(copy_built controller malm/controller:ci)
compute=$(copy_built compute malm/eval/compute:ci)
api=$(copy_built api malm/api:ci)
jq -n --arg platform "$platform" --arg api "$api" --arg controller "$controller" \
  --arg compute "$compute" --arg runtime_sha256 "$runtime_sha" \
  --arg runtime_catalog_sha256 "$catalog_sha" --argjson runtime_images "$runtime_images" \
  '{platform: $platform, api: $api, controller: $controller, compute: $compute,
    runtime_images: $runtime_images, runtime_sha256: $runtime_sha256,
    runtime_catalog_sha256: $runtime_catalog_sha256}' > "$output"
