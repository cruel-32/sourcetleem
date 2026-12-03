# SourceTleem

SourceTree 3.4.33의 Git DLL과 분리형 스테이징 UI를 REA로 분석해 만든 독립 Node.js/Electron Git 클라이언트입니다. Atlassian 공식 앱이 아니며 전체 기능 또는 화면의 1:1 복제가 완료된 제품은 아닙니다.

## 실행

Git for Windows가 설치되어 PATH에서 실행 가능해야 합니다. Git Credential Manager/SSH 설정은 설치된 Git 설정을 사용합니다.

- 개발 환경: Node.js 22 이상에서 `npm ci`, `npm run electron`.
- 기존 의존성이 있는 Windows 환경: `run.cmd` 더블클릭.
- 웹 모드: `npm start` 후 http://127.0.0.1:4178.
- 포터블 패키지: `npm run build:portable` 후 `dist/SourceTleem/SourceTleem.exe`. Node.js 설치는 불필요하지만 Git은 필요합니다.
- 테스트: `npm test`.

Electron은 127.0.0.1:4179를 사용하며 중복 앱 실행을 방지합니다. 고정 origin으로 저장소 탭과 커밋 초안을 재실행 후에도 유지합니다. 포트가 점유된 경우 시작 오류를 표시합니다.

## 구현된 작업

- 저장소 열기·생성·복제, 저장소 탭과 커밋 초안 저장
- 스테이지/작업 디렉터리 분리, 한글·공백 파일명, 이름 변경 및 충돌 상태
- 파일 단위 stage/unstage, 변경 블록 단위 stage/unstage, 텍스트 diff
- 스테이지의 변경만 커밋, amend, 실제 Git 사용자·attributes·훅 적용
- 전체/브랜치/파일별 기록, 부모 관계 그래프, 200건 단위 추가 로드, 커밋별 파일과 diff
- 브랜치 생성·전환·이름 변경·삭제, 태그, stash
- 원격 추가·URL 수정·제거, fetch/pull 및 여러 로컬 브랜치와 태그를 한 번에 push
- Git Flow 기준 브랜치/prefix 설정, feature/release/hotfix 시작·완료
- merge/rebase/cherry-pick/revert 및 진행 작업 continue/abort
- 충돌 파일 ours/theirs 선택, reset soft/mixed/hard, 추적 파일 변경 폐기
- 저장소별 작성자 설정
- Git에 설정한 외부 diff/merge 도구 지정 및 변경·충돌 파일에서 실행
- 서브모듈 목록·재귀 초기화/업데이트, Git LFS 상태·추적 규칙 관리
- fetch prune/tags, pull rebase/fast-forward-only, push force-with-lease
- 커밋 signoff·서명·명시적 훅 건너뛰기·사용자 지정 작성자 옵션

0.4.0에서는 원본의 실제 저장소 화면을 비교해 파란 메뉴/탭 영역, 도구 모음, 210px 사이드바, 분리형 스테이징 및 기록 상세 배치를 조정했습니다. 메뉴 단축키, 검색과 접기/펼치기, 탐색기 열기도 연결했습니다. 화면별 근거와 남은 차이는 [GUI-PARITY.md](GUI-PARITY.md)에 기록합니다.

부분 스테이징은 일반 텍스트 파일의 hunk 단위입니다. 바이너리/추가/삭제/이름 변경/충돌 파일은 파일 단위로 처리합니다. 미추적 파일의 폐기는 제공하지 않습니다. 그래프는 조회 범위 내 부모 관계를 표시합니다.

## 구현 원칙

원본 `CanUseLibGit`은 `DisableLibGit2` 설정을 확인하며, 원본 커밋·전송 경로에는 Git 프로세스 명령 구성이 존재합니다. 다른 언어에서 LibGit2Sharp와 isomorphic-git을 동등하다고 가정하지 않고 실제 Git CLI로 데이터·필터·훅·인증 의미를 유지했습니다. 내부 엔진 최적화까지 원본과 같은 구조라는 뜻은 아닙니다.

기존 `hybridEngine.js`와 엔진 모듈은 이전 데모 API의 호환 어댑터입니다. 더 이상 불완전한 isomorphic-git 쓰기 경로를 사용하지 않으며 반환 engine ID도 process입니다. GUI 커밋은 staged-only이고, 이전 라이브러리 `commitAll`만 명시적 전체 커밋 호환 동작을 유지합니다.

서버는 loopback 바인딩, 세션 토큰, Host/Origin 검증, 열린 저장소 allowlist를 적용합니다. UI는 저장소 데이터를 HTML로 삽입하지 않으며 Electron의 Node 통합을 끄고 sandbox/context isolation을 사용합니다. Git 자체의 dubious ownership 검사를 임의로 우회하지 않습니다.

## 0.6.0 이어서 구현한 동작

