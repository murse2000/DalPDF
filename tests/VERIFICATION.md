# DalPDF 검증 기록

검증일: 2026-09-13. macOS 26, Apple Silicon.

## 자동 검증

- TypeScript 검사 및 Vite 빌드 통과
- Rust Clippy 전체 타깃 경고 0개
- 페이지 범위 파싱: 잘못된 입력 거절, 순서 유지, 중복 제거
- 원본 텍스트 교체 및 이전 문자열 제거, 디스크 이력으로 실행 취소·다시 실행
- 이미지 교체, 이동·크기, 자르기·회전, 잘못된 자르기 범위 롤백
- 저장한 PDF 재열기 후 텍스트 및 이미지 픽셀 크기 확인
- 페이지 추출 순서, PDF 합치기, 이미지 추가·삭제, 원본 파일 보존
- macOS 시스템의 Arial Unicode TTF를 사용한 한글 원본 텍스트 교체 확인. 이 시스템 글꼴 파일은 배포하지 않습니다.
- 마지막 페이지 이동 시 직전 페이지 끝 2px가 보이는 조건의 현재 페이지 판정 회귀 테스트

## 실제 Mac 앱

- 패키지 초기 화면 정상 표시 확인
- 테스트 PDF 열기, 내용 편집 모드, 원본 텍스트 선택 및 수정 확인
- `DalPDF original page 1`을 `DalPDF edited in the app`으로 수정하고 다른 이름으로 저장
- 저장 파일을 별도 엔진인 Apple PDFKit으로 재열기: 12페이지 유지, 새 문구 존재 및 이전 문구 제거 확인
- 연속 스크롤에서 두 페이지 경계 및 다음 페이지 표시 확인
- 283,447,325바이트 / 120페이지의 이미지 중심 PDF를 실제 앱으로 열어 첫 페이지와 마지막 페이지 렌더링 확인

- 최종 Mac 앱에서 사이드바 숨기기·펼치기와 3페이지 위치 유지 확인

## 엔진 성능 측정

실제 구현의 파일 열기 및 페이지 크기 조회, 렌더링·PNG 인코딩·Base64 변환 경로를 측정했습니다. 테스트 직후 파일 캐시가 따뜻한 상태이며, 실제 사용자의 문서와 압축 방식은 다를 수 있습니다.

- 입력: 독립적인 1024×768 픽셀 이미지 120장과 페이지별 텍스트
- 파일 크기: 283,447,325바이트
- 파일 열기 및 전체 페이지 크기 조회: 약 0.81ms
- 첫 페이지 1500px 렌더링·PNG·Base64: 약 18.33ms
- 표본 7페이지 처리: 약 17.09~17.67ms
- 원시 측정값: `tests/performance.json`

이는 엔진 측정값입니다. UI 첫 표시 시간, WebView 프로세스 전체 메모리, GPU 프레임률 또는 모든 문서에서 무중단 스크롤을 보장하는 수치는 아닙니다.

## Windows 및 배포

Windows x64 실행 파일과 NSIS 설치 파일 교차 빌드 완료. PDFium DLL과 라이선스의 패키지 포함 경로를 확인했습니다. 실제 Windows 설치·실행은 미검증입니다. Apple 공증 및 Windows 코드 서명은 미적용입니다.

## 2026-09-13 내장 번역 및 원문/번역문 전환

- `npm run check`: TypeScript/Vite 및 Rust Clippy 경고 없이 통과.
- `npm test`: Node 6개, Rust 3개 통과. 별도 실행 대상인 대용량 측정과 실제 문서 테스트 2개는 기본 실행에서 제외.
- 실제 `DS_stspin32g4.pdf` 첫 페이지의 문자 추출·번역용 배경 생성 테스트 별도 통과. PDFium이 생성한 CR 문자는 색상 조회를 지원하지 않는 것이 확인되어 생성 문자에 색상을 요구하지 않도록 처리. 여러 줄을 가진 생성 PDF로 회귀 검증.
- 표시용 페이지 복제에서 글자를 숨겨도 원본 렌더링 바이트가 동일함을 확인. 원래 이미지의 파란 픽셀이 번역 배경에 그대로 유지되는지 비교.
- 문장 선택이 줄바꿈·유니코드 문자를 포함해 정확한 범위를 선택하고, 문단 분할이 원문을 빠뜨리지 않는지 검증.
- 실제 Mac 앱에서 `translation.pdf`의 두 문단을 내장 엔진으로 번역하고 원문 위치에 한국어가 표시되는 화면 확인.
- `원문 보기` 버튼으로 원래 영문 세 줄이 복원되고 `번역문 보기` 버튼으로 다시 전환되는 화면 확인.
- 문장 모드에서 `First sentence.` 15자를 선택하고 번역. 해당 문장만 `첫 문장.`으로 표시되고 같은 줄의 `Another sentence.` 및 나머지 원문이 유지되는 화면 확인.
- 별도 테스트 서비스 없이 `artifacts/DalPDF.app/Contents/Resources/translation/mac/llama-b10809/llama-server`가 실행됨. `lsof`에서 127.0.0.1 임의 포트로만 LISTEN 확인. 이전 앱을 종료한 뒤 자식 엔진도 종료된 것을 프로세스 목록으로 확인.
- 모델 SHA256: `0ce20058cc0ed6b6c9213bb383589327e458c12ffce0842fc96867042d669c75`. 설치 앱 내부 모델과 일치.
- macOS 최소 요구 버전은 동봉 llama.cpp 바이너리의 LC_BUILD_VERSION을 확인하여 13.3으로 지정.
- macOS 앱 ad-hoc 코드 서명 검증 및 DMG `hdiutil verify` 통과.
- Windows x64 NSIS 빌드 통과. 생성 설치 스크립트에 model.gguf 및 llama-server.exe 포함 확인. 대형 모델 패키지에 zlib 압축 사용.
- Mac DMG와 Windows EXE의 `artifacts/SHA256SUMS` 검증 통과.

제한: Windows 실제 설치/실행 검증은 하지 못했습니다. 자동 번역에는 오역이 있으며, 번역문은 표시 영역에 맞춰 축소합니다. 복잡한 다단·회전 텍스트 조판의 완전한 재현은 보장하지 않습니다. 번역 보기는 PDF 파일에 저장되는 편집 기능과 별개입니다.

## 2026-09-13 번역 글꼴·전체 번역·PDF 내보내기

- `npm run check` 통과. `npm test`에서 Node 6개와 Rust 3개 통과, 별도 실행 대상 2개 제외.
- Noto Sans KR 및 Noto Serif KR 내장. 화면과 저장에 같은 글꼴 및 줄바꿈 계산 사용. 자동 맞춤과 직접 크기 지정 제공.
- 두 글꼴의 저장 회귀 검증에서 전체 번역·선택 번역·미번역 페이지 보존, 원본 세션 보존, 원본 덮어쓰기 거부 확인.
- 글꼴의 공유 글리프를 문자별로 분리한 뒤 한국어·영어·일본어가 PDFium 및 pypdf에서 정확히 추출되는지 확인. Poppler 렌더링으로 두 글꼴의 표시 확인.
- 실제 Mac 앱에서 12페이지 문서 전체 번역 완료. 명조체 18pt 표시 변경과 72pt의 영역 초과 저장 차단 확인.
- 실제 저장 대화상자로 명조체 12pt PDF 저장. pypdf로 12페이지 모두의 한국어 번역문, NotoSerifKR 글꼴, 12pt 확인. 결과는 `translation-save-verification.json`에 기록.
- 저장 PDF의 첫 페이지와 마지막 페이지를 Poppler로 렌더링하여 글자와 기존 그림 확인.
- 전체 번역 취소 시 완료된 페이지와 저장 기능 유지 확인. 취소 후 자식 llama-server 프로세스 종료 확인.
- 최신 macOS 앱 빌드 및 ad-hoc 서명 검증 통과. Windows x64 NSIS 교차 빌드 통과. Windows 실제 설치·실행은 미검증.

저장 방식: 번역한 페이지의 배경은 이미지로 저장하고 번역문은 선택·검색 가능한 PDF 텍스트로 추가합니다. 번역하지 않은 페이지는 원본 페이지를 복사합니다. 선택 번역 페이지의 나머지 원문은 배경 이미지에 포함됩니다. 문서 책갈피·서명·폼 구조 보존은 지원하지 않습니다.

