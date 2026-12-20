# Windows 실기기 QA 보조 스크립트
# 기본 실행: 환경·산출물 사전 점검만 수행하고 보고서를 기록합니다.
# -RunInstallCycle: 격리된 %LOCALAPPDATA%\DalPDF-QA 폴더에서 실제 설치·업그레이드·잠금·제거를 자동 검증합니다.
param(
    [string]$Version = '',
    [string]$FullInstaller = '',
    [string]$LightInstaller = '',
    [string]$PreviousInstaller = '',
    [string]$InstallDir = '',
    [string]$TestPdf = '',
    [string]$ReportPath = '',
    [switch]$RunInstallCycle,
    [switch]$KeepInstalled
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (-not $Version) {
    $Version = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
}
if (-not $FullInstaller) {
    $candidate = Join-Path $root "artifacts\DalPDF-$Version-x64-setup.exe"
    if (Test-Path -LiteralPath $candidate) { $FullInstaller = $candidate }
}
if (-not $LightInstaller) {
    $candidate = Join-Path $root "artifacts\DalPDF-$Version-x64-light-setup.exe"
    if (Test-Path -LiteralPath $candidate) { $LightInstaller = $candidate }
}
if (-not $InstallDir) { $InstallDir = Join-Path $env:LOCALAPPDATA 'DalPDF-QA' }
if (-not $TestPdf) {
    $candidate = Join-Path $root 'tests\encrypted.pdf'
    if (Test-Path -LiteralPath $candidate) { $TestPdf = $candidate }
}
if (-not $ReportPath) { $ReportPath = Join-Path $root "artifacts\windows-qa-report-$Version.json" }

$script:checks = New-Object System.Collections.ArrayList
function Add-Check([string]$id, [string]$name, [string]$status, [string]$detail) {
    [void]$script:checks.Add([pscustomobject]@{ id = $id; name = $name; status = $status; detail = $detail })
    Write-Output ("[{0,-7}] {1}: {2} {3}" -f $status.ToUpper(), $id, $name, $detail)
}
function Get-Sha256([string]$path) {
    if ($path -and (Test-Path -LiteralPath $path)) {
        return (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLower()
    }
    return $null
}
function Get-RegistryValue([string]$path, [string]$name) {
    try { return (Get-ItemProperty -LiteralPath $path -Name $name -ErrorAction Stop).$name } catch { return $null }
}
function Invoke-SilentInstaller([string]$exe, [string]$targetDir) {
    # NSIS는 /D= 경로를 마지막 인자로 받으며 경로에 공백이 없어야 합니다.
    $process = Start-Process -FilePath $exe -ArgumentList "/S /D=$targetDir" -PassThru -Wait
    return [int]$process.ExitCode
}
function Read-ExpectedHashes([string]$directory) {
    $result = @{}
    $sums = Join-Path $directory 'SHA256SUMS.txt'
    if (Test-Path -LiteralPath $sums) {
        foreach ($line in Get-Content -LiteralPath $sums) {
            if ($line -match '^([0-9a-fA-F]{64})  (.+)$') {
                $result[$Matches[2].Trim()] = $Matches[1].ToLower()
            }
        }
    }
    return $result
}

# 1. 실행 환경
$os = Get-CimInstance Win32_OperatingSystem
if ([Environment]::Is64BitOperatingSystem) {
    Add-Check 'ENV-OS' '운영체제' 'passed' "$($os.Caption) $($os.Version) build $($os.BuildNumber) x64"
} else {
    Add-Check 'ENV-OS' '운영체제' 'failed' '64비트 Windows가 아닙니다.'
}
$webview = ''
$webviewKeys = @(
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
    'HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
    'HKCU:\Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
)
foreach ($key in $webviewKeys) {
    $value = Get-RegistryValue $key 'pv'
    if ($value) { $webview = $value; break }
}
if ($webview) {
    Add-Check 'ENV-WEBVIEW2' 'WebView2 Runtime' 'passed' "버전 $webview"
} else {
    Add-Check 'ENV-WEBVIEW2' 'WebView2 Runtime' 'failed' 'WebView2 Runtime을 찾지 못했습니다.'
}
$system32 = Join-Path $env:WINDIR 'System32'
$missingVc = @('msvcp140.dll', 'vcruntime140.dll') | Where-Object { -not (Test-Path -LiteralPath (Join-Path $system32 $_)) }
if ($missingVc.Count -eq 0) {
    Add-Check 'ENV-VCRUNTIME' 'Visual C++ x64 런타임' 'passed' 'msvcp140.dll, vcruntime140.dll 확인'
} else {
    Add-Check 'ENV-VCRUNTIME' 'Visual C++ x64 런타임' 'failed' ("누락: " + ($missingVc -join ', '))
}
$gpus = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue)
if ($gpus.Count -gt 0) {
    $gpuText = ($gpus | ForEach-Object { "$($_.Name) (드라이버 $($_.DriverVersion))" }) -join '; '
    Add-Check 'ENV-GPU' 'GPU 어댑터' 'passed' $gpuText
} else {
    Add-Check 'ENV-GPU' 'GPU 어댑터' 'skipped' 'GPU 어댑터를 찾지 못해 Vulkan GPU 번역은 수동 검증이 필요합니다.'
}
if (Test-Path -LiteralPath (Join-Path $system32 'vulkan-1.dll')) {
    Add-Check 'ENV-VULKAN' 'Vulkan 로더' 'passed' 'vulkan-1.dll 확인'
} else {
    Add-Check 'ENV-VULKAN' 'Vulkan 로더' 'skipped' 'vulkan-1.dll이 없어 Vulkan GPU 번역은 이 기기에서 검증할 수 없습니다.'
}
$vulkanEngine = Join-Path $root 'src-tauri\translation\windows-vulkan\llama-server.exe'
if (Test-Path -LiteralPath $vulkanEngine) {
    try {
        $deviceOutput = (& $vulkanEngine --list-devices --offline 2>&1 | Out-String)
        $deviceLine = ($deviceOutput -split "`r?`n" | Where-Object { $_ -match '^\s*Vulkan\d+:' } | Select-Object -First 1)
        if ($LASTEXITCODE -eq 0 -and $deviceLine) {
            Add-Check 'ENV-VULKAN-DEVICE' 'Vulkan 엔진 장치 감지' 'passed' $deviceLine.Trim()
        } else {
            Add-Check 'ENV-VULKAN-DEVICE' 'Vulkan 엔진 장치 감지' 'skipped' "장치를 감지하지 못했습니다 (종료 코드 $LASTEXITCODE)."
        }
    } catch {
        Add-Check 'ENV-VULKAN-DEVICE' 'Vulkan 엔진 장치 감지' 'skipped' $_.Exception.Message
    }
} else {
    Add-Check 'ENV-VULKAN-DEVICE' 'Vulkan 엔진 장치 감지' 'skipped' '저장소에 windows-vulkan 엔진이 없습니다.'
}
try {
    $drive = New-Object System.IO.DriveInfo ([System.IO.Path]::GetPathRoot($InstallDir))
    $freeGb = [math]::Round($drive.AvailableFreeSpace / 1GB, 1)
    if ($freeGb -ge 4) { Add-Check 'ENV-DISK' '설치 드라이브 여유 공간' 'passed' "$freeGb GB" }
    else { Add-Check 'ENV-DISK' '설치 드라이브 여유 공간' 'failed' "$freeGb GB (4GB 이상 필요)" }
} catch {
    Add-Check 'ENV-DISK' '설치 드라이브 여유 공간' 'skipped' $_.Exception.Message
}

# 2. 설치 파일 확인
$artifacts = @(
    @{ id = 'ART-FULL'; label = '전체 설치 파일'; path = $FullInstaller },
    @{ id = 'ART-LIGHT'; label = '경량 설치 파일'; path = $LightInstaller },
    @{ id = 'ART-PREVIOUS'; label = '이전 버전 설치 파일'; path = $PreviousInstaller }
)
foreach ($item in $artifacts) {
    if (-not $item.path) {
        Add-Check $item.id $item.label 'skipped' '경로가 지정되지 않았습니다.'
        continue
    }
    if (-not (Test-Path -LiteralPath $item.path)) {
        Add-Check $item.id $item.label 'failed' "파일이 없습니다: $($item.path)"
        continue
    }
    $name = Split-Path -Leaf $item.path
    $hash = Get-Sha256 $item.path
    $expected = Read-ExpectedHashes (Split-Path -Parent $item.path)
    if ($expected.ContainsKey($name)) {
        if ($expected[$name] -eq $hash) { Add-Check $item.id $item.label 'passed' "SHA256 일치 ($hash)" }
        else { Add-Check $item.id $item.label 'failed' "SHA256 불일치 (기대 $($expected[$name]), 실제 $hash)" }
    } else {
        Add-Check $item.id $item.label 'passed' "SHA256 $hash (기준 체크섬 파일 없음)"
    }
}

# 3. 선택한 격리 설치 주기
if ($RunInstallCycle) {
    $fullPath = $FullInstaller
    $lightPath = $LightInstaller
    if (-not $fullPath -or -not (Test-Path -LiteralPath $fullPath)) {
        Add-Check 'CYCLE-FULL' '전체 설치 파일' 'failed' '설치 주기에는 전체 설치 파일이 필요합니다.'
    } elseif (Test-Path -LiteralPath 'HKCU:\Software\Classes\DalPDF.PDF') {
        Add-Check 'CYCLE-CLEAN' '기존 DalPDF 등록' 'skipped' '기존 DalPDF 등록이 있어 격리 설치 주기를 건너뜁니다. 기존 설치를 제거한 뒤 다시 실행하세요.'
    } elseif ($InstallDir -match '\s') {
        Add-Check 'CYCLE-PATH' '격리 설치 경로' 'failed' 'NSIS /D= 경로에는 공백이 없어야 합니다.'
    } else {
        try {
            if (Test-Path -LiteralPath $InstallDir) {
                if ($InstallDir -notmatch 'DalPDF-QA') { throw "기존 폴더를 자동으로 지우지 않습니다: $InstallDir" }
                Remove-Item -LiteralPath $InstallDir -Recurse -Force
            }
            $installExe = Join-Path $InstallDir 'dalpdf.exe'

            if ($PreviousInstaller -and (Test-Path -LiteralPath $PreviousInstaller)) {
                $code = Invoke-SilentInstaller $PreviousInstaller $InstallDir
                if ($code -eq 0 -and (Test-Path -LiteralPath $installExe)) {
                    Add-Check 'UPGRADE-PREV' '이전 버전 설치' 'passed' "파일 버전 $((Get-Item -LiteralPath $installExe).VersionInfo.FileVersion)"
                } else {
                    Add-Check 'UPGRADE-PREV' '이전 버전 설치' 'failed' "설치기 종료 코드 $code"
                }
            }

            $code = Invoke-SilentInstaller $fullPath $InstallDir
            if ($code -ne 0 -or -not (Test-Path -LiteralPath $installExe)) {
                Add-Check 'INSTALL-FULL' '전체 설치' 'failed' "설치기 종료 코드 $code"
            } else {
                $fileVersion = (Get-Item -LiteralPath $installExe).VersionInfo.FileVersion
                Add-Check 'INSTALL-FULL' '전체 설치' 'passed' "파일 버전 $fileVersion"
                $model = Join-Path $InstallDir 'translation\model\model.gguf'
                if (Test-Path -LiteralPath $model) {
                    Add-Check 'INSTALL-MODEL' '전체 설치 모델 포함' 'passed' "model.gguf 확인"
                } else {
                    Add-Check 'INSTALL-MODEL' '전체 설치 모델 포함' 'failed' "모델 파일이 없습니다: $model"
                }
                $registered = Get-RegistryValue 'HKCU:\Software\RegisteredApplications' 'DalPDF'
                if ((Test-Path -LiteralPath 'HKCU:\Software\Classes\DalPDF.PDF') -and $registered) {
                    Add-Check 'INSTALL-REG' '파일 연결 후보 등록' 'passed' $registered
                } else {
                    Add-Check 'INSTALL-REG' '파일 연결 후보 등록' 'failed' 'DalPDF 연결 후보 레지스트리가 없습니다.'
                }

                if ($TestPdf -and (Test-Path -LiteralPath $TestPdf)) {
                    $before = Get-Sha256 $installExe
                    $running = Start-Process -FilePath $installExe -ArgumentList @($TestPdf) -PassThru
                    Start-Sleep -Seconds 3
                    $lockCode = Invoke-SilentInstaller $fullPath $InstallDir
                    $after = Get-Sha256 $installExe
                    if (-not $running.HasExited) {
                        Stop-Process -Id $running.Id -Force -ErrorAction SilentlyContinue
                    }
                    if ($lockCode -ne 0 -and $after -eq $before) {
                        Add-Check 'LOCK-RUNNING' '실행 중 설치 차단·원본 보존' 'passed' "설치기 종료 코드 $lockCode, 실행 파일 해시 유지"
                    } else {
                        Add-Check 'LOCK-RUNNING' '실행 중 설치 차단·원본 보존' 'failed' "설치기 종료 코드 $lockCode, 해시 유지=$($after -eq $before)"
                    }
                } else {
                    Add-Check 'LOCK-RUNNING' '실행 중 설치 차단·원본 보존' 'skipped' '테스트 PDF가 없습니다.'
                }

                $modelHash = (Get-Content (Join-Path $root 'src-tauri\model.sha256') -Raw).Trim()
                $cache = Join-Path $env:LOCALAPPDATA "com.dalbear.dalpdf\models\$modelHash.gguf"
                if ($lightPath -and (Test-Path -LiteralPath $lightPath) -and -not (Test-Path -LiteralPath $cache)) {
                    $freshLightDir = "$InstallDir-light"
                    if (Test-Path -LiteralPath $freshLightDir) { Remove-Item -LiteralPath $freshLightDir -Recurse -Force }
                    $lightCode = Invoke-SilentInstaller $lightPath $freshLightDir
                    if ($lightCode -ne 0 -and -not (Test-Path -LiteralPath (Join-Path $freshLightDir 'dalpdf.exe'))) {
                        Add-Check 'LIGHT-NOMODEL' '경량 설치 모델 없음 차단' 'passed' "설치기 종료 코드 $lightCode"
                    } else {
                        Add-Check 'LIGHT-NOMODEL' '경량 설치 모델 없음 차단' 'failed' "설치기 종료 코드 $lightCode"
                    }
                } elseif ($lightPath -and (Test-Path -LiteralPath $cache)) {
                    $lightCode = Invoke-SilentInstaller $lightPath $InstallDir
                    if ($lightCode -eq 0) {
                        Add-Check 'LIGHT-UPGRADE' '경량 업데이트 적용' 'passed' '모델 캐시가 있는 상태에서 경량 설치 성공'
                    } else {
                        Add-Check 'LIGHT-UPGRADE' '경량 업데이트 적용' 'failed' "설치기 종료 코드 $lightCode"
                    }
                } else {
                    Add-Check 'LIGHT-NOMODEL' '경량 설치 모델 없음 차단' 'skipped' '경량 설치 파일 또는 모델 캐시 상태를 확인할 수 없습니다.'
                }

                if ($KeepInstalled) {
                    Add-Check 'UNINSTALL' '제거' 'skipped' '-KeepInstalled 지정으로 설치 상태를 유지합니다.'
                } else {
                    $uninstaller = Join-Path $InstallDir 'uninstall.exe'
                    if (-not (Test-Path -LiteralPath $uninstaller)) {
                        Add-Check 'UNINSTALL' '제거' 'failed' "제거 파일이 없습니다: $uninstaller"
                    } else {
                        Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait | Out-Null
                        $deadline = (Get-Date).AddSeconds(45)
                        while ((Get-Date) -lt $deadline -and (Test-Path -LiteralPath $installExe)) { Start-Sleep -Milliseconds 500 }
                        if (-not (Test-Path -LiteralPath $installExe) -and -not (Test-Path -LiteralPath 'HKCU:\Software\Classes\DalPDF.PDF')) {
                            Add-Check 'UNINSTALL' '제거' 'passed' '실행 파일과 연결 후보 등록 제거 확인'
                        } else {
                            Add-Check 'UNINSTALL' '제거' 'failed' '제거 후에도 실행 파일 또는 레지스트리 항목이 남아 있습니다.'
                        }
                    }
                }
            }
        } catch {
            Add-Check 'CYCLE-ERROR' '설치 주기 예외' 'failed' $_.Exception.Message
        }
    }
}

$manual = @(
    [pscustomobject]@{ id = 'MANUAL-EDIT'; title = '설치본에서 PDF 열기·텍스트/이미지 편집·저장·재열기'; guide = 'tests/WINDOWS_QA.md' },
    [pscustomobject]@{ id = 'MANUAL-PRINT'; title = '시스템 인쇄 대화상자·실제 프린터 또는 PDF 프린터 출력'; guide = 'tests/WINDOWS_QA.md' },
    [pscustomobject]@{ id = 'MANUAL-TRANSLATE'; title = 'CPU 번역과 Vulkan GPU 번역·속도 기록'; guide = 'tests/WINDOWS_QA.md' },
    [pscustomobject]@{ id = 'MANUAL-UPDATE'; title = '앱 내 자동 업데이트(전체·경량)와 서명 검증'; guide = 'tests/WINDOWS_QA.md' },
    [pscustomobject]@{ id = 'MANUAL-RECOVERY'; title = '비정상 종료 후 복구 대화상자·복원 저장'; guide = 'tests/WINDOWS_QA.md' },
    [pscustomobject]@{ id = 'MANUAL-STRUCTURE'; title = '서명·양식·책갈피 문서의 페이지 재구성 경고'; guide = 'tests/WINDOWS_QA.md' }
)
$failed = @($script:checks | Where-Object { $_.status -eq 'failed' }).Count
$reportDirectory = Split-Path -Parent $ReportPath
if ($reportDirectory -and -not (Test-Path -LiteralPath $reportDirectory)) {
    New-Item -ItemType Directory -Force -Path $reportDirectory | Out-Null
}
$report = [pscustomobject]@{
    version = $Version
    generatedAt = (Get-Date).ToUniversalTime().ToString('o')
    computer = $env:COMPUTERNAME
    user = $env:USERNAME
    installDir = $InstallDir
    checks = @($script:checks)
    failed = $failed
    manualRequired = $manual
}
$report | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $ReportPath -Encoding UTF8
Write-Output "보고서: $ReportPath"
if ($failed -gt 0) {
    Write-Output "자동 점검 실패 $failed건. 수동 체크리스트는 tests/WINDOWS_QA.md를 참고하세요."
    exit 1
}
Write-Output '자동 점검 통과. 수동 체크리스트(tests/WINDOWS_QA.md)를 이어서 수행하세요.'
