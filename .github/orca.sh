#!/usr/bin/env bash
# Puts the `orca` command of one fixed release of Orca on the PATH, for the unit tests, the types
# and the check of the manifest. Nothing is installed and the app is not started: its package is
# unpacked, and the command runs by itself. The program it runs plugins in comes with it.
#
# To move to another release, change VERSION and the six hashes together. They are the sha256 that
# GitHub shows beside each file of https://github.com/stablyai/orca/releases. It may need another in bun.sh.
set -euo pipefail

VERSION=1.4.321
case "$RUNNER_OS-$RUNNER_ARCH" in
  Linux-X64) file=orca-ide_${VERSION}_amd64.deb sha256=b593194dbf825a8d5a05c633ae0d8ce39599507bc417b6dc5c7b02e2452dd468 ;;
  Linux-ARM64) file=orca-ide_${VERSION}_arm64.deb sha256=8a4f9a4fd937aba5d9d87ee22ca156d086798ff326d81b2e9631ee9b964b825f ;;
  Windows-X64) file=orca-windows-setup.exe app=app-64.7z sha256=a11bfd06f77a1b5daf74f568dcb7d0720bdf4c5914be3eb7d851af2eb84733b9 ;;
  Windows-ARM64) file=orca-windows-setup-arm64.exe app=app-arm64.7z sha256=8fb414b51fad123cdeb7e3f1015706735aabccef2321db66579e805f58f66cad ;;
  macOS-ARM64) file=Orca-${VERSION}-arm64-mac.zip sha256=36cb1d971e07e4f458792bf3aaa522451ca94916a5b53c6f1adb2cf7d976feb3 ;;
  macOS-X64) file=Orca-${VERSION}-mac.zip sha256=aacaafdadf969cc67611f68bf7a0b967660f61935fc2e88f33659d4f7f40ecce ;;
  *) echo "No package of Orca for $RUNNER_OS $RUNNER_ARCH" >&2; exit 1 ;;
esac

cd "$RUNNER_TEMP"
curl -fsSL --retry 3 -o "$file" "https://github.com/stablyai/orca/releases/download/v$VERSION/$file"
echo "$sha256  $file" | if command -v sha256sum >/dev/null; then sha256sum -c -; else shasum -a 256 -c -; fi

case "$RUNNER_OS" in
  Linux)
    dpkg-deb -x "$file" orca
    ln -s orca-ide orca/opt/Orca/resources/bin/orca
    bin=$PWD/orca/opt/Orca/resources/bin
    ;;
  Windows)
    # The app is a second archive inside the installer.
    7z e -y "$file" "\$PLUGINSDIR/$app" >/dev/null
    7z x -y -oorca "$app" >/dev/null
    bin=$(cygpath -w "$PWD/orca/resources/bin")
    ;;
  macOS)
    ditto -x -k "$file" orca
    bin=$PWD/orca/Orca.app/Contents/Resources/bin
    ;;
esac
echo "$bin" >>"$GITHUB_PATH"
