# Changelog

SourceTleem (소스틀림)의 버전별 변경 내역을 기록합니다.

## [0.1.8] - 2026-12-04
### Added
- **마지막 커밋 취소 (Undo Last Commit)**: 가장 최근 커밋을 안전하게 취소(`git reset --soft HEAD~1`, 최초 커밋은 `git update-ref -d HEAD`)하여 변경 파일을 스테이지에 유지하고 커밋 메시지를 입력창에 복원 (커밋 패널 버튼 + `액션` 메뉴 지원)
- **`Ctrl+Enter` / `Cmd+Enter` 즉시 커밋**: 커밋 메시지 입력창에서 단축키로 즉시 커밋 실행
- **동기화 (Sync) 버튼**: 상단 툴바에서 `Pull → Push` 원클릭 동기화 실행 및 `↓N ↑M` 배지 표시
- **브랜치 발행 (Publish Branch)**: 업스트림이 없는 로컬 브랜치에서 `↑ <브랜치> 발행` 버튼으로 원클릭 `git push -u` 실행
- **스태시 미리보기 & 부분 스태시**: 사이드바 스태시 클릭 시 변경 파일 목록과 Diff 미리보기 표시, 스태시 저장 시 스테이지된 파일만(`--staged`) 또는 선택한 파일만 보관 지원
- **우클릭 빠른 복사**: 기록 커밋 우클릭(짧은 SHA / 전체 SHA / 커밋 메시지 복사) 및 파일 우클릭(상대 경로 복사, 이 파일만 스태시) 추가
- **모두 폐기 (Discard All)**: 스테이지되지 않은 추적 파일 변경을 확인 후 일괄 폐기 (미추적 파일 유지)
- **충돌 블록별 인라인 해결**: 충돌 파일 선택 시 `<<<<<<< / ======= / >>>>>>>` 블록별로 현재 변경 수락 / 수신 변경 수락 / 둘 다 수락 및 일괄 수락 제공 (모든 블록 해결 시 자동 스테이지)
- **단어/문자 단위 인라인 Diff 하이라이트 & 변경 블록 이동(`↑`/`↓`)**: 통합 Diff·좌우 Split Diff에서 수정된 정확한 구간 하이라이트 및 이전/다음 변경 블록 점프 버튼 추가
- **파일 리스트 행 클릭 체크박스 토글**: 스테이지/미스테이지 파일 목록에서 체크박스 외의 행 영역 클릭 시에도 체크 토글 (`Shift+클릭` 범위 선택 지원)

## [0.1.7] - 2026-12-04
### Improved
- **탭·메뉴 전환 속도 및 반응성 대폭 개선**:
  - 읽기/화면 전환 전용 경로(`runSoft`)를 분리해 탭 이동·`파일 상태 ↔ History ↔ Search` 전환·창 포커스 복귀 시 상단 툴바 버튼이 비활성화되거나 깜빡이지 않도록 개선
  - 탭별 상태·기록 메모리 캐시(`repoCache`)를 추가해 이미 열었던 탭/History로 전환 시 즉시 표시 후 백그라운드 최신화
  - `src/gitService.js`의 중복 `git.exe` 프로세스 호출을 약 70% 절감 (`repoInfo` 통합 캐시, `.git` 마커 직접 파일 조회, `git remote -v` / `git config --get-regexp` 단일 호출)
- **로컬 저장소 북마크 폴더 관리 UI**: `New Tab > 로컬 저장소`에서 생성한 폴더가 접기/펼치기 섹션으로 표시되며 폴더 이름 변경·삭제 및 저장소 폴더 이동을 지원
- **다운로드 랜딩 페이지 안내 보강**: macOS Gatekeeper 공증 미적용 차단 해제(`xattr -dr com.apple.quarantine` 명령 + 복사 버튼) 및 Windows SmartScreen 실행 방법 추가

### Fixed
- 여러 저장소 탭이 열려 있을 때 다른 탭을 클릭하면 탭 순서가 서로 뒤바뀌던 버그 수정

## [0.1.6] - 2026-12-04
### Fixed
- 왼쪽 사이드바의 **Search**(`Ctrl+3`) 메뉴 클릭 시 History 화면으로 이동해 포커스가 넘어가던 기능 오류 수정: 원본 SourceTree(`SearchViewPanel`)와 동일하게 독립된 전용 **Search** 뷰로 분리
  - 커밋 메시지·작성자·변경 내용(`-S`)·커밋 SHA·파일 경로·브랜치 범위·날짜 범위 검색과 전용 결과 목록/파일/Diff(이미지 포함)/History 이동 지원
  - 사이드바 검색창(`branchesSearchBox`)의 플레이스홀더를 `브랜치·태그 필터`로 명확히 구분

## [0.1.5] - 2026-12-04
### Added
- macOS Apple Silicon(arm64)·Intel(x64)용 DMG/ZIP 빌드 및 `dist:mac`, `release:mac` 명령 추가
- 공통 `v*` 태그로 Windows와 macOS를 빌드하여 하나의 GitHub Release에 게시
- 다운로드 페이지의 운영체제 자동 선택과 수동 전환, macOS 설치 안내 추가

### Changed
- 모든 플랫폼 빌드가 성공한 뒤 릴리즈 파일을 게시하며 기존 릴리즈를 삭제하지 않도록 개선
- README의 다운로드 안내를 다운로드 페이지 링크로 통일

- macOS 아이콘을 SVG 원본에서 1024px로 렌더링하여 최소 크기 검증 오류 수정

