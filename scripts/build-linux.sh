#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 || $# -gt 2 || ! $1 =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
    printf 'Usage: bash scripts/build-linux.sh MAJOR.MINOR.PATCH [OUTPUT_DIRECTORY]\n' >&2
    exit 2
fi

version=$1
repository=$(cd -- "$(dirname -- "$0")/.." && pwd)
output=${2:-$repository/artifacts/packages}
output=$(realpath -m -- "$output")
case "$output" in
    "$repository/CSO"|"$repository/CSO/"*)
        printf 'Choose an output directory outside CSO.\n' >&2
        exit 2
        ;;
esac
mkdir -p -- "$output"

scratch=$(mktemp -d -t cso-linux.XXXXXXXX)
trap 'rm -rf -- "$scratch"' EXIT
root="$scratch/package"
app="$root/usr/lib/claude-session-organiser"
portable="ClaudeSessionOrganiser-$version-linux-x64"
published="$scratch/$portable"

cd -- "$repository/CSO"
dotnet publish ../linux/SessionOrganiser.Linux.csproj \
    --configuration Release --runtime linux-x64 --self-contained true \
    --artifacts-path "$scratch/build" --output "$published" \
    -p:DebugType=None -p:DebugSymbols=false "-p:Version=$version"

test -x "$published/session-organiser"
test -f "$published/wwwroot/index.html"
test -f "$published/wwwroot/docs/README.md"

install -m 0644 "$repository/LICENSE" "$published/LICENSE"
tar -czf "$scratch/$portable.tar.gz" -C "$scratch" "$portable"

install -d "$app"
cp -a "$published/." "$app/"
# Native packages install the license in their documentation directory.
rm -- "$app/LICENSE"

install -d "$root/DEBIAN" "$root/usr/bin" "$root/usr/share/applications" "$root/usr/share/doc/claude-session-organiser"
ln -s ../lib/claude-session-organiser/session-organiser "$root/usr/bin/session-organiser"
install -m 0644 "$repository/packaging/claude-session-organiser.desktop" "$root/usr/share/applications/"
install -m 0644 "$repository/LICENSE" "$root/usr/share/doc/claude-session-organiser/copyright"

cat > "$root/DEBIAN/control" <<EOF
Package: claude-session-organiser
Version: $version
Section: utils
Priority: optional
Architecture: amd64
Maintainer: RealPlasticCheese <78635062+RealPlasticCheese@users.noreply.github.com>
Depends: ca-certificates, libc6, libgcc-s1, libgssapi-krb5-2, libicu70 | libicu72 | libicu74 | libicu76, libssl3t64 | libssl3, libstdc++6, tzdata, zlib1g, xdg-utils
Homepage: https://github.com/RealPlasticCheese/ClaudeSessionOrganiser
Description: Organise Claude Code sessions in a local browser board
 Sort sessions into columns and keep tags, notes, and transcript search in one place.
EOF

name="claude-session-organiser_${version}_amd64.deb"
dpkg-deb --root-owner-group --build "$root" "$scratch/$name"
rpm_top="$scratch/rpm"
rpmbuild -bb --define "_topdir $rpm_top" --define "package_version $version" \
    --define "package_root $root" "$repository/packaging/claude-session-organiser.spec"

rpm="claude-session-organiser-$version-1.x86_64.rpm"
install -m 0644 "$scratch/$name" "$scratch/$portable.tar.gz" "$rpm_top/RPMS/x86_64/$rpm" "$output/"
printf '%s\n' "$output/$name" "$output/$portable.tar.gz" "$output/$rpm"
