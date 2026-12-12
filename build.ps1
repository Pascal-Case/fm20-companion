[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
$priorPath = $env:Path
try {
    $version = rustc -vV
    if ($LASTEXITCODE) { throw 'Rust toolchain is unavailable' }
    if (($version -join ' ') -notmatch 'host: (x86_64-pc-windows-(gnu|msvc))\b') {
        throw 'Use a Windows x64 Rust toolchain'
    }
    $platform = $Matches[1]
    cargo fmt --check
    if ($LASTEXITCODE) { throw 'Rust formatting failed' }
    $metadata = cargo metadata --format-version 1 --locked --filter-platform $platform | ConvertFrom-Json -Depth 80
    if ($LASTEXITCODE) { throw 'Cargo metadata failed' }
    $dep = $metadata.packages | Where-Object name -eq 'webview2-com-sys' | Select-Object -First 1
    $loader = Join-Path (Split-Path -Parent $dep.manifest_path) 'x64\WebView2Loader.dll'
    if (!(Test-Path -LiteralPath $loader)) { throw 'Missing WebView2 loader' }
    $env:Path = "$(Split-Path -Parent $loader);$env:Path"
    cargo build --release --locked
    if ($LASTEXITCODE) { throw 'Release build failed' }
    Copy-Item -LiteralPath $loader -Destination (Join-Path $metadata.target_directory 'release') -Force
    cargo test --release --locked
    if ($LASTEXITCODE) { throw 'Tests failed' }
} finally {
    $env:Path = $priorPath
    Pop-Location
}
