[CmdletBinding()]
param(
  [string]$Destination
)

$ErrorActionPreference = "Stop"
$repositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$distRoot = [System.IO.Path]::GetFullPath((Join-Path $repositoryRoot "dist"))
if ([string]::IsNullOrWhiteSpace($Destination)) {
  $Destination = Join-Path $distRoot "BeeSpy"
}
$destinationRoot = [System.IO.Path]::GetFullPath($Destination)
$distPrefix = $distRoot.TrimEnd([System.IO.Path]::DirectorySeparatorChar) +
  [System.IO.Path]::DirectorySeparatorChar
if (-not $destinationRoot.StartsWith($distPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "Pack destination must remain inside $distRoot"
}

$runtimeFiles = @(
  "manifest.json",
  "ai-model.js",
  "content.js",
  "export-worker.js",
  "face-detector.js",
  "history-storage.js",
  "styles.css",
  "THIRD_PARTY_NOTICES.md",
  "version-check.js",
  "visual-model.js",
  "vendor/mediapipe/LICENSE",
  "vendor/mediapipe/vision_bundle.mjs",
  "vendor/mediapipe/blaze_face_short_range.tflite"
)

if (Test-Path -LiteralPath $destinationRoot) {
  Remove-Item -LiteralPath $destinationRoot -Recurse
}
New-Item -ItemType Directory -Path $destinationRoot | Out-Null

foreach ($relativePath in $runtimeFiles) {
  $source = Join-Path $repositoryRoot $relativePath
  if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {
    throw "Required extension file is missing: $relativePath"
  }
  $target = Join-Path $destinationRoot $relativePath
  New-Item -ItemType Directory -Path (Split-Path $target) -Force | Out-Null
  Copy-Item -LiteralPath $source -Destination $target
}

foreach ($relativeDirectory in @("icons", "vendor/mediapipe/wasm")) {
  $source = Join-Path $repositoryRoot $relativeDirectory
  $target = Join-Path $destinationRoot $relativeDirectory
  New-Item -ItemType Directory -Path (Split-Path $target) -Force | Out-Null
  Copy-Item -LiteralPath $source -Destination $target -Recurse
}

$retired = Get-ChildItem -LiteralPath $destinationRoot -Recurse -File | Where-Object {
  $_.Name -eq "face-geometry.js" -or $_.Name -eq "face_landmarker.task"
}
if ($retired) {
  throw "Retired Face Landmarker assets entered the production package."
}

$zipPath = "$destinationRoot.zip"
if (Test-Path -LiteralPath $zipPath) {
  Remove-Item -LiteralPath $zipPath
}
Compress-Archive -Path (Join-Path $destinationRoot "*") -DestinationPath $zipPath

Write-Output "Packed extension files:"
Get-ChildItem -LiteralPath $destinationRoot -Recurse -File |
  ForEach-Object { $_.FullName.Substring($destinationRoot.Length + 1) } |
  Sort-Object
Write-Output "Archive: $zipPath"
