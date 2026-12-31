# Windows 실기기 QA 체크리스트

이 문서는 대용량 번역 모델·GPU·실제 프린터가 있는 Windows x64 기기에서 DalPDF 설치 파일을 최종 확인하기 위한 절차입니다. CI 자동 검증으로 대체할 수 없는 항목을 다룹니다.

## 준비물

- 64비트 Windows 10/11 실제 기기, WebView2 Runtime, Microsoft Visual C++ v14 x64 런타임
- 검증 대상 릴리즈의 `DalPDF-<버전>-x64-setup.exe`(전체)와 `DalPDF-<버전>-x64-light-setup.exe`(경량)
- 업그레이드 확인용 이전 릴리즈 설치 파일(예: `DalPDF-0.1.5-x64-setup.exe`)
- Vulkan GPU 번역 확인용 최신 그래픽 드라이버와 충분한 VRAM(가능하면 6GB 이상)
- 실제 프린터 또는 Windows "Microsoft Print to PDF"

## 1. 자동 사전 점검 및 설치 주기

관리자 권한 없이 사용자 설치(`currentUser`)로 동작합니다. 설치 주기는 기본 설치 폴더를 건드리지 않도록 `%LOCALAPPDATA%\DalPDF-QA`에 격리 설치하고, 기존 `DalPDF.PDF` 등록이 있으면 자동으로 건너뜁니다.

```powershell
# 환경·산출물 해시 사전 점검
pwsh -NoProfile -File scripts/windows-device-qa.ps1 -Version <버전> `
  -FullInstaller artifacts\DalPDF-<버전>-x64-setup.exe `
  -LightInstaller artifacts\DalPDF-<버전>-x64-light-setup.exe `
  -PreviousInstaller artifacts\DalPDF-0.1.5-x64-setup.exe

# 격리 설치 주기까지 실행 (설치·이전 버전 위에 업그레이드·실행 중 잠금 차단·경량 모델 없음 차단·제거)
pwsh -NoProfile -File scripts/windows-device-qa.ps1 -Version <버전> `
  -FullInstaller artifacts\DalPDF-<버전>-x64-setup.exe `
  -LightInstaller artifacts\DalPDF-<버전>-x64-light-setup.exe `
  -PreviousInstaller artifacts\DalPDF-0.1.5-x64-setup.exe -RunInstallCycle
```

결과는 `artifacts\windows-qa-report-<버전>.json`에 기록됩니다. `failed`가 0인지 확인하고, `manualRequired` 항목을 아래 체크리스트로 이어서 확인합니다.

## 2. 수동 체크리스트

각 항목은 통과/실패 여부와 증거(스크린샷 경로, 측정값, 로그)를 `VERIFICATION.md` 또는 QA 보고서에 기록합니다.

