// Generates the two bootstrap scripts that ship in grip-install.zip: they put the pinned Node.js runtime at
// ~/.grip/runtime/ on a machine that has NO Node, using only tools the OS ships (macOS: bash, curl, shasum, tar,
// codesign; Windows: PowerShell 5.1+, curl.exe, tar.exe), so the installer (a Node program) can then be run with
// that runtime. The pins (version, archive hash, binary size and hash, signer) are baked in from
// flavour/runtime-pins.json at package time, so nothing is parsed at run time and they travel with the release.
// Same checks as src/bridge/src/runtime.ts (which re-checks on every install and update): official download
// first, the mirror second, archive SHA-256, extracted binary size + SHA-256, signer, `--version`, then a swap.

const PLAT_SH = ['darwin-x64', 'darwin-arm64'];

export function bootstrapSh(pins) {
  const n = pins.node;
  const cases = PLAT_SH.map((k) => {
    const p = n.platforms[k];
    return `  ${k}) ARCHIVE='${p.archive}'; ARCHIVE_SHA='${p.archiveSha256}'; MEMBER='${p.member}'; BIN_BYTES='${p.binaryBytes}'; BIN_SHA='${p.binarySha256}' ;;`;
  }).join('\n');
  return `#!/bin/bash
# bootstrap-runtime.sh: puts the pinned, official Node.js ${n.version} at \${GRIP_HOME:-~/.grip}/runtime/node (macOS).
# Needs only stock tools. Prints one last line: runtime:current | runtime:installed ${n.version} | err:runtime
set -u
PATH=/usr/bin:/bin:/usr/sbin:/sbin; export PATH
VER='${n.version}'
OFFICIAL='${n.official}'
MIRROR='${n.mirror}'
TEAM='${n.signing.darwinTeamId}'
HOME_DIR="\${GRIP_HOME:-$HOME/.grip}"
die() { echo "runtime: $*"; echo "err:runtime"; exit 1; }

if [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = "1" ]; then PLAT=darwin-arm64; else PLAT=darwin-x64; fi
case "$PLAT" in
${cases}
  *) die "no pin for $PLAT" ;;
esac

RT="$HOME_DIR/runtime"
if [ -x "$RT/node" ] && [ "$(cat "$RT/VERSION" 2>/dev/null)" = "$VER $PLAT" ] && [ "$(stat -f %z "$RT/node" 2>/dev/null)" = "$BIN_BYTES" ]; then
  echo "runtime:current"; exit 0
fi

mkdir -p "$HOME_DIR" || die "cannot create $HOME_DIR"
TMP=$(mktemp -d "$HOME_DIR/.runtime-tmp-XXXXXX") || die "cannot create a temp folder"
trap 'rm -rf "$TMP"' EXIT
GOT=0
for BASE in "$OFFICIAL" "$MIRROR"; do
  echo "runtime: downloading Node.js $VER ($PLAT) from $BASE"
  if curl -fsSL --proto '=https' --connect-timeout 20 --retry 3 --retry-delay 2 --speed-limit 10240 --speed-time 60 --max-time 1800 -o "$TMP/$ARCHIVE" "$BASE$ARCHIVE" \\
     && [ "$(shasum -a 256 "$TMP/$ARCHIVE" | cut -d' ' -f1)" = "$ARCHIVE_SHA" ]; then GOT=1; break; fi
  echo "runtime: that download failed or did not match its checksum"
done
[ "$GOT" = 1 ] || die "could not download Node.js $VER"

tar -xzf "$TMP/$ARCHIVE" -C "$TMP" "$MEMBER" || die "could not unpack the archive"
BIN="$TMP/$MEMBER"
[ "$(stat -f %z "$BIN")" = "$BIN_BYTES" ] || die "the binary has the wrong size"
[ "$(shasum -a 256 "$BIN" | cut -d' ' -f1)" = "$BIN_SHA" ] || die "the binary does not match its checksum"
chmod 755 "$BIN"
codesign --verify --strict "$BIN" 2>/dev/null || die "the binary has no valid signature"
codesign -dv --verbose=2 "$BIN" 2>&1 | grep -q "TeamIdentifier=$TEAM" || die "the binary is not signed by the Node.js release team"
[ "$("$BIN" --version 2>/dev/null)" = "$VER" ] || die "the binary does not report $VER"

rm -rf "$RT.new" "$RT.old"
mkdir -p "$RT.new" && cp "$BIN" "$RT.new/node" && chmod 755 "$RT.new/node" && echo "$VER $PLAT" > "$RT.new/VERSION" || die "could not stage the runtime"
if [ -d "$RT" ]; then mv "$RT" "$RT.old" || die "could not replace the old runtime"; fi
mv "$RT.new" "$RT" || { [ -d "$RT.old" ] && mv "$RT.old" "$RT"; die "could not move the runtime into place"; }
rm -rf "$RT.old"
echo "runtime:installed $VER $PLAT"
`;
}

