# SourceTree 3.4.33 GUI 동등성 근거 장부

검사일: 2026-12-02. 대상: `C:\Users\최승희IT2489\AppData\Local\SourceTree\app-3.4.33`. 이 문서는 정적 분석 사실과 아직 확인하지 않은 실제 화면 동작을 구분한다. 화면이 동일하다거나 모든 기능을 구현했다는 완료 판정이 아니다. 구현은 동시에 수정 중이므로 아래 차이는 검사 시점의 작업 목록이다.

## 근거와 한계

새 REA 증거는 `rea-gui-evidence.json`, 기존 근거는 `rea-reconstruction-evidence.json`에 보존했다. 분석은 PE/CLI metadata와 파일에 기록된 CIL을 읽었으며 대상 어셈블리를 실행하지 않았다. XAML 리소스 URI는 확인했지만 BAML의 전체 레이아웃·색상·치수·현지화 문자열을 복원하지 않았다. 따라서 속성 이름만으로 체크박스 위치나 기본 선택 상태를 단정하지 않는다.

| ID | 관측 범위 |
|---|---|
| G1 `ev_022e3fc2d382838437d5580a0b9f5f846048c43ded5550ebb624bbb4af7d31ab` | SourceTree.Api.UI.Wpf.dll의 commit/fetch/pull/push 관련 선택된 7개 타입, 242개 메서드와 CIL. 선택 범위 metadata/user strings complete. |
| G2 `ev_9e3ca4db58c813ea7bbaa17be98e2d5375e4664e72c3f3ac54fd719261c0b7aa` | SourceTree.exe 198개 타입 및 1918개 메서드. SHA256 `89e91aa811f42051f51d0cde36c2c971127d7b55bb3336974bace96b3c812f97`. #US 문자열 2개는 terminal flag 불일치로 partial; metadata complete. |
| G3 `ev_47c7a4dcbbfc0f2135d5099e134261af2632b324c327c1059ebca01fe7c545c7` | SourceTree.UI.CommitContainer.Wpf.dll의 5개 타입과 38개 메서드. |
| G4 `ev_cd0c3ce38e07f3e28551ce3a5c05f2b4abdd3e6b89055d4a180d1085b416b916` | SourceTree.Dvcs.Git.UI.Wpf.dll metadata/CIL. 일반 Git 전송 대화상자는 이 작은 DLL이 아니라 Api.UI.Wpf DLL에서 발견했다. |
| G5 `ev_2cc1375329228befe32fa448e2d8727294f3aea84d64c228d6934393e4396d5b` | Api.UI.Wpf의 814개 타입 이름 탐색. 이 최초 광범위 결과에는 메서드가 없어 행동 근거로 사용하지 않으며, G1이 후속 선택 분석이다. |
| R1 `ev_1b768e89742d2674c305c4b98f5bea31fa4815a355a426ccf93ff12e6337209f` | 기존 분리형 staging UI 멤버/CIL. |
| R2 `ev_b254fc5c2b0a40af867ba434e8dbb85e89a2db1ef3e76b09c084d9ecb35c4bc4` | 기존 Git 작업 명령 CIL. commit 옵션 경로 등의 보강 근거. |

## 구현에 반영할 관측 사실

