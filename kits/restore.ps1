[CmdletBinding()]
param([switch]$Resume)
$ErrorActionPreference = 'Stop'
$fm = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Sports Interactive/Football Manager 2020'
$data = Join-Path $env:LOCALAPPDATA 'FM20Companion'
$program = Join-Path $env:LOCALAPPDATA 'Programs/FM20KitStudio'
$mode = if ($Resume) { '--resume' } else { '--restore' }
& "$program/node.exe" --no-warnings "$program/sync.cjs" $mode $data $fm
if ($LASTEXITCODE) { throw 'See ChelseaKits/status.json' }
