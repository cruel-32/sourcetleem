(async () => {
  const repo = 'cruel-32/sourcetleem';
  const releasesUrl = `https://github.com/${repo}/releases/latest`;
  const get = id => document.getElementById(id);
  const winButton = get('platform-win');
  const macButton = get('platform-mac');
  // iPadOS can identify as MacIntel; it cannot run a macOS desktop app.
  const platform = navigator.userAgentData?.platform || navigator.platform || navigator.userAgent;
  const desktopMac = /mac/i.test(platform) && !(navigator.maxTouchPoints > 1);
  let selectedPlatform = desktopMac ? 'mac' : 'win';
  get('detected-mac').hidden = !desktopMac;
  get('detected-win').hidden = !/win/i.test(platform);
  let release;
  function render() {
    const mac = selectedPlatform === 'mac';
    winButton.setAttribute('aria-pressed', String(!mac));
    macButton.setAttribute('aria-pressed', String(mac));
    const label = mac ? 'macOS · Apple Silicon / Intel' : 'Windows 64-bit';
    const tag = release?.tag_name || '';
    const date = release?.published_at ? new Date(release.published_at).toLocaleDateString('ko-KR') : '';
    get('version-pill').textContent = `${tag ? '최신 버전 ' + tag : 'GitHub Releases'} · ${label}`;
    get('release-meta').textContent = `${tag}${date ? ' (' + date + ' 배포)' : ''} · ${mac ? 'Apple Silicon(M 시리즈) / Intel · Git 필요' : 'Windows 10 / 11 (x64) · Git for Windows 필요'}`;
    const assets = Array.isArray(release?.assets) ? release.assets : [];
    const buttons = [
      [get('btn-setup'), mac ? /-mac-arm64\.dmg$/i : /setup.*\.exe$/i, mac ? 'macOS · Apple Silicon (.dmg)' : 'Windows 설치 파일 (.exe)'],
      [get('btn-portable'), mac ? /-mac-x64\.dmg$/i : /portable.*\.exe$/i, mac ? 'macOS · Intel (.dmg)' : '무설치 포터블 (.exe)']
    ];
    for (const [button, pattern, text] of buttons) {
      const asset = assets.find(a => pattern.test(a.name));
      button.href = asset?.browser_download_url || releasesUrl;
      button.textContent = text + (release && !asset ? ' · 릴리즈에서 확인' : '');
    }
    get('notice-git').innerHTML = mac
      ? '<strong>Git 필요</strong>: 터미널에서 <code>git --version</code>으로 확인하세요. Git이 없다면 <code>xcode-select --install</code>로 명령줄 개발 도구를 설치하세요.'
      : '<strong>Git for Windows 필수</strong>: <a href="https://git-scm.com/download/win">git-scm.com</a>에서 먼저 설치하세요.';
    get('notice-security').innerHTML = mac
      ? '<strong>macOS 설치 안내</strong>: DMG를 열어 앱을 Applications로 옮기세요. 현재 빌드는 Apple Developer ID 서명·공증이 없어 Gatekeeper가 차단할 수 있습니다. 출처를 확인한 뒤 시스템 설정의 개인정보 보호 및 보안에서 실행을 허용하세요.'
      : '<strong>Windows SmartScreen 경고</strong>: 코드 서명이 없는 빌드입니다. 출처를 확인한 뒤 <b>추가 정보 → 실행</b>을 선택하세요.';
  }
  winButton.addEventListener('click', () => { selectedPlatform = 'win'; render(); });
  macButton.addEventListener('click', () => { selectedPlatform = 'mac'; render(); });
  render();
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) throw new Error('아직 게시된 GitHub Release가 없거나 API 조회가 제한되었습니다.');
    release = await res.json();
    render();
    get('release-title').textContent = release.name || release.tag_name || '최신 릴리즈';
    get('release-notes').textContent = (release.body || '릴리즈 노트가 등록되지 않았습니다.').trim();
  } catch (err) {
    get('release-title').textContent = 'GitHub Releases에서 최신 버전을 확인하세요';
    get('release-notes').textContent = err.message;
  }
})();
