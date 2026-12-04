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
  // 5. SourceTree-Style New Tab Workspace (Local | Remote | Clone | Create | Add)
  // =========================================================================
  const mainEl = document.querySelector('main');
  const hubSection = el('section');
  hubSection.id = 'hub-view';
  hubSection.hidden = true;
  mainEl?.append(hubSection);

  let hubTab = 'local';
  let hubGroupFilter = '';
  let hubSearch = '';
  let hubSort = 'name';
  let remoteReposCache = [];
  let selectedAccountId = '';
  let cloneDraftUrl = '';
  let cloneDraftName = '';

  function inferRepoName(raw) {
    const cleaned = String(raw || '').trim().replace(/[\\/]+$/, '').replace(/\.git$/i, '');
    const parts = cleaned.split(/[\\/:]/).filter(Boolean);
    return parts.pop() || '';
  }

  async function registerBookmark(repoPath, name, group) {
    const cleanPath = String(repoPath || '').trim();
    if (!cleanPath) return;
    const exists = state.appBookmarks.some(b => b.path.toLowerCase() === cleanPath.toLowerCase());
    if (exists) return;
    const next = [...state.appBookmarks, { path: cleanPath, name: name || inferRepoName(cleanPath), group: group || state.bookmarkGroups[0] || '기본' }];
    try {
      const res = await api('bookmarks', { bookmarks: next }, 'POST');
      state.appBookmarks = res.bookmarks;
    } catch {}
  }

  let newTabSeq = 0;
  let newTabs = [];
  let activeNewTabId = null;

  function syncNewTabsInBar() {
    const tabs = $('tabs');
    if (!tabs) return;
    tabsObserver.disconnect();
    try {
      tabs.querySelectorAll('.new-tab-wrap, #new-tab-btn').forEach(n => n.remove());
      tabs.querySelectorAll('.tab-wrap').forEach(wrap => {
        const repoTitle = wrap.querySelector('.tab')?.title;
        wrap.classList.toggle('active', activeNewTabId === null && !!state.repo && repoTitle === state.repo);
      });
      for (const nt of newTabs) {
        const wrap = el('div', undefined, 'tab-wrap new-tab-wrap' + (nt.id === activeNewTabId ? ' active' : ''));
        wrap.dataset.newTabId = String(nt.id);
        const openBtn = button('New Tab', () => activateNewTab(nt.id), 'tab');
        openBtn.title = 'New Tab';
        const closeBtn = button('×', e => { e.stopPropagation(); closeNewTab(nt.id); }, 'tab-close');
        closeBtn.title = 'New Tab 닫기';
        closeBtn.setAttribute('aria-label', 'New Tab 닫기');
        wrap.append(openBtn, closeBtn);
        tabs.append(wrap);
      }
      let plus = $('new-tab-btn');
      if (!plus) {
        plus = button('+', () => createNewTab('local'), 'new-tab-btn');
        plus.id = 'new-tab-btn';
        plus.title = 'New Tab 열기';
      }
      tabs.append(plus);
    } finally {
      tabsObserver.observe(tabs, { childList: true });
    }
  }

  function createNewTab(initialSubTab = 'local') {
    const nt = { id: ++newTabSeq, subTab: initialSubTab };
    newTabs.push(nt);
    activateNewTab(nt.id);
  }

  function activateNewTab(id) {
    const nt = newTabs.find(t => t.id === id);
    if (!nt) return;
    activeNewTabId = id;
    hubTab = nt.subTab;
    document.body.classList.add('hub-mode');
    $('empty').hidden = true;
    $('status-view').hidden = true;
    $('history-view').hidden = true;
    if ($('search-view')) $('search-view').hidden = true;
    hubSection.hidden = false;
    syncNewTabsInBar();
    renderHub();
    if (state.token) void hydrateAppStore().then(() => { if (activeNewTabId === id && !hubSection.hidden) renderHub(); });
  }

  function closeNewTab(id) {
    const idx = newTabs.findIndex(t => t.id === id);
    if (idx < 0) return;
    newTabs.splice(idx, 1);
    if (activeNewTabId === id) {
      if (newTabs.length) {
        const fallback = newTabs[Math.min(idx, newTabs.length - 1)];
        activateNewTab(fallback.id);
        return;
      }
      activeNewTabId = null;
      if (state.repo) {
        document.body.classList.remove('hub-mode');
        hubSection.hidden = true;
        showView(state.view || 'status');
      } else {
        createNewTab('local');
        return;
      }
    }
    syncNewTabsInBar();
  }

  function consumeActiveNewTab() {
    if (activeNewTabId !== null) {
      newTabs = newTabs.filter(t => t.id !== activeNewTabId);
      activeNewTabId = null;
    }
    document.body.classList.remove('hub-mode');
    hubSection.hidden = true;
    syncNewTabsInBar();
  }

  function enterHubMode(initialTab = 'local') {
    if (activeNewTabId !== null) {
      const cur = newTabs.find(t => t.id === activeNewTabId);
      if (cur) { cur.subTab = initialTab; activateNewTab(cur.id); return; }
    }
    createNewTab(initialTab);
  }

  function exitHubMode() {
    if (activeNewTabId !== null) closeNewTab(activeNewTabId);
    else if (state.repo) {
      document.body.classList.remove('hub-mode');
      hubSection.hidden = true;
      showView(state.view || 'status');
      syncNewTabsInBar();
    }
  }

  const tabsObserver = new MutationObserver(() => {
    syncNewTabsInBar();
  });
  if ($('tabs')) {
    tabsObserver.observe($('tabs'), { childList: true });
    syncNewTabsInBar();
  }

  // Automatically show unified Local Repositories hub whenever 0 repos are active (startup & after closing last tab)
  const emptyEl = $('empty');
  if (emptyEl) {
    new MutationObserver(() => {
      if (!emptyEl.hidden && !state.repo) enterHubMode('local');
    }).observe(emptyEl, { attributes: true, attributeFilter: ['hidden'] });
  }
  // Show default Local Repositories screen immediately if no saved tabs exist (zero flash of legacy #empty)
  let hasSavedTabs = false;
  try { hasSavedTabs = JSON.parse(localStorage.getItem('sourcetree-node.repositories') || '[]').length > 0; } catch {}
  if (!hasSavedTabs && !new URL(location.href).searchParams.get('repo')) {
    createNewTab('local');
  } else {
    setTimeout(() => {
      if (!state.repo && !state.busy && hubSection.hidden) createNewTab('local');
    }, 350);
  }

  // Exit hub mode when any repo is opened or view switched
  const origShowView = ST.showView;
  ST.showView = view => {
    if (state.repo) {
      activeNewTabId = null;
      document.body.classList.remove('hub-mode');
      hubSection.hidden = true;
      syncNewTabsInBar();
    }
    origShowView(view);
  };
  document.querySelectorAll('[data-view]').forEach(btn => btn.addEventListener('click', () => {
    if (state.repo) {
      activeNewTabId = null;
      document.body.classList.remove('hub-mode');
      hubSection.hidden = true;
      syncNewTabsInBar();
    }
  }));
  $('tabs')?.addEventListener('click', event => {
    const repoTab = event.target.closest('.tab-wrap:not(.new-tab-wrap) .tab');
    if (repoTab && state.repo) {
      activeNewTabId = null;
      document.body.classList.remove('hub-mode');
      hubSection.hidden = true;
      showView(state.view || 'status');
      syncNewTabsInBar();
    }
  });

  function renderHub() {
    hubSection.replaceChildren();
    const curNewTab = newTabs.find(t => t.id === activeNewTabId);
    if (curNewTab) curNewTab.subTab = hubTab;
    const nav = el('div', undefined, 'hub-nav st-newtab-nav');
    const tabsDef = [
      ['local', '로컬 저장소'],
      ['remote', '원격 저장소'],
      ['clone', '복제 (Clone)'],
      ['create', '생성 (Create)'],
      ['add', '추가 (Add)']
    ];
    for (const [id, label] of tabsDef) {
      const b = button(label, () => {
        hubTab = id;
        const active = newTabs.find(t => t.id === activeNewTabId);
        if (active) active.subTab = id;
        renderHub();
      }, 'hub-tab st-newtab-tab' + (hubTab === id ? ' active' : ''));
      nav.append(b);
    }
    if (state.repo) nav.append(button('저장소로 돌아가기 ×', exitHubMode, 'hub-close'));

    const body = el('div', undefined, 'hub-body');
    if (hubTab === 'local') renderHubLocal(body);
    else if (hubTab === 'remote') renderHubRemote(body);
    else if (hubTab === 'clone') renderHubClone(body);
    else if (hubTab === 'create') renderHubCreate(body);
    else renderHubAdd(body);

    hubSection.append(nav, body);
  }

  function renderHubLocal(body) {
    const bar = el('div', undefined, 'hub-bar');
    const search = el('input'); search.type = 'search'; search.placeholder = '로컬 저장소 검색…'; search.value = hubSearch;
    search.oninput = () => { hubSearch = search.value; renderHub(); };

    const groupSel = el('select');
    const allOpt = el('option', '모든 폴더'); allOpt.value = ''; groupSel.append(allOpt);
    for (const g of state.bookmarkGroups) { const o = el('option', g); o.value = g; groupSel.append(o); }
    groupSel.value = hubGroupFilter;
    groupSel.onchange = () => { hubGroupFilter = groupSel.value; renderHub(); };

    const sortSel = el('select');
    for (const [v, l] of [['name', '이름순'], ['path', '경로순']]) { const o = el('option', l); o.value = v; sortSel.append(o); }
    sortSel.value = hubSort;
    sortSel.onchange = () => { hubSort = sortSel.value; renderHub(); };

    const addGroupBtn = button('+ 새 폴더', () => {
      dialog('새 북마크 폴더', '저장소를 분류할 새 폴더 이름을 입력하세요.', [{ name: 'group', label: '폴더 이름', required: true }], async v => {
        const res = await api('bookmarks', { bookmarkGroups: [...state.bookmarkGroups, v.group] }, 'POST');
        state.bookmarkGroups = res.bookmarkGroups;
        renderHub();
      }, '추가', true);
    });

    bar.append(search, groupSel, sortSel, addGroupBtn);
    body.append(bar);

    const filtered = state.appBookmarks
      .filter(b =>
        (!hubGroupFilter || b.group === hubGroupFilter) &&
        (!hubSearch || b.name.toLowerCase().includes(hubSearch.toLowerCase()) || b.path.toLowerCase().includes(hubSearch.toLowerCase()))
      )
      .sort((a, b) => (hubSort === 'path' ? a.path.localeCompare(b.path) : a.name.localeCompare(b.name)));

    const visibleGroups = hubGroupFilter
      ? state.bookmarkGroups.filter(g => g === hubGroupFilter)
      : state.bookmarkGroups;
    const hasCustomFolders = state.bookmarkGroups.some(g => g !== '기본');

    if (!filtered.length && !hasCustomFolders && !hubSearch) {
      const hero = el('div', undefined, 'st-empty-hero');
      const heroImg = el('img', undefined, 'empty-app-icon'); heroImg.src = '/icon.svg'; heroImg.alt = 'SourceTleem';
      const title = el('h2', '저장소에서 시작하세요');
      const desc = el('p', '원격 저장소를 복제(Clone)하거나, 새 Git 저장소를 생성(Create)하거나, 기존 로컬 저장소를 추가(Add)할 수 있습니다.');
      const cta = el('div', undefined, 'st-empty-actions');
      cta.append(
        button('복제 (Clone)', () => { hubTab = 'clone'; renderHub(); }, 'primary'),
        button('새 저장소 생성 (Create)', () => { hubTab = 'create'; renderHub(); }),
        button('기존 저장소 추가 (Add)', () => { hubTab = 'add'; renderHub(); }),
        button('원격 저장소 (Remote)', () => { hubTab = 'remote'; renderHub(); })
      );
      hero.append(heroImg, title, desc, cta);
      body.append(hero);
      return;
    }

    const headerBanner = el('div', undefined, 'st-local-banner');
    const bannerImg = el('img', undefined, 'st-banner-icon'); bannerImg.src = '/icon.svg'; bannerImg.alt = 'SourceTleem';
    const bannerText = el('div');
    bannerText.append(el('strong', '저장소에서 시작하세요'), el('span', '폴더별로 로컬 저장소를 정리하거나 상단 탭에서 복제·생성·추가하세요.'));
    headerBanner.append(bannerImg, bannerText);
    body.append(headerBanner);

    const groupsToRender = [...visibleGroups];
    for (const bm of filtered) {
      if (!groupsToRender.includes(bm.group)) groupsToRender.push(bm.group);
    }

    const folderList = el('div', undefined, 'st-folder-list');
    for (const groupName of groupsToRender) {
      const groupItems = filtered.filter(b => (b.group || '기본') === groupName);
      if (hubSearch && !groupItems.length) continue;

      const details = el('details', undefined, 'st-folder-group');
      details.open = true;
      const summary = el('summary', undefined, 'st-folder-summary');
      const labelSpan = el('span', `📁 ${groupName} (${groupItems.length})`, 'st-folder-title');
      const folderActions = el('span', undefined, 'st-folder-actions');

      if (groupName !== '기본') {
        folderActions.append(
          button('이름 변경', e => {
            e.preventDefault(); e.stopPropagation();
            dialog('폴더 이름 변경', `'${groupName}' 폴더의 새 이름을 입력하세요.`, [
              { name: 'newName', label: '새 폴더 이름', value: groupName, required: true }
            ], async v => {
              const renamed = v.newName.trim();
              if (!renamed || renamed === groupName) return;
              const nextGroups = state.bookmarkGroups.map(g => g === groupName ? renamed : g);
              const nextBookmarks = state.appBookmarks.map(b => b.group === groupName ? { ...b, group: renamed } : b);
              const res = await api('bookmarks', { bookmarkGroups: nextGroups, bookmarks: nextBookmarks }, 'POST');
              state.bookmarkGroups = res.bookmarkGroups;
              state.appBookmarks = res.bookmarks;
              if (hubGroupFilter === groupName) hubGroupFilter = renamed;
              renderHub();
            }, '변경', true);
          }, 'small-btn'),
          button('폴더 삭제', e => {
            e.preventDefault(); e.stopPropagation();
            confirmAction(
              '폴더 삭제',
              `'${groupName}' 폴더를 삭제합니다.\n이 폴더 안에 있던 저장소 북마크는 삭제되지 않고 '기본' 폴더로 이동합니다.`,
              async () => {
                const nextGroups = state.bookmarkGroups.filter(g => g !== groupName);
                if (!nextGroups.length) nextGroups.push('기본');
                const fallbackGroup = nextGroups[0];
                const nextBookmarks = state.appBookmarks.map(b => b.group === groupName ? { ...b, group: fallbackGroup } : b);
                const res = await api('bookmarks', { bookmarkGroups: nextGroups, bookmarks: nextBookmarks }, 'POST');
                state.bookmarkGroups = res.bookmarkGroups;
                state.appBookmarks = res.bookmarks;
                if (hubGroupFilter === groupName) hubGroupFilter = '';
                renderHub();
              }
            );
          }, 'small-btn danger')
        );
      }

      summary.append(labelSpan, folderActions);
      details.append(summary);

      const content = el('div', undefined, 'st-folder-body');
      if (!groupItems.length) {
        content.append(el('div', '이 폴더에 등록된 저장소가 없습니다.', 'placeholder'));
      } else {
        const grid = el('div', undefined, 'hub-grid');
        for (const bm of groupItems) {
          const card = el('div', undefined, 'hub-card');
          const top = el('div', undefined, 'hub-card-top');
          top.append(el('strong', bm.name));
          if (state.bookmarkGroups.length > 1) {
            const moveSel = el('select', undefined, 'st-folder-move');
            moveSel.title = '저장소 폴더 이동';
            for (const g of state.bookmarkGroups) {
              const o = el('option', g); o.value = g; moveSel.append(o);
            }
            moveSel.value = bm.group || '기본';
            moveSel.onclick = e => e.stopPropagation();
            moveSel.onchange = async e => {
              e.stopPropagation();
              const next = state.appBookmarks.map(x => x.id === bm.id ? { ...x, group: moveSel.value } : x);
              const res = await api('bookmarks', { bookmarks: next }, 'POST');
              state.appBookmarks = res.bookmarks;
              renderHub();
            };
            top.append(moveSel);
          } else {
            top.append(el('span', bm.group, 'ref-badge'));
          }
          const pathEl = el('div', bm.path, 'hub-card-path');
          const actions = el('div', undefined, 'hub-card-actions');
          actions.append(
            button('열기', () => {
              consumeActiveNewTab();
              void run('저장소 열기', () => openRepo(bm.path));
            }, 'primary'),
            button('제거', async () => {
              const next = state.appBookmarks.filter(x => x.id !== bm.id);
              const res = await api('bookmarks', { bookmarks: next }, 'POST');
              state.appBookmarks = res.bookmarks;
              renderHub();
            })
          );
          card.ondblclick = () => {
            consumeActiveNewTab();
            void run('저장소 열기', () => openRepo(bm.path));
          };
          card.append(top, pathEl, actions);
          grid.append(card);
        }
        content.append(grid);
      }
      details.append(content);
      folderList.append(details);
    }
    body.append(folderList);
  }

  function renderHubRemote(body) {
    const bar = el('div', undefined, 'hub-bar');
    const accSel = el('select');
    if (!state.hostingAccounts.length) {
      const o = el('option', '(등록된 호스팅 계정 없음)'); o.value = ''; accSel.append(o);
    } else {
      for (const a of state.hostingAccounts) {
        const o = el('option', `${a.provider.toUpperCase()} · ${a.username}`); o.value = a.id; accSel.append(o);
      }
      if (!selectedAccountId || !state.hostingAccounts.some(a => a.id === selectedAccountId)) selectedAccountId = state.hostingAccounts[0].id;
      accSel.value = selectedAccountId;
    }
    accSel.onchange = () => { selectedAccountId = accSel.value; };

    const qInput = el('input'); qInput.type = 'search'; qInput.placeholder = '원격 저장소 검색…';
    const loadBtn = button('새로고침', async () => {
      if (!selectedAccountId) { notice(new Error('먼저 호스팅 계정을 추가하세요.')); return; }
      try {
        remoteReposCache = await api('hosting-repos', { accountId: selectedAccountId, q: qInput.value });
        renderHub();
      } catch (err) { notice(err); }
    }, 'primary');
    const manageBtn = button('+ 계정 추가 / 관리', () => void openHostingAccountsDialog());
    bar.append(accSel, qInput, loadBtn, manageBtn);
    body.append(bar);

    if (!state.hostingAccounts.length) {
      const hero = el('div', undefined, 'st-empty-hero');
      hero.append(
        el('h2', '연결된 호스팅 계정이 없습니다'),
        el('p', 'GitHub, GitLab 또는 Bitbucket 계정을 추가하면 원격 저장소 목록을 바로 검색하고 복제할 수 있습니다.'),
        button('호스팅 계정 추가', () => void openHostingAccountsDialog(), 'primary')
      );
      body.append(hero);
      return;
    }

    const grid = el('div', undefined, 'hub-grid');
    if (!remoteReposCache.length) {
      grid.append(el('div', '상단의 "새로고침" 버튼을 눌러 원격 저장소 목록을 불러오세요.', 'placeholder'));
    } else {
      for (const r of remoteReposCache) {
        const card = el('div', undefined, 'hub-card');
        const top = el('div', undefined, 'hub-card-top');
        top.append(el('strong', r.name), el('span', r.private ? 'Private' : 'Public', 'ref-badge'));
        const desc = el('div', r.description || r.cloneUrl, 'hub-card-path');
        const actions = el('div', undefined, 'hub-card-actions');
        actions.append(
          button('클론 (Clone)', () => {
            cloneDraftUrl = r.cloneUrl;
            cloneDraftName = inferRepoName(r.name);
            hubTab = 'clone';
            renderHub();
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

  function makeGroupSelect() {
    const sel = el('select');
    for (const g of state.bookmarkGroups) { const o = el('option', g); o.value = g; sel.append(o); }
    return sel;
  }

  function renderHubClone(body) {
    const form = el('div', undefined, 'hub-form st-form');
    form.append(el('h3', '저장소 복제 (Clone)'));
    const urlInp = el('input'); urlInp.placeholder = 'https://github.com/user/repository.git 또는 git@github.com:user/repository.git'; urlInp.value = cloneDraftUrl;
    const dirInp = el('input'); dirInp.placeholder = 'C:\\Projects\\repository';
    const nameInp = el('input'); nameInp.placeholder = '저장소 표시 이름'; nameInp.value = cloneDraftName;
    const groupSel = makeGroupSelect();

    urlInp.oninput = () => {
      cloneDraftUrl = urlInp.value;
      const guessed = inferRepoName(urlInp.value);
      if (guessed && !nameInp.dataset.edited) nameInp.value = guessed;
    };
    nameInp.oninput = () => { nameInp.dataset.edited = '1'; cloneDraftName = nameInp.value; };

    const dirRow = el('div', undefined, 'field-inline');
    dirRow.append(dirInp);
    if (window.electronAPI?.pickFolder) {
      dirRow.append(button('탐색', async () => {
        const p = await window.electronAPI.pickFolder();
        if (p) {
          const guessed = nameInp.value.trim() || inferRepoName(urlInp.value);
          dirInp.value = guessed && !p.toLowerCase().endsWith(guessed.toLowerCase()) ? `${p}\\${guessed}` : p;
        }
      }));
    }

    const adv = el('details', undefined, 'st-advanced');
    adv.append(el('summary', '고급 옵션'));
    const branchInp = el('input'); branchInp.placeholder = '체크아웃 브랜치 (비워두면 원격 기본 브랜치)';
    const subLabel = el('label', undefined, 'st-check-row');
    const subBox = el('input'); subBox.type = 'checkbox'; subBox.checked = false;
    subLabel.append(subBox, document.createTextNode(' 서브모듈 재귀 복제 (--recurse-submodules)'));
    adv.append(el('label', '체크아웃 브랜치'), branchInp, subLabel);

    const actions = el('div', undefined, 'st-form-actions');
    const submit = button('클론', async () => {
      const url = urlInp.value.trim(), dest = dirInp.value.trim();
      if (!url || !dest) { notice(new Error('원본 경로(URL)와 목적지 경로를 입력하세요.')); return; }
      try {
        await ST.runStreamingJob({ kind: 'clone', url, repo: dest, branch: branchInp.value.trim(), recurseSubmodules: subBox.checked });
        await registerBookmark(dest, nameInp.value.trim() || inferRepoName(url), groupSel.value);
        cloneDraftUrl = ''; cloneDraftName = '';
        consumeActiveNewTab();
        await openRepo(dest);
      } catch (err) { notice(err); }
    }, 'primary');
    actions.append(submit);

    form.append(
      el('label', '원본 경로 / URL'), urlInp,
      el('label', '목적지 경로'), dirRow,
      el('label', '이름'), nameInp,
      el('label', '로컬 폴더 (북마크 그룹)'), groupSel,
      adv,
      actions
    );
    body.append(form);
  }

  function renderHubCreate(body) {
    const form = el('div', undefined, 'hub-form st-form');
    form.append(el('h3', '새 로컬 저장소 생성 (Create)'));
    const dirInp = el('input'); dirInp.placeholder = 'C:\\Projects\\new-repository';
    const nameInp = el('input'); nameInp.placeholder = '저장소 표시 이름';
    const typeSel = el('select');
    const gitOpt = el('option', 'Git'); gitOpt.value = 'git'; typeSel.append(gitOpt);
    typeSel.disabled = true;
    const groupSel = makeGroupSelect();

    dirInp.oninput = () => {
      const guessed = inferRepoName(dirInp.value);
      if (guessed && !nameInp.dataset.edited) nameInp.value = guessed;
    };
    nameInp.oninput = () => { nameInp.dataset.edited = '1'; };

    const dirRow = el('div', undefined, 'field-inline');
    dirRow.append(dirInp);
    if (window.electronAPI?.pickFolder) {
      dirRow.append(button('탐색', async () => {
        const p = await window.electronAPI.pickFolder();
        if (p) {
          dirInp.value = p;
          if (!nameInp.dataset.edited) nameInp.value = inferRepoName(p);
        }
      }));
    }

    const actions = el('div', undefined, 'st-form-actions');
    const submit = button('생성', async () => {
      const dest = dirInp.value.trim();
      if (!dest) { notice(new Error('목적지 경로를 입력하세요.')); return; }
      await run('새 저장소 생성', async () => {
        await api('init', { repo: dest }, 'POST');
        await registerBookmark(dest, nameInp.value.trim() || inferRepoName(dest), groupSel.value);
        consumeActiveNewTab();
        await openRepo(dest);
      });
    }, 'primary');
    actions.append(submit);

    form.append(
      el('label', '목적지 경로'), dirRow,
      el('label', '이름'), nameInp,
      el('label', '유형'), typeSel,
      el('label', '로컬 폴더 (북마크 그룹)'), groupSel,
      actions
    );
    body.append(form);
  }

  function renderHubAdd(body) {
    const form = el('div', undefined, 'hub-form st-form');
    form.append(el('h3', '기존 로컬 저장소 추가 (Add)'));
    const dirInp = el('input'); dirInp.placeholder = 'C:\\Projects\\existing-git-repo';
    const nameInp = el('input'); nameInp.placeholder = '저장소 표시 이름';
    const groupSel = makeGroupSelect();

    dirInp.oninput = () => {
      const guessed = inferRepoName(dirInp.value);
      if (guessed && !nameInp.dataset.edited) nameInp.value = guessed;
    };
    nameInp.oninput = () => { nameInp.dataset.edited = '1'; };

    const dirRow = el('div', undefined, 'field-inline');
    dirRow.append(dirInp);
    if (window.electronAPI?.pickFolder) {
      dirRow.append(button('탐색', async () => {
        const p = await window.electronAPI.pickFolder();
        if (p) {
          dirInp.value = p;
          if (!nameInp.dataset.edited) nameInp.value = inferRepoName(p);
        }
      }));
    }

    const actions = el('div', undefined, 'st-form-actions');
    const submit = button('추가', async () => {
      const dest = dirInp.value.trim();
      if (!dest) { notice(new Error('작업 복사 경로를 입력하세요.')); return; }
      await run('저장소 추가', async () => {
        await openRepo(dest);
        await registerBookmark(state.repo || dest, nameInp.value.trim() || inferRepoName(dest), groupSel.value);
        consumeActiveNewTab();
      });
    }, 'primary');
    actions.append(submit);

    form.append(
      el('label', '작업 복사 경로'), dirRow,
      el('label', '이름'), nameInp,
      el('label', '로컬 폴더 (북마크 그룹)'), groupSel,
      actions
    );
    body.append(form);
  }

  // =========================================================================
  // 5.5 GitHub Releases Auto-Updater (electron-updater)
  // =========================================================================
  let latestUpdateState = { state: 'idle' };
  let updateDialogElements = null;

  function ensureFooterUpdatePill(version) {
    const footer = document.querySelector('footer');
    if (!footer) return;
    let pill = $('update-pill');
    if (!pill) {
      pill = button('', () => void openCheckUpdateDialog(false), 'update-pill');
      pill.id = 'update-pill';
      $('engine-label')?.before(pill);
    }
    pill.textContent = `⬆ 새 버전 v${version} 업데이트`;
    pill.hidden = false;
  }

  function renderUpdateDialogState(payload) {
    latestUpdateState = payload || latestUpdateState;
    if (payload?.state === 'available' || payload?.state === 'downloaded') {
      ensureFooterUpdatePill(payload.version);
    }
    if (!updateDialogElements || !$('action-dialog').open) return;
    const { statusText, progressEl, actionRow } = updateDialogElements;
    actionRow.replaceChildren();
    progressEl.hidden = true;
    $('dialog-error').textContent = '';

    if (payload.state === 'checking') {
      statusText.textContent = 'GitHub Releases에서 최신 버전을 확인하는 중…';
    } else if (payload.state === 'up-to-date') {
      statusText.textContent = `현재 최신 버전(v${payload.currentVersion || ''})을 사용 중입니다.`;
    } else if (payload.state === 'available') {
      statusText.textContent = `새 버전 v${payload.version}이(가) 출시되었습니다! (현재: v${payload.currentVersion || ''})`;
      actionRow.append(button('지금 다운로드', async () => {
        try { await window.electronAPI.downloadUpdate(); } catch (err) { $('dialog-error').textContent = err.message; }
      }, 'primary'));
      if (payload.releasesUrl) {
        actionRow.append(button('릴리즈 노트 보기', () => void window.electronAPI?.openExternalUrl?.(payload.releasesUrl)));
      }
    } else if (payload.state === 'downloading') {
      statusText.textContent = `업데이트 다운로드 중… ${payload.percent || 0}%`;
      progressEl.hidden = false;
      progressEl.value = payload.percent || 0;
    } else if (payload.state === 'downloaded') {
      statusText.textContent = `v${payload.version} 다운로드 완료! 재시작하면 자동으로 설치됩니다.`;
      actionRow.append(button('재시작 및 설치', async () => {
        try { await window.electronAPI.installUpdate(); } catch (err) { $('dialog-error').textContent = err.message; }
      }, 'primary'));
    } else if (payload.state === 'dev-mode') {
      statusText.textContent = payload.message || '설치 버전(Setup.exe)에서 자동 업데이트가 동작합니다.';
      if (payload.releasesUrl) {
        actionRow.append(button('GitHub Releases 열기', () => void window.electronAPI?.openExternalUrl?.(payload.releasesUrl), 'primary'));
      }
    } else if (payload.state === 'error') {
      statusText.textContent = '업데이트 확인 중 오류가 발생했습니다.';
      $('dialog-error').textContent = payload.message || '';
      if (payload.releasesUrl) {
        actionRow.append(button('GitHub Releases에서 직접 받기', () => void window.electronAPI?.openExternalUrl?.(payload.releasesUrl)));
      }
    }
  }

  window.electronAPI?.onUpdateStatus?.(renderUpdateDialogState);

  async function openCheckUpdateDialog(triggerCheck = true) {
    let info = { name: 'SourceTleem', version: '0.1.7', releasesUrl: 'https://github.com/cruel-32/sourcetleem/releases/latest' };
    try { info = await api('app-version'); } catch {}
    dialog(
      '업데이트 확인 (GitHub Releases)',
      `현재 버전: v${info.version}\nGitHub Releases(cruel-32/sourcetleem)에서 새 버전을 확인하고 자동 설치합니다.`,
      [],
      () => {},
      '닫기',
      true
    );
    const statusText = el('div', '업데이트 상태를 준비 중…', 'update-status-text');
    const progressEl = el('progress', undefined, 'update-progress');
    progressEl.max = 100; progressEl.value = 0; progressEl.hidden = true;
    const actionRow = el('div', undefined, 'update-action-row');
    $('dialog-fields').append(statusText, progressEl, actionRow);
    updateDialogElements = { statusText, progressEl, actionRow };

    if (!window.electronAPI?.checkForUpdates) {
      renderUpdateDialogState({ state: 'dev-mode', currentVersion: info.version, releasesUrl: info.releasesUrl, message: '웹 브라우저 모드에서는 자동 업데이트를 지원하지 않습니다. 데스크톱 설치 버전을 사용하세요.' });
      return;
    }
    if (!triggerCheck && ['available', 'downloading', 'downloaded'].includes(latestUpdateState.state)) {
      renderUpdateDialogState(latestUpdateState);
      return;
    }
    renderUpdateDialogState({ state: 'checking', currentVersion: info.version });
    try {
      await window.electronAPI.checkForUpdates();
    } catch (err) {
      renderUpdateDialogState({ state: 'error', message: err.message, releasesUrl: info.releasesUrl });
    }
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
    if (name === 'check-update') { void openCheckUpdateDialog(); return; }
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
