'use strict';
(() => {
  const ST = window.SourceTleem;
  if (!ST) return;
  const { $, state, api, mutate, refresh, openRepo, dialog, confirmAction, notice, run, el, button, icon, pathsFor, staged, unstaged, showView, loadHistory, showBlame, showFileHistory, resolveConflictDialog, branchDialog, stashDialog, remoteDialog } = ST;

  // =========================================================================
  // 1. Live Process Progress Dialog (ProcessDialogViewModel parity)
  // =========================================================================
  async function runStreamingJob(payload, { onSuccess } = {}) {
    const started = await api('jobs/start', payload, 'POST');
    return new Promise((resolve, reject) => {
      let timer = null;
      let settled = false;
      const done = (ok, value) => {
        if (settled) return;
        settled = true;
        if (timer) clearInterval(timer);
        if (ok) resolve(value); else reject(value);
      };

      const dlg = $('action-dialog');
      $('dialog-title').textContent = `${started.label} 진행 중…`;
      $('dialog-description').textContent = 'Git 원격/장시간 작업을 실행 중입니다. 필요 시 취소할 수 있습니다.';
      $('dialog-error').textContent = '';
      $('dialog-submit').textContent = '닫기';
      $('dialog-submit').disabled = true;
      $('dialog-cancel').textContent = '작업 취소';

      const pre = el('pre', started.output || 'Git 프로세스 시작 중…', 'process-output');
      const statusLine = el('div', '상태: 실행 중', 'process-status');
      $('dialog-fields').replaceChildren(statusLine, pre);
      if (!dlg.open) dlg.showModal();

      const origCancel = $('dialog-cancel').onclick;
      $('dialog-cancel').onclick = async () => {
        try {
          $('dialog-cancel').disabled = true;
          await api(`jobs/${started.id}/cancel`, {}, 'POST');
        } catch (err) {
          $('dialog-error').textContent = err.message;
        }
      };

      const restoreCancel = () => {
        $('dialog-cancel').textContent = '취소';
        $('dialog-cancel').disabled = false;
        $('dialog-cancel').onclick = origCancel;
      };

      const poll = async () => {
        try {
          const job = await api(`jobs/${started.id}`);
          pre.textContent = job.output || (job.status === 'running' ? '실행 중…' : '(출력 없음)');
          pre.scrollTop = pre.scrollHeight;
          if (job.status === 'running') return;
          clearInterval(timer);
          restoreCancel();
          $('dialog-submit').disabled = false;
          if (job.status === 'done') {
            statusLine.textContent = '상태: 완료';
            $('dialog-title').textContent = `${job.label} 완료`;
            if (onSuccess) await onSuccess(job);
            if (state.repo) await refresh();
            if (dlg.open) dlg.close();
            done(true, job);
          } else {
            statusLine.textContent = job.status === 'canceled' ? '상태: 취소됨' : '상태: 실패';
            $('dialog-title').textContent = `${job.label} ${job.status === 'canceled' ? '취소됨' : '실패'}`;
            $('dialog-error').textContent = job.error || '작업이 완료되지 않았습니다.';
            if (state.repo) await refresh().catch(() => {});
            done(false, new Error(job.error || '작업 실패'));
          }
        } catch (err) {
          clearInterval(timer);
          restoreCancel();
          $('dialog-submit').disabled = false;
          done(false, err);
        }
      };
      timer = setInterval(poll, 350);
      void poll();
    });
  }
  ST.runStreamingJob = runStreamingJob;

  // =========================================================================
  // 2. Push Table Dialog + Submodule Pre-Push Check (GitPushDialogViewModel)
  // =========================================================================
  const origTransport = ST.getTransportDialog();
  async function pushTableDialog() {
    const localBranches = state.branches.filter(b => !b.remote);
    const defaultRemote = state.remotes.some(r => r.name === 'origin') ? 'origin' : state.remotes[0]?.name || '';
    if (!defaultRemote) {
      notice(new Error('설정된 원격 저장소가 없습니다. 먼저 원격을 추가하세요.'));
      return;
    }

    // Submodule pre-push check (SubmoduleCheckDialogViewModel)
    try {
      const check = await api('submodules/push-check');
      if (check.issues && check.issues.length) {
        const list = check.issues.map(s => `- ${s.path} (${s.state})`).join('\n');
        confirmAction(
          '서브모듈 상태 확인',
          `다음 서브모듈이 초기화되지 않았거나 수정된 상태입니다:\n${list}\n\n그래도 Push 대화상자를 계속 여시겠습니까?`,
          () => openPushTableModal(localBranches, defaultRemote)
        );
        return;
      }
    } catch {}
    openPushTableModal(localBranches, defaultRemote);
  }

  function openPushTableModal(localBranches, defaultRemote) {
    dialog(
      'Push (브랜치 매핑)',
      '푸시할 로컬 브랜치, 대상 원격 브랜치 및 추적(Track) 여부를 선택하세요.',
      [
        { name: 'remote', label: '원격 저장소', value: defaultRemote, required: true, options: state.remotes.map(r => r.name) },
        { name: 'tags', label: '모든 태그 푸시 (--tags)', type: 'checkbox', value: false },
        { name: 'forceMode', label: 'Force 옵션', value: 'none', options: [
          { value: 'none', label: '일반 푸시 (안전)' },
          { value: 'lease', label: 'Force with lease (--force-with-lease)' },
          { value: 'force', label: 'Force (--force, 원격 덮어쓰기)' }
        ]},
        { name: 'confirm', label: 'Force 사용 시 FORCE 입력', placeholder: 'Force 옵션 선택 시 FORCE 입력' }
      ],
      async values => {
        const rows = [...document.querySelectorAll('.push-map-row')];
        const mappings = rows.filter(r => r.querySelector('.push-check').checked).map(r => ({
          local: r.dataset.local,
          remoteBranch: r.querySelector('.push-remote-branch').value.trim() || r.dataset.local,
          track: r.querySelector('.push-track').checked
        }));
        if (!mappings.length && !values.tags) throw new Error('푸시할 브랜치 또는 태그를 하나 이상 선택하세요.');
        if (values.forceMode !== 'none' && values.confirm !== 'FORCE') {
          throw new Error('Force 푸시를 실행하려면 확인란에 FORCE를 입력하세요.');
        }
        if (values.forceMode !== 'none' && mappings.length > 1) {
          // Multiple force warning already gated by FORCE confirmation
        }
        const payload = {
          kind: 'push',
          remote: values.remote,
          tags: values.tags,
          forceWithLease: values.forceMode === 'lease',
          force: values.forceMode === 'force',
          ...(mappings.length ? { mappings } : {})
        };
        await runStreamingJob(payload);
      },
      'Push 실행',
      true
    );

    // Inject branch mapping table into dialog-fields right after remote selector
    const tableWrap = el('div', undefined, 'push-table-wrap');
    const selectAllRow = el('label', undefined, 'push-select-all');
    const selectAllBox = el('input');
    selectAllBox.type = 'checkbox';
    selectAllRow.append(selectAllBox, document.createTextNode(' 모든 로컬 브랜치 선택'));

    const table = el('table', undefined, 'push-table');
    const thead = el('thead');
    const hr = el('tr');
    for (const h of ['푸시', '로컬 브랜치', '원격 브랜치', '추적(-u)']) hr.append(el('th', h));
    thead.append(hr);
    const tbody = el('tbody');

    for (const b of localBranches) {
      const tr = el('tr', undefined, 'push-map-row');
      tr.dataset.local = b.name;
      const tdPush = el('td');
      const chk = el('input'); chk.type = 'checkbox'; chk.className = 'push-check'; chk.checked = b.current;
      tdPush.append(chk);

      const tdLocal = el('td', b.name + (b.current ? ' ●' : ''));
      const tdRemote = el('td');
      const inp = el('input'); inp.type = 'text'; inp.className = 'push-remote-branch';
      inp.value = b.upstream ? b.upstream.replace(/^[^/]+\//, '') : b.name;
      tdRemote.append(inp);

      const tdTrack = el('td');
      const trk = el('input'); trk.type = 'checkbox'; trk.className = 'push-track'; trk.checked = !b.upstream && b.current;
      tdTrack.append(trk);

      tr.append(tdPush, tdLocal, tdRemote, tdTrack);
      tbody.append(tr);
    }

    selectAllBox.onchange = () => {
      tbody.querySelectorAll('.push-check').forEach(c => { c.checked = selectAllBox.checked; });
    };

    table.append(thead, tbody);
    tableWrap.append(selectAllRow, table);
    const firstField = $('dialog-fields').firstElementChild;
    if (firstField) firstField.after(tableWrap);
    else $('dialog-fields').prepend(tableWrap);
  }

  ST.setTransportDialog(name => {
    if (name === 'push') {
      void pushTableDialog().catch(notice);
      return;
    }
    origTransport(name);
  });

  // =========================================================================
  // 3. Right-Click Context Menu System
  // =========================================================================
  const ctxMenu = el('div', undefined, 'context-menu');
  ctxMenu.hidden = true;
  document.body.append(ctxMenu);

  function hideContextMenu() { ctxMenu.hidden = true; ctxMenu.replaceChildren(); }
  document.addEventListener('click', hideContextMenu);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') hideContextMenu(); });

  function showContextMenu(event, items) {
    event.preventDefault();
    event.stopPropagation();
    ctxMenu.replaceChildren();
    for (const item of items) {
      if (item === '---') { ctxMenu.append(el('hr')); continue; }
      if (item.hidden) continue;
      const btn = button(item.label, () => { hideContextMenu(); item.action(); }, 'context-item' + (item.danger ? ' danger' : ''));
      if (item.disabled) btn.disabled = true;
      ctxMenu.append(btn);
    }
    ctxMenu.hidden = false;
    const x = Math.min(event.clientX, window.innerWidth - 220);
    const y = Math.min(event.clientY, window.innerHeight - ctxMenu.offsetHeight - 12);
    ctxMenu.style.left = Math.max(4, x) + 'px';
    ctxMenu.style.top = Math.max(4, y) + 'px';
  }
  ST.showContextMenu = showContextMenu;

  // Context menu for file rows (staged & unstaged)
  for (const [containerId, isStaged] of [['staged-files', true], ['unstaged-files', false]]) {
    $(containerId)?.addEventListener('contextmenu', event => {
      const row = event.target.closest('.file-row');
      if (!row) return;
      const filePath = row.querySelector('.file-name')?.textContent;
      const file = (state.status.files || []).find(f => f.path === filePath);
      if (!file) return;
      const customItems = (state.customActions || []).map(a => ({
        label: `사용자 액션: ${a.name}`,
        action: () => ST.runCustomActionUI?.(a, { file: file.path })
      }));
      showContextMenu(event, [
        { label: isStaged ? '스테이지에서 내리기' : '스테이지에 올리기', action: () => void run(isStaged ? '스테이지 내리기' : '스테이지 올리기', () => mutate(isStaged ? 'unstage' : 'stage', { paths: pathsFor([file]) })) },
        { label: '변경 폐기 (복구 불가)', hidden: isStaged || file.worktree === '?', danger: true, action: () => confirmAction('변경 폐기', `${file.path}\n작업 디렉터리 변경을 폐기합니다.`, () => mutate('discard', { paths: [file.path] })) },
        { label: '미추적 파일 영구 삭제', hidden: isStaged || file.worktree !== '?', danger: true, action: () => confirmAction('미추적 파일 삭제', `${file.path}\n파일을 디스크에서 영구 삭제합니다. 복구할 수 없습니다.`, () => mutate('delete-untracked', { paths: [file.path] })) },
        { label: '.gitignore에 추가', hidden: isStaged, action: () => dialog('.gitignore에 추가', '무시할 파일 경로 또는 확장자 패턴을 확인하세요.', [{ name: 'pattern', label: '패턴', value: file.path, required: true }], values => mutate('ignore', { patterns: [values.pattern] })) },
        '---',
        { label: '주석 (Blame) 보기', hidden: file.worktree === '?', action: () => void showBlame(file.path).catch(notice) },
        { label: '파일 기록 보기', hidden: file.worktree === '?', action: () => showFileHistory(file.path) },
        { label: file.conflicted ? '외부 병합 도구 열기' : '외부 Diff 도구 열기', hidden: file.worktree === '?', action: () => void api('open-tool', { kind: file.conflicted ? 'merge' : 'diff', path: file.path, staged: isStaged }, 'POST').catch(notice) },
        { label: '충돌 해결 (Ours / Theirs)…', hidden: !file.conflicted || isStaged, action: () => resolveConflictDialog(file) },
        ...(window.electronAPI?.openRepositoryFolder ? [{ label: '탐색기에서 저장소 열기', action: () => void window.electronAPI.openRepositoryFolder(state.repo) }] : []),
        ...(customItems.length ? ['---', ...customItems] : [])
      ]);
    });
  }

  // Context menu for History commit rows
  $('history-rows')?.addEventListener('contextmenu', event => {
    const tr = event.target.closest('tr[data-oid]');
    if (!tr) return;
    const oid = tr.dataset.oid;
    const commit = (state.history || []).find(c => c.oid === oid);
    if (!commit) return;
    const customItems = (state.customActions || []).map(a => ({
      label: `사용자 액션: ${a.name}`,
      action: () => ST.runCustomActionUI?.(a, { sha: commit.oid })
    }));
    showContextMenu(event, [
      { label: '이 커밋으로 체크아웃 (Detached HEAD)', action: () => confirmAction('체크아웃', commit.oid, () => mutate('checkout', { ref: commit.oid })) },
      { label: '여기서 새 브랜치 만들기…', action: () => dialog('브랜치 생성', `시작 커밋: ${commit.oid.slice(0, 8)}`, [{ name: 'name', label: '브랜치 이름', required: true }, { name: 'checkout', label: '생성 후 체크아웃', type: 'checkbox', value: true }], v => mutate('branch', { name: v.name, startPoint: commit.oid, checkout: v.checkout })) },
      { label: '여기에 태그 만들기…', action: () => dialog('태그 생성', `대상 커밋: ${commit.oid.slice(0, 8)}`, [{ name: 'name', label: '태그 이름', required: true }, { name: 'message', label: '주석 (선택)' }], v => mutate('tag', { name: v.name, ref: commit.oid, message: v.message })) },
      '---',
      { label: '체리픽 (Cherry-pick)', action: () => confirmAction('체리픽', commit.oid, () => mutate('cherry-pick', { ref: commit.oid })) },
      { label: '커밋 되돌리기 (Revert)', action: () => confirmAction('되돌리기', commit.oid, () => mutate('revert', { ref: commit.oid })) },
      { label: '현재 브랜치를 이 커밋으로 재설정 (Reset)…', danger: true, action: () => dialog('현재 브랜치 재설정', commit.oid, [{ name: 'mode', label: '방식', options: ['mixed', 'soft', 'hard'] }, { name: 'confirm', label: 'Hard 선택 시 RESET 입력' }], v => { if (v.mode === 'hard' && v.confirm !== 'RESET') throw new Error('Hard 재설정하려면 RESET을 입력하세요.'); return mutate('reset', { ref: commit.oid, mode: v.mode }); }) },
      { label: '이 커밋부터 인터랙티브 리베이스…', action: () => ST.openInteractiveRebase?.(commit.oid) },
      ...(customItems.length ? ['---', ...customItems] : [])
    ]);
  });

  // Context menu for Sidebar items (Branches, Tags, Stashes, Remotes)
  $('sidebar-sections')?.addEventListener('contextmenu', event => {
    const item = event.target.closest('.tree-item');
    const group = event.target.closest('.sidebar-group');
    if (!item || !group) return;
    const title = group.dataset.title || '';
    const name = item.textContent.trim();
    if (title === '브랜치') {
      const branch = state.branches.find(b => !b.remote && b.name === name);
      if (!branch) return;
      showContextMenu(event, [
        { label: '체크아웃', disabled: branch.current, action: () => void run('체크아웃', () => mutate('checkout', { ref: branch.name })) },
        { label: '현재 브랜치에 병합 (Merge)', disabled: branch.current, action: () => confirmAction('병합', `${branch.name}을(를) 현재 브랜치에 병합합니다.`, () => mutate('merge', { ref: branch.name })) },
        { label: '현재 브랜치를 이 브랜치 위로 리베이스', disabled: branch.current, action: () => confirmAction('리베이스', `현재 브랜치를 ${branch.name} 위로 리베이스합니다.`, () => mutate('rebase', { ref: branch.name })) },
        '---',
        { label: 'Pull Request 만들기…', action: () => ST.openPullRequest?.(branch.name) },
        { label: '기록 보기', action: () => { state.ref = branch.name; state.fileHistoryPath = ''; showView('history'); void run('기록 읽기', loadHistory); } },
        { label: '이름 변경 / 삭제…', action: () => branchDialog(branch) }
      ]);
    } else if (title === '태그') {
      showContextMenu(event, [
        { label: '기록 보기', action: () => { state.ref = name; state.fileHistoryPath = ''; showView('history'); void run('기록 읽기', loadHistory); } },
        { label: '태그 삭제…', danger: true, action: () => dialog('태그 삭제 · ' + name, '로컬 태그를 삭제합니다. 원격을 선택하면 원격 태그도 함께 삭제합니다.', [{ name: 'remote', label: '원격에서도 삭제 (선택)', options: [{ value: '', label: '로컬만 삭제' }, ...state.remotes.map(r => ({ value: r.name, label: r.name }))] }], v => mutate('delete-tag', { name, ...(v.remote ? { remote: v.remote } : {}) })) }
      ]);
    } else if (title === '스태시') {
      const stash = state.stashes.find(s => s.message === name);
      if (stash) showContextMenu(event, [
        { label: '적용 (유지)', action: () => void run('스태시 적용', () => mutate('stash', { action: 'apply', ref: stash.ref })) },
        { label: '적용 후 제거 (Pop)', action: () => void run('스태시 Pop', () => mutate('stash', { action: 'pop', ref: stash.ref })) },
        { label: '영구 삭제 (Drop)…', danger: true, action: () => stashDialog(stash) }
      ]);
    }
  });

  // =========================================================================
  // 4. Draggable GridSplitters (Sidebar, FileLists/Diff, History/Detail)
  // =========================================================================
  function addSplitter(targetEl, direction, { min = 150, max = 700, prop = 'width' } = {}) {
    if (!targetEl || targetEl.nextElementSibling?.classList.contains('splitter')) return;
    const handle = el('div', undefined, `splitter splitter-${direction}`);
    handle.setAttribute('role', 'separator');
    targetEl.after(handle);
    handle.addEventListener('mousedown', startEvent => {
      startEvent.preventDefault();
      const startPos = direction === 'h' ? startEvent.clientX : startEvent.clientY;
      const startSize = direction === 'h' ? targetEl.getBoundingClientRect().width : targetEl.getBoundingClientRect().height;
      document.body.classList.add('resizing-' + direction);
      const onMove = moveEvent => {
        const delta = (direction === 'h' ? moveEvent.clientX : moveEvent.clientY) - startPos;
        const next = Math.max(min, Math.min(max, startSize + delta));
        targetEl.style[prop] = next + 'px';
        targetEl.style.flex = 'none';
      };
      const onUp = () => {
        document.body.classList.remove('resizing-' + direction);
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  }
  addSplitter(document.querySelector('aside'), 'h', { min: 150, max: 420, prop: 'width' });
  addSplitter(document.querySelector('.file-lists'), 'h', { min: 220, max: 850, prop: 'width' });
  addSplitter(document.querySelector('.history-table-wrap'), 'v', { min: 120, max: 650, prop: 'height' });

  // =========================================================================
  // 5. Flat vs Tree File List View Toggle
  // =========================================================================
  state.fileListMode = localStorage.getItem('sourcetleem.fileListMode') || 'flat';
  const modeSelect = el('select');
  modeSelect.id = 'file-view-mode';
  modeSelect.setAttribute('aria-label', '파일 목록 보기 방식');
  for (const [v, label] of [['flat', '목록 보기 (Flat)'], ['tree', '트리 보기 (Tree)']]) {
    const opt = el('option', label); opt.value = v; modeSelect.append(opt);
  }
  modeSelect.value = state.fileListMode;
  modeSelect.onchange = () => {
    state.fileListMode = modeSelect.value;
    try { localStorage.setItem('sourcetleem.fileListMode', state.fileListMode); } catch {}
    ST.renderStatus();
  };
  $('file-mode')?.after(modeSelect);

  const origRenderFiles = ST.getRenderFiles();
  ST.setRenderFiles((id, files, isStaged) => {
    if (state.fileListMode !== 'tree') {
      origRenderFiles(id, files, isStaged);
      return;
    }
    const target = $(id);
    target.replaceChildren();
    if (!files.length) { ST.placeholder(target, '변경된 파일이 없습니다.'); return; }
    // Group by folder path
    const groups = new Map();
    for (const f of files) {
      const idx = f.path.lastIndexOf('/');
      const folder = idx >= 0 ? f.path.slice(0, idx) : '(루트)';
      if (!groups.has(folder)) groups.set(folder, []);
      groups.get(folder).push(f);
    }
    for (const [folder, list] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const details = el('details', undefined, 'file-tree-group');
      details.open = true;
      details.append(el('summary', `📁 ${folder} (${list.length})`));
      const holder = el('div');
      details.append(holder);
      target.append(details);
      // Render rows into temporary id-less container via origRenderFiles pattern
      const tempId = id + '__tree_tmp';
      holder.id = tempId;
      origRenderFiles(tempId, list, isStaged);
      holder.removeAttribute('id');
    }
  });
})();