| ID | 항목 | 절차 | 기대 결과 |
| --- | --- | --- | --- |
| SETUP-1 | 릴리즈 산출물 | GitHub 릴리즈 자산 또는 CI 산출물의 `SHA256SUMS.txt`와 설치 파일 해시를 비교합니다. | 모든 해시가 일치하고 `latest.json`의 서명이 공개키로 검증됨 |
| FILE-1 | 파일 연결 | 설치 후 PDF를 더블 클릭하고, 설정 화면에서 DalPDF 기본 앱 후보 등록/해제를 확인합니다. | PDF가 DalPDF로 열리고 기존 기본 PDF 앱은 바뀌지 않음. 제거 후 후보 등록이 정리됨 |
| FILE-2 | 여러 문서 열기 | 파일 선택 창에서 한글·공백이 있는 일반 PDF와 암호 PDF를 함께 선택합니다. 일부를 다시 드래그해 놓고 한 문서의 암호 입력을 취소합니다. | 중복 탭 없이 나머지 PDF가 열리고 원래 탭의 편집 이력 유지 |
| FILE-3 | 최근 문서 | 테스트용 PDF의 중간 쪽을 읽고 고정한 뒤 닫습니다. 파일을 옮기고 최근 문서에서 검색해 원래 항목을 엽니다. 새 위치 선택을 한 번 취소한 후 다시 시도합니다. | 취소하면 기존 기록 유지. 이동한 파일을 열면 쪽과 고정 상태 유지. 기록 지우기 후에도 고정 항목 유지 |
| EDIT-1 | 문서 편집 | `tests/encrypted.pdf`(암호 `dalpdf-open`)와 일반 PDF를 열어 암호 대화상자, 오답 안내, 텍스트·이미지 편집, 주석, 저장, 재열기를 확인합니다. | 저장 후 페이지·수정 내용이 유지되고 암호 문서는 원래 암호가 유지됨 |
| EDIT-2 | 페이지 관리 | 썸네일에서 회전(좌/우), 드래그·위/아래 이동, 삭제, 빈 페이지 추가와 실행 취소·다시 실행을 합니다. | 페이지 수·순서·회전이 맞고 실행 취소로 원래 상태가 복원됨 |
| STRUCT-1 | 문서 구조 경고 | 책갈피·양식·디지털 서명 중 하나 이상이 있는 PDF에서 페이지 이동·삭제·빈 페이지 추가를 시도합니다. | 재구성 전 경고 대화상자가 표시되고, 취소하면 변경되지 않음 |
| REC-1 | 비정상 종료 복구 | 편집 후 약 2초 기다렸다가 작업 관리자로 `dalpdf.exe`를 강제 종료하고 다시 실행합니다. 복구 대화상자에서 복원한 뒤 저장합니다. | 복구 대화상자에 원본 파일명·페이지 수·시각이 표시되고, 저장하면 복구본이 정리됨. 암호 문서는 원본 암호를 다시 요청함 |
| PRINT-1 | 인쇄 | 읽기/편집/번역 보기 상태에서 시스템 인쇄 대화상자, 페이지 범위, 실제 프린터 또는 PDF 프린터 출력을 확인합니다. | 미리보기와 출력이 현재 보기·페이지 범위와 일치하고 취소 시 문서가 변하지 않음 |
| TRANS-1 | CPU 번역 | AI 가속을 CPU로 두고 현재 페이지·문서 전체 번역과 취소, 번역문 보기를 확인합니다. | 오프라인으로 번역되고 문단 위치·용어집·번역문 보기가 동작함 |
| TRANS-2 | Vulkan GPU 번역 | 번역 패널에서 GPU·빠른 번역을 선택하고 장치 이름을 확인합니다. 페이지/문서 번역 시간, GPU·드라이버·VRAM을 기록하고 재시작 후 설정 유지 여부를 확인합니다. | Vulkan 엔진이 선택되고 CPU보다 빠르며 설정이 재시작 후에도 유지됨. GPU가 없으면 "해당 없음"으로 기록 |
| UPD-1 | 앱 내 업데이트 | 이전 버전을 기본 위치에 설치하고 앱의 업데이트 확인으로 검증 대상 버전을 설치합니다. 전체/경량 업데이트, 재시작, 모델 보존, 변조 서명 거부를 확인합니다. | 업데이트 파일 서명이 검증되고 모델 캐시가 보존되며 재시작 후 새 버전이 실행됨 |
| CLEAN-1 | 정리 | 제거 후 설치 폴더, `HKCU\Software\DalPDF.PDF`, `RegisteredApplications\DalPDF`, 시작 메뉴 바로가기를 확인합니다. | 앱 실행 파일·연결 후보 항목이 제거되고 모델 캐시 등 사용자 데이터만 남음 |

## 3. 결과 기록 템플릿

```text
검증일:
기기/OS:
GPU/드라이버/VRAM:
WebView2 버전:
전체 설치 파일/버전:
경량 설치 파일/버전:
자동 점검: windows-qa-report-<버전>.json (failed=N)
SETUP-1: 통과/실패 - 증거
FILE-1: 통과/실패 - 증거
EDIT-1: 통과/실패 - 증거
EDIT-2: 통과/실패 - 증거
STRUCT-1: 통과/실패 - 증거
REC-1: 통과/실패 - 증거
PRINT-1: 통과/실패 - 프린터/증거
TRANS-1: 통과/실패 - 시간/증거
TRANS-2: 통과/실패/해당 없음 - GPU/드라이버/VRAM/페이지당 또는 초당 토큰/증거
UPD-1: 통과/실패 - 이전 버전 → 새 버전/증거
CLEAN-1: 통과/실패 - 증거
```

## 참고

- Apple 공증과 Windows Authenticode 코드 서명은 인증서가 없어 여전히 미적용입니다. 업데이트 파일 서명은 별도 minisign 공개키로 검증합니다.
- `npm run test:ui`와 `tests/windows-installer.ps1`은 자동화된 회귀 검증이고, 이 문서는 실제 기기에서만 확인할 수 있는 설치·인쇄·GPU·시각적 동작을 보완합니다.
