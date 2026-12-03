'use strict';
(() => {
  const ST = window.SourceTleem;
  if (!ST) return;
  const { $, state, api, openRepo, dialog, confirmAction, notice, run, el, button, icon, showView } = ST;

  state.appSettings = { theme: 'light', fontSize: 12, tabSize: 4, autoRefreshSeconds: 0 };
  state.customActions = [];
  state.hostingAccounts = [];
  state.appBookmarks = [];
  state.bookmarkGroups = ['기본'];
  let autoRefreshTimer = null;

  // =========================================================================
  // 1. Apply Global Settings (Theme, Font, Tab Size, Auto Refresh)
  // =========================================================================
  function applyAppSettings(settings) {
    state.appSettings = { ...state.appSettings, ...settings };
    document.body.dataset.theme = state.appSettings.theme === 'dark' ? 'dark' : 'light';
    document.documentElement.style.setProperty('--app-font-size', (state.appSettings.fontSize || 12) + 'px');
    document.documentElement.style.setProperty('--diff-tab-size', String(state.appSettings.tabSize || 4));
    if (autoRefreshTimer) { clearInterval(autoRefreshTimer); autoRefreshTimer = null; }
    const sec = Number(state.appSettings.autoRefreshSeconds || 0);
    if (sec >= 5) {
      autoRefreshTimer = setInterval(() => {
        if (state.repo && !state.busy && !$('action-dialog').open) void ST.refresh().catch(() => {});
      }, sec * 1000);
    }
  }

  async function hydrateAppStore() {
    if (!state.token) return;
    try {
      const store = await api('app-store');
      applyAppSettings(store.settings || {});
      state.customActions = store.customActions || [];
      state.hostingAccounts = store.hostingAccounts || [];
      state.appBookmarks = store.bookmarks || [];
      state.bookmarkGroups = store.bookmarkGroups || ['기본'];
    } catch {}
  }

  // Wait briefly for session token from app.js bootstrap
  const waitToken = setInterval(() => {
    if (state.token) {
      clearInterval(waitToken);
      void hydrateAppStore();
    }
  }, 150);

  // =========================================================================
  // 2. Global App Options Dialog (Tools > Options)
  // =========================================================================
  async function openGlobalOptionsDialog() {
    let gitVer = '';
    try { gitVer = (await api('git-info')).version || ''; } catch {}
    dialog(
      '앱 옵션 (전역 설정)',
      `테마, 글꼴 크기, 자동 새로고침 주기를 설정합니다.${gitVer ? '\n설치된 Git: ' + gitVer : ''}`,
      [
        { name: 'theme', label: '테마', value: state.appSettings.theme, options: [{ value: 'light', label: '라이트 (기본)' }, { value: 'dark', label: '다크 모드' }] },
        { name: 'fontSize', label: '글꼴 크기 (10~20px)', type: 'number', value: state.appSettings.fontSize || 12 },
        { name: 'tabSize', label: 'Diff 탭 너비 (1~16)', type: 'number', value: state.appSettings.tabSize || 4 },
        { name: 'autoRefreshSeconds', label: '자동 새로고침 주기 (초, 0=사용 안 함)', type: 'number', value: state.appSettings.autoRefreshSeconds || 0 }
      ],
      async values => {
        const saved = await api('app-settings', {
          theme: values.theme,
          fontSize: Number(values.fontSize),
          tabSize: Number(values.tabSize),
          autoRefreshSeconds: Number(values.autoRefreshSeconds)
        }, 'POST');
        applyAppSettings(saved);
      },
      '옵션 저장',
      true
    );
  }

  // =========================================================================
  // 3. Custom Actions Manager & Runner
  // =========================================================================
  async function runCustomActionUI(action, ctx = {}) {
    if (!state.repo) { notice(new Error('먼저 저장소를 열어 주세요.')); return; }
    try {
      const res = await api('custom-actions/run', {
        id: action.id,
        file: ctx.file || state.selection?.path || '',
        sha: ctx.sha || state.commit?.oid || '',
        branch: ctx.branch || state.status.branch || ''
      }, 'POST');
      if (action.showOutput !== false) {
        dialog(`사용자 지정 액션 · ${action.name}`, `종료 코드: ${res.exitCode}`, [], () => {}, '닫기', true);
        const text = [res.stdout, res.stderr].filter(Boolean).join('\n--- stderr ---\n') || '(출력 없음)';
        $('dialog-fields').append(el('pre', text, 'process-output'));
      }
    } catch (err) {
      notice(err);
    }
  }
  ST.runCustomActionUI = runCustomActionUI;

  async function openCustomActionsDialog() {
    await hydrateAppStore();
    dialog(
      '사용자 지정 액션 (Custom Actions)',
      '저장소에서 실행할 외부 명령을 등록합니다. 인자에서 $REPO, $FILE, $SHA, $BRANCH 변수를 사용할 수 있습니다.',
      [
        { name: 'name', label: '새 액션 이름', placeholder: '예: VS Code로 열기', required: true },
        { name: 'command', label: '실행 명령 (PATH 또는 전체 경로)', placeholder: '예: code', required: true },
        { name: 'args', label: '인자 (선택)', placeholder: '예: "$REPO"' },
        { name: 'showOutput', label: '실행 결과 출력 창 표시', type: 'checkbox', value: true }
      ],
      async values => {
        state.customActions = await api('custom-actions', values, 'POST');
      },
      '액션 추가',
      true
    );
    const list = el('div', undefined, 'saved-list');
    if (!state.customActions.length) {
      list.append(el('div', '등록된 사용자 지정 액션이 없습니다.', 'placeholder'));
    } else {
      for (const act of state.customActions) {
        const row = el('div', undefined, 'saved-row');
        const info = el('div', undefined, 'saved-info');
        info.append(el('strong', act.name), el('small', `${act.command} ${act.args || ''}`));
        row.append(
          info,
          button('실행', () => void runCustomActionUI(act), 'small-btn'),
          button('삭제', async () => {
            try {
              state.customActions = await api('custom-actions', { deleteId: act.id }, 'POST');
              void openCustomActionsDialog();
            } catch (err) { $('dialog-error').textContent = err.message; }
          }, 'small-btn danger')
        );
        list.append(row);
      }
    }
    $('dialog-fields').prepend(list);
  }

  // =========================================================================
  // 4. Hosting Accounts Manager & Create Pull Request
  // =========================================================================
  async function openHostingAccountsDialog() {
    await hydrateAppStore();
    dialog(
      '호스팅 서비스 계정 (GitHub / GitLab / Bitbucket)',
      '원격 저장소 탐색 및 복제에 사용할 계정과 Personal Access Token을 등록합니다.',
      [
        { name: 'provider', label: '서비스', options: [{ value: 'github', label: 'GitHub' }, { value: 'gitlab', label: 'GitLab' }, { value: 'bitbucket', label: 'Bitbucket' }] },
        { name: 'host', label: 'API 호스트 URL (비워두면 기본값)', placeholder: 'https://api.github.com' },
        { name: 'username', label: '사용자 이름', required: true },
        { name: 'token', label: 'Personal Access Token (선택, 비공개 저장소 시 필요)', type: 'password' }
      ],
      async values => {
        state.hostingAccounts = await api('hosting-accounts', values, 'POST');
      },
      '계정 저장',
      true
    );
    const list = el('div', undefined, 'saved-list');
    if (!state.hostingAccounts.length) {
      list.append(el('div', '등록된 호스팅 계정이 없습니다.', 'placeholder'));
    } else {
      for (const acc of state.hostingAccounts) {
        const row = el('div', undefined, 'saved-row');
        const info = el('div', undefined, 'saved-info');
        info.append(el('strong', `${acc.provider.toUpperCase()} · ${acc.username}`), el('small', `${acc.host} ${acc.hasToken ? '(토큰 저장됨)' : '(공개 전용)'}`));
        row.append(
          info,
          button('삭제', async () => {
            try {
              state.hostingAccounts = await api('hosting-accounts', { deleteId: acc.id }, 'POST');
              void openHostingAccountsDialog();
            } catch (err) { $('dialog-error').textContent = err.message; }
          }, 'small-btn danger')
        );
        list.append(row);
      }
    }
    $('dialog-fields').prepend(list);
  }

  async function openPullRequest(branch) {
    if (!state.repo) return;
    try {
      const { url } = await api('pr-url', branch ? { branch } : {});
      if (window.electronAPI?.openExternalUrl) await window.electronAPI.openExternalUrl(url);
      else window.open(url, '_blank', 'noopener');
    } catch (err) {
      notice(err);
    }
  }
  ST.openPullRequest = openPullRequest;

  // =========================================================================
  // 5. New Tab (+) Bookmarks & Remote Workspace Hub
  // =========================================================================
  const mainEl = document.querySelector('main');
  const hubSection = el('section');
  hubSection.id = 'hub-view';
  hubSection.hidden = true;
  mainEl?.append(hubSection);

  let hubTab = 'local';
  let hubGroupFilter = '';
  let hubSearch = '';
  let remoteReposCache = [];
  let selectedAccountId = '';

  function openHub(initialTab = 'local') {
    hubTab = initialTab;
    $('empty').hidden = true;
    $('status-view').hidden = true;
    $('history-view').hidden = true;
    hubSection.hidden = false;
    void hydrateAppStore().then(renderHub);
  }

  function closeHub() {
    hubSection.hidden = true;
    if (state.repo) showView(state.view || 'status');
    else $('empty').hidden = false;
  }

  // Ensure '+' New Tab button stays appended in #tabs
  function ensureNewTabButton() {
    const tabs = $('tabs');
    if (!tabs) return;
    let plus = $('new-tab-btn');
    if (!plus) {
      plus = button('+', () => openHub('local'), 'new-tab-btn');
      plus.id = 'new-tab-btn';
      plus.title = '새 탭 (로컬 북마크 / 원격 저장소 / 복제 / 생성)';
    }
    tabs.append(plus);
  }
  const tabsObserver = new MutationObserver(() => {
    if ($('tabs') && $('tabs').lastElementChild?.id !== 'new-tab-btn') ensureNewTabButton();
  });
  if ($('tabs')) {
    tabsObserver.observe($('tabs'), { childList: true });
    ensureNewTabButton();
  }

  // Hide hub when a repo is opened
  const origShowView = ST.showView;
  ST.showView = view => { hubSection.hidden = true; origShowView(view); };
  document.querySelectorAll('[data-view]').forEach(btn => btn.addEventListener('click', () => { hubSection.hidden = true; }));

  function renderHub() {
    hubSection.replaceChildren();
    const nav = el('div', undefined, 'hub-nav');
    for (const [id, label] of [['local', '로컬 북마크'], ['remote', '원격 저장소'], ['clone', '복제 (Clone)'], ['create', '새 저장소 (Create)']]) {
      const b = button(label, () => { hubTab = id; renderHub(); }, 'hub-tab' + (hubTab === id ? ' active' : ''));
      nav.append(b);
    }
    nav.append(button('닫기 ×', closeHub, 'hub-close'));

    const body = el('div', undefined, 'hub-body');
    if (hubTab === 'local') renderHubLocal(body);
    else if (hubTab === 'remote') renderHubRemote(body);
    else if (hubTab === 'clone') renderHubClone(body);
    else renderHubCreate(body);

    hubSection.append(nav, body);
  }

  function renderHubLocal(body) {
    const bar = el('div', undefined, 'hub-bar');
    const search = el('input'); search.type = 'search'; search.placeholder = '북마크 이름 또는 경로 검색…'; search.value = hubSearch;
    search.oninput = () => { hubSearch = search.value; renderHub(); };

    const groupSel = el('select');
    const allOpt = el('option', '모든 그룹'); allOpt.value = ''; groupSel.append(allOpt);
    for (const g of state.bookmarkGroups) { const o = el('option', g); o.value = g; groupSel.append(o); }
    groupSel.value = hubGroupFilter;
    groupSel.onchange = () => { hubGroupFilter = groupSel.value; renderHub(); };

    const addGroupBtn = button('+ 그룹 추가', () => {
      dialog('북마크 그룹 추가', '새 그룹 이름을 입력하세요.', [{ name: 'group', label: '그룹 이름', required: true }], async v => {
        const res = await api('bookmarks', { bookmarkGroups: [...state.bookmarkGroups, v.group] }, 'POST');
        state.bookmarkGroups = res.bookmarkGroups;
        renderHub();
      }, '추가', true);
    });

    const addRepoBtn = button('+ 로컬 저장소 추가', () => {
      dialog('북마크에 저장소 추가', '기존 로컬 Git 저장소를 북마크에 등록합니다.', [
        { name: 'path', label: '저장소 폴더 경로', required: true, folder: true },
        { name: 'name', label: '표시 이름 (비워두면 폴더 이름)' },
        { name: 'group', label: '그룹', options: state.bookmarkGroups }
      ], async v => {
        const next = [...state.appBookmarks, { path: v.path, name: v.name, group: v.group }];
        const res = await api('bookmarks', { bookmarks: next }, 'POST');
        state.appBookmarks = res.bookmarks;
        renderHub();
      }, '북마크 추가', true);
    }, 'primary');

    bar.append(search, groupSel, addGroupBtn, addRepoBtn);
    body.append(bar);

    const grid = el('div', undefined, 'hub-grid');
    const filtered = state.appBookmarks.filter(b =>
      (!hubGroupFilter || b.group === hubGroupFilter) &&
      (!hubSearch || b.name.toLowerCase().includes(hubSearch.toLowerCase()) || b.path.toLowerCase().includes(hubSearch.toLowerCase()))
    );
    if (!filtered.length) {
      grid.append(el('div', '등록된 북마크가 없습니다. "+ 로컬 저장소 추가"로 저장소를 그룹별로 관리해 보세요.', 'placeholder'));
    } else {
      for (const bm of filtered) {
        const card = el('div', undefined, 'hub-card');
        const top = el('div', undefined, 'hub-card-top');
        top.append(el('strong', bm.name), el('span', bm.group, 'ref-badge'));
        const pathEl = el('div', bm.path, 'hub-card-path');
        const actions = el('div', undefined, 'hub-card-actions');
        actions.append(
          button('열기', () => { hubSection.hidden = true; void run('저장소 열기', () => openRepo(bm.path)); }, 'primary'),
          button('제거', async () => {
            const next = state.appBookmarks.filter(x => x.id !== bm.id);
            const res = await api('bookmarks', { bookmarks: next }, 'POST');
            state.appBookmarks = res.bookmarks;
            renderHub();
          })
        );
        card.append(top, pathEl, actions);
        grid.append(card);
      }
    }
    body.append(grid);
  }

  function renderHubRemote(body) {
    const bar = el('div', undefined, 'hub-bar');
    const accSel = el('select');
    if (!state.hostingAccounts.length) {
      const o = el('option', '(호스팅 계정 없음)'); o.value = ''; accSel.append(o);
    } else {
      for (const a of state.hostingAccounts) {
        const o = el('option', `${a.provider.toUpperCase()} · ${a.username}`); o.value = a.id; accSel.append(o);
      }
      if (!selectedAccountId || !state.hostingAccounts.some(a => a.id === selectedAccountId)) selectedAccountId = state.hostingAccounts[0].id;
      accSel.value = selectedAccountId;
    }
    accSel.onchange = () => { selectedAccountId = accSel.value; };

    const qInput = el('input'); qInput.type = 'search'; qInput.placeholder = '원격 저장소 검색…';
    const loadBtn = button('목록 불러오기', async () => {
      if (!selectedAccountId) { notice(new Error('먼저 호스팅 계정을 등록하세요.')); return; }
      try {
        remoteReposCache = await api('hosting-repos', { accountId: selectedAccountId, q: qInput.value });
        renderHub();
      } catch (err) { notice(err); }
    }, 'primary');
    const manageBtn = button('계정 관리…', () => void openHostingAccountsDialog());
    bar.append(accSel, qInput, loadBtn, manageBtn);
    body.append(bar);

    const grid = el('div', undefined, 'hub-grid');
    if (!remoteReposCache.length) {
      grid.append(el('div', '호스팅 계정을 선택하고 "목록 불러오기"를 클릭하세요.', 'placeholder'));
    } else {
      for (const r of remoteReposCache) {
        const card = el('div', undefined, 'hub-card');
        const top = el('div', undefined, 'hub-card-top');
        top.append(el('strong', r.name), el('span', r.private ? 'Private' : 'Public', 'ref-badge'));
        const desc = el('div', r.description || r.cloneUrl, 'hub-card-path');
        const actions = el('div', undefined, 'hub-card-actions');
        actions.append(
          button('복제 (Clone)', () => {
            dialog('원격 저장소 복제', r.cloneUrl, [
              { name: 'repo', label: '대상 폴더 경로', required: true, folder: true }
            ], async v => {
              await ST.runStreamingJob({ kind: 'clone', url: r.cloneUrl, repo: v.repo });
              hubSection.hidden = true;
              await openRepo(v.repo);
            }, '복제 시작', true);
          }, 'primary'),
          ...(r.webUrl ? [button('웹에서 보기', () => {
            if (window.electronAPI?.openExternalUrl) void window.electronAPI.openExternalUrl(r.webUrl);
            else window.open(r.webUrl, '_blank', 'noopener');
          })] : [])
        );
        card.append(top, desc, actions);
        grid.append(card);
      }
    }
    body.append(grid);
  }

  function renderHubClone(body) {
    const form = el('div', undefined, 'hub-form');
    const urlInp = el('input'); urlInp.placeholder = 'https://github.com/user/repo.git';
    const dirInp = el('input'); dirInp.placeholder = 'C:\\Projects\\my-repo';
    const dirRow = el('div', undefined, 'field-inline');
    dirRow.append(dirInp);
    if (window.electronAPI?.pickFolder) {
      dirRow.append(button('찾아보기', async () => {
        const p = await window.electronAPI.pickFolder();
        if (p) dirInp.value = p;
      }));
    }
    const submit = button('복제 시작', async () => {
      if (!urlInp.value.trim() || !dirInp.value.trim()) { notice(new Error('URL과 대상 폴더를 입력하세요.')); return; }
      try {
        await ST.runStreamingJob({ kind: 'clone', url: urlInp.value.trim(), repo: dirInp.value.trim() });
        hubSection.hidden = true;
        await openRepo(dirInp.value.trim());
      } catch (err) { notice(err); }
    }, 'primary');
    form.append(el('label', '원격 저장소 URL'), urlInp, el('label', '대상 폴더 경로'), dirRow, submit);
    body.append(form);
  }

  function renderHubCreate(body) {
    const form = el('div', undefined, 'hub-form');
    const dirInp = el('input'); dirInp.placeholder = 'C:\\Projects\\new-repo';
    const dirRow = el('div', undefined, 'field-inline');
    dirRow.append(dirInp);
    if (window.electronAPI?.pickFolder) {
      dirRow.append(button('찾아보기', async () => {
        const p = await window.electronAPI.pickFolder();
        if (p) dirInp.value = p;
      }));
    }
    const submit = button('새 저장소 생성', async () => {
      if (!dirInp.value.trim()) { notice(new Error('대상 폴더를 입력하세요.')); return; }
      await run('새 저장소 생성', async () => {
        await api('init', { repo: dirInp.value.trim() }, 'POST');
        hubSection.hidden = true;
        await openRepo(dirInp.value.trim());
      });
    }, 'primary');
    form.append(el('label', '새 저장소 폴더 경로'), dirRow, submit);
    body.append(form);
  }

  // =========================================================================
  // 6. Wire New Commands into command() and Toolbar
  // =========================================================================
  const origCommand = ST.getCommand();
  ST.setCommand(name => {
    if (name === 'options') { void openGlobalOptionsDialog(); return; }
    if (name === 'custom-actions') { void openCustomActionsDialog(); return; }
    if (name === 'hosting') { void openHostingAccountsDialog(); return; }
    if (name === 'pr') { void openPullRequest(); return; }
    origCommand(name);
  });

  // Add subtle Options/Theme quick button at the right end of toolbar
  const toolbar = document.querySelector('.toolbar');
  if (toolbar) {
    const optBtn = button('옵션', () => void openGlobalOptionsDialog());
    optBtn.prepend(icon('settings'));
    optBtn.title = '전역 앱 옵션 (테마 / 글꼴 / 자동 새로고침)';
    toolbar.append(optBtn);
  }
})();