### Notes
- macOS는 ad-hoc 서명 빌드이며 Apple Developer ID 서명·공증 및 자동 업데이트는 아직 지원하지 않습니다.

## [0.1.3] - 2026-12-03
### Fixed
- Pull, Push, Fetch, 커밋 옵션, 브랜치, 스태시, Git Flow 등 앱 내 모든 대화상자에서 체크박스가 라벨 아래로 내려가 정렬이 어긋나던 레이아웃 오류를 `[체크박스] [라벨]` 가로 한 줄 정렬로 일괄 수정
- 하단 커밋 패널, 파일 상태 헤더, Diff 공백 무시, Push 테이블 등 주요 패널의 체크박스와 텍스트 수직 정렬 통일

## [0.1.2] - 2026-12-03
### Added
- **오픈소스 명시 (MIT License)**: 루트 `LICENSE` 파일 추가 및 `package.json`, `README.md`, GitHub Pages 랜딩 페이지(`docs/index.html`)에 MIT 오픈소스 라이선스 명시

### Changed
- 앱 최초 실행 시 기본 창 크기를 더 컴팩트하게 조정 (`1380×900` → `1080×700`, 최소 `840×540`)

### Fixed
- **포터블(`SourceTleem-Portable.exe`) 자동 업데이트 시 설치 버전으로 전환되던 문제 수정**: `PORTABLE_EXECUTABLE_FILE` 환경을 감지해 포터블 실행 시에는 `SourceTleem-Portable.exe`를 직접 다운로드해 기존 포터블 실행 파일을 제자리 교체·재실행하도록 구현 (설치 버전은 기존 NSIS 자동 업데이트 유지)

## [0.1.1] - 2026-12-03
### Fixed
- 상단 탭 바의 `+` 버튼 클릭 시 SourceTree와 동일하게 **`New Tab`** 탭이 실제로 추가·활성화되도록 수정 (여러 번 클릭 시 여러 개의 독립적인 `New Tab` 생성·전환·닫기 지원, 저장소 열기/복제/생성/추가 시 해당 `New Tab` 자동 치환)
- GitHub Actions 릴리즈 워크플로우에서 `electron-builder` 동시 업로드로 릴리즈가 중복 생성되던 문제를 수정하여 단일 릴리즈에 모든 빌드 산출물(`SourceTleem-Setup.exe`, `SourceTleem-Portable.exe`, `latest.yml`, `.blockmap`)을 한 번에 게시하도록 개선

## [0.1.0] - 2026-12-03 (Initial Release)
### Added
- **SourceTree 스타일 5탭 시작/새 탭 화면**: `로컬 저장소 | 원격 저장소 | 복제 (Clone) | 생성 (Create) | 추가 (Add)` 구성. 등록된 저장소가 없을 때 기본 화면으로 즉시 표시되며, 저장소 탭이 있으면 마지막 활성 탭 자동 열기
- **분리형 스테이징 & 부분 커밋**: 파일·Hunk·줄(Line) 단위 스테이지/언스테이지/폐기, 드래그 앤 드롭 스테이징, 최근 커밋 메시지 드롭다운, `commit.template` 불러오기, 커밋 후 즉시 푸시, `amend`/signoff/GPG 서명/훅 건너뛰기/사용자 지정 작성자, 병합 시 `MERGE_MSG` 자동 로드
- **Diff & 이미지 비교**: Unified ↔ Split(좌우) Diff, 공백 무시(`-w`), 컨텍스트 줄 수(`-U`), 작업 디렉터리 및 커밋 상세 **이미지 Diff 뷰어**(나란히/슬라이더/오버레이), 외부 diff/merge 도구 연동
- **브랜치 그래프 & 기록 탐색**: 8색 브랜치 레인 그래프, 대용량 기록 윈도우 가상화, 두 커밋 비교(`Ctrl+클릭`), 고급 검색 필터(메시지/작성자/변경 내용 `-S`/커밋 SHA), 파일별 기록 및 Blame(주석) 뷰어
- **원격 전송 & 실시간 진행 창**: Fetch(`--all`/`--prune`/`--tags`/`--force`), Pull(원격 브랜치 선택·라이브 새로고침/`--rebase`/`--ff-only`/`--no-commit`/`--no-ff`/`--log`), Push 브랜치 매핑 테이블(`local:remote`/`-u`/`--force-with-lease`/`--force`) + Push 전 서브모듈 사전 확인, 실시간 로그/취소 진행 창
- **고급 Git 워크플로우**: 인터랙티브 리베이스 편집기(`pick`/`reword`/`edit`/`squash`/`fixup`/`drop` + 순서 변경), Git Flow(feature/release/hotfix 시작·완료 정책), 서브모듈 추가/업데이트, Git LFS 추적/잠금/풀/푸시, Worktree 관리, 패치(`.patch`) 생성·적용, SSH 키 관리
- **워크스페이스 & 호스팅 연동**: 상단 툴바 실시간 숫자 배지(Push/Pull/Commit), 터미널 열기(Git Bash/PowerShell), 탐색기 열기, 드래그 스플리터, 우클릭 컨텍스트 메뉴, Flat ↔ Tree 전환, 사용자 지정 액션, GitHub/GitLab/Bitbucket 계정(Windows DPAPI 암호화) & Pull Request 바로 만들기, 다크/라이트 테마 및 전역 앱 옵션
- **배포 및 자동 업데이트**: 커스텀 SourceTleem 아이콘(PE 리소스 임베딩), GitHub Releases + `electron-updater` 자동 업데이트, GitHub Actions Windows 릴리즈 워크플로우, GitHub Pages 다운로드 랜딩 페이지(`docs/index.html`)