## 2026-09-13 번역 길이 한도 및 문서 도우미

- `npm run check` 통과. `npm test`: Node 11개, Rust 6개 통과. 실제 모델 및 대용량 테스트 6개는 기본 실행에서 제외.
- 실제 모델로 요약·쉬운 설명·문서 질문·버전 비교를 별도 검증. 원문 인용은 모델이 선택한 ID에 해당하는 실제 원문으로 구성. 결과: `assistant-model-verification.json`.
- 실제 모델의 `driver → 구동 회로` 용어 반영 테스트 별도 통과.
- 이전 오류는 실제 3페이지의 `GPIOs` 입력에서 4,096토큰까지 반복 출력되는 현상으로 재현. `translation-limit-reproduction.json`에 기록. 핀·약어 보존, 문맥 16,384토큰, 일반 구간 출력 최대 8,192토큰, 1,200자 분할 및 한도 도달 구간 재분할 적용. 짧은 구간은 1,024토큰 제한과 구조화 응답 재시도 사용.
- 단일 엔진 실제 문서 검증에서 1~27페이지 완료, 실패 0개. 23페이지에서 멈추라는 요청이 도착했을 때 이미 27페이지까지 완료되어 즉시 중단했으며 이후 전체 문서 검증은 재개하지 않음. `translation-document-verification.json`에 실제 범위와 중단 요청을 함께 기록. 전체 48페이지 검증을 완료한 결과가 아님.
- 실제 Mac 앱의 2페이지 시험 문서에서 번역 완료 확인. 용어집의 교정 전후 미리보기와 선택한 3개 문단의 화면 반영 확인. 앱을 종료·재실행한 뒤 저장 용어 유지 및 다음 번역에 적용 확인.
- 최신 Mac 앱에서 2페이지를 읽은 핵심 안내 카드 3개와 선택한 PWM 문장의 쉬운 설명·원문 인용 표시 확인.
- 첫 페이지만 번역한 뒤 `남은 페이지 이어서 번역`으로 둘째 페이지만 처리하고 첫 페이지 결과가 유지됨을 확인.
- 문서 질문의 근거 페이지 이동·원문 강조, 확인되지 않는 질문의 미확인 응답, 버전 비교의 삽입 페이지·전압·조건·점검 주기 변경 4개 구간은 앞선 Mac 화면 검증에서 확인.
- 최종 Mac 앱 및 Windows x64 NSIS 빌드 완료. Mac ad-hoc 서명과 DMG 검증, 두 설치 파일의 SHA256 검증 통과. Windows 실제 설치·실행, Apple 공증 및 Windows 코드 서명은 미검증/미적용.

제한: 모델 번역에서 어색한 표현과 오역이 관찰됨. 인용문 존재 검증은 답변 내용의 정확성을 보장하지 않음. 용어집은 기기에 저장되지만 번역 결과 자체는 앱 재실행 후 자동 복원되지 않으므로 필요한 결과는 PDF로 저장해야 함.

## 2026-09-13 Windows GPU 가속 옵션

- 번역 패널의 AI 가속에 Windows CPU/GPU 선택 추가. 설정은 앱 설정 폴더의 `gpu-acceleration.json`에 저장하며 번역과 문서 도우미가 같은 엔진을 사용함. 기본값 CPU, Mac Metal 실행 인자는 유지.
- GPU 선택 시 고정 버전 엔진의 `--list-devices`로 Vulkan 장치를 확인하고 여유 메모리가 가장 큰 장치를 선택. 검사 제한 시간 15초. 드라이버 미지원/장치 없음은 오류로 안내하고 설정 저장을 진행하지 않음.
- GPU 실행에는 장치 ID, `--gpu-layers all --fit off --split-mode none` 지정. 전체 모델을 담을 메모리가 부족하면 CPU 변경 안내. CPU는 별도 엔진에 `--device none --gpu-layers 0`을 지정. 활성 장치 표시는 모델의 health 응답 이후에만 제공.
- `npm run check` 통과. Node 11개, Rust 7개 통과. 추가 테스트는 로그 중 실제 Vulkan 장치만 추출, 여러 GPU 선택, GPU 없음, 플랫폼별 엔진 경로와 실행 인자를 검증.
- 실제 Mac 내장 모델의 짧은 문장 번역 테스트 별도 통과. 최신 앱에서 AI 가속 항목과 Mac Metal 표시 확인. 전체 PDF 번역 검증은 재개하지 않음.
- 공식 b10809 Windows Vulkan ZIP을 SHA256 `97e50b3ef0cdd2cb4d5afd446a9006b3496bee6c0d0ba7083d32f36075771870`으로 검증. 엔진·Vulkan DLL·라이선스 목록과 개별 해시는 `windows-gpu-packaging.json`에 기록.
- Vulkan DLL의 import에서 `vulkan-1.dll`, MSVC v14 런타임 의존성을 확인. 해당 드라이버 및 시스템 런타임은 동봉하지 않으며 README에 명시.
- 최종 Windows NSIS 설치 파일에 CPU/Vulkan 엔진과 MIT/OpenMP 라이선스 포함 확인. Mac 앱 서명·DMG 검증 및 두 설치 파일의 SHA256 검증 통과.

Windows GPU 실기기 실행, GPU 설정 저장/복원의 실제 Windows 동작 및 CPU 대비 속도 향상은 미검증입니다. Mac 테스트나 교차 빌드가 이를 입증하지 않습니다.

## 2026-09-14 공개 배포 및 동의 기반 업데이트

- 공개 저장소: https://github.com/murse2000/DalPDF
- 공개 릴리즈: https://github.com/murse2000/DalPDF/releases/tag/v0.1.1
- `npm run check` 통과. Node 11개, Rust 8개, 업데이트 UI 9개로 일반 테스트 총 28개 통과.
- 업데이트 UI 테스트에서 사용자 동의 전 다운로드 없음, 나중에 선택, 같은 버전 자동 재알림 억제, 작업 중 및 미저장 편집·번역 결과 차단, 설치 실패 후 잠금 해제를 확인.
- Rust 테스트에서 PDF/AI 작업과 업데이트 설치의 상호 배제 및 실패 후 작업 재개를 확인.
- 최종 Mac 업데이트 압축 파일과 Windows 설치 파일의 실제 바이트로 서명 검증 성공 및 변조 바이트 거부를 각각 확인.
- 최종 Mac 앱 ad-hoc 서명과 DMG 무결성 검증 통과. 업데이트에 추가된 의존성 라이선스가 최종 설치 패키지에 포함됨.
- GitHub Actions 실행 `34852536469`: macOS 15 arm64 및 Windows 네이티브 환경에서 검사·테스트·설치 파일 빌드·업데이트 서명·결과 업로드 모두 성공. Windows Python 한글 출력의 cp1252 오류를 UTF-8 출력으로 수정한 뒤 재검증.
- 릴리즈의 7개 파일 모두 GitHub에서 보고한 파일 크기와 SHA256이 로컬 최종 파일과 일치. 비인증 HTTPS 요청으로 공개 `latest.json`을 내려받아 로컬 파일과 바이트 단위로 일치함을 확인.
- Mac에서 업데이트 모듈이 포함된 별도 0.1.0 시험 앱으로 공개 릴리즈 안내 확인. `나중에` 선택 후 버전 0.1.0 유지, 다시 `업데이트 설치` 선택 후 다운로드 진행·서명 검증 완료 표시 확인. 자동 재시작된 프로세스와 설치 위치의 0.1.1 버전 및 앱 코드 서명 검증 성공 확인. 일반 0.1.0 배포본에 업데이트 모듈이 있었다는 의미는 아님.
- 작업 폴더의 최종 0.1.1 앱을 실행해 수동 업데이트 확인 시 `현재 최신 버전을 사용하고 있습니다.` 표시 확인. 시험 앱은 종료하고 휴지통으로 이동. Windows의 실제 업데이트 설치 화면 및 재시작은 미검증.
- 기존 0.1.0은 업데이트 기능이 없으므로 0.1.1을 한 번 직접 설치해야 함. 이후 GitHub 릴리즈의 서명된 파일로 업데이트.

