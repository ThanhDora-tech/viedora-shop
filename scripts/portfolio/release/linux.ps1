param(
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$Checksum,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{64}$')][string]$Receipt,
  [switch]$Prepare,
  [switch]$WithModel
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../..')).Path
$cache = Join-Path $root 'tmp/linux-probe/docker'
$pack = Join-Path $root "tmp/preview-$Checksum"
$tag = 'viedora-preview-check:node22-r101'
$engine = @('--config', $cache, '--host', 'npipe:////./pipe/dockerDesktopLinuxEngine')
if (!(Test-Path -LiteralPath $cache)) { New-Item -ItemType Directory -Path $cache | Out-Null }
if ((Get-Item -LiteralPath $cache).LinkType -or (Test-Path -LiteralPath (Join-Path $cache 'config.json'))) {
  throw 'Use an empty local Docker configuration'
}
if ($Prepare) {
  & docker.exe @engine build --platform linux/amd64 -t $tag (Join-Path $PSScriptRoot 'preview')
  if ($LASTEXITCODE) { throw 'Linux cache preparation failed' }
}
& node.exe (Join-Path $PSScriptRoot 'check-package.mjs') $pack $Checksum $Receipt
if ($LASTEXITCODE) { throw 'Unexpected package' }
$argsList = @('run', '--rm', '--pull=never', '--network=none', '--platform=linux/amd64',
  '--user=node', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=240',
  '--memory=2600m', '--cpus=2', '--workdir=/tmp')
function Add-ReadOnlyFile([string]$Source, [string]$Target) {
  $item = Get-Item -LiteralPath $Source
  if ($item.PSIsContainer -or $item.LinkType -or $item.FullName.Contains(',')) { throw 'Invalid input' }
  return @('--mount', "type=bind,source=$($item.FullName),target=$Target,readonly")
}
foreach ($name in 'candidate.mjs','check-package.mjs','stage.mjs','smoke.mjs','runtime-files.mjs','linux.mjs') {
  $argsList += Add-ReadOnlyFile (Join-Path $PSScriptRoot $name) "/checks/$name"
}
foreach ($name in 'preview.tgz','receipt.json') {
  $argsList += Add-ReadOnlyFile (Join-Path $pack $name) "/package/$name"
}
if ($WithModel) {
  $folder = 'viedora-e5-761b726dd34fb83930e26aab4e9ac3899aa1fa78'
  foreach ($name in 'tokenizer.json','model_quantized.onnx') {
    $argsList += Add-ReadOnlyFile (Join-Path $env:TEMP "$folder/$name") "/tmp/$folder/$name"
  }
}
$argsList += @($tag, 'node', '/checks/linux.mjs', '/package', $Checksum, $Receipt)
if ($WithModel) { $argsList += '--model' }
& docker.exe @engine @argsList
if ($LASTEXITCODE) { throw 'Linux package check failed' }
