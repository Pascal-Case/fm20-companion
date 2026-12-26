#Requires -Version 7
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Art,
    [Parameter(Mandatory)][string]$KitRoot,
    [Parameter(Mandatory)][string]$Scope,
    [string]$Browser = "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    [switch]$PrepareOnly
)
$ErrorActionPreference = 'Stop'
$fm = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Sports Interactive/Football Manager 2020'
$graphics = Join-Path $fm 'Graphics'
$data = Join-Path $env:LOCALAPPDATA 'FM20Companion'
$dir = Join-Path $data 'ChelseaKits'
$program = Join-Path $env:LOCALAPPDATA 'Programs/FM20KitStudio'
$registration = Join-Path $dir 'registration.json'
if (Test-Path -LiteralPath $registration) { throw '이미 등록되었습니다. 갱신 또는 복원 명령을 사용하세요.' }
$node = (Get-Command node.exe).Source
$core = Join-Path $PSScriptRoot '../node_modules/playwright-core'
if (!(Test-Path -LiteralPath "$core/package.json") -or !(Test-Path -LiteralPath $Browser -PathType Leaf)) { throw '로컬 브라우저 및 playwright-core 필요' }
$targets = @(Get-ChildItem -LiteralPath $KitRoot -Recurse -Filter config.xml -File |
    Select-String -Pattern 'graphics/pictures/team/630/kits/' | ForEach-Object {
        if ($_.Line -match 'from="([^"]+)"\s+to="graphics/pictures/team/630/kits/(home|away|third)"') {
            $name = $Matches[1]
            $kind = $Matches[2]
            $file = Join-Path (Split-Path -Parent $_.Path) ($name + '.png')
            $key = [IO.Path]::GetRelativePath($graphics, $file).Replace('\','/')
            [pscustomobject]@{key=$key; kind=$kind; sha=(Get-FileHash -LiteralPath $file).Hash.ToLowerInvariant()}
        }
    })
if (!$targets.Count -or $targets.Count % 3) { throw '첼시 킷 매핑 확인 필요' }
$pack = Join-Path $graphics 'faces/001Chelsea'
$links = Import-Csv -LiteralPath "$fm/Chelsea Facepack 2117/players.csv"
$masks = (Get-Content -LiteralPath $Art -Raw | ConvertFrom-Json -AsHashtable).masks
$faces = @(foreach ($player in (Import-Csv -LiteralPath "$pack/players.csv")) {
    $id = $player.게임UID
    if (!$masks.ContainsKey($id)) { continue }
    $rows = @($links | Where-Object { $_.게임UID -eq $id -and $_.선수명 -ceq $player.선수명 })
    if ($rows.Count -ne 1 -or !$rows[0].세이브내부ID -or $player.유니폼 -ne "profiles/$id.png") { throw "선수 연결 확인 필요 $id" }
    [pscustomobject]@{id=$id; uid=[long]$rows[0].세이브내부ID; name=$player.선수명}
})
if (!$faces.Count) { throw '등록할 프로필 없음' }
foreach ($folder in @($dir, $program, "$program/node_modules")) {
    [IO.Directory]::CreateDirectory($folder) | Out-Null
}
Copy-Item -LiteralPath $node -Destination "$program/node.exe"
Copy-Item -LiteralPath $core -Destination "$program/node_modules" -Recurse -Force
Get-ChildItem -LiteralPath $PSScriptRoot -File | Where-Object { $_.Extension -in '.js','.cjs' } |
    Copy-Item -Destination $program
Copy-Item -LiteralPath $Art -Destination "$dir/art.json"
$config = @{scope=$Scope; targets=$targets; faces=$faces; browser=$Browser; art=(Get-FileHash -LiteralPath "$dir/art.json").Hash.ToLowerInvariant()}
$config | ConvertTo-Json -Depth 6 -Compress | Set-Content -LiteralPath "$dir/staging.json" -Encoding utf8NoBOM
# Pin the save identity without ever embedding the roster in the program distribution.
& "$program/node.exe" --no-warnings -e '
 const fs=require("node:fs"),[program,data,fm]=process.argv.slice(1),file=data+"/ChelseaKits/staging.json"
 const {activeSave,lineup}=require(program+"/sync.cjs"),reg=require(file)
 const save=activeSave(data,fm,reg.scope)
 const ids=lineup(save.players,reg.faces)
 if(!ids.length)throw Error("No current profiles")
 for(const row of reg.faces){
   const p=save.players.find(x=>x.uid===row.uid)
   if(p)Object.assign(row,{birthYear:p.birth_year,birthDay:p.birth_day})
 }
 fs.writeFileSync(file,JSON.stringify(reg))
 console.log(save.day,ids.length,"linked profiles /",reg.targets.length,"kits")' $program $data $fm
if ($LASTEXITCODE) { throw '설치 전 검증 실패' }
if (!$PrepareOnly) {
    Move-Item -LiteralPath "$dir/staging.json" -Destination $registration
    & "$program/node.exe" --no-warnings "$program/sync.cjs" --sync $data $fm
    if ($LASTEXITCODE) { throw '그래픽 갱신 실패' }
}