Apple 공증 및 Windows Authenticode 서명은 미적용이며, 업데이트 파일의 별도 서명 검증과는 구분됩니다. 전체 PDF 번역 검증은 재개하지 않았습니다.

## 2026-09-15 상단 고밀도 배치 및 Ctrl+휠

- 제목줄 36px, 도구줄 32px로 합계 68px. 파일명과 정보를 한 줄로 배치하고 상단 버튼 높이를 26px로 축소. 좁은 창에서는 도구줄 가로 스크롤로 버튼 접근 유지.
- 문서 영역의 Ctrl+휠에 25~300% 확대·축소 적용. 일반 휠은 기존 스크롤을 유지하며, 확대 전 마우스 아래의 PDF 좌표로 확대 후 스크롤 위치를 보정.
- 기하 테스트 4개 통과: 기존 페이지 선택 2개, 휠 방향·역방향 복원 및 단위 정규화·배율 제한 2개.
- TypeScript/Vite 및 Mac 앱 빌드·코드 서명 검증 통과. 실제 48페이지 PDF를 열어 축소된 상단과 문서 렌더링 확인. 전체 번역은 실행하지 않음.
- Ctrl 키를 누른 실제 하드웨어 휠 입력과 Windows 실행은 이번 검증에서 수행하지 않음. 공개 0.1.1 릴리즈 파일은 변경하지 않고 로컬 앱에 적용.
- 사용자 보고로 확대 시 `layout()`이 기존 페이지 DOM을 제거하는 깜빡임 원인을 확인. 확대·축소·크기 변경에서는 기존 페이지를 배율 변환해 유지하고, 새 이미지 디코딩과 번역 레이어 준비를 마친 후 교체하도록 수정.
- DOM 회귀 테스트 2개 추가 통과: 기존 이미지·번역문 연결 유지, 연속 배율 변경에서 미리보기 중첩 없음 및 원래 배율 복원. 일반 `npm test`에 포함.
- 수정 Mac 앱 빌드·서명 검증 통과. 실제 PDF에서 확대 버튼으로 120%→135% 변경과 페이지 렌더링 확인. 단일 화면 관찰만으로 연속 프레임의 깜빡임 부재를 입증한 것은 아님.

## 2026-09-15 번역 표·서식 영역 보존

- `DS_stspin32g4.pdf` 30페이지 원문/번역 화면에서 표의 네 열이 한 문단으로 합쳐져 왼쪽에 몰리는 현상을 확인. 가로 간격·열 이동·줄 간격·원본 크기 및 색상 변경으로 번역 구간을 분리.
- 실제 PDFium 추출 데이터에서 표 48개 셀 구간 분리, 제목과 본문 분리 확인. 합성 표 회귀 테스트는 수정 전 네 셀이 하나로 합쳐져 실패했고 수정 후 통과.
- PDFium의 원본 글자 크기를 사용하며 자동 맞춤은 원본 크기를 상한으로 설정. 직접 지정한 크기도 영역을 넘으면 축소. 화면과 저장 PDF에 같은 계산 적용.
- 위첨자 I²C의 추출 데이터에 삽입된 가상 CR/LF가 셀을 두 줄로 만드는 원인을 확인. 실제 글자 영역이 같은 줄에서 겹칠 때만 가상 줄바꿈을 제거하며 원본 선택 텍스트는 유지.
- `npm run check` 통과. 최종 Node 15개, Rust 8개, DOM/번역 배치 4개 통과. 실제 모델로 30페이지만 재번역하고 최종 저장 PDF의 30페이지를 Poppler로 렌더링하여 셀 안 배치와 I2C 한 줄 표시 확인.
- 작업 중 사용자가 추가 번역한 31페이지는 중간 결과 PDF에 함께 저장. 원본 및 수정 전 번역 결과를 유지하고, 최종 Mac 앱을 실행해 둠. 전체 문서 재번역과 Windows 실기기 검증은 수행하지 않음.

제한: 위치와 서식 경계를 이용한 분리이며 모든 PDF의 병합 셀·복잡한 조판을 완전히 복원하는 것은 아님. 긴 문구는 원래 텍스트 영역에 맞추므로 글자가 작아질 수 있고, 번역 품질 자체의 오역·미번역은 별도 문제임.

## 2026-09-16 문서 도우미·편집·업데이트 개선

- 사용자 제공 `DS_stm32g041f6.pdf`와 “동작 전압은?” 질문으로 기존 길이 한도 오류를 재현. 정확한 기술 구문과 서로 다른 페이지의 근거를 우선하고, 원문 줄바꿈을 보존하여 전달하도록 수정. 실제 내장 모델에서 1.7~3.6 V와 12페이지 원문 인용 반환 확인.
- 도우미 출력 4096토큰, 길이 초과 시 같은 근거를 유지해 8192토큰으로 한 번 재시도. 불완전 결과·출처 없는 답변은 표시하지 않음. 실제 모델 6개 작업과 답이 없는 질문의 미확인 응답 검증 통과.
- 16페이지의 불릿·위첨자 구간 분리 수정. 실제 추출 구간 겹침 5쌍에서 0쌍, 번역 배치 넘침 0개. 실제 앱과 별도 저장 PDF에서 USART/I²C 항목이 겹치지 않음을 확인. 번역 내용의 오역 자체는 별도 제한으로 남음.
- Mac 실제 앱에서 1페이지와 회전된 42페이지의 너비 맞춤·중앙 정렬, 하단 번호 입력 이동 및 페이지 미리보기 확인.
- 새 이미지를 드래그하여 PDF 좌표 (36, 36)에서 (217.1, 156.7)로 이동. 실행 취소 한 번으로 원복, 다시 실행·저장·재열기 후 이동 좌표 유지 확인. 원본 사용자 PDF는 덮어쓰지 않음.
- 기본 PDF 앱 동의 UI 및 macOS 연결 조회, Windows 코드 교차 검사 통과. 실제 시스템 기본 앱 변경은 수행하지 않음. Windows는 시스템 설정에서 사용자가 최종 선택.
- 동일 모델의 SHA256 검증·사용자 데이터 폴더 보존·경량 업데이트 선택·손상 시 전체 업데이트 전환을 테스트. 기존 0.1.2 이하에서 첫 전환은 전체 설치가 필요함.
- 통합 `npm run check`, `npm test`, `npm run test:updater`: Node 21개, Rust 12개, 화면/배치 10개, 업데이트/기본 앱 16개 통과. 실제 Windows 설치기 실행 검증은 별도 CI 결과로 확인.

## 2026-09-16 형광펜·포스트잇·핵심 안내 내보내기·인쇄

- 표준 PDF 형광펜과 텍스트 메모를 추가. 회전된 4방향 페이지의 좌표 변환, 주석 이동·내용 수정·삭제·저장·재열기 및 한 번의 실행 취소를 회귀 검증.
- 실제 Mac 앱에서 메모 생성·드래그·접기·펼치기, 형광펜 표시, 저장 후 재열기 및 재이동·실행 취소 확인. 재열기 시 메모는 접힌 상태로 표시. 검증 결과는 별도 `/tmp/dalpdf-notes-ui-013.pdf`에 저장했으며 사용자 원본을 덮어쓰지 않음.
- 주석 변경의 실행 취소와 재실행은 기존 번역·문서 도우미 결과를 유지. 본문 변경은 기존처럼 결과를 초기화함.
- 핵심 안내 결과와 근거 페이지·인용문을 PDF/Markdown으로 내보내기. 실제 앱에서 3개 카드의 두 형식 저장 후 내용을 확인하고 PDF를 Poppler로 렌더링해 한글·줄바꿈·페이지 경계 확인. 긴 한글 3페이지 fixture와 미완료 상태 표기도 별도 검증.
- 인쇄 버튼과 Ctrl+P/Cmd+P 추가. 원문 보기에서는 편집·주석이 담긴 사본, 번역 보기에서는 번역 저장과 동일한 글꼴·배치 데이터를 사용. 원본 경로와 미저장 상태를 바꾸지 않음.
- Mac PDFKit과 Windows PrintDlgEx/GDI 사용. 인쇄 페이지 범위·회전·비율·BGRA 색상·메모리 상한 테스트 통과. Windows x64 교차 컴파일 통과. 물리 프린터 출력은 수행하지 않음.
- 최종 통합 검사: `npm run check`, `npm test`, `npm run test:updater` 통과. Node 25개, Rust 20개, 화면/배치 25개, 업데이트/기본 앱 16개로 총 86개 통과. 실제 모델/운영체제 별도 검증용 Rust 테스트 8개는 기본 실행에서 제외됨.
- 별도 Mac 검증 앱에서 Cmd+P로 시스템 인쇄창 열기 확인. 2페이지 미리보기에 형광펜과 메모 아이콘, 전체/범위/선택 및 부수·프린터 항목 표시. 출력 없이 취소 후 같은 문서·미저장 상태와 버튼 사용 가능 확인. 프린터가 선택되지 않은 환경으로 물리 출력은 미검증.