| 영역 | 원본에서 직접 확인한 정적 사실 | 연결 근거 | 구현/검증 의무 |
|---|---|---|---|
| Fetch | FetchAllRemotes, SpecificRemote, Prune, GitFetchAllTags, GitOverwriteLocalTags 속성. | G1 `GitFetchDialogViewModel.Confirm` 0x06000d2d: IL 7–46에서 prune/tags/overwrite 값을 Settings에 기록. IL 55에서 all-remotes를 읽고, IL 90–107 및 215–232에서 옵션을 읽어 GetFetchProcesses 호출. | 단일 remote/ref 입력만으로는 부족. 전체/특정 원격, prune, 모든 태그, 로컬 태그 덮어쓰기 옵션 및 저장된 설정을 구현·검증. 기본값은 별도 constructor/settings 확인 필요. |
| Pull | RemoteList, SelectedRemote, RemoteBranchList, SelectedRemoteBranch, LocalBranch, Commit, IncludeLog, CommitEvenIfFf, Rebase, RefreshRemoteBranchesCommand. | G1 Confirm IL 89/103/119/135에서 4개 옵션 읽음, IL 174/180에서 선택 원격/브랜치, IL 191–211에서 저장된 fetch 설정, IL 216 GetPullProcesses. IL 13–18 Commit 설정 저장. | merge/rebase 선택과 자동 commit/no-ff/log 옵션, 원격 브랜치 목록·새로고침, 현재 로컬 브랜치 표시. 현재 `--no-rebase` 고정 경로는 원본 옵션 범위보다 좁음. |
| Push | Branches, SelectAll, ForcePush, RemoteNameList, RemoteBranches, RemotePathEditable, IsBranchListEditable, IsOkEnabled. | G1 FinalizePush IL 317 force, IL 325 branch collection; IL 377–392 multiple-force 경고 알림 경로; IL 414–455 branch entry 목록 변환; IL 489–494 force 값과 GetPushProcesses 연결. | 원격 및 여러 로컬→원격 브랜치 행 선택, 전체 선택, force 확인을 갖춘 대화상자 필요. 단일 ref 필드만으로는 부족. force의 정확한 Git flag와 lease 정책은 R2/추가 handler 분석으로 확인해야 함. |
| Push 사전 검사 | GitCheckSubmodulesOnCommit 설정 문자열 및 HasSubmodules 호출, SubmoduleCheckDialogViewModel 생성, 최종 FinalizePush 경로. | G1 GitPushDialogViewModel.Confirm IL 13/42/180/204. | submodule 검사/확인 시나리오가 별도 필요. 일반 push 성공만으로 이 경로를 검증했다고 하면 안 됨. |
| Commit | AmendLastCommit, SignCommit, SignOffCommit, BypassCommitHooks, AuthorMode, CustomAuthorName/Email, PushImmediately, PushRemote, GitPushTarget, PreviousCommitMessages, SelectedPreviousCommitMessage, CreatePullRequest. | G1 CommitAndFileStatusViewModel accessor/field 및 ConfirmCommit/CreateStagingViewCommitProcess. R2는 --amend/--signoff/--no-verify/--author 등의 명령 경로를 보강. | amend만 있는 UI는 불충분. 사용자 지정 작성자·signoff·서명·hook 우회·최근 메시지·즉시 push 및 호스팅 PR 경로를 각각 구분. 각 상태의 활성 조건과 기본값은 미검증. |
| Commit 빈 staging | staged 파일이 없는 경우 amend 및 merge-in-progress 상태를 별도 검사하고 NoStagedChangesToCommit 알림 경로가 존재. | G1 CreateStagingViewCommitProcess IL 50 Any, IL 58 AmendLastCommit, IL 71 IsMergeInProgress, IL 93–103 알림, IL 173 CommitProcess. | 빈 staging 일반 commit, amend, merge 마무리 3가지 시나리오를 따로 시험. |
| Workspace | MainWindow에 RepoTabPanel, GridSplitterSidebar, BookmarksSidebar, SidebarButton; MainWindowViewModel에 SelectedTabVM, BookmarksPanelViewModel, RepositoryTabContainer가 존재. | G2 named WPF fields/accessors. | 저장소 탭과 bookmark sidebar, 접기/펼치기, splitter에 대응하는 레이아웃 필요. 실제 크기·배치·아이콘·탭 닫기 정책은 정적 이름만으로 결정 불가. |
| 분리 staging | SelectionIsStagingArea, StageSelectedCommand, UnstageSelectedCommand, ShowStageSelectedButtons, SelectedFileItemList, SelectedFileRecords, ToggleStagingForSelection 및 StageSelectedAsync/UnstageSelectedAsync. | R1. | 두 영역 외에도 다중 선택 및 선택 항목 staging/unstaging이 요구됨. 원본 키보드 modifier와 메뉴 동작은 runtime 확인 필요. |
| 장시간 작업 | fetch/pull/push 실행 시 ProcessDialogViewManager.GenerateViewModel → RepoDialogContainer.PushDialog → ProcessDialogViewModel.BeginProcess 연결. | G1 각 Confirm/FinalizePush 말미. | 단순 완료 toast와 달리 작업 진행 대화상자 경로가 있음. 취소·상세 출력·오류 재시도는 추가 확인 필요. |

