'use strict';
(() => {
  const ST = window.SourceTleem;
  if (!ST) return;
  const { $, state, api, mutate, refresh, dialog, confirmAction, notice, run, el, button, icon, svgNode, placeholder, pathsFor } = ST;

  // =========================================================================
  // 0. SourceTleem Custom Brand Icon (Header / Native Menu / Empty State)
  // =========================================================================
  const brandWordmark = document.querySelector('header .brand-wordmark');
  if (brandWordmark && !brandWordmark.querySelector('.brand-app-icon')) {
    const img = el('img', undefined, 'brand-app-icon');
    img.src = '/icon.svg'; img.alt = '';
    brandWordmark.prepend(img);
  }
  const nativeMenu = document.querySelector('.native-menu');
  if (nativeMenu && !nativeMenu.querySelector('.brand-app-icon')) {
    const img = el('img', undefined, 'brand-app-icon');
    img.src = '/icon.svg'; img.alt = 'SourceTleem';
    img.style.margin = '3px 6px 3px 4px';
    nativeMenu.prepend(img);
  }
  const emptyIcon = document.querySelector('.empty-icon');
  if (emptyIcon) {
    const img = el('img', undefined, 'empty-app-icon');
    img.src = '/icon.svg'; img.alt = 'SourceTleem';
    emptyIcon.replaceChildren(img);
  }

  // =========================================================================
  // 1. SourceTree-style Toolbar Notification Badges (Push ahead, Pull behind, Commit count)
  // =========================================================================
  function ensureBadge(cmdName, variant) {
    const btn = document.querySelector(`.toolbar button[data-command="${cmdName}"]`);
    if (!btn) return null;
    btn.classList.add('has-badge-slot');
    let badge = btn.querySelector('.toolbar-badge');
    if (!badge) {
      badge = el('span', '', `toolbar-badge badge-${variant}`);
      badge.hidden = true;
      btn.append(badge);
    }
    return badge;
  }

  function updateToolbarBadges() {
    const ahead = Number(state.status?.ahead || 0);
    const behind = Number(state.status?.behind || 0);
    // SourceTree Commit badge counts tracked/staged modifications only (excluding untracked '?'/'U' files)
    const trackedChanges = (state.status?.files || []).filter(f => !(f.index === '?' && f.worktree === '?')).length;

    const setBadge = (cmd, count, variant, title) => {
      const badge = ensureBadge(cmd, variant);
      if (!badge) return;
      if (state.repo && count > 0) {
        badge.textContent = count > 99 ? '99+' : String(count);
        badge.hidden = false;
        badge.title = title;
      } else {
        badge.textContent = '';
        badge.hidden = true;
      }
    };

    setBadge('push', ahead, 'push', `푸시 대기 중인 커밋 ${ahead}개`);
    setBadge('pull', behind, 'pull', `가져올 원격 커밋 ${behind}개`);
    setBadge('commit', trackedChanges, 'commit', `커밋 대기 중인 추적/스테이지 변경 ${trackedChanges}개`);
  }

  // Observe #branch-summary and #change-count changes so badges stay 100% live after every refresh/status render
  for (const id of ['branch-summary', 'change-count']) {
    const node = $(id);
    if (node) {
      new MutationObserver(updateToolbarBadges).observe(node, { childList: true, characterData: true, subtree: true });
    }
  }
  updateToolbarBadges();

  // =========================================================================
  // 2. Terminal Toolbar Button (Git Bash / PowerShell)
  // =========================================================================
  const toolbar = document.querySelector('.toolbar');
  if (toolbar && window.electronAPI?.openTerminal) {
    const termBtn = button('터미널', () => {
      if (!state.repo) return;
      void window.electronAPI.openTerminal(state.repo).catch(notice);
    });
    termBtn.dataset.command = 'terminal';
    const termSvg = svgNode('svg', { viewBox: '0 0 24 24', width: 22, height: 22, class: 'ui-icon', 'aria-hidden': 'true' });
    termSvg.append(svgNode('path', { d: 'M4 5h16v14H4zM8 10l3 2.5L8 15m5 0h3', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    termBtn.prepend(termSvg);
    const explorerBtn = toolbar.querySelector('[data-command="explorer"]');
    if (explorerBtn) explorerBtn.after(termBtn);
    else toolbar.append(termBtn);
  }

  // =========================================================================
  // 3. Commit Template Auto-Load Helper (commit.template)
  // =========================================================================
  const commitHeading = document.querySelector('.commit-heading');
  if (commitHeading) {
    const tplBtn = button('템플릿', () => {
      const tpl = state.config?.commitTemplate;
      if (!tpl) { notice(new Error('이 저장소에 commit.template이 설정되어 있지 않습니다.')); return; }
      $('commit-message').value = tpl;
      ST.saveDraft();
      $('commit-message').focus();
    }, 'small-btn');
    tplBtn.title = 'Git commit.template 불러오기';
    const recentSel = $('recent-messages');
    if (recentSel) recentSel.before(tplBtn);
    else commitHeading.append(tplBtn);
  }

  // =========================================================================
  // 3.5 Undo Last Commit (VS Code style: git reset --soft HEAD~1 + restore message)
  // =========================================================================
  function undoLastCommitUI() {
    if (!state.repo || state.busy) return;
    if (state.status?.unborn) {
      notice(new Error('취소할 커밋이 없습니다.'));
      return;
    }
    confirmAction(
      '마지막 커밋 취소',
      '가장 최근 커밋을 취소합니다 (git reset --soft HEAD~1).\n변경된 파일들은 스테이지에 그대로 유지되며, 커밋 메시지가 입력창에 복원됩니다.\n이미 원격에 푸시한 공유 커밋인지 확인하세요.',
      async () => {
        const res = await api('undo-last-commit', {}, 'POST');
        if (res?.message) {
          $('commit-message').value = res.message;
          ST.saveDraft();
        }
        ST.showView('status');
        await refresh();
        $('commit-message')?.focus();
      }
    );
  }
  const commitActionsBar = document.querySelector('.commit-actions');
  if (commitActionsBar && !commitActionsBar.querySelector('.undo-commit-btn')) {
    const undoBtn = button('마지막 커밋 취소', undoLastCommitUI, 'undo-commit-btn');
    undoBtn.title = '마지막 커밋을 취소하고 변경 사항을 스테이지에 유지합니다 (Undo Last Commit)';
    const optBtn = commitActionsBar.querySelector('.commit-options');
    if (optBtn) optBtn.before(undoBtn);
    else $('commit-submit')?.before(undoBtn);
  }

  // =========================================================================
  // 4. Drag-and-Drop File Staging / Unstaging
  // =========================================================================
  function wireDragContainer(containerId, isStagedContainer) {
    const elBox = $(containerId);
    if (!elBox) return;

    const markRows = () => {
      elBox.querySelectorAll('.file-row').forEach(row => {
        if (row.dataset.dndWired) return;
        row.dataset.dndWired = '1';
        row.draggable = true;
        row.addEventListener('dragstart', e => {
          const name = row.querySelector('.file-name')?.textContent;
          if (!name) return;
          e.dataTransfer.setData('application/x-sourcetleem-file', JSON.stringify({ path: name, fromStaged: isStagedContainer }));
          e.dataTransfer.effectAllowed = 'move';
        });
      });
    };
    new MutationObserver(markRows).observe(elBox, { childList: true, subtree: true });
    markRows();

    elBox.addEventListener('dragover', e => {
      if (e.dataTransfer.types.includes('application/x-sourcetleem-file')) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        elBox.classList.add('drop-active');
      }
    });
    elBox.addEventListener('dragleave', () => elBox.classList.remove('drop-active'));
    elBox.addEventListener('drop', e => {
      elBox.classList.remove('drop-active');
      const raw = e.dataTransfer.getData('application/x-sourcetleem-file');
      if (!raw) return;
      e.preventDefault();
      try {
        const { path: filePath, fromStaged } = JSON.parse(raw);
        if (fromStaged === isStagedContainer) return;
        const file = (state.status.files || []).find(f => f.path === filePath);
        if (!file) return;
        const action = isStagedContainer ? 'stage' : 'unstage';
        void run(isStagedContainer ? '스테이지 올리기' : '스테이지 내리기', () => mutate(action, { paths: pathsFor([file]) }));
      } catch {}
    });
  }
  wireDragContainer('staged-files', true);
  wireDragContainer('unstaged-files', false);

  // =========================================================================
  // 5. Hunk & Line-Level Discard on Unstaged Working Diff
  // =========================================================================
  const prevRenderDiff = ST.getRenderDiff();
  ST.setRenderDiff((target, text) => {
    prevRenderDiff(target, text);
    if (target.id !== 'working-diff' || !text || !state.selection || state.selection.staged) return;
    if (state.diffOpts?.viewMode === 'split') return;
    const selection = state.selection;
    const file = (state.status.files || []).find(f => f.path === selection.path);
    if (!file || file.conflicted || file.originalPath || file.index === '?' || /^(new file|deleted file|rename |copy |Binary)/m.test(text)) return;

    const lines = String(text).split('\n');
    const starts = [];
    lines.forEach((l, idx) => { if (l.startsWith('@@ ')) starts.push(idx); });
    if (!starts.length) return;
    const header = lines.slice(0, starts[0]).join('\n') + '\n';
    const allRows = [...target.querySelectorAll('.diff-line')];

    starts.forEach((startIdx, hunkIdx) => {
      const endIdx = starts[hunkIdx + 1] ?? lines.length;
      const hunkLines = lines.slice(startIdx, endIdx);
      const hunkRow = allRows[startIdx];
      if (!hunkRow) return;

      const fullHunkPatch = header + hunkLines.join('\n').replace(/\n*$/, '\n');
      const discardHunkBtn = button('이 블록 폐기', () => {
        confirmAction('변경 블록 폐기', `${selection.path}의 이 변경 블록을 작업 디렉터리에서 폐기합니다. 복구할 수 없습니다.`, () => mutate('discard-patch', { patch: fullHunkPatch }));
      }, 'hunk-action hunk-discard-btn');
      hunkRow.append(discardHunkBtn);

      const discardLinesBtn = button('선택 줄 폐기', () => {
        const chosen = new Set();
        for (let rel = 1; rel < hunkLines.length; rel++) {
          if (allRows[startIdx + rel]?.classList.contains('line-chosen')) chosen.add(rel);
        }
        if (!chosen.size) { notice(new Error('폐기할 변경 줄(+/-)을 클릭해 선택하세요.')); return; }
        // For discard (--reverse), build patch with isReverse=true so only chosen lines are reverted
        const partialPatch = ST.buildLineSelectionPatch(header, hunkLines, chosen, true);
        confirmAction('선택 줄 폐기', `${selection.path}에서 선택한 ${chosen.size}개 줄의 변경을 폐기합니다. 복구할 수 없습니다.`, () => mutate('discard-patch', { patch: partialPatch }));
      }, 'hunk-action hunk-discard-btn');
      discardLinesBtn.hidden = true;
      hunkRow.append(discardLinesBtn);

      for (let rel = 1; rel < hunkLines.length; rel++) {
        const row = allRows[startIdx + rel];
        if (!row || !row.classList.contains('selectable-line')) continue;
        row.addEventListener('click', () => {
          let any = false;
          for (let k = 1; k < hunkLines.length; k++) {
            if (allRows[startIdx + k]?.classList.contains('line-chosen')) { any = true; break; }
          }
          discardLinesBtn.hidden = !any;
        });
      }
    });
  });

  // =========================================================================
  // 6. Streaming Job Dialog for Fetch & Pull (consistent with Push & Clone)
  // =========================================================================
  const origTransport = ST.getTransportDialog();
  ST.setTransportDialog(name => {
    if (name === 'push') { origTransport(name); return; }
    origTransport(name);
    // Replace dialog submit handler for fetch/pull to use runStreamingJob
    if (name === 'fetch' || name === 'pull') {
      const form = $('dialog-form');
      const prevSubmit = form.onsubmit;
      form.onsubmit = async event => {
        event.preventDefault();
        if (!form.reportValidity() || state.busy) return;
        const values = {};
        $('dialog-fields').querySelectorAll('input,select').forEach(x => { values[x.name] = x.type === 'checkbox' ? x.checked : x.value.trim(); });
        form.onsubmit = prevSubmit;
        const payload = { kind: name, remote: values.remote, ref: values.ref };
        if (name === 'fetch') {
          Object.assign(payload, { all: values.all, prune: values.prune, tags: values.tags, overwriteTags: values.tags && values.overwriteTags });
          if (payload.all) { delete payload.remote; delete payload.ref; }
          try { localStorage.setItem('sourcetleem.fetchOptions', JSON.stringify({ all: payload.all, prune: payload.prune, tags: payload.tags, overwriteTags: payload.overwriteTags })); } catch {}
        } else {
          const rebase = values.strategy === 'rebase', ffOnly = values.strategy === 'ffOnly';
          Object.assign(payload, { rebase, ffOnly, noCommit: !rebase && !ffOnly && values.noCommit, noFf: !rebase && !ffOnly && values.noFf, includeLog: !rebase && values.includeLog });
          try { localStorage.setItem('sourcetleem.pullOptions', JSON.stringify({ strategy: values.strategy, noCommit: payload.noCommit, noFf: payload.noFf, includeLog: payload.includeLog })); } catch {}
        }
        try {
          await ST.runStreamingJob(payload);
        } catch (err) {
          notice(err);
        }
      };
      const restore = () => { form.onsubmit = prevSubmit; };
      $('action-dialog').addEventListener('close', restore, { once: true });
    }
  });

  // =========================================================================
  // 7. History Commit Image Diff + Two-Commit Compare (Compare A..B)
  // =========================================================================
  const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|ico|svg)$/i;
  $('commit-files')?.addEventListener('click', event => {
    const row = event.target.closest('.file-row');
    if (!row || !state.commit) return;
    const filePath = row.querySelector('.file-name')?.textContent;
    if (!filePath || !IMAGE_EXT_RE.test(filePath)) return;
    const commit = state.commit;
    setTimeout(async () => {
      try {
        const imgData = await api('image-diff', { path: filePath, commit: commit.oid });
        if (state.commit === commit && imgData.isImage) ST.renderImageDiff($('commit-diff'), imgData);
      } catch {}
    }, 60);
  });

  let compareBaseOid = '';
  async function openCompareDialog(baseOid, targetOid) {
    try {
      const data = await api('compare-commits', { base: baseOid, target: targetOid });
      dialog(
        `커밋 비교: ${data.base.slice(0, 8)} .. ${data.target.slice(0, 8)}`,
        `변경된 파일 ${data.files.length}개. 파일을 클릭하면 두 커밋 간의 차이를 표시합니다.`,
        [],
        () => {},
        '닫기',
        true
      );
      const wrap = el('div', undefined, 'compare-wrap');
      const fileList = el('div', undefined, 'compare-files');
      const diffBox = el('div', undefined, 'diff compare-diff');
      placeholder(diffBox, '비교할 파일을 선택하세요.');

      for (const f of data.files) {
        const r = el('div', undefined, 'file-row');
        r.append(el('span', f.status, 'status-badge ' + f.status), el('span', f.path, 'file-name'));
        r.onclick = async () => {
          fileList.querySelectorAll('.file-row').forEach(x => x.classList.toggle('selected', x === r));
          try {
            const text = await api('compare-diff', { base: data.base, target: data.target, path: f.path, ignoreWhitespace: state.diffOpts?.ignoreWhitespace, contextLines: state.diffOpts?.contextLines });
            ST.getRenderDiff()(diffBox, text);
          } catch (err) { $('dialog-error').textContent = err.message; }
        };
        fileList.append(r);
      }
      if (!data.files.length) placeholder(fileList, '두 커밋 사이에 파일 변경이 없습니다.');
      wrap.append(fileList, diffBox);
      $('dialog-fields').append(wrap);
      fileList.querySelector('.file-row')?.click();
    } catch (err) {
      notice(err);
    }
  }

  // Ctrl+Click in History table to compare two commits directly
  $('history-rows')?.addEventListener('click', event => {
    if (!event.ctrlKey && !event.metaKey) return;
    const tr = event.target.closest('tr[data-oid]');
    if (!tr) return;
    const oid = tr.dataset.oid;
    if (!compareBaseOid) {
      compareBaseOid = oid;
      $('status-message').textContent = `비교 기준 커밋 선택됨: ${oid.slice(0, 8)} (비교할 두 번째 커밋을 Ctrl+클릭하세요)`;
    } else if (compareBaseOid !== oid) {
      const base = compareBaseOid;
      compareBaseOid = '';
      void openCompareDialog(base, oid);
    }
  });

  // Add "기준 커밋과 비교" button in #commit-commands
  const commitCommands = $('commit-commands');
  if (commitCommands) {
    commitCommands.append(button('비교 기준 설정 / 비교', () => {
      if (!state.commit) return;
      if (!compareBaseOid || compareBaseOid === state.commit.oid) {
        compareBaseOid = state.commit.oid;
        $('status-message').textContent = `비교 기준 커밋 설정: ${compareBaseOid.slice(0, 8)} — 다른 커밋을 선택한 뒤 다시 누르세요.`;
      } else {
        const base = compareBaseOid;
        compareBaseOid = '';
        void openCompareDialog(base, state.commit.oid);
      }
    }));
  }

  // =========================================================================
  // 8. Advanced History Search (메시지 / 작성자 / 변경 내용 -S / 커밋 SHA)
  // =========================================================================
  const searchForm = $('search-form');
  if (searchForm && !$('search-kind')) {
    const kindSel = el('select');
    kindSel.id = 'search-kind';
    kindSel.setAttribute('aria-label', '검색 대상');
    for (const [v, label] of [['message', '메시지'], ['author', '작성자'], ['pickaxe', '변경 내용(-S)'], ['sha', '커밋 SHA']]) {
      const o = el('option', label); o.value = v; kindSel.append(o);
    }
    searchForm.prepend(kindSel);

    searchForm.onsubmit = event => {
      event.preventDefault();
      const q = $('history-search').value.trim();
      const kind = kindSel.value;
      if (!q || kind === 'message') {
        void run('기록 검색', () => ST.loadHistory(false));
        return;
      }
      void run('고급 기록 검색', async () => {
        const params = { limit: 200, ref: state.ref };
        if (kind === 'author') params.author = q;
        else if (kind === 'pickaxe') params.pickaxe = q;
        else if (kind === 'sha') params.sha = q;
        const rows = await api('history', params);
        state.history = rows;
        $('history-more').hidden = true;
        $('history-title').textContent = `검색 (${kindSel.selectedOptions[0].textContent}) · ${q}`;
        ST.getRenderHistory()();
      });
    };
  }

  // =========================================================================
  // 8.5 Dedicated Search View (SourceTree SearchViewPanel, separate from History)
  // =========================================================================
  const dedicatedForm = $('dedicated-search-form');
  let selectedSearchCommit = null;
  let lastSearchRepo = '';

  function clearSearchView() {
    selectedSearchCommit = null;
    if ($('search-results-rows')) {
      const tr = el('tr'), td = el('td', '검색어를 입력하고 검색을 실행하세요.', 'placeholder');
      td.colSpan = 4; tr.append(td);
      $('search-results-rows').replaceChildren(tr);
    }
    if ($('search-result-count')) $('search-result-count').textContent = '';
    if ($('search-commit-subject')) $('search-commit-subject').textContent = '검색 결과에서 커밋을 선택하세요';
    if ($('search-commit-info')) $('search-commit-info').textContent = '';
    if ($('search-commit-commands')) $('search-commit-commands').hidden = true;
    if ($('search-commit-files')) $('search-commit-files').replaceChildren();
    if ($('search-commit-diff')) placeholder($('search-commit-diff'), '커밋에 포함된 파일의 변경 내용을 확인하세요.');
  }

  async function selectSearchCommit(commit) {
    selectedSearchCommit = commit;
    const version = state.version;
    $('search-commit-subject').textContent = commit.subject;
    $('search-commit-info').textContent = `${commit.oid} · ${commit.author} <${commit.email || ''}> · ${commit.date}`;
    $('search-commit-commands').hidden = false;
    document.querySelectorAll('#search-results-rows tr').forEach(r => r.classList.toggle('selected', r.dataset.oid === commit.oid));
    const files = await api('commit-files', { commit: commit.oid });
    if (version !== state.version || selectedSearchCommit !== commit) return;
    const filesBox = $('search-commit-files');
    const diffBox = $('search-commit-diff');
    filesBox.replaceChildren();
    placeholder(diffBox, '파일을 선택하세요.');
    for (const file of files) {
      const row = el('div', undefined, 'file-row');
      row.tabIndex = 0;
      row.append(el('span', file.status, 'status-badge ' + file.status), el('span', file.path, 'file-name'));
      row.title = file.path;
      row.onclick = () => void (async () => {
        filesBox.querySelectorAll('.file-row').forEach(x => x.classList.toggle('selected', x === row));
        if (IMAGE_EXT_RE.test(file.path)) {
          const img = await api('image-diff', { path: file.path, commit: commit.oid });
          if (selectedSearchCommit === commit && img.isImage) { ST.renderImageDiff(diffBox, img); return; }
        }
        const diff = await api('diff', { path: file.path, commit: commit.oid, ignoreWhitespace: state.diffOpts?.ignoreWhitespace, contextLines: state.diffOpts?.contextLines });
        if (selectedSearchCommit !== commit) return;
        ST.getRenderDiff()(diffBox, diff);
      })().catch(notice);
      row.onkeydown = e => { if (e.key === 'Enter') row.click(); };
      filesBox.append(row);
    }
    if (!files.length) placeholder(filesBox, '파일 변경이 없습니다.');
    else filesBox.querySelector('.file-row')?.click();
  }

  if (dedicatedForm) {
    clearSearchView();
    dedicatedForm.onsubmit = event => {
      event.preventDefault();
      if (!state.repo || state.busy) return;
      const q = $('dedicated-search-input').value.trim();
      const kind = $('dedicated-search-kind').value;
      const scope = $('dedicated-search-scope').value;
      const since = $('dedicated-search-since').value;
      const until = $('dedicated-search-until').value;
      if (!q && !since && !until) {
        notice(new Error('검색어 또는 날짜 범위를 입력하세요.'));
        $('dedicated-search-input').focus();
        return;
      }
      void run('저장소 검색', async () => {
        let rows = [];
        if (kind === 'file') {
          if (!q) throw new Error('검색할 파일 경로를 입력하세요.');
          rows = await api('file-history', { path: q, limit: 200 });
        } else {
          const params = { limit: 200 };
          if (scope === 'current' && state.status.branch && state.status.branch !== '(detached)') params.ref = state.status.branch;
          if (q) {
            if (kind === 'message') params.search = q;
            else if (kind === 'author') params.author = q;
            else if (kind === 'pickaxe') params.pickaxe = q;
            else if (kind === 'sha') params.sha = q;
          }
          if (since) params.since = since;
          if (until) params.until = until;
          rows = await api('history', params);
        }
        lastSearchRepo = state.repo;
        selectedSearchCommit = null;
        $('search-result-count').textContent = `${rows.length}건`;
        const tbody = $('search-results-rows');
        tbody.replaceChildren();
        if (!rows.length) {
          const tr = el('tr'), td = el('td', '일치하는 커밋이 없습니다.', 'placeholder');
          td.colSpan = 4; tr.append(td); tbody.append(tr);
          $('search-commit-subject').textContent = '검색 결과가 없습니다';
          $('search-commit-info').textContent = '';
          $('search-commit-commands').hidden = true;
          $('search-commit-files').replaceChildren();
          placeholder($('search-commit-diff'), '다른 검색어로 다시 시도해 보세요.');
          return;
        }
        for (const commit of rows) {
          const tr = el('tr');
          tr.tabIndex = 0;
          tr.dataset.oid = commit.oid;
          const subjectTd = el('td');
          const refs = Array.isArray(commit.refs) ? commit.refs : String(commit.refs || '').split(',').map(s => s.trim()).filter(Boolean);
          for (const ref of refs) subjectTd.append(el('span', ref, 'ref-badge'));
          subjectTd.append(document.createTextNode(commit.subject));
          subjectTd.title = commit.subject;
          const d = new Date(commit.date);
          tr.append(
            el('td', commit.oid.slice(0, 8)),
            subjectTd,
            el('td', commit.author),
            el('td', Number.isNaN(d.getTime()) ? commit.date : d.toLocaleString('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }))
          );
          tr.onclick = () => void selectSearchCommit(commit).catch(notice);
          tr.onkeydown = e => { if (e.key === 'Enter') tr.click(); };
          tbody.append(tr);
        }
        tbody.querySelector('tr')?.click();
      });
    };

    document.querySelectorAll('[data-search-action]').forEach(btn => {
      btn.onclick = () => {
        if (!selectedSearchCommit || state.busy) return;
        const oid = selectedSearchCommit.oid;
        const action = btn.dataset.searchAction;
        if (action === 'open-history') {
          state.ref = '';
          state.fileHistoryPath = '';
          ST.showView('history');
          void run('기록 읽기', async () => {
            await ST.loadHistory(false);
            const found = (state.history || []).find(c => c.oid === oid);
            if (found) await ST.selectCommit(found);
          });
        } else {
          confirmAction(btn.textContent, `${oid}\n선택한 커밋에 대해 ${btn.textContent} 작업을 실행합니다.`, () => mutate(action, { ref: oid }));
        }
      };
    });

    // Clear stale search results when switching to another repository
    $('search-nav')?.addEventListener('click', () => {
      if (state.repo && lastSearchRepo && lastSearchRepo !== state.repo) {
        clearSearchView();
        lastSearchRepo = state.repo;
      }
    });
  }

  // =========================================================================
  // 9. Patch Create / Apply Dialog + SSH Keys Dialog + Worktree / Submodule / LFS Adv
  // =========================================================================
  function openPatchDialog() {
    if (!state.repo) return;
    dialog(
      '패치 (Patch) 만들기 / 적용',
      '작업 변경 또는 선택한 커밋을 .patch 텍스트로 내보내거나, 외부 .patch 내용을 현재 저장소에 적용합니다.',
      [
        { name: 'mode', label: '작업', options: [
          { value: 'create-worktree', label: '작업 디렉터리 변경에서 패치 생성' },
          { value: 'create-staged', label: '스테이지 변경에서 패치 생성' },
          ...(state.commit ? [{ value: 'create-commit', label: `선택한 커밋(${state.commit.oid.slice(0, 8)})에서 패치 생성` }] : []),
          { value: 'apply', label: '아래 패치 텍스트를 저장소에 적용 (git apply)' }
        ]}
      ],
      async values => {
        const area = $('patch-textarea');
        if (values.mode === 'apply') {
          if (!area?.value.trim()) throw new Error('적용할 패치 텍스트를 입력하세요.');
          await mutate('patch/apply', { patch: area.value });
          return;
        }
        const params = values.mode === 'create-commit' ? { commit: state.commit.oid } : { staged: values.mode === 'create-staged' };
        const text = await api('patch/create', params);
        if (area) area.value = text || '(생성된 패치 내용이 없습니다)';
        throw new Error('패치가 아래 입력란에 생성되었습니다. 복사하거나 닫기를 누르세요.');
      },
      '실행',
      true
    );
    const area = el('textarea');
    area.id = 'patch-textarea';
    area.rows = 10;
    area.placeholder = '생성된 패치가 표시되거나, 적용할 패치를 여기에 붙여넣으세요…';
    const copyBtn = button('패치 복사', async () => {
      if (!area.value) return;
      try { await navigator.clipboard.writeText(area.value); $('dialog-error').textContent = '클립보드에 복사했습니다.'; } catch {}
    }, 'dialog-inline-action');
    $('dialog-fields').append(area, copyBtn);
  }

  async function openSshKeysDialog() {
    const info = await api('ssh-keys');
    dialog(
      'SSH 키 관리 (~/.ssh)',
      `SSH 디렉터리: ${info.sshDir}\n공개키(.pub)만 표시하며 비밀키는 읽지 않습니다. 새 ed25519 키를 생성할 수 있습니다.`,
      [
        { name: 'name', label: '새 키 파일 이름', value: 'id_ed25519_sourcetleem', required: true },
        { name: 'comment', label: '키 주석 (이메일 등)', value: state.config?.email || '' }
      ],
      async values => {
        const created = await api('ssh-keys/generate', values, 'POST');
        try { await navigator.clipboard.writeText(created.publicKey); } catch {}
        void openSshKeysDialog();
      },
      '새 SSH 키 생성',
      true
    );
    const list = el('div', undefined, 'saved-list');
    if (!info.keys.length) {
      list.append(el('div', '등록된 공개키(.pub)가 없습니다.', 'placeholder'));
    } else {
      for (const k of info.keys) {
        const row = el('div', undefined, 'saved-row');
        const box = el('div', undefined, 'saved-info');
        box.append(el('strong', k.name), el('small', k.publicKey.slice(0, 72) + '…'));
        row.append(box, button('공개키 복사', async () => {
          try { await navigator.clipboard.writeText(k.publicKey); $('dialog-error').textContent = `${k.name} 공개키를 복사했습니다.`; } catch {}
        }, 'small-btn'));
        list.append(row);
      }
    }
    $('dialog-fields').prepend(list);
  }

  async function openWorktreesDialog() {
    if (!state.repo) return;
    const list = await api('worktrees');
    dialog(
      'Git Worktree 관리',
      '같은 저장소에서 여러 브랜치를 별도 폴더로 동시에 작업할 수 있습니다.',
      [
        { name: 'path', label: '새 Worktree 폴더 경로', required: true, folder: true },
        { name: 'branch', label: '브랜치 이름', required: true },
        { name: 'createBranch', label: '새 브랜치로 생성 (-b)', type: 'checkbox', value: true }
      ],
      async values => {
        await api('worktrees/add', values, 'POST');
        void openWorktreesDialog();
      },
      'Worktree 추가',
      true
    );
    const wrap = el('div', undefined, 'saved-list');
    for (const wt of list) {
      const row = el('div', undefined, 'saved-row');
      const box = el('div', undefined, 'saved-info');
      box.append(el('strong', wt.branch || '(detached)'), el('small', wt.path));
      row.append(box);
      if (wt.path.toLowerCase() !== state.repo.toLowerCase()) {
        row.append(button('열기', () => { $('action-dialog').close(); void run('저장소 열기', () => ST.openRepo(wt.path)); }, 'small-btn'));
        row.append(button('제거', async () => {
          try { await api('worktrees/remove', { path: wt.path, force: false }, 'POST'); void openWorktreesDialog(); }
          catch (err) { $('dialog-error').textContent = err.message; }
        }, 'small-btn danger'));
      }
      wrap.append(row);
    }
    $('dialog-fields').prepend(wrap);
  }

  // Inject Worktree / Submodule Add / LFS Advanced buttons into settings-navigation whenever Settings dialog opens
  new MutationObserver(() => {
    const nav = document.querySelector('.settings-navigation');
    if (!nav || nav.dataset.sprint5Wired) return;
    nav.dataset.sprint5Wired = '1';
    nav.append(button('Worktree', () => void openWorktreesDialog().catch(notice)));
    nav.append(button('서브모듈 추가', () => {
      dialog('서브모듈 추가', '원격 저장소를 하위 경로에 서브모듈로 추가합니다.', [
        { name: 'url', label: '서브모듈 원격 URL', required: true },
        { name: 'path', label: '저장소 내 상대 경로', placeholder: 'libs/my-lib', required: true }
      ], v => mutate('submodules/add', v), '추가', true);
    }));
    nav.append(button('LFS 고급', () => {
      dialog('Git LFS 고급 작업', 'LFS 설치, 가져오기(pull/fetch), 푸시 및 파일 잠금(lock/unlock)을 실행합니다.', [
        { name: 'action', label: 'LFS 명령', options: [
          { value: 'install', label: 'git lfs install (초기화)' },
          { value: 'pull', label: 'git lfs pull' },
          { value: 'fetch', label: 'git lfs fetch' },
          { value: 'push', label: 'git lfs push' },
          { value: 'locks', label: '잠금 목록 보기 (lfs locks)' },
          { value: 'lock', label: '파일 잠금 (lfs lock)' },
          { value: 'unlock', label: '파일 잠금 해제 (lfs unlock)' }
        ]},
        { name: 'path', label: '파일 경로 (lock/unlock 시 필수)' }
      ], async v => {
        const out = await api('lfs/action', v, 'POST');
        if (out && String(out).trim()) notice(new Error(String(out).trim()));
        await refresh();
      }, '실행', true);
    }));
  }).observe($('dialog-fields'), { childList: true });

  // Wire new commands
  const origCmd = ST.getCommand();
  ST.setCommand(name => {
    if (name === 'undo-last-commit') { undoLastCommitUI(); return; }
    if (name === 'terminal') { void window.electronAPI?.openTerminal?.(state.repo).catch(notice); return; }
    if (name === 'patch') { openPatchDialog(); return; }
    if (name === 'ssh-keys') { void openSshKeysDialog().catch(notice); return; }
    origCmd(name);
  });
})();