## 2026-09-17 v0.1.3 배포 검증

- 최종 GitHub Actions `35110403611`에서 macOS/Windows 검사·테스트·전체/경량 설치 파일 빌드·업로드 모두 성공. 일반 테스트는 Mac 86개, Windows 85개 통과(Mac 메인 스레드 보호 테스트 1개 차이).
- Windows runner에서 신규 설치, 실제 실행 중인 dalpdf.exe 종료 대기 후 교체, 잠금 30초 시간 초과와 읽기 전용 오류 시 기존 파일 보존을 확인. 기본 앱 후보 등록/해제와 UserChoice 보존, 모델 없는 경량 신규 설치 거부 테스트 모두 통과.
- Mac 릴리즈 파일은 CI `35108457421`의 `853deac` 산출물을 사용. 최종 `1d8d12b`와 차이는 Windows 설치기 테스트의 누락 레지스트리 값 검사뿐이며 제품 소스는 동일함. Windows 파일은 최종 CI 산출물을 사용.
- Mac 전체/경량 업데이트 실제 서명, 전체 모델 SHA256, 경량 모델 제외 및 라이선스 유지 검증 통과. 경량 앱 코드 서명과 DMG 체크섬 확인. 실제 경량 파일 변조 거부 테스트 통과. 업로드된 Mac 5개 파일의 크기·SHA256이 로컬 검증본과 일치.
- Windows 실제 사용자 기기의 앱 내 업데이트 재시작과 물리 프린터 출력은 별도 실기기 검증이 필요함. CI 설치기 fixture나 Mac 인쇄창 검증이 이를 대신하지 않음.
- Windows 전체/경량 설치 파일 실제 서명 검증 통과. 7-Zip으로 NSIS 내부를 확인하여 전체 모델 SHA256 일치, 경량 모델 제외와 라이선스 유지 확인. 모든 플랫폼의 전체·경량 4개 파일은 기존 공개키로 검증됨.
- 공개 릴리즈: https://github.com/murse2000/DalPDF/releases/tag/v0.1.3 . 전체 11개 업로드 파일의 크기·GitHub SHA256이 로컬 검증본과 일치. 비인증 HTTPS로 latest/download/latest.json을 내려받아 로컬 파일과 바이트 단위 일치 확인. 원격 v0.1.3 태그는 최종 제품 커밋 `1d8d12baa8f1fe111bc7803e2ec2b17787397d1a`를 가리킴.

## 2026-09-19 Windows 인쇄 및 편집 선택 오류

- 인쇄용 대상 NamedTempFile을 열린 채 보관하고 save_atomic()에서 교체하던 경로 확인. into_temp_path()로 파일 핸들을 닫고 경로의 수명만 유지하도록 수정. 원문/번역 저장 후 PDF 재열기, 원본 파일·편집 상태 보존, 정상 종료·준비 실패 시 임시 파일 삭제 회귀 테스트 추가.
- 내용 편집 버튼을 누른 뒤 개체 조회 응답 전에 ResizeObserver를 발생시키면 선택 버튼이 생성되지 않는 현상을 실제 main.ts DOM 테스트에서 수정 전 재현. 렌더 세대 대신 문서 객체·페이지·편집 모드가 동일한지 검사하도록 수정. 크기 변경 후 텍스트 클릭·수정 API 요청, 다른 문서 열기 및 읽기 모드 전환 시 이전 응답 폐기 3개 테스트 통과.
- 로컬 check/test/updater 검사 통과: Node 25개, Rust 21개, 화면/배치 28개, 업데이트/기본 앱 16개로 90개. Windows 실기기 UI와 물리 인쇄 출력은 이 Mac에서 수행하지 않음.
- Windows CI `35440644296`의 npm test 통과. 같은 테스트 안에서 수정 전 열린 임시 대상의 `failed to persist temporary file`·`os error 5`를 재현한 후 수정 방식의 원문·번역 인쇄 사본 저장과 정리를 확인. 해당 중간 빌드는 텍스트 선택 수정까지 포함한 최종 태그 빌드로 대체함.
- 최종 태그 CI `35441067444`에서 macOS 90개/Windows 89개 일반 테스트와 두 플랫폼 전체·경량 패키지 빌드 성공. Windows 실행 중 파일 교체, 잠금 시간 초과, 읽기 전용 오류, 기본 앱 등록 보존, 모델 없는 경량 설치 거부 검사도 통과.
- 공개 릴리즈 https://github.com/murse2000/DalPDF/releases/tag/v0.1.4 및 원격 태그 `be3348b38749b5716b19ed08e4c025b2beac6744` 확인. 비인증 latest/download/latest.json이 배포 피드와 바이트 단위 일치하며 버전 0.1.4, 기존 모델 SHA256, 전체·경량 4개 서명 연결 확인.
- 체크섬 대상 10개 파일의 GitHub SHA256이 SHA256SUMS.txt와 일치. 직접 내려받은 피드·서명·경량 패키지 7개 SHA256 확인. Mac/Windows 경량 패키지 실제 서명 및 모델 GGUF 제외 확인. Windows 경량 배포 파일의 정상 서명 허용·변조 거부 테스트 통과. 전체 대용량 패키지는 이 단계에서 다시 내려받지 않음.

## 2026-12-20 v0.1.5 암호 PDF 열기 및 배포 검증

- 암호 PDF 회귀 테스트 추가: AES-256 사용자 암호 문서 `tests/encrypted.pdf`에서 암호 없음·오답 구분, 올바른 암호로 열기, 편집·저장·실행 취소·다시 실행, 인쇄용 사본, 페이지 추출 시 원본 암호 유지 확인. 인쇄만 허용한 `tests/encrypted-restricted.pdf`에서 읽기 전용·텍스트 추출/주석/페이지 추출 차단 확인.
- `pdfium-render` 0.9.4가 지원하지 않는 AES-256 보안 핸들러 revision 5·6의 권한을 PDFium 함수 직접 호출로 판별. 평문 문서에 세션 암호를 전달하는 인쇄 사본도 정상 열림 확인.
- 로컬 검사 통과: `npm run check`, Node 25개, Rust 23개 통과·8개 ignored, Vitest 28개, 업데이트/기본 앱 16개. Windows CI에서 `truncated_answers_retry_without_losing_evidence` 테스트 서버가 비동기 리스너의 소켓을 물려받아 `WouldBlock`으로 실패하던 문제를 blocking 소켓 고정으로 수정하고 5회 반복 통과 확인.
- `llama.cpp b10809` Windows CPU ZIP이 GitHub에서 507바이트 BlockList XML로 손상되어 빌드가 실패. 같은 날짜의 정상 배포본 `b10813`으로 엔진·자산 SHA256·macOS 엔진 경로(`acceleration.rs`)·라이선스 고지를 갱신. 실제 모델 번역 테스트(`actual_model_translates_all_document_blocks`) 통과: "The driver controls the motor speed using a PWM signal." → "드라이버는 PWM 신호를 사용하여 모터의 속도를 조절합니다."
- 로컬 Windows NSIS 전체 설치 파일 빌드 성공(`DalPDF_0.1.5_x64-setup.exe`, 1,941,297,395바이트). 실제 release `dalpdf.exe`에 `tests/encrypted.pdf`를 전달해 WebView2 UI 확인: 암호 대화상자 표시 → 오답 시 "암호가 올바르지 않습니다. 다시 입력해 주세요."와 재입력 → `dalpdf-open` 입력 후 12페이지 문서 열림.
- 최종 CI `50510420142`에서 macOS/Windows 검증·테스트·전체/경량 패키지 빌드 성공, release job 성공. 공개 릴리즈 https://github.com/murse2000/DalPDF/releases/tag/v0.1.5 및 원격 태그 `90ca91c195f13136b2f353f440527ef1c9ee69ca` 확인. 비인증 `latest/download/latest.json` 200 응답, 버전 0.1.5, 기존 모델 SHA256 `0ce20058cc0ed6b6c9213bb383589327e458c12ffce0842fc96867042d669c75`, 전체·경량 4개 서명 URL 연결 확인.
- 체크섬 대상 10개 파일의 GitHub SHA256이 SHA256SUMS.txt와 일치. 직접 내려받은 latest.json·경량 패키지 2개·서명 2개 SHA256 일치 확인. macOS 경량 앱 tar.gz에 `translation/mac/llama-b10813` 경로 포함과 모델 GGUF 제외 확인. Windows·macOS 경량 패키지 모두 기존 공개키로 서명 검증 및 변조 거부 테스트 통과.
- Windows Vulkan 패키지 `b10813` ZIP(SHA256 `c0fc5ade21e745d61182c4b6e7cc64ce94d417bb5588a6325de5831b7307f429`)의 파일별 해시·imports를 `tests/windows-gpu-packaging.json`에 갱신. ZIP에 `LICENSE`가 없어 빌드 스크립트가 raw b10813 LICENSE를 엔진 폴더에 추가함. Windows 경량 설치 파일 내부의 모델 제외는 7-Zip 없이 직접 확인하지 않았고 설치기 CI 테스트와 서명 검증으로 대체. Windows 실기기 설치·전체 편집·인쇄와 Vulkan GPU 실행은 미검증.

