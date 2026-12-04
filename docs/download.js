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
    const formatSize = bytes => {
      if (!bytes || !Number.isFinite(bytes)) return '';
      const mb = bytes / (1024 * 1024);
      return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
    };
    const buttons = [
      [get('btn-setup'), mac ? /-mac-arm64\.dmg$/i : /setup.*\.exe$/i, mac ? 'macOS · Apple Silicon' : 'Windows 설치 파일'],
      [get('btn-portable'), mac ? /-mac-x64\.dmg$/i : /portable.*\.exe$/i, mac ? 'macOS · Intel' : '무설치 포터블']
    ];
    for (const [button, pattern, text] of buttons) {
      const asset = assets.find(a => pattern.test(a.name));
      button.href = asset?.browser_download_url || releasesUrl;
      button.replaceChildren();
      const titleEl = document.createElement('span');
      titleEl.textContent = text;
      const metaEl = document.createElement('small');
      if (asset) {
        const sizeText = formatSize(asset.size);
        metaEl.textContent = sizeText ? `${asset.name} · ${sizeText}` : asset.name;
      } else {
        metaEl.textContent = release ? '릴리즈 페이지에서 확인' : (mac ? '.dmg · GitHub Releases' : '.exe · GitHub Releases');
      }
      button.append(titleEl, metaEl);
    }
    get('notice-git').innerHTML = mac
      ? '<strong>Git 필요</strong>: 터미널에서 <code>git --version</code>으로 확인하세요. Git이 없다면 <code>xcode-select --install</code>로 명령줄 개발 도구를 설치하세요.'
      : '<strong>Git for Windows 필수</strong>: <a href="https://git-scm.com/download/win">git-scm.com</a>에서 먼저 설치하세요.';
    get('notice-security').innerHTML = mac
      ? '<strong>macOS Gatekeeper 차단 해제 (공증 미적용 빌드)</strong>Apple Developer ID 공증(notarization)이 없는 오픈소스 빌드이므로 최초 실행 시 차단될 수 있습니다. <b>Finder에서 앱 우클릭 → 열기</b>(또는 시스템 설정 → 개인정보 보호 및 보안 → 확인 없이 열기)를 선택하거나, Applications 폴더에 옮긴 뒤 터미널에서 아래 명령을 실행하세요.<div class="cmd-box"><code>xattr -dr com.apple.quarantine /Applications/SourceTleem.app</code><button type="button" class="copy-cmd-btn" data-copy="xattr -dr com.apple.quarantine /Applications/SourceTleem.app">복사</button></div>'
      : '<strong>Windows SmartScreen 차단 해제 (코드 서명 미적용 빌드)</strong>코드 서명 인증서가 없는 오픈소스 빌드이므로 최초 실행 시 <b>"Windows의 PC 보호"</b> 파란 경고창이 표시될 수 있습니다. 창 왼쪽의 <b>추가 정보 → 실행</b>을 클릭하면 정상 실행됩니다.';
    const copyBtn = get('notice-security').querySelector('.copy-cmd-btn');
    if (copyBtn) {
      copyBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(copyBtn.dataset.copy);
          copyBtn.textContent = '복사됨';
          setTimeout(() => { copyBtn.textContent = '복사'; }, 1500);
        } catch {}
      };
    }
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
