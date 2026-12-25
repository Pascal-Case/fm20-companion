#requires -Version 7.2
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
    $metadata = cargo metadata --locked --no-deps --format-version 1 | ConvertFrom-Json
    if ($LASTEXITCODE -or $metadata.packages.Count -ne 1) { throw 'Cannot read Cargo package' }
    $version = $metadata.packages[0].version
    if ($version -cnotmatch '^\d+\.\d+\.\d+(-[a-z0-9]+(\.[a-z0-9]+)*)?$') { throw 'Invalid release version' }
    $tag = "v$version"
    if ((Get-Content README.md -First 1) -cne "# FM20 Companion $version") { throw 'README version mismatch' }
    $changes = Get-Content CHANGELOG.md -Raw
    $section = [regex]::Matches($changes, "(?ms)^## $([regex]::Escape($version))\r?\n(.*?)(?=^## |\z)")
    if ($section.Count -ne 1 -or !$section[0].Groups[1].Value.Trim()) { throw 'Expected one changelog section for this version' }

    $tracked = git -c core.quotepath=false ls-files
    if ($LASTEXITCODE -or !$tracked) { throw 'Cannot inspect tracked files' }
    foreach ($file in $tracked) {
        # Only the named first-party illustrations are bundled in the dashboard.
        if ($file -cin 'web/stadium.jpg','web/world-cobham.webp','web/world-bridge.webp','web/world-bus.webp') { continue }
        if ($file -match '(^|/)(target|dist|validation|saves|games|node_modules|WebView2|matches|\.env[^/]*)($|/)|\.(fm|pkm|htm|sql|log|sqlite3?|db|zip|exe|dll|png|jpe?g|webp|csv)$' -or
            ($file -match '\.(html|json)$' -and $file -cnotin 'web/index.html','package.json','package-lock.json')) {
            throw "Unexpected data or generated file in Git: $file"
        }
    }

    # Always use an empty output directory. Never glob the workspace or a user's local data.
    $build = Join-Path $metadata.target_directory 'release'
    $files = [ordered]@{
        'fm20-companion.exe' = Join-Path $build 'fm20-companion.exe'
        'WebView2Loader.dll' = Join-Path $build 'WebView2Loader.dll'
        'README.md' = Join-Path $PSScriptRoot 'README.md'
        'LICENSE' = Join-Path $PSScriptRoot 'LICENSE'
    }
    foreach ($path in $files.Values) {
        $item = Get-Item -LiteralPath $path -Force
        # Cargo can hard-link the executable from its build directory on NTFS.
        $cargoLink = $path -eq $files['fm20-companion.exe'] -and $item.LinkType -eq 'HardLink'
        if ($item.PSIsContainer -or !$item.Length -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
            ($item.LinkType -and !$cargoLink)) {
            throw "Expected regular file: $path (size $($item.Length), link type $($item.LinkType))"
        }
    }
    $work = Join-Path $metadata.target_directory "packages/$([guid]::NewGuid())"
    $out = (New-Item -ItemType Directory -Path "$work/assets" -Force).FullName
    $zipName = "FM20-Companion-$tag-Windows-x64.zip"
    $zipPath = Join-Path $out $zipName
    $zip = [IO.Compression.ZipFile]::Open($zipPath, 'Create')
    try {
        foreach ($entry in $files.GetEnumerator()) {
            [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $entry.Value, $entry.Key)
        }
    } finally { $zip.Dispose() }

    $check = Join-Path $work 'verify'
    [IO.Compression.ZipFile]::ExtractToDirectory($zipPath, $check)
    $contents = @(Get-ChildItem -LiteralPath $check -Force)
    if (Compare-Object @($files.Keys) $contents.Name -CaseSensitive) { throw 'Unexpected ZIP contents' }
    foreach ($entry in $files.GetEnumerator()) {
        if ((Get-FileHash -LiteralPath "$check/$($entry.Key)").Hash -ne (Get-FileHash -LiteralPath $entry.Value).Hash) {
            throw "ZIP hash mismatch: $($entry.Key)"
        }
    }
    $run = Start-Process -FilePath "$check/fm20-companion.exe" -ArgumentList '--version' -WorkingDirectory $check -WindowStyle Hidden -PassThru -Wait -RedirectStandardOutput "$work/version.txt"
    if ($run.ExitCode -ne 0 -or (Get-Content "$work/version.txt" -Raw).Trim() -cne $version) { throw 'EXE version mismatch' }
    $hash = (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
    "$hash  $zipName" | Set-Content -LiteralPath "$out/SHA256SUMS.txt" -Encoding ascii
    $section[0].Groups[1].Value.Trim() | Set-Content -LiteralPath "$work/notes.md" -Encoding utf8
    Write-Host "Verified $zipPath ($hash)"
    if ($env:GITHUB_OUTPUT) {
        "tag=$tag", "directory=$work" | Add-Content -LiteralPath $env:GITHUB_OUTPUT -Encoding utf8
    }
} finally {
    Pop-Location
}
