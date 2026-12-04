# SourceTleem (소스틀림)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Windows와 macOS를 위한 **오픈소스(MIT License)** 데스크톱 Git GUI 클라이언트입니다.  
시스템에 설치된 Git CLI를 그대로 사용해 스테이징, Diff, 브랜치 그래프, 리베이스, 원격 전송까지 직관적인 화면에서 처리할 수 있습니다.

## 다운로드

- **[공식 다운로드 페이지](https://cruel-32.github.io/sourcetleem/)** (Windows 설치형·포터블 / macOS Apple Silicon·Intel)
- **[GitHub Releases](https://github.com/cruel-32/sourcetleem/releases)** · **[변경 이력 (CHANGELOG.md)](CHANGELOG.md)**

## 주요 기능

- **다중 탭 & 시작 화면**: `로컬 저장소 | 원격 저장소 | 복제 (Clone) | 생성 (Create) | 추가 (Add)` 5탭 구성, 북마크 폴더 관리(생성·이름 변경·삭제·이동), 여러 `New Tab` 지원
- **분리형 스테이징 & 부분 커밋**: 파일·Hunk·줄(Line) 단위 스테이지/언스테이지/폐기, 드래그 앤 드롭 스테이징, 최근 커밋 메시지, `commit.template`, 커밋 후 즉시 푸시, `amend`·signoff·GPG 서명·사용자 지정 작성자
- **Diff & 이미지 비교**: 통합(Unified) ↔ 좌우(Split) 비교, 공백 무시(`-w`), 컨텍스트 줄 수(`-U`), 작업 디렉터리 및 커밋 상세 **이미지 Diff**(나란히/슬라이더/오버레이), 외부 diff/merge 도구 연동
- **브랜치 그래프 · 기록 · 전용 검색**: 8색 브랜치 레인 그래프, 대용량 기록 가상화, 두 커밋 비교(`Ctrl+클릭`), 전용 Search 뷰(메시지/작성자/변경 내용 `-S`/SHA/파일 경로/날짜 범위), 파일 기록, Blame(주석), 인터랙티브 리베이스 편집기
- **원격 전송 & 실시간 진행 창**: Fetch(`--all`/`--prune`/`--tags`/`--force`), Pull(원격 브랜치 선택·새로고침/`--rebase`/`--ff-only`/`--no-commit`/`--no-ff`/`--log`), Push 브랜치 매핑 테이블 + 서브모듈 사전 확인, 실시간 로그/취소 창, 툴바 숫자 배지(Push/Pull/Commit)
- **고급 Git 워크플로우**: Git Flow(시작·완료 정책), 서브모듈 추가/업데이트, Git LFS 추적/잠금/전송, Worktree 관리, `.patch` 생성·적용, SSH 키 관리
- **호스팅 연동 & 편의 기능**: GitHub·GitLab·Bitbucket 원격 저장소 탐색·복제 및 Pull Request 바로 만들기(Windows DPAPI 토큰 암호화), 사용자 지정 액션, 터미널/탐색기 열기, 드래그 스플리터, 우클릭 컨텍스트 메뉴, Flat ↔ Tree 전환, 다크/라이트 테마, 자동 업데이트(Windows 설치형·포터블)

## 설계 및 보안 원칙

- **실제 Git CLI 기반**: 별도 재구현 라이브러리 대신 시스템에 설치된 `git`을 직접 실행해 `.gitattributes`, Git hooks, CRLF 정규화, Credential Manager, SSH 설정을 그대로 보존합니다.
- **로컬 보안 격리**: 로컬 서버는 `127.0.0.1` loopback에만 바인딩되며 세션 토큰, `Host`/`Origin` 검증, 열린 저장소 allowlist, 엄격한 CSP(`script-src 'self'`)를 적용합니다.
- **안전한 Electron 셸**: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` 및 IPC 발신자 검증을 사용하며, 저장소 데이터를 HTML로 직접 삽입하지 않습니다.

## 개발 및 실행

Git이 설치되어 `PATH`에서 실행 가능해야 합니다. (Node.js 22 이상)

```bash
npm ci
npm run electron       # 데스크톱 앱 개발 실행
npm start              # 웹 모드 (http://127.0.0.1:4178)
npm test               # 자동 테스트 실행
npm run dist:win       # Windows 설치형·포터블 빌드
npm run dist:mac       # macOS DMG·ZIP 빌드
```

## 라이선스

이 프로젝트는 **[MIT License](LICENSE)** 로 공개된 오픈소스 소프트웨어입니다. 누구나 자유롭게 사용, 수정, 배포 및 기여할 수 있습니다.
