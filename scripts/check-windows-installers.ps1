param(
    [string]$Artifacts = 'artifacts'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$version = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version

$sevenZip = @(
    "$env:ProgramFiles\7-Zip\7z.exe",
    "${env:ProgramFiles(x86)}\7-Zip\7z.exe",
    (Join-Path $env:LOCALAPPDATA 'Programs\7-Zip\7z.exe')
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $sevenZip) {
    $command = Get-Command '7z.exe' -ErrorAction SilentlyContinue
    if ($command) { $sevenZip = $command.Source }
}
if (-not $sevenZip) { throw '7-Zip을 찾지 못했습니다. 설치 파일 내용 검증에 필요합니다.' }

$full = Join-Path $root (Join-Path $Artifacts "DalPDF-$version-x64-setup.exe")
$light = Join-Path $root (Join-Path $Artifacts "DalPDF-$version-x64-light-setup.exe")
foreach ($file in @($full, $light)) {
    if (-not (Test-Path $file)) { throw "설치 파일이 없습니다: $file" }
}
$expectedModel = (Get-Content (Join-Path $root 'src-tauri/model.sha256') -Raw).Trim().ToLower()
$packaging = Get-Content (Join-Path $root 'tests/windows-gpu-packaging.json') -Raw | ConvertFrom-Json
$vulkanHash = ($packaging.files | Where-Object { $_.file -eq 'ggml-vulkan.dll' }).sha256.ToLower()
$lock = Get-Content (Join-Path $root 'src-tauri/translation.lock.json') -Raw | ConvertFrom-Json
$licenseHash = $lock.license.sha256.ToLower()

function Get-Entries([string]$archive) {
    $lines = & $sevenZip l -slt $archive
    if ($LASTEXITCODE) { throw "설치 파일 목록을 읽지 못했습니다: $archive" }
    $entries = New-Object System.Collections.Generic.List[string]
    foreach ($line in $lines) {
        if ($line -match '^Path = (.+)$') { $entries.Add(($Matches[1] -replace '/', '\')) }
    }
    return $entries
}
function Find-Entry($entries, [string]$pattern) {
    foreach ($entry in $entries) {
        if ($entry -match $pattern) { return $entry }
    }
    return $null
}
function Extract-AndHash([string]$archive, [string]$entry, [string]$fileName, [string]$expected) {
    $temp = Join-Path ([IO.Path]::GetTempPath()) ('dalpdf-installer-' + [guid]::NewGuid())
    New-Item -ItemType Directory -Force $temp | Out-Null
    try {
        & $sevenZip x $archive "-o$temp" "-i!$entry" -y | Out-Null
        if ($LASTEXITCODE) { throw "설치 파일에서 추출하지 못했습니다: $entry" }
        $file = Get-ChildItem $temp -Recurse -File | Where-Object { $_.Name -eq $fileName } | Select-Object -First 1
        if (-not $file) { throw "추출한 파일을 찾지 못했습니다: $entry" }
        $actual = (Get-FileHash $file.FullName -Algorithm SHA256).Hash.ToLower()
        if ($actual -ne $expected) { throw "해시가 다릅니다: $entry ($actual != $expected)" }
        return $actual
    } finally {
        Remove-Item -Recurse -Force $temp -ErrorAction SilentlyContinue
    }
}

$required = @(
    'translation\\windows\\llama-server\.exe$',
    'translation\\windows\\LICENSE$',
    'translation\\windows-vulkan\\llama-server\.exe$',
    'translation\\windows-vulkan\\ggml-vulkan\.dll$',
    'translation\\windows-vulkan\\LICENSE$',
    'pdfium-win\\bin\\pdfium\.dll$',
    'licenses\\TRANSLATION-NOTICES\.txt$'
)
$modelPattern = 'translation\\model\\model\.gguf$'

$fullEntries = Get-Entries $full
$lightEntries = Get-Entries $light
foreach ($entry in $required) {
    if (-not (Find-Entry $fullEntries $entry)) { throw "전체 설치 파일에 필요한 리소스가 없습니다: $entry" }
    if (-not (Find-Entry $lightEntries $entry)) { throw "경량 설치 파일에 필요한 리소스가 없습니다: $entry" }
}
$fullModel = Find-Entry $fullEntries $modelPattern
if (-not $fullModel) { throw '전체 설치 파일에 모델 GGUF가 없습니다.' }
if (Find-Entry $lightEntries $modelPattern) { throw '경량 설치 파일에 모델 GGUF가 포함되어 있습니다.' }

$modelHash = Extract-AndHash $full $fullModel 'model.gguf' $expectedModel
Write-Output "전체 설치 파일: 모델 GGUF SHA256 일치 ($modelHash)"

$vulkanEntry = Find-Entry $fullEntries 'translation\\windows-vulkan\\ggml-vulkan\.dll$'
$fullVulkan = Extract-AndHash $full $vulkanEntry 'ggml-vulkan.dll' $vulkanHash
$lightVulkan = Extract-AndHash $light $vulkanEntry 'ggml-vulkan.dll' $vulkanHash
Write-Output "전체/경량 설치 파일: Vulkan 엔진 SHA256 일치 ($fullVulkan / $lightVulkan)"

$windowsLicense = Find-Entry $fullEntries 'translation\\windows\\LICENSE$'
Extract-AndHash $full $windowsLicense 'LICENSE' $licenseHash | Out-Null
$vulkanLicense = Find-Entry $fullEntries 'translation\\windows-vulkan\\LICENSE$'
Extract-AndHash $full $vulkanLicense 'LICENSE' $licenseHash | Out-Null
Extract-AndHash $light $vulkanLicense 'LICENSE' $licenseHash | Out-Null
Write-Output "전체/경량 설치 파일: 엔진 라이선스 및 모델 제외 확인"
Write-Output "Windows 설치 파일 내용 검증 통과 (llama.cpp $($lock.release))"