## 2026-12-20 v0.1.5 이후 후속 개선 검증

- 암호 PDF 병합·문서 비교: 파일별 암호를 전달하는 Rust 통합 테스트 추가. 비교 대상의 암호 없음/오답을 `ApiError::PasswordRequired/PasswordIncorrect { path }`로 구분하고, 올바른 암호로 12페이지 비교와 13페이지 병합 성공 확인. 검색은 텍스트 추출이 금지된 AES-256 문서에서 거부되는 회귀 테스트 추가.
- 오류 구조화: 엔진 `ApiError` enum과 프론트 `src/errors.ts`(`toError`/`errorMessage`), `src/password-dialog.ts`를 도입하고 기존 `String(e)` 표시를 오류 정규화로 통일. 오류 정규화·암호 대화상자 단위 테스트 4개 추가.
- 암호 보관: `Session` 암호를 `Arc<Zeroizing<String>>`으로 보관해 요청마다 평문 String을 복제하지 않고 마지막 참조 해제 시 0으로 덮어씀. `info()`에 `encrypted` 추가, 암호 문서는 파일 정보에 `암호 유지`를 표시하고 저장 시 원래 암호 유지 안내.
- 테스트 격리: `tests/sample.pdf`를 덮어쓰던 엔진 테스트의 fixture 재생성을 제거해 테스트 실행 후에도 작업 트리가 깨끗함을 확인. `.gitattributes`로 소스·설정 파일 LF 고정.
- 번역 엔진 단일 소스: `src-tauri/translation.lock.json`으로 릴리즈·자산·SHA256·라이선스를 통합하고 `fetch-translation.py`와 `acceleration.rs`가 이를 읽도록 변경. `translation-lock` 테스트로 문서·패키징 기록 불일치 차단.
- 엔진 미러: https://github.com/murse2000/DalPDF/releases/tag/engine-b10813 에 검증된 b10813 자산 4개를 Pre-release(`--latest=false`)로 공개. v0.1.5가 계속 Latest이며 `releases/latest/download/latest.json`도 0.1.5 응답 확인. 미러 ZIP·LICENSE 다운로드 SHA256 일치. 다운로드 스크립트는 미러 우선, 업스트림 폴백.
- 버전 자동화: `scripts/bump-version.mjs`(`--check`)로 package·lock·Cargo·Tauri·`src/main.ts`·README·릴리즈 노트 일치 검증/일괄 갱신. 테스트 통과.
- 로컬 검사 통과: `npm run check`, `version:check`, Node 29개, Rust 24개 통과·8개 ignored, Vitest 32개, 업데이트/기본 앱 16개.
- Windows UI E2E: `scripts/windows-ui-smoke.mjs`로 빌드 앱을 WebView2 원격 디버깅으로 실행. 로컬 및 CI Windows runner에서 암호 대화상자 → 오답 안내 → 정답 입력 → `encrypted.pdf` 12페이지·`암호 유지` 표시 확인.
- CI `50581147550`(workflow_dispatch): macOS/Windows `npm run check`·`npm test`·`test:updater`·전체/경량 패키징 성공, 일반 테스트 macOS 102개/Windows 101개. Windows WebView2 UI smoke 통과, release job은 태그가 아니라 스킵.
- CI 환경 대응: Windows Server 2025 runner에 WebView2 Runtime이 없어 Microsoft 공식 Evergreen Bootstrapper를 설치하는 단계 추가. `wry`가 WebView2 EnvironmentOptions를 직접 설정해 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`가 무시되는 것을 확인하고, Tauri 창을 `WebviewWindowBuilder`로 생성하며 숫자 `DALPDF_UI_DEBUG_PORT` 환경변수가 있을 때만 `--remote-debugging-port`를 명시 전달하도록 변경(일반 실행에서는 비활성). macOS clippy `unused_mut` 오류도 shadowing으로 수정.
- 미검증/후속: 병합·비교는 OS 파일 대화상자 때문에 UI E2E에 포함하지 않았고 Rust 통합 테스트로 검증. Apple 공증·Windows Authenticode는 인증서가 없어 미적용. `pdfium-render` 0.9.4의 R5/R6 미지원으로 인한 raw 바인딩 이중 보관과 파일 2회 열기는 업스트림 패치가 필요. Windows 실기기 설치·전체 편집·인쇄와 Vulkan GPU 실행은 미검증.

## 2026-12-20 v0.1.6 페이지 관리·엔진 갱신·패키징 검증

- 의존성 보안 업데이트: `npm audit fix`·`npm update`로 audit 0건. vite 7.3.8, vitest 5.1.2, jsdom 30.1.3, axe-core 4.14.1, @tauri-apps/api 2.13.0, @tauri-apps/cli 2.13.1, @tauri-apps/plugin-dialog 2.9.0으로 갱신하고 Cargo의 tauri 2.13.1, wry 0.58.2, tauri-plugin-dialog 2.9.0, tauri-plugin-updater 2.14.1을 정렬했다. `cargo check` 통과. 호환성 확인 없이 major 버전(diff, lucide, TypeScript, Vite 8, jsdom 31)은 올리지 않았다.
- 내장 번역 엔진을 llama.cpp b13526(2026-12-19)으로 갱신. `src-tauri/translation.lock.json`, `licenses/TRANSLATION-NOTICES.txt`, `tests/windows-gpu-packaging.json`, README 표기를 갱신하고 실제 모델 번역 테스트(`actual_model_translates_all_document_blocks`)를 통과했다. 검증된 엔진 자산 4개를 미러 릴리즈 `engine-b13526`(Pre-release, `--latest=false`)로 공개했고 다운로드·SHA256을 확인했다.
- 페이지 관리: Rust `Request::{RotatePage, MovePage, DeletePage, InsertBlankPage}`와 `rebuild_pages`를 추가했다. 이동·삭제·빈 페이지 추가는 새 PDF에 페이지를 복사해 재구성하고 빈 페이지는 인접 페이지 크기를 사용한다. 마지막 남은 페이지 삭제와 범위 밖 이동을 거부한다. `pages_can_be_rotated_moved_deleted_and_inserted_with_undo` 테스트로 회전 후 `info()` 페이지 크기 변화, 이동·삽입·삭제 후 텍스트 순서, 저장·재열기, 실행 취소·다시 실행 복원을 확인했다.
- 썸네일 패널을 전체 페이지 관리 UI로 바꿨다. 회전(왼쪽·오른쪽), 위·아래 버튼과 드래그 앤 드롭 이동, 삭제, 빈 페이지 추가를 지원하고 현재 페이지 주변만 지연 렌더링한다. 읽기 전용 문서에서는 비활성화된다. `tests/thumbnails.test.ts`를 갱신했다.
- `pdfium-render` 0.9.4에 AES-256(revision 5·6) 권한 처리를 추가한 로컬 패치를 `vendor/pdfium-render`에 두고 `[patch.crates-io]`로 사용한다. `engine.rs`의 raw 바인딩 이중 보관(`RAW_BINDINGS`)과 `Permissions::load` 문서 2회 열기를 제거하고 `doc.permissions()`로 통합했다.
- Windows UI E2E: 테스트 전용 `ui-smoke` Cargo feature 빌드에서만 `DALPDF_UI_DEBUG_PORT` WebView2 DevTools 포트와 `window.__dalpdfTest`(`mergePDFs`/`compareWith`)를 노출한다. `npm run test:ui`가 `--features ui-smoke`로 앱을 빌드한 뒤 암호 대화상자·오답 안내·문서 열림, 페이지 회전·빈 페이지 추가·삭제, 암호 PDF 병합(24페이지)·문서 비교, axe-core WCAG 2 A/AA 접근성 검사(초기 대화상자·오답 안내·문서 화면 모두 위반 0건)를 확인했다. `encrypted-restricted.pdf`는 페이지 추출 권한이 없어 병합이 거부되므로 전체 권한이 있는 `tests/encrypted.pdf`를 병합·비교 대상으로 사용한다.
- CI Windows job에 `npm run test:ui`와 `scripts/check-windows-installers.ps1`을 추가했다. 7-Zip으로 전체·경량 NSIS 설치 파일 내용을 검증한다: 전체의 모델 GGUF SHA256 `0ce20058cc0ed6b6c9213bb383589327e458c12ffce0842fc96867042d669c75`, 전체·경량의 Vulkan 엔진 `ggml-vulkan.dll` SHA256 `c4cca976a0170ade019d8b14e7247ea31b2052890b46d1f47a56787a53300a14`, 엔진 LICENSE SHA256 `94f29bbed6a22c35b992c5c6ebf0e7c92f13b836b90f36f461c9cf2f0f1d010d`, 경량 파일의 모델 GGUF 제외. Tauri CLI 2.13.1이 NSIS 3.13을 `NSIS-3.13` 폴더에 내려받아 기존 `tests/windows-installer.ps1` 호출 경로가 실패하던 문제를 `NSIS-*`/`NSIS`에서 `makensis.exe`를 찾도록 수정했다.
- 로컬 검증: `npm run check`, `npm run version:check`, `npm test`(Node 29개, Rust 25개 통과·8개 ignored, Vitest 33개), `npm run test:updater`(16개), `npm run test:ui` 통과. 로컬 NSIS 전체 `DalPDF-0.1.6-x64-setup.exe`(1,935,281,256바이트)·경량 `DalPDF-0.1.6-x64-light-setup.exe`(60,863,626바이트) 빌드 후 `scripts/check-windows-installers.ps1` 통과(약 14초).
- CI `50586819182`(workflow_dispatch, `6811f0f`): macOS 검증·패키징 성공, Windows 검증·패키징과 WebView2 UI smoke 통과 후 기존 NSIS 경로 문제로 설치기 테스트 단계 실패.
- CI `50588262617`(workflow_dispatch, `f804aad`): macOS/Windows 검증·테스트, 전체/경량 NSIS 패키징, Windows WebView2 UI smoke, Windows 설치기 테스트, `Verify Windows installer contents` 모두 성공.
- 최종 태그 CI `50590253618`: macOS/Windows 검증·테스트·전체/경량 패키징, Windows WebView2 UI smoke, Windows 설치기 테스트, `Verify Windows installer contents`, release job 모두 성공. 일반 테스트는 macOS(Node 29, Rust 26 통과·8 ignored, Vitest 33)와 Windows(Node 29, Rust 25 통과·8 ignored, Vitest 33), 업데이트/기본 앱 16개씩 통과했다. 설치기 테스트는 신규 설치·실행 중 잠금 해제·잠금 시간 초과·읽기 전용 오류·기본 앱 후보 등록/해제·경량 설치기 모델 없는 신규 설치 차단을 확인했다. 공개 릴리즈 https://github.com/murse2000/DalPDF/releases/tag/v0.1.6 (2026-12-20T06:41:20Z, draft·prerelease 아님, 자산 11개) 및 원격 태그 `f804aadb2f6d337adf52420197a1d51df3569777` 확인. `releases/latest`도 v0.1.6을 반환했고 미러 `engine-b13526`은 Pre-release를 유지한다.
- 비인증 `latest/download/latest.json`(200, 4,023바이트)은 버전 0.1.6, `releases/v0.1.6.md`와 같은 노트, 모델 SHA256 `0ce20058cc0ed6b6c9213bb383589327e458c12ffce0842fc96867042d669c75`, 전체·경량 4개 플랫폼 URL과 서명이 자산 `.sig` 파일과 일치했다. 비인증 `SHA256SUMS.txt`(200, 963바이트) 10개 항목은 GitHub 자산 SHA256 digest와 모두 일치했다.
- 직접 내려받은 `.sig` 4개, Windows 경량 설치 파일(60,863,861바이트), macOS 경량 앱 tar.gz(64,646,666바이트)의 SHA256이 `SHA256SUMS.txt`와 GitHub 자산 digest에 일치했다. `signed_release_accepts_original_and_rejects_tampering` 테스트를 두 경량 패키지에 대해 실행해 기존 공개키로 원본 서명 검증과 변조 거부(1 passed)를 확인했다. macOS 경량 앱 tar.gz 목록에서 `translation/mac/llama-b13526` 경로를 확인했고 `model.gguf`는 0개였다. 전체 자산(`DalPDF-0.1.6-arm64.dmg` 1,944,245,726바이트, `DalPDF-0.1.6-arm64.app.tar.gz` 1,941,089,443바이트, `DalPDF-0.1.6-x64-setup.exe` 1,936,603,387바이트)은 대용량이라 체크섬·GitHub digest 일치로 검증했다.
- 미검증: Apple 공증·Windows Authenticode는 인증서·관리자 권한이 없어 미적용. Windows 실기기 설치·전체 편집·인쇄와 Vulkan GPU 실행은 미검증.

## 2026-12-20 v0.1.6 이후 후속 개선 검증 (릴리스 검증 자동화·문서 보호·복구·Windows QA)

- 릴리스 검증 자동화: `scripts/verify-release.mjs` 추가. GitHub API 릴리즈(태그·초안/사전 공개 여부·노트·예상 자산 11개·자산 SHA256 digest), 비인증 `latest/download/latest.json`과 `SHA256SUMS.txt`, 모델 SHA256, 전체·경량 플랫폼 URL·서명과 `.sig` 자산 일치, minisign(Ed25519+Blake2b-512, 전역 서명 포함)을 Node 내장 crypto로 검증한다. `--artifacts`로 릴리즈 작업의 로컬 산출물 본문을, `--download-light`로 경량 패키지 본문 서명을 검증한다. `npm run verify:release` 스크립트 추가.
- 테스트: `tests/verify-release.test.mjs` 6개 추가(임시 Ed25519 키로 minisign 서명 생성·본문/변조 검증, 릴리즈 메타데이터·`latest.json`·`SHA256SUMS.txt` 오류 검출). 실제 v0.1.6 공개 릴리즈에 `node scripts/verify-release.mjs --download-light`를 실행해 경량 패키지 2개 본문 서명 일치를 포함한 전체 검증 통과.
- CI: `.github/workflows/build.yml` release job에 공개 릴리즈 검증 단계 추가(`--version <태그>`와 `--artifacts artifacts`로 전체·경량 자산 본문 서명 포함). `.github/workflows/ci.yml` 추가: `main` push·pull request·수동 실행에서 Windows/macOS 경량 CI(`version:check`, `check`, `test`, `test:updater`)를 실행한다. 번역 엔진·모델 2GB 자원은 내려받지 않고 빌드 리소스 경로만 생성한다.
- 문서 구조 보호: 엔진 `info()`에 `structure {bookmarks, forms, signatures}`를 추가(PDFium 북마크·양식·서명 API). Rust `info_reports_document_structure_for_page_rebuild_warning` 테스트로 구조가 있는 fixture에서 책갈피 1·양식·서명 1을 감지하고, 빈 페이지 추가 재구성 후 모두 0이 되는 유실을 확인했다. 프론트는 파일 정보에 구조 요소를 표시하고 페이지 이동·삭제·빈 페이지 추가 전 경고하며, 취소 시 요청을 보내지 않는다(회전은 재구성 없음). jsdom 테스트 `tests/document-protection.test.ts`로 표시·경고·차단·회전 무경고를 확인했다. PDFium에 책갈피·서명 쓰기 API가 없어 재구성 후 구조 보존 자체는 구현하지 않고 유실 경고로 보호한다.
- 비정상 종료 복구: 엔진 `Request::{RecoveryStatus,OpenRecovery,WriteRecovery,ClearRecovery}`와 앱 로컬 데이터 `recovery/document.pdf`·`meta.json` 원자 저장을 추가했다. 메타데이터에는 원본 경로·페이지 수·암호화 여부만 저장하고 암호는 저장하지 않는다. 복구 PDF는 원래 암호화를 유지하고 복구 열기 시 원본 경로 기준으로 `PasswordRequired/PasswordIncorrect`를 반환한다. Rust 테스트 3개(`recovery_snapshot_restores_unsaved_edits_and_clears`, `recovery_preserves_encryption_and_original_password_errors`, `recovery_status_ignores_missing_or_corrupt_files`) 통과. 프론트 `src/recovery.ts`(1.2초 디바운스 자동 스냅샷·에포크 취소·저장/폐기 정리)와 `src/main.ts` 시작 복구 대화상자·암호 재입력·복구 후 dirty 표시·저장/폐기/종료 시 정리, `tests/recovery.test.ts` 3개와 `tests/document-protection.test.ts`의 복구 시작·저장 정리 테스트 통과. 테스트 전용 `ui-smoke` 빌드는 실제 사용자 데이터 폴더에 복구본을 남기지 않도록 비활성화한다.
- Windows 실기기 QA: `scripts/windows-device-qa.ps1`(UTF-8 BOM, PowerShell 5.1/7 호환)과 `tests/WINDOWS_QA.md` 체크리스트를 추가했다. 스크립트는 환경(OS·WebView2·VC++·GPU·Vulkan·디스크), 산출물 SHA256, 선택 시 격리 설치 주기(이전 버전 설치 → 현재 전체 업그레이드 → 모델 포함 → 파일 연결 등록 → 실행 중 설치 차단·원본 해시 유지 → 경량 설치 모델 없음 차단 → 제거)를 검증하고 JSON 보고서를 기록한다.
- 로컬 Windows 11(NVIDIA GeForce RTX 4090, Vulkan0 22608MiB)에서 `windows-device-qa.ps1 -RunInstallCycle` 실행: 자동 점검 16개 모두 통과(0.1.5 전체 설치 → 0.1.6 전체 업그레이드, `LOCK-RUNNING` 종료 코드 32·실행 파일 해시 유지, `LIGHT-NOMODEL` 종료 코드 2, 제거 후 실행 파일·연결 후보 레지스트리 정리). 이어서 Vulkan 엔진 감지 항목을 추가해 `ENV-VULKAN-DEVICE`에서 `Vulkan0: NVIDIA GeForce RTX 4090 (22608 MiB, 21840 MiB free)` 감지를 확인했다. 실제 설치본의 수동 편집·인쇄·앱 내 업데이트·Vulkan 번역 속도는 `tests/WINDOWS_QA.md`에 따라 별도 확인이 필요하다.
- 로컬 최종 검증: `npm run check`, `npm run version:check`, `npm run test:updater`(16개) 통과. `npm test`: Node 35개, Rust 29개 통과·8개 ignored, Vitest 38개(11개 파일) 통과. `npm run test:ui` 통과(접근성 위반 0, 실제 사용자 복구 디렉터리 생성 없음).
- 경량 CI `50595395062`(main push `99ae46f`): Windows·macOS 모두 성공(각 16단계; `version:check`, `check`, `test`, `test:updater`). 릴리즈 공개 직후 `latest.json` 리다이렉트 지연에 대비해 `verify-release.mjs`가 새 버전이 나올 때까지 재시도하도록 보강하고 단위·CLI 검증을 통과했다.

## 2026-12-20 v0.1.7 공개 릴리즈 검증

- 릴리즈 준비: `releases/v0.1.7.md` 작성, `node scripts/bump-version.mjs 0.1.7`로 package·lock·Cargo·Tauri·`src/main.ts`·README 버전 갱신, `npm run version:check` 통과. 로컬 `npm test`(Node 35, Rust 29 통과·8 ignored, Vitest 38), `npm run check`, `npm run test:updater`(16) 통과 후 릴리즈 커밋 `f6695e0f7e4a3151bf4560cce341131ff4550b6b`에 태그 `v0.1.7`을 푸시했다.
- 최종 태그 CI `50596428779`: macOS job 20단계, Windows job 25단계, release job 10단계 모두 성공. 일반 테스트는 macOS Node 35·Rust 30 통과·8 ignored·Vitest 38(11개 파일), Windows Node 35·Rust 29 통과·8 ignored·Vitest 38(11개 파일), 업데이트/기본 앱 16개씩 통과했다. Windows WebView2 UI smoke와 Windows 설치기·설치 파일 내용 검증도 통과했다.
- 새 `공개 릴리즈 검증` 단계가 `node scripts/verify-release.mjs --version 0.1.7 --artifacts artifacts`로 release job에서 실행되어 통과했다: `SHA256SUMS.txt: 10개 항목 확인`, `본문 서명 통과: DalPDF-0.1.7-arm64.app.tar.gz, DalPDF-0.1.7-x64-setup.exe, DalPDF-0.1.7-arm64-light.app.tar.gz, DalPDF-0.1.7-x64-light-setup.exe`, `v0.1.7 릴리스 검증 통과`.
- 공개 릴리즈 https://github.com/murse2000/DalPDF/releases/tag/v0.1.7 (2026-12-20T07:46:49Z, draft·prerelease 아님, 자산 11개) 및 원격 태그 `f6695e0f7e4a3151bf4560cce341131ff4550b6b` 확인. `releases/latest`가 v0.1.7을 반환한다. 자산 크기는 `DalPDF-0.1.7-arm64.dmg` 1,944,254,890바이트, `DalPDF-0.1.7-arm64.app.tar.gz` 1,941,106,086바이트, `DalPDF-0.1.7-x64-setup.exe` 1,936,635,572바이트, `DalPDF-0.1.7-arm64-light.app.tar.gz` 64,662,115바이트, `DalPDF-0.1.7-x64-light-setup.exe` 60,889,660바이트다.
- 로컬에서 `node scripts/verify-release.mjs --download-light`(비인증 `latest/download/latest.json`·`SHA256SUMS.txt` 확인 및 경량 패키지 2개 본문 서명 검증)도 통과했다. main push 경량 CI `50596426981`도 Windows·macOS 모두 16단계 성공했다.
- 후속 수동 확인: 이전 버전과 마찬가지로 Apple 공증·Windows Authenticode는 인증서가 없어 미적용이며, 실제 설치본의 수동 편집·인쇄·앱 내 자동 업데이트·Vulkan GPU 번역 속도는 `tests/WINDOWS_QA.md` 체크리스트에 따른다.

## 2026-12-26 문서 도구 확장 검증 (로컬 Windows 개발 빌드)

- `npm test`에서 Node 35개, Rust 30개, Vitest 45개를 검증했다. Rust에서 기본 제외되는 8개 중 실제 모델 용어집과 문서 질문 테스트는 별도로 실행했다. 업데이터 테스트 16개도 통과했다.
- `npm run check`로 TypeScript, Vite, Clippy를 검사했다. Vite의 큰 청크 안내와 기존 PDFium 라이브러리의 미사용 코드 경고가 남아 있다.
- Windows에서 암호 PDF의 빈 쪽 삽입, 쪽 이동 및 삭제 후 같은 경로에 저장하고 원래 암호로 다시 열었다. 백업과 편집 전 파일의 바이트가 같고 암호 없이 열리지 않음을 확인했다. 보호 사본용 추출은 지정한 파일을 생성하지 않고 메모리로 두 쪽을 반환했다.
- 구조 예제에서 빈 쪽을 추가한 뒤 원본 저장 차단을 확인했다. 사본을 다시 열어 양식 존재 여부와 서명 및 책갈피 개수가 같음을 확인했다. 서명의 유효성이나 모든 양식 동작을 검증한 것은 아니다.
- `cargo build --manifest-path src-tauri/Cargo.toml --features ui-smoke` 후 `node scripts/windows-ui-smoke.mjs src-tauri/target/debug/dalpdf.exe`로 WebView2를 실행했다. 암호 오류 후 재입력, 문서 도구 열기와 닫기, 한국어와 영어 이미지 인식, 영문 인식 결과의 암호 PDF 재열기 및 텍스트 추출, 삭제용 캔버스 픽셀, PNG 및 워터마크 출력 생성, 페이지 편집, 병합과 비교를 확인했다.
- 실제 로컬 모델로 용어집을 반영한 번역과 최대 전압 질문에 대한 5 V 응답 및 근거 인용을 확인했다.
- 별도 확인 대상은 macOS, 중국어와 일본어 OCR 정확도, Excel 프로그램에서의 표 표시, 대량 파일 일괄 처리, 손글씨 입력 및 출력 위치의 육안 검토다. 테스트용 실행 파일은 배포용 설치 파일과 다르다.

## 2026-12-30 v0.3.1 개선을 포함한 v0.4.0 Windows 로컬 검증

- `npm test`에서 Node 35개, Rust 31개, Vitest 54개가 통과했다. Rust의 별도 실행 대상 8개는 제외했다. `npm run test:updater` 16개, `npm run check`, `npm run build`, `npm run version:check`도 통과했다.
- 문서별 백업 보관 개수, 독립 편집 세션, 편집·이동·삭제·병합과 실행 취소에 따른 페이지별 결과 유지, 텍스트가 드문 페이지 판정, 네 가지 읽기 레이아웃을 검사했다. 0·90·180·270도 좌표 변환을 검사하고 도장과 머리말, 쪽 번호를 넣은 PDF를 다시 열어 회전값을 확인했다.
- Windows에서 `npm run build`와 `cargo build --offline --manifest-path src-tauri/Cargo.toml --features ui-smoke` 실행 후 PowerShell에서 `$env:DALPDF_READER_QA='1'; node scripts/windows-ui-smoke.mjs src-tauri/target/debug/dalpdf.exe`로 추가 검사를 실행했다.
- WebView2에서 암호 오류와 재입력, OCR과 암호 저장, 페이지 편집, 병합 및 비교, 명령 검색, 환경 설정, 집중 모드, 라이트 테마, 네 가지 보기 방식과 선택 메뉴 표시를 확인했다. 마우스로 탭 순서 변경 및 가운데 클릭 닫기, 단축키 전환·닫기·복원, 열린 암호 문서의 인증과 편집 이력 유지를 확인했다. 암호 입력, 오류 안내, 문서 화면, 라이트 두 쪽 보기에서 자동 접근성 검사 위반은 없었다.
- macOS, 실제 설치 패키지, 물리 프린터 출력, 회전별 도장 위치의 육안 대조는 이번 검증에 포함하지 않았다.

## 2026-12-31 v0.7.0 로컬 통합 검사

- Windows에서 `npm test`의 Node 37개, Rust 32개, Vitest 62개 및 `npm run test:updater` 16개가 통과했다. `npm run check`, `npm run version:check`, UI 테스트용 빌드도 성공했다. Rust 기본 제외 8개 가운데 두 개는 아래에서 별도 실행했다.
- v0.4.1에서 원본 지문 불일치 시 저장 거부와 기존 파일 유지, 배포 누락 파일 재시도 및 잘못된 체크섬 차단을 검사했다. `large_document_measurement`를 디버그 환경에서 실행해 120쪽 이미지 PDF를 열고 첫 쪽부터 120쪽까지 표본 페이지 8개를 렌더링했다. 릴리즈 성능 수치와 직접 비교하지 않았다.
- v0.5.0에서 여러 검색 일치 위치, OCR 문자 인덱스, 이전 결과 이동, 목차 창, 독립 분할 보기 및 저장 취소를 검사했다. 첫 쪽 렌더링 완료를 기다리도록 WebView2 검사를 보강했다.
- v0.6.0에서 같은 쪽 번호의 서로 다른 문서 인용, 현재 쪽 요약 내보내기, Excel 빈 열 및 선택 병합을 검사했다. 별도 Rust 테스트 `actual_model_assistant_tasks`로 두 출처의 3 V와 5 V를 구별하는 질문 및 핵심 안내 생성을 실행했다. 내장 모델은 Device B의 5 V 문장을 인용했다.
- v0.7.0에서 이동 후 목차와 내부 링크의 페이지 참조, 범위 복제와 회전, 한글 및 체크박스 값 재열기를 검사했다. Windows 앱이 양식 사본을 렌더링한 이미지에서도 한글과 체크 표시를 확인했다. 가려진 영역의 암호화 사본은 저장되고 잘못된 영역의 저장은 거부됐다.
- 확장 UI 재현 시 `$env:DALPDF_FORM_QA='1'`을 지정해 `npx vitest run tests/reader-upgrades.test.ts`로 양식 예시를 만든다. `npm run build`, `cargo build --offline --manifest-path src-tauri/Cargo.toml --features ui-smoke` 후 `$env:DALPDF_READER_QA='1'`을 추가로 설정하고 `node scripts/windows-ui-smoke.mjs src-tauri/target/debug/dalpdf.exe`를 실행한다. 암호 대화상자, 오류 안내, 문서 화면, 라이트 두 쪽 보기에서 자동 접근성 위반이 없었다.
- macOS DMG와 GitHub 실제 업로드 재시도, 설치본의 정상 종료 후 세션 복원, 실제 Excel 표시, 임의의 다단 표 정확도, GPU별 메모리·속도, 모든 OCR 언어의 영역 번역 품질은 별도 확인 대상이다. 구조 보존 테스트는 참조 기반 목차와 내부 링크 예시이며 서명의 유효성을 보장하지 않는다.

## 2026-12-31 여러 PDF 열기와 최근 문서 개선

- v0.7.1에서 이어 작업한 Windows 로컬 개발 빌드다. `npm test`에서 Node 37개, Rust 37개, Vitest 71개가 통과했다. 기본 실행에서 제외하는 Rust 테스트는 8개다. `npm run test:updater` 17개와 `npm run check`, `npm run version:check`도 통과했다.
- Windows WebView2에서 암호 PDF 두 개, 없는 파일, 같은 PDF의 경로 두 개를 실행 인수로 넘겼다. 첫 문서의 암호를 다시 입력한 뒤 두 번째 암호 입력을 취소했다. 탭 두 개가 열렸고 취소 한 건과 실패 한 건이 표시됐다. 편집한 암호 문서의 실행 취소 기록도 유지됐다.
- 최근 문서에서 고정, 검색, Enter로 다시 열기를 확인했다. 임시 PDF를 닫은 뒤 실제로 파일 이름을 바꿨다. 예전 경로로 열면 새 위치를 선택하거나 항목을 제거할 수 있었고, 제거한 뒤에도 다른 문서는 열린 상태였다. 시작 화면과 최근 문서, 파일 위치 변경 안내를 포함해 검사한 7개 화면에서 axe의 WCAG 2 A·AA 자동 검사 위반이 없었다.
- `npm run build` 후 `cargo build --offline --manifest-path src-tauri/Cargo.toml --features ui-smoke`로 빌드했다. PowerShell에서 `$env:DALPDF_READER_QA='1'`과 `$env:DALPDF_PREVIEW='1'`을 지정하고 `node scripts/windows-ui-smoke.mjs src-tauri/target/debug/dalpdf.exe`로 재현한다.
- 파일 선택 창, 드롭 이벤트, 새 위치 연결의 성공·취소·오류 및 페이지·고정 상태 복원은 Vitest에서 모의 입력으로 검사했다. 설치본에서 실제 파일 선택 창과 드래그 앤 드롭 조작, macOS 실행은 별도 확인 대상이다.