Git에 구성한 외부 diff/merge 도구 이름을 저장소별로 선택하고, 변경 파일 또는 충돌 파일에서 실행할 수 있습니다. 도구 자체는 사용자의 Git 설치/설정에 있어야 합니다.

## 0.7.0 이어서 구현한 동작

- Git Flow `release` 분기 기준 브랜치를 `develop`으로 수정 (`hotfix`만 `master` 기준)
- 파일 상태 및 커밋 파일 목록에서 **주석(Blame)** 조회
- 커밋 패널: 최근 커밋 메시지 선택, 커밋 후 즉시 푸시, 빈 스테이징 분기(일반/amend/merge), 병합 시 `MERGE_MSG` 자동 채우기
- Fetch: 모든 원격(`--all`), 로컬 태그 덮어쓰기(`--force`) 및 옵션 저장
- Pull: 원격 브랜치 선택 및 라이브 새로고침, `--no-commit`, `--no-ff`, `--log` 옵션 및 전략별 연동 비활성화

## 1.0.0 전체 기능 구현 (Mercurial/SVN 제외)

- **Push 테이블 편집기 & 서브모듈 사전 검사**: 로컬→원격 브랜치 매핑, Track(`-u`), 전체 선택, Force / Force-with-lease, Push 전 서브모듈 상태 확인
- **실시간 작업 진행/취소 창**: clone/fetch/pull/push/서브모듈 업데이트의 실시간 로그 출력 및 취소(Kill)
- **워크스페이스 UX**: 드래그 스플리터(사이드바·파일목록·기록), 파일/브랜치/커밋/태그/스태시 우클릭 컨텍스트 메뉴, 미추적 파일 삭제, `.gitignore` 추가, Flat ↔ Tree 파일 목록 전환
- **Diff 고도화**: 통합(Unified) ↔ 좌우 비교(Split), 줄(Line) 단위 부분 스테이징, 공백 무시(`-w`), 컨텍스트 줄 수(`-U`), **이미지 Diff 뷰어**(나란히/슬라이더/오버레이)
- **인터랙티브 리베이스 편집기**: 커밋 순서 변경 및 `pick`/`reword`/`edit`/`squash`/`fixup`/`drop` 편집 실행
- **기록 그래프 & 가상화**: 8색 브랜치 레인 그래프 및 대용량 기록 윈도우 가상 렌더링
- **Git Flow 완료 정책**: 분기 브랜치 유지/삭제, Feature 스쿼시, 커스텀 태그 메시지, 완료 후 원격 푸시
- **새 탭(`+`) 북마크/원격 허브**: 그룹별 로컬 북마크, 호스팅 계정(GitHub/GitLab/Bitbucket) 원격 저장소 탐색·복제, Create Pull Request 연동
- **사용자 지정 액션(Custom Actions)**: `$REPO`, `$FILE`, `$SHA`, `$BRANCH` 치환 외부 명령 등록·실행 및 출력 창
- **전역 앱 옵션 & 다크 모드**: 라이트/다크 테마, 글꼴 크기, Diff 탭 너비, 자동 새로고침 주기

## 1.1.0 편의성 및 잔여 기능 보강

- **툴바 숫자 배지**: Push(`ahead`), Pull(`behind`), 커밋(변경 파일 수) 버튼 상단에 실시간 숫자 배지 표시
- **터미널 열기**: 툴바 및 액션 메뉴에서 저장소 경로로 Git Bash / PowerShell 즉시 실행
- **드래그 앤 드롭**: 작업 디렉터리 ↔ 스테이지 영역 간 파일 드래그로 스테이징/언스테이징
- **Hunk / 줄 단위 변경 폐기**: 작업 디렉터리 Diff에서 블록 폐기 및 선택 줄 폐기
- **Fetch / Pull 실시간 진행 창**: Push·Clone과 동일하게 Fetch·Pull도 실시간 로그/취소 창으로 실행
- **커밋 상세 이미지 Diff & 두 커밋 비교**: History 커밋 파일의 이미지 Diff 뷰어, Ctrl+클릭/버튼으로 두 커밋 간 Diff 비교
- **고급 검색 필터**: 메시지·작성자·변경 내용(`-S`)·커밋 SHA 검색 지원
- **패치 / 서브모듈 추가 / LFS 고급 / Worktree / SSH 키 / 커밋 템플릿 / 토큰 DPAPI 암호화**

## 제외 및 제한 범위

- **Mercurial / SVN**: 의도적으로 제외했습니다(Git 전용).
- **설치/자동 업데이트**: Windows 포터블 빌드(`npm run build:portable`)를 제공하며 별도 자동 업데이터는 포함하지 않습니다.

세부 분석·검증·차이는 [RECONSTRUCTION.md](RECONSTRUCTION.md)에 기록합니다. 기존 [AUDIT-2026-12-02.md](AUDIT-2026-12-02.md)는 수정 전 검수 기록입니다.

