#!/usr/bin/env bash
# Puts the `orca` command of one fixed release of Orca on the PATH, for the unit tests, the types
# and the check of the manifest. Nothing is installed and the app is not started: its package is
# unpacked, and the command runs by itself. With it comes the program Orca runs plugins in, which has
# Bun inside (tools/in-orca.ts).
#
# That program has no test runner, so the public Bun is put there too, the one it is made with, for the
# unit tests (`npm run test:bun`).
#
# To move to another release, change VERSION and the six hashes together. They are the sha256 that
# GitHub shows beside each file of https://github.com/stablyai/orca/releases. This stops if that one has
# another Bun, and says which: change BUN and its six hashes too, which are those of
# https://github.com/oven-sh/bun/releases.
set -euo pipefail

VERSION=1.4.321
BUN=1.5.0
case "$RUNNER_OS-$RUNNER_ARCH" in
  Linux-X64) file=orca-ide_${VERSION}_amd64.deb sha256=b593194dbf825a8d5a05c633ae0d8ce39599507bc417b6dc5c7b02e2452dd468 ;;
  Linux-ARM64) file=orca-ide_${VERSION}_arm64.deb sha256=8a4f9a4fd937aba5d9d87ee22ca156d086798ff326d81b2e9631ee9b964b825f ;;
  Windows-X64) file=orca-windows-setup.exe app=app-64.7z sha256=a11bfd06f77a1b5daf74f568dcb7d0720bdf4c5914be3eb7d851af2eb84733b9 ;;
  Windows-ARM64) file=orca-windows-setup-arm64.exe app=app-arm64.7z sha256=8fb414b51fad123cdeb7e3f1015706735aabccef2321db66579e805f58f66cad ;;
  macOS-ARM64) file=Orca-${VERSION}-arm64-mac.zip sha256=36cb1d971e07e4f458792bf3aaa522451ca94916a5b53c6f1adb2cf7d976feb3 ;;
  macOS-X64) file=Orca-${VERSION}-mac.zip sha256=aacaafdadf969cc67611f68bf7a0b967660f61935fc2e88f33659d4f7f40ecce ;;
  *) echo "No package of Orca for $RUNNER_OS $RUNNER_ARCH" >&2; exit 1 ;;
esac
case "$RUNNER_OS-$RUNNER_ARCH" in
  Linux-X64) bun=bun-linux-x64 bun_sha256=a88270d43012c3dd0bf41f1977af753851c383b179c889ae1dba822c43533b8e ;;
  Linux-ARM64) bun=bun-linux-aarch64 bun_sha256=24f0230bcb70747cf48920197a22ba4e057d67636381a3a764b6a77f7062f159 ;;
  Windows-X64) bun=bun-windows-x64 bun_sha256=a0d14cdac6a3b97cb232fa0786fd371f2634241067e3e6b7f0ed73dcb3054511 ;;
  Windows-ARM64) bun=bun-windows-aarch64 bun_sha256=57487677cf4310a3770b6eab8758611cb267a40b50df5f13eefd0bcdff2e42c5 ;;
  macOS-ARM64) bun=bun-darwin-aarch64 bun_sha256=f194c2c97c18cf3b1e55b5be86bcc6f31d8fb614e196da266986df44027e6e67 ;;
  macOS-X64) bun=bun-darwin-x64 bun_sha256=02fc11bf84ae4fc0ff8b63e744f4e25599a277109e144f65b0e2f491bc9e29d5 ;;
esac

get() {
  curl -fsSL --retry 3 -o "$1" "$2"
  echo "$3  $1" | if command -v sha256sum >/dev/null; then sha256sum -c -; else shasum -a 256 -c -; fi
}
cd "$RUNNER_TEMP"
get "$bun.zip" "https://github.com/oven-sh/bun/releases/download/bun-v$BUN/$bun.zip" "$bun_sha256" &
get "$file" "https://github.com/stablyai/orca/releases/download/v$VERSION/$file" "$sha256"
wait $!

case "$RUNNER_OS" in
  Linux)
    dpkg-deb -x "$file" orca
    ln -s orca-ide orca/opt/Orca/resources/bin/orca
    unzip -q "$bun.zip"
    resources=$PWD/orca/opt/Orca/resources
    ;;
  Windows)
    # The app is a second archive inside the installer.
    7z e -y "$file" "\$PLUGINSDIR/$app" >/dev/null
    7z x -y -oorca "$app" >/dev/null
    7z x -y "$bun.zip" >/dev/null
    resources=$PWD/orca/resources
    ;;
  macOS)
    ditto -x -k "$file" orca
    ditto -x -k "$bun.zip" .
    resources=$PWD/orca/Orca.app/Contents/Resources
    ;;
esac

# All that Orca's program has of Bun's own command is what says which one it is.
theirs=$(BUN_BE_BUN=1 "$resources/runtime/bun-aot/orca-runtime" --revision)
ours=$("$bun/bun" --revision)
if [ "$theirs" != "$ours" ]; then
  echo "::error::Orca $VERSION comes with Bun $theirs, and the tests would run in $ours: change BUN in .github/orca.sh"
  exit 1
fi

for folder in "$resources/bin" "$PWD/$bun"; do
  if [ "$RUNNER_OS" = Windows ]; then cygpath -w "$folder"; else echo "$folder"; fi
done >>"$GITHUB_PATH"