export function bootstrapPs1(pins) {
  const n = pins.node;
  const p = n.platforms['win-x64'];
  return `# bootstrap-runtime.ps1: puts the pinned, official Node.js ${n.version} at $env:GRIP_HOME\\runtime\\node.exe
# (default $env:USERPROFILE\\.grip). Needs only what Windows ships. Last line: runtime:current | runtime:installed | err:runtime
$ErrorActionPreference = 'Stop'
$Ver = '${n.version}'; $Plat = 'win-x64'
$Official = '${n.official}'; $Mirror = '${n.mirror}'
$Archive = '${p.archive}'; $ArchiveSha = '${p.archiveSha256}'; $Member = '${p.member}'
$BinBytes = ${p.binaryBytes}; $BinSha = '${p.binarySha256}'; $Signer = '${n.signing.windowsSigner}'
$HomeDir = if ($env:GRIP_HOME) { $env:GRIP_HOME } else { Join-Path $env:USERPROFILE '.grip' }
function Fail($m) { Write-Output "runtime: $m"; Write-Output 'err:runtime'; exit 1 }
$Rt = Join-Path $HomeDir 'runtime'
try {
  $stamp = Join-Path $Rt 'VERSION'; $exe = Join-Path $Rt 'node.exe'
  if ((Test-Path $exe) -and (Test-Path $stamp) -and ((Get-Content $stamp -Raw).Trim() -eq "$Ver $Plat") -and ((Get-Item $exe).Length -eq $BinBytes)) { Write-Output 'runtime:current'; exit 0 }
  New-Item -ItemType Directory -Force -Path $HomeDir | Out-Null
  $Tmp = Join-Path $HomeDir ('.runtime-tmp-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $Tmp | Out-Null
  $got = $false
  foreach ($base in @($Official, $Mirror)) {
    Write-Output "runtime: downloading Node.js $Ver ($Plat) from $base"
    & curl.exe -fsSL --proto '=https' --connect-timeout 20 --retry 3 --retry-delay 2 --speed-limit 10240 --speed-time 60 --max-time 1800 --ssl-no-revoke -o (Join-Path $Tmp $Archive) ($base + $Archive)
    if ($LASTEXITCODE -eq 0 -and ((Get-FileHash (Join-Path $Tmp $Archive) -Algorithm SHA256).Hash.ToLower() -eq $ArchiveSha)) { $got = $true; break }
    Write-Output 'runtime: that download failed or did not match its checksum'
  }
  if (-not $got) { Remove-Item -Recurse -Force $Tmp; Fail "could not download Node.js $Ver" }
  & (Join-Path $env:SystemRoot 'System32\\tar.exe') -xf (Join-Path $Tmp $Archive) -C $Tmp $Member
  if ($LASTEXITCODE -ne 0) { Remove-Item -Recurse -Force $Tmp; Fail 'could not unpack the archive' }
  $bin = Join-Path $Tmp ($Member -replace '/', '\\')
  if ((Get-Item $bin).Length -ne $BinBytes) { Remove-Item -Recurse -Force $Tmp; Fail 'the binary has the wrong size' }
  if ((Get-FileHash $bin -Algorithm SHA256).Hash.ToLower() -ne $BinSha) { Remove-Item -Recurse -Force $Tmp; Fail 'the binary does not match its checksum' }
  $sig = Get-AuthenticodeSignature $bin
  if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notlike "*$Signer*") { Remove-Item -Recurse -Force $Tmp; Fail 'the binary is not signed by the Node.js release team' }
  if ((& $bin --version) -ne $Ver) { Remove-Item -Recurse -Force $Tmp; Fail "the binary does not report $Ver" }
  if (Test-Path "$Rt.new") { Remove-Item -Recurse -Force "$Rt.new" }
  if (Test-Path "$Rt.old") { Remove-Item -Recurse -Force "$Rt.old" }
  New-Item -ItemType Directory -Force -Path "$Rt.new" | Out-Null
  Copy-Item $bin (Join-Path "$Rt.new" 'node.exe')
  Set-Content -Path (Join-Path "$Rt.new" 'VERSION') -Value "$Ver $Plat"
  if (Test-Path $Rt) { Move-Item $Rt "$Rt.old" }
  Move-Item "$Rt.new" $Rt
  if (Test-Path "$Rt.old") { Remove-Item -Recurse -Force "$Rt.old" }
  Remove-Item -Recurse -Force $Tmp
  Write-Output "runtime:installed $Ver $Plat"
} catch { Fail $_.Exception.Message }
`;
}