세 대화상자의 InitializeComponent에 각각 `/SourceTree.Api.UI.Wpf;component/view/dialogs/gitfetchdialog.xaml`, `gitpulldialog.xaml`, `gitpushdialog.xaml` URI가 있다(G1). 이것은 리소스 연결 증거이며 해당 화면을 실제 렌더링 관찰했다는 뜻이 아니다.

## Runtime 및 시각 동등성 미확인 목록

본 독립 검수자는 UI 자동화를 사용하지 않았다. 원본 UI는 root agent가 별도로 관찰했다. 같은 날짜 root의 runtime 전달 기록에 따르면 원본 File > Open으로 사용자 소유 `.test-tmp/ui-verification-20261202`를 열고 선택적인 bookmark prompt를 취소했으며, 신뢰 검사를 우회하지 않았다. 원본 1010×658 화면에서 작업 영역 시작 x=210, 파일 목록 x=210–610, diff x=610–1010, staged/unstaged 목록의 남은 높이 반분, 하단 작성자·메시지 textarea·amend/commit 영역을 관측했다. 이 좌표는 해당 창 크기에서의 관측이며 정적 REA Evidence ID는 없고, 다른 DPI/창 크기로 일반화하지 않는다. 이전 sandbox 소유 fixture의 history 오류는 소유권 문제였으므로 화면의 정상 기준으로 사용하지 않는다.

따라서 원본 저장소 staging 화면의 존재와 위 배치는 runtime 관측되었다. 원본 전송 대화상자 전체, 실제 동작 및 구현과의 픽셀 일치 판정은 여전히 미완료다.

원본과 구현을 동일 DPI·창 크기·언어·동일 fixture 상태로 캡처하여 다음을 비교해야 한다.

1. 작업공간의 상단 메뉴/도구모음, 저장소 탭, sidebar, splitter, status/history/diff 및 commit 영역.
2. fetch의 all/specific remote 전환과 옵션 기본값, 설정 지속성.
3. pull의 rebase 선택에 따른 옵션 enable/disable, remote 변경 시 branch 갱신, 충돌 후 상태.
4. push의 브랜치 행과 tracking 설정, force 경고, 태그 및 submodule 경로.
5. commit 고급 옵션, 최근 메시지, custom author, amend 및 merge 완료, commit 후 push 실패 처리.
6. 대화상자의 Enter/Escape, focus 이동, 빈 필드 검증, 긴 경로/한글, 진행 중 취소.

현재 관측으로 확정 가능한 결론은 원본에 존재하는 옵션과 command 연결 범위다. 픽셀 동등성, 완전 기능 동등성, 모든 기본값 및 조건부 경로는 미완료다.

## 0.3.0 반영 및 후속 확인

메뉴/탭/도구 모음/사이드바/분리 staging/기록 상세 배치를 반영했다. 선택 파일 staging, 검색, 설정 탭, 서브모듈과 LFS 기본 관리, fetch prune/tags, pull rebase/ff-only, push force-with-lease/tags, commit signoff/sign/noVerify/custom author를 구현했다. 위 표의 구현 의무 중 일부가 반영된 것이며 전체 구현 완료를 의미하지 않는다.

