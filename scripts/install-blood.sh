#!/usr/bin/env bash
# Installs the Blood release that package.blood names into $1, for Linux, and downloads the
# packages of package.lock.
#
# A new version needs its own checksums below, from the SHA256SUMS.txt of the release.

set -euo pipefail

directory="$1"
project="$(dirname "$0")/.."
version="$(sed -n 's/.*toolchain: "\(.*\)".*/\1/p' "$project/package.blood")"

case "$(uname -m)" in
  x86_64) platform=linux-x86_64 checksum=0c5e90877eda2a174500dbe02f37b35b0c5e771a7e60919b3eb42cb517fd7e84 ;;
  aarch64) platform=linux-arm64 checksum=68a0dd09f4386ee8a39c4120857e015fc94afa1830ca98341bb7a0fb294b2249 ;;
esac

archive="$(mktemp)"
trap 'rm -f "$archive"' EXIT
curl --fail --silent --show-error --location --retry 5 --output "$archive" \
  "https://github.com/anomalyco/blood/releases/download/v$version/blood-$version-$platform.tar.gz"
echo "$checksum  $archive" | sha256sum --check --quiet

mkdir -p "$directory"
tar --extract --gzip --no-same-owner --file "$archive" --directory "$directory"

cd "$project"
"$directory/blood" pkg fetch
