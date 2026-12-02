# SourceTree 3.4.33 재분석 및 구현 검증

검증일: 2026-12-02. 대상은 로컬 app-3.4.33 설치 파일이며, 구현은 독립 Node.js/Electron 앱이다. 전체 SourceTree와 동일하다는 판정은 하지 않는다. 제공된 Claude artifact 본문은 접근하지 못했으므로 그 문서 자체의 정확성을 검증했다고 주장하지 않는다.

## 원본 근거

REA managed metadata/CIL 분석을 사용했다. 원본 Git DLL은 .NET Framework 4.8, assembly 3.4.33.0이며 SHA256은 `c5066aea19850c61edf0fd0314b67f0af34ef1b8a58d475fc0511523f3684322`이다.

- `CanUseLibGit`은 `DisableLibGit2` 설정의 반대값을 반환한다. `ShouldUseLibGit`은 설정, GVFS 및 저장소 유효성을 검사한다. 단순히 모든 작업을 native 엔진에 보내는 구조가 아니다.
- 원본 checkout/push/commit/fetch의 CIL에 Git 명령 구성이 존재한다. commit에는 `--amend`, `--only`, `--no-verify`, `--signoff`, `--author`, `-F`, `-a` 옵션 경로가 있다. 모든 옵션을 이번 UI에 구현했다는 뜻은 아니다.
- `SourceTree.Ui.FileListContainer.Split.Wpf.dll`에 StageSelectedAsync, UnstageSelectedAsync, ToggleStagingForSelection 및 분리 선택 영역 관련 멤버가 있다. 분리형 staging UI의 근거로 사용했다.
- 원본 시작 화면을 직접 확인했다. 테스트 저장소를 여는 과정에 원본의 신뢰 확인이 나타났으며 이를 우회하지 않았다. 따라서 원본 저장소 화면 전체의 픽셀 단위 비교는 완료하지 않았다.

상세 증거는 `rea-reconstruction-evidence.json`에 보존했다. 주요 evidence ID:

- Git 전체 멤버: `ev_a20303e6f1b731b7b863e2ed13cd477125f4c8dccedd8fdc8ab8d05994e7c1f1`
- 엔진 선택 CIL: `ev_e72f84657b936839687d811ab6e96fa433903d0ff6ab47a5dfda5957046d7d53`
- 작업별 명령 CIL: `ev_b254fc5c2b0a40af867ba434e8dbb85e89a2db1ef3e76b09c084d9ecb35c4bc4`
- 분리형 UI 멤버: `ev_1b768e89742d2674c305c4b98f5bea31fa4815a355a426ccf93ff12e6337209f`

## 구현 변경

불완전한 isomorphic-git 쓰기 경로를 Git CLI 서비스로 교체했다. 이는 원본 내부 구조의 복제가 아니라 Git의 staging, hooks, attributes, 사용자 설정 의미를 보존하기 위한 설계 선택이다. 프로세스 호출은 shell 없이 인자 배열을 사용한다.

저장소 열기/생성/복제, 분리된 staging, hunk staging, staged-only commit, 기록 그래프와 파일 diff, 브랜치/태그/stash/원격 관리, fetch/pull/push, merge/rebase/cherry-pick/revert와 중단/계속, 충돌 선택, reset 및 작성자 설정을 구현했다. README의 기능 범위와 제한을 함께 참조한다.

웹 API에는 loopback 바인딩, Host/Origin 검증, 세션 토큰 및 열린 저장소 allowlist를 적용했다. Electron에는 context isolation, sandbox, 탐색/새 창 제한 및 폴더 선택 IPC의 발신자 검증을 적용했다.

## 검증

실제 Electron 창에서 격리 저장소를 생성하고 두 파일 중 README만 스테이지하여 커밋했다. 한글 이름의 다른 파일은 미추적 상태로 남았고, 기록 및 해당 커밋의 README diff를 직접 확인했다. 사용자 작업 저장소는 이 과정에서 변경하지 않았다.

자동 검증은 `tests/api.test.cjs`, `tests/git-service.test.cjs`, `tests/security-regression.test.cjs`에 있다. 격리된 로컬 저장소와 로컬 bare remote를 사용한다. 실제 호스팅 계정 인증은 시험하지 않았다.

최종 통합 실행: 7개 테스트 통과, 실패 0개(약 66초). 프런트엔드, Electron 진입점 및 API의 구문 검사도 통과했다. Windows 포터블 패키지를 생성했다. 실제 데스크톱 상호작용 검증은 개발 실행본에서 수행했다.

독립 검수에서 문자열 boolean의 amend 오작동, 대시로 시작하는 파일명 거부, 첫 커밋 전 수정된 staged 파일의 unstage 실패, 커밋 시각 역전 시 그래프 순서 오류를 찾아 수정하고 회귀 검증했다.

## 미완료 범위

전체 화면과 옵션의 1:1 재현, 호스팅 계정/OAuth, Mercurial/SVN, Git Flow, 외부 도구 관리, 이미지 diff, 대규모 로그 가상화, 인터랙티브 rebase 편집기, 사용자 액션 및 자동 업데이트는 완료되지 않았다. 현재 결과물은 주요 Git 작업을 수행하는 구현이며 원본 완전 대체 검증을 마친 제품이 아니다.

## 0.3.0 후속 구현

원본에서 사용자 소유 격리 저장소를 열어 정상 staging 및 History/커밋 상세 화면까지 확인했다. 앞선 sandbox 소유 저장소의 소유권 오류를 우회하지 않고 정상 fixture로 비교했다. 이 후속 관측은 위 최초 검증의 화면 범위 한계를 보완한다.

메뉴/탭의 파란 영역, 61px 도구 모음, 210px 사이드바, 50% 파일 목록 분할 및 하단 커밋 영역을 반영했다. 실제 개발 앱에서 네이티브 파일 메뉴로 저장소 열기, History 조회, 첫 파일 diff 자동 표시를 확인했다. 원본과 창 크기가 달라 픽셀 일치 판정은 하지 않았다.

서브모듈과 LFS 기본 관리, 전송 옵션, 커밋 고급 옵션을 추가했다. 독립 검수에서 괄호가 포함된 서브모듈 경로 파싱, 비동기 설정/기록 조회 경합 등을 발견해 수정했다. 새 정적 REA 증거 및 남은 UI 차이는 GUI-PARITY.md와 rea-gui-evidence.json에 보존했다.

후속 최종 검증: backend/API/서브모듈 회귀 9개 통과, UI 회귀 2개 통과(총 11개, 실패 0개). 실제 개발 GUI에서 선택 파일 stage/unstage, LFS 및 서브모듈 설정 전환, Ctrl+3 검색, 일치하지 않는 검색 결과가 정상 표시됨을 확인했다. LFS 및 서브모듈 설정은 조회만 UI에서 수행하고, 추적 규칙 변경/서브모듈 초기화는 격리 자동 테스트에서 검증했다. 개인 서명 키를 사용하는 서명과 실제 서비스 다중 브랜치 push는 검증하지 않았다.