root의 개발 앱 runtime 확인: 메뉴를 통한 저장소 열기, 기록 선택 시 첫 파일 diff, 선택 stage/unstage, LFS 및 서브모듈 조회 탭, Ctrl+3 검색과 빈 검색 결과 정상 표시. 정상 원본 History에서는 작업 복사본 행과 커밋 행, 좌측 metadata/파일 및 우측 diff 배치를 확인했다. 원본 다중 브랜치 push 편집기, 모든 전송 옵션/기본값 지속성, 즉시 push, 호스팅 PR 및 픽셀 단위 일치는 남아 있다.


## 0.5.0 이어서 구현한 동작

Push는 로컬 브랜치를 여러 개 골라 한 번에 보낼 수 있고, 태그 push와 force-with-lease 확인을 유지한다. Git Flow는 저장소별 기준 브랜치/prefix를 설정하고 feature/release/hotfix를 시작·완료한다. History는 200건 단위로 다음 묶음을 불러온다. 이 구현은 SourceTree의 전체 push 대화상자, 세부 Git Flow 정책 또는 대규모 목록의 DOM 가상화를 재현하지 않는다. 로컬 Git 검증은 tests/git-service.test.cjs에 있다.

## 0.7.0 이어서 구현한 동작 (Sprint 1)

- Git Flow `release` 시작 브랜치가 `develop`에서 분기하도록 수정했다(`hotfix`만 `master` 분기).
- 파일 상태 및 커밋 상세 파일 목록에 **Blame(주석)** 뷰어(`GET /api/blame`)를 연결했다.
- Commit 패널에 **최근 커밋 메시지 드롭다운**(`GET /api/recent-messages`), **커밋 후 즉시 푸시**(`PushImmediately`, 커밋 성공 후 푸시 실패 시 부분 오류 안내), **빈 스테이징 분기 처리**(일반/amend/merge-in-progress), 병합 충돌 시 `.git/MERGE_MSG` 자동 로드를 추가했다.
- Fetch 대화상자에 **모든 원격 패치(`--all`)**, **로컬 태그 덮어쓰기(`--force`)**, 설정 지속성 및 상호 비활성화를 추가했다.
- Pull 대화상자에 **원격 브랜치 목록 선택 및 라이브 새로고침**(`GET /api/remote-branches`), `--no-commit`, `--no-ff`, `--log` 옵션, 전략별 충돌 옵션 자동 비활성화 및 설정 지속성을 추가했다.
- `-`로 시작하는 검색어·스태시·태그 메시지를 허용하고 `public/app.js`의 도달 불가능한 구 코드를 제거했다.

## 1.0.0 이어서 구현한 동작 (Sprint 2–4)

- **Push 대화상자 (`GitPushDialogViewModel` / `SubmoduleCheckDialogViewModel`)**: 로컬→원격 브랜치 매핑 테이블, `Track (-u)`, 전체 선택, Force / Force-with-lease, Push 전 서브모듈 상태 확인 대화상자.
- **실시간 작업 진행 창 (`ProcessDialogViewModel`)**: `src/processManager.js` 및 `/api/jobs/*` 기반으로 clone/fetch/pull/push/서브모듈 업데이트의 실시간 로그와 취소 버튼 제공.
- **워크스페이스 & 컨텍스트 메뉴**: 드래그 스플리터, 파일/브랜치/커밋/태그/스태시 우클릭 컨텍스트 메뉴, 미추적 파일 삭제, `.gitignore` 추가, Flat ↔ Tree 전환.
- **Diff & 이미지 Diff & 리베이스**: Unified/Split Diff, 줄 단위 부분 스테이징, `-w`/`-U` 옵션, 이미지 Diff(나란히/슬라이더/오버레이), 인터랙티브 리베이스 편집기, 8색 브랜치 레인 그래프 및 대용량 윈도우 가상화.
- **Git Flow / 북마크 허브 / 사용자 지정 액션 / 호스팅·PR / 옵션**: Git Flow 완료 정책(삭제/스쿼시/태그 메시지/푸시), `+` 새 탭 북마크·원격 허브, 사용자 지정 액션, GitHub/GitLab/Bitbucket 계정 및 PR URL 생성, 전역 옵션 및 다크 테마.
