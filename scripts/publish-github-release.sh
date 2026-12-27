#!/usr/bin/env bash
set -euo pipefail

artifacts_dir=""
repo=""
tag=""

while [ $# -gt 0 ]; do
    case "$1" in
        --artifacts)
            artifacts_dir="${2:-}"
            shift 2
            ;;
        --repo)
            repo="${2:-}"
            shift 2
            ;;
        --tag)
            tag="${2:-}"
            shift 2
            ;;
        *)
            echo "Unknown argument: $1" >&2
            exit 1
            ;;
    esac
done

if [ -z "$artifacts_dir" ] || [ -z "$repo" ] || [ -z "$tag" ]; then
    echo "Usage: $0 --artifacts <dir> --repo <owner/repo> --tag <vX.Y.Z>" >&2
    exit 1
fi

if [[ ! "$tag" =~ ^v[0-9A-Za-z][0-9A-Za-z._-]*$ ]]; then
    echo "Invalid release tag format: $tag" >&2
    exit 1
fi

if [[ ! "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]; then
    echo "Invalid GitHub repository slug format: $repo" >&2
    exit 1
fi

if [ ! -d "$artifacts_dir" ]; then
    echo "Artifacts directory does not exist: $artifacts_dir" >&2
    exit 1
fi

token="${GITHUB_TOKEN:-}"
if [ -z "$token" ]; then
    echo "GITHUB_TOKEN environment variable is required for publishing." >&2
    exit 1
fi

if [[ "$token" == *$'\n'* || "$token" == *$'\r'* ]]; then
    echo "GITHUB_TOKEN contains invalid newlines." >&2
    exit 1
fi

for tool in curl sha256sum mktemp sed grep head; do
    if ! command -v "$tool" >/dev/null 2>&1; then
        echo "Required tool not found: $tool" >&2
        exit 1
    fi
done

echo "== Verifying staged release artifacts =="
for required_file in SHA256SUMS.txt build-metadata.json disksage.exe; do
    if [ ! -f "$artifacts_dir/$required_file" ]; then
        echo "Missing required release artifact: $required_file" >&2
        exit 1
    fi
done

installers=("$artifacts_dir"/DiskSage_*_x64-setup.exe)
if [ ${#installers[@]} -ne 1 ] || [ ! -f "${installers[0]}" ]; then
    echo "Expected exactly one DiskSage NSIS installer executable in $artifacts_dir" >&2
    exit 1
fi

(
    cd "$artifacts_dir"
    sha256sum --check SHA256SUMS.txt
)
echo "Artifact checksum verification passed."

tmp_dir="$(mktemp -d)"
trap 'rm -rf "$tmp_dir"' EXIT

curl_config="$tmp_dir/curl.conf"
escaped_token="$token"
escaped_token="${escaped_token//\\/\\\\}"
escaped_token="${escaped_token//\"/\\\"}"

{
    printf 'header = "Accept: application/vnd.github+json"\n'
    printf 'header = "X-GitHub-Api-Version: 2022-11-28"\n'
    printf 'header = "Authorization: Bearer %s"\n' "$escaped_token"
} > "$curl_config"
chmod 600 "$curl_config"

api_base="https://api.github.com/repos/$repo"
release_json="$tmp_dir/release.json"

echo "== Querying GitHub release for tag $tag =="
http_code=$(curl --config "$curl_config" --silent --show-error --location \
    --output "$release_json" --write-out '%{http_code}' \
    "$api_base/releases/tags/$tag")

release_id=""
upload_url=""

if [ "$http_code" = "200" ]; then
    echo "Release $tag already exists on GitHub. Verifying/uploading missing assets."
    release_id=$(sed -n 's/^[[:space:]]*"id": \([0-9][0-9]*\),\{0,1\}$/\1/p' "$release_json" | head -n 1)
    upload_url=$(sed -n 's/^[[:space:]]*"upload_url": "\([^"]*\)".*/\1/p' "$release_json" | head -n 1)
elif [ "$http_code" = "404" ]; then
    echo "Release $tag does not exist. Creating new release."
    payload="$tmp_dir/create.json"
    cat <<EOF > "$payload"
{
  "tag_name": "$tag",
  "name": "DiskSage $tag",
  "body": "Automated release for DiskSage $tag. Includes unsigned portable x64 executable and NSIS installer. Verify integrity with SHA256SUMS.txt.",
  "draft": false,
  "prerelease": false,
  "generate_release_notes": false
}
EOF
    create_resp="$tmp_dir/create_resp.json"
    create_code=$(curl --config "$curl_config" --silent --show-error --location \
        --request POST --header "Content-Type: application/json" \
        --data-binary "@$payload" \
        --output "$create_resp" --write-out '%{http_code}' \
        "$api_base/releases")

    if [ "$create_code" != "201" ]; then
        echo "Failed to create GitHub release (HTTP $create_code):" >&2
        cat "$create_resp" >&2
        exit 1
    fi
    release_id=$(sed -n 's/^[[:space:]]*"id": \([0-9][0-9]*\),\{0,1\}$/\1/p' "$create_resp" | head -n 1)
    upload_url=$(sed -n 's/^[[:space:]]*"upload_url": "\([^"]*\)".*/\1/p' "$create_resp" | head -n 1)
else
    echo "Unexpected GitHub API error when querying release (HTTP $http_code):" >&2
    cat "$release_json" >&2
    exit 1
fi

if [ -z "$release_id" ] || [ -z "$upload_url" ]; then
    echo "Failed to extract release ID or upload URL from GitHub API response." >&2
    exit 1
fi

upload_base="${upload_url%%\{*}"

assets_json="$tmp_dir/assets.json"
curl --config "$curl_config" --silent --show-error --location \
    --output "$assets_json" \
    "$api_base/releases/$release_id/assets?per_page=100"

echo "== Uploading release assets =="
for file_path in "$artifacts_dir"/*; do
    [ -f "$file_path" ] || continue
    filename="$(basename "$file_path")"
    if [[ ! "$filename" =~ ^[A-Za-z0-9._-]+$ ]]; then
        echo "Skipping file with unsafe name: $filename" >&2
        continue
    fi

    if grep -Fq "\"name\": \"$filename\"" "$assets_json"; then
        echo "Asset already attached to release: $filename"
        continue
    fi

    echo "Uploading asset: $filename"
    asset_url="${upload_base}?name=${filename}"
    upload_resp="$tmp_dir/upload_resp.json"
    upload_code=$(curl --config "$curl_config" --silent --show-error --location \
        --request POST --header "Content-Type: application/octet-stream" \
        --data-binary "@$file_path" \
        --output "$upload_resp" --write-out '%{http_code}' \
        "$asset_url")

    if [ "$upload_code" = "201" ]; then
        echo "Successfully uploaded $filename"
    elif [ "$upload_code" = "422" ]; then
        echo "Asset $filename may already exist (HTTP 422)."
    else
        echo "Failed to upload $filename (HTTP $upload_code):" >&2
        cat "$upload_resp" >&2
        exit 1
    fi
done

echo "GitHub release publishing completed successfully for $tag ($repo)."
