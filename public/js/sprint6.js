'use strict';
(() => {
  const ST = window.SourceTleem;
  if (!ST) return;
  const { $, state, api, mutate, refresh, dialog, confirmAction, notice, run, el, button, svgNode, placeholder, pathsFor, staged, unstaged } = ST;

  // =========================================================================
  // 0. Clipboard Copy Helper + Toast Feedback
  // =========================================================================
  async function copyToClipboard(text, label) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = el('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.append(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      $('status-message').textContent = `${label} 복사됨`;
    } catch (err) {
      notice(new Error('클립보드 복사에 실패했습니다: ' + (err.message || String(err))));
    }
  }

  // =========================================================================
  // 1. Ctrl+Enter / Cmd+Enter Instant Commit
  // =========================================================================
  const commitTextarea = $('commit-message');
  if (commitTextarea) {
    commitTextarea.placeholder = '이 변경의 목적을 설명하세요… (Ctrl+Enter로 즉시 커밋)';
    commitTextarea.addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        if (!state.busy && !$('commit-submit')?.disabled) {
          $('commit-submit')?.click();
        }
      }
    });
  }
  const commitSubmitBtn = $('commit-submit');
  if (commitSubmitBtn) commitSubmitBtn.title = '커밋 (Ctrl+Enter)';

  // =========================================================================
  // 2. Sync Button (1-Click Pull -> Push) on Toolbar
  // =========================================================================
  function getDefaultRemote() {
    if (!state.remotes?.length) return '';
    return state.remotes.some(r => r.name === 'origin') ? 'origin' : state.remotes[0].name;
  }

  function getCurrentLocalBranch() {
    return (state.branches || []).find(b => !b.remote && b.current) || null;
  }

  async function syncBranchUI() {
    if (!state.repo || state.busy) return;
    const remote = getDefaultRemote();
    if (!remote) {
      notice(new Error('설정된 원격 저장소가 없습니다. 먼저 원격을 추가하세요.'));
      return;
    }
    const cur = getCurrentLocalBranch();
    if (!cur) {
      notice(new Error('분리된 HEAD 상태에서는 동기화할 수 없습니다. 로컬 브랜치를 체크아웃하세요.'));
      return;
    }
    try {
      if (cur.upstream) {
        await ST.runStreamingJob({ kind: 'pull', remote });
      }
      await ST.runStreamingJob({
        kind: 'push',
        remote,
        setUpstream: !cur.upstream,
        mappings: [{ local: cur.name, remoteBranch: cur.name, track: !cur.upstream }]
      });
      $('status-message').textContent = '동기화 완료';
    } catch (err) {
      notice(err);
    }
  }

  const toolbar = document.querySelector('.toolbar');
  let syncBtn = null;
  let syncBadge = null;
  if (toolbar && !toolbar.querySelector('[data-command="sync"]')) {
    syncBtn = button('동기화', () => void syncBranchUI());
    syncBtn.dataset.command = 'sync';
    syncBtn.classList.add('has-badge-slot');
    syncBtn.title = '원격과 동기화 (Pull 후 Push)';
    const syncSvg = svgNode('svg', { viewBox: '0 0 24 24', width: 22, height: 22, class: 'ui-icon', 'aria-hidden': 'true' });
    syncSvg.append(svgNode('path', {
      d: 'M4 12a8 8 0 0 1 13.6-5.7L20 8.5M20 4v4.5h-4.5M20 12a8 8 0 0 1-13.6 5.7L4 15.5M4 20v-4.5h4.5',
      fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round'
    }));
    syncBtn.prepend(syncSvg);
    syncBadge = el('span', '', 'toolbar-badge badge-sync');
    syncBadge.hidden = true;
    syncBtn.append(syncBadge);
    const pushBtn = toolbar.querySelector('[data-command="push"]');
    if (pushBtn) pushBtn.after(syncBtn);
    else toolbar.prepend(syncBtn);
  }

  // =========================================================================
  // 3. Publish Branch Button (1-Click git push -u <remote> <branch>)
  // =========================================================================
  const branchSummary = $('branch-summary');
  let publishBtn = null;
  if (branchSummary && !document.getElementById('publish-branch-btn')) {
    publishBtn = button('브랜치 발행', () => void publishCurrentBranchUI(), 'publish-branch-btn');
    publishBtn.id = 'publish-branch-btn';
    publishBtn.hidden = true;
    publishBtn.title = '현재 로컬 브랜치를 원격에 발행하고 업스트림을 설정합니다 (git push -u)';
    branchSummary.after(publishBtn);
  }

  async function publishCurrentBranchUI() {
    if (!state.repo || state.busy) return;
    const remote = getDefaultRemote();
    const cur = getCurrentLocalBranch();
    if (!remote) { notice(new Error('설정된 원격 저장소가 없습니다.')); return; }
    if (!cur) { notice(new Error('발행할 로컬 브랜치가 없습니다.')); return; }
    if (state.status?.unborn) { notice(new Error('첫 커밋을 만든 후 브랜치를 발행할 수 있습니다.')); return; }
    try {
      await ST.runStreamingJob({
        kind: 'push',
        remote,
        setUpstream: true,
        mappings: [{ local: cur.name, remoteBranch: cur.name, track: true }]
      });
      $('status-message').textContent = `${cur.name} 브랜치 발행 완료`;
    } catch (err) {
      notice(err);
    }
  }

  // =========================================================================
  // 7. Discard All Tracked Working Changes Button
  // =========================================================================
  const stageAllBtn = $('stage-all');
  let discardAllBtn = null;
  if (stageAllBtn && !document.getElementById('discard-all-btn')) {
    discardAllBtn = button('모두 폐기', () => {
      if (!state.repo || state.busy) return;
      const tracked = (state.status?.files || []).filter(f => f.worktree && ![' ', '.', '?'].includes(f.worktree));
      if (!tracked.length) {
        notice(new Error('폐기할 추적 파일 변경이 없습니다.'));
        return;
      }
      confirmAction(
        '모든 변경 폐기',
        `작업 디렉터리의 추적 중인 변경 파일 ${tracked.length}개를 마지막 커밋 상태로 되돌립니다.\n미추적(새) 파일은 유지됩니다. 이 변경은 복구할 수 없습니다.`,
        () => mutate('discard-all', {})
      );
    }, 'discard-all-btn');
    discardAllBtn.id = 'discard-all-btn';
    discardAllBtn.title = '작업 디렉터리의 모든 추적 파일 변경 폐기 (Discard All Changes)';
    stageAllBtn.after(discardAllBtn);
  }

  function updateSprint6Indicators() {
    const ahead = Number(state.status?.ahead || 0);
    const behind = Number(state.status?.behind || 0);
    const total = ahead + behind;
    if (syncBtn && syncBadge) {
      syncBtn.disabled = !state.repo || state.busy;
      if (state.repo && total > 0) {
        syncBadge.textContent = `↓${behind} ↑${ahead}`;
        syncBadge.hidden = false;
        syncBtn.title = `원격과 동기화 (Pull ${behind}개, Push ${ahead}개)`;
      } else {
        syncBadge.textContent = '';
        syncBadge.hidden = true;
        syncBtn.title = '원격과 동기화 (Pull 후 Push)';
      }
    }
    if (publishBtn) {
      const cur = getCurrentLocalBranch();
      const canPublish = !!state.repo && !state.status?.unborn && !!cur && !cur.upstream && (state.remotes?.length || 0) > 0;
      publishBtn.hidden = !canPublish;
      publishBtn.disabled = !canPublish || state.busy;
      if (canPublish) {
        publishBtn.textContent = `↑ ${cur.name} 발행`;
      }
    }
    if (discardAllBtn) {
      const trackedCount = (state.status?.files || []).filter(f => f.worktree && ![' ', '.', '?'].includes(f.worktree)).length;
      discardAllBtn.disabled = !state.repo || state.busy || trackedCount === 0;
    }
  }

  if (branchSummary) {
    new MutationObserver(updateSprint6Indicators).observe(branchSummary, { childList: true, characterData: true, subtree: true });
  }
  const changeCountNode = $('change-count');
  if (changeCountNode) {
    new MutationObserver(updateSprint6Indicators).observe(changeCountNode, { childList: true, characterData: true, subtree: true });
  }
  updateSprint6Indicators();

  // =========================================================================
  // 4. Stash Inspector (Files + Diff Preview) & Partial / Staged Stash
  // =========================================================================
  async function openStashInspector(stash) {
    if (!stash || state.busy) return;
    let data = { ref: stash.ref, files: [], diff: '' };
    try {
      data = await api('stash-show', { ref: stash.ref });
    } catch (err) {
      notice(err);
      return;
    }

    dialog(
      `스태시 미리보기 · ${stash.ref}`,
      stash.message,
      [
        { name: 'action', label: '작업', options: [
          { value: 'apply', label: '적용 (스태시 유지)' },
          { value: 'pop', label: '적용 후 스태시 제거 (Pop)' },
          { value: 'drop', label: '스태시 영구 삭제 (Drop)' }
        ]},
        { name: 'confirm', label: '삭제 시 확인란에 DELETE 입력', placeholder: 'drop 선택 시 DELETE 입력' }
      ],
      async values => {
        if (values.action === 'drop' && values.confirm !== 'DELETE') {
          throw new Error('영구 삭제하려면 DELETE를 입력하세요.');
        }
        await mutate('stash', { action: values.action, ref: stash.ref });
      },
      '실행',
      true
    );

    const wrap = el('div', undefined, 'stash-preview-wrap');
    const filesHeading = el('div', `변경된 파일 (${data.files.length})`, 'stash-preview-heading');
    const fileList = el('div', undefined, 'stash-preview-files');
    if (data.files.length) {
      for (const f of data.files) {
        const row = el('div', undefined, 'stash-preview-file');
        row.append(el('span', f.status, 'status-badge ' + f.status), el('span', f.path, 'file-name'));
        fileList.append(row);
      }
    } else {
      fileList.append(el('div', '표시할 파일 목록이 없습니다.', 'placeholder'));
    }

    const diffHeading = el('div', 'Diff 미리보기', 'stash-preview-heading');
    const diffBox = el('div', undefined, 'diff stash-preview-diff');
    ST.getRenderDiff()(diffBox, data.diff || '');

    wrap.append(filesHeading, fileList, diffHeading, diffBox);
    $('dialog-fields').prepend(wrap);
  }

  // Intercept sidebar stash clicks to open Stash Inspector instead of plain dialog
  $('sidebar-sections')?.addEventListener('click', event => {
    const item = event.target.closest('.tree-item');
    const group = event.target.closest('.sidebar-group');
    if (!item || !group || group.dataset.title !== '스태시') return;
    const msg = item.textContent.trim();
    const stash = (state.stashes || []).find(s => s.message === msg);
    if (!stash) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void openStashInspector(stash);
  }, true);

  // Enhance toolbar 'stash' command with scope (All / Staged Only / Selected Files)
  const prevCommand = ST.getCommand();
  ST.setCommand(name => {
    if (name === 'sync') { void syncBranchUI(); return; }
    if (name === 'stash') {
      if (!state.repo || state.busy) return;
      const checkedPaths = [
        ...document.querySelectorAll('#staged-files .file-select:checked, #unstaged-files .file-select:checked')
      ].map(i => i.value);
      const uniqueChecked = [...new Set(checkedPaths)];
      const hasStaged = (state.status?.files || []).some(staged);
      const scopeOptions = [
        { value: 'all', label: '모든 작업 디렉터리 변경' },
        ...(hasStaged ? [{ value: 'staged', label: '스테이지에 올라간 파일만 (--staged)' }] : []),
        ...(uniqueChecked.length ? [{ value: 'selected', label: `체크박스로 선택한 파일만 (${uniqueChecked.length}개)` }] : [])
      ];
      dialog(
        '스태시 저장',
        '커밋하지 않은 작업을 보관하고 작업 디렉터리를 정리합니다.',
        [
          { name: 'scope', label: '보관 범위', value: uniqueChecked.length ? 'selected' : 'all', options: scopeOptions },
          { name: 'message', label: '설명' },
          { name: 'includeUntracked', label: '추적하지 않는 파일 포함', type: 'checkbox', value: true }
        ],
        values => {
          if (values.scope === 'staged') {
            return mutate('stash', { action: 'save', message: values.message, stagedOnly: true, includeUntracked: false });
          }
          if (values.scope === 'selected') {
            return mutate('stash', { action: 'save', message: values.message, includeUntracked: values.includeUntracked, paths: uniqueChecked });
          }
          return mutate('stash', { action: 'save', message: values.message, includeUntracked: values.includeUntracked });
        },
        '스태시 저장'
      );
      return;
    }
    prevCommand(name);
  });

  // =========================================================================
  // 5. Right-Click Quick Copy (Commit SHA/Message, File Relative Path, File Stash)
  // =========================================================================
  function appendContextItems(extraItems) {
    const menu = document.querySelector('.context-menu');
    if (!menu || menu.hidden) return;
    for (const item of extraItems) {
      if (item === '---') { menu.append(el('hr')); continue; }
      if (item.hidden) continue;
      const btn = button(item.label, () => {
        menu.hidden = true;
        menu.replaceChildren();
        item.action();
      }, 'context-item' + (item.danger ? ' danger' : ''));
      menu.append(btn);
    }
    // Keep menu within viewport vertically after adding items
    const rect = menu.getBoundingClientRect();
    if (rect.bottom > window.innerHeight - 8) {
      menu.style.top = Math.max(4, window.innerHeight - rect.height - 8) + 'px';
    }
  }

  $('history-rows')?.addEventListener('contextmenu', event => {
    const tr = event.target.closest('tr[data-oid]');
    if (!tr) return;
    const commit = (state.history || []).find(c => c.oid === tr.dataset.oid);
    if (!commit) return;
    appendContextItems([
      '---',
      { label: `커밋 SHA 복사 (${commit.oid.slice(0, 8)})`, action: () => void copyToClipboard(commit.oid.slice(0, 8), '짧은 SHA') },
      { label: '커밋 전체 SHA 복사', action: () => void copyToClipboard(commit.oid, '전체 SHA') },
      { label: '커밋 메시지 복사', action: () => void copyToClipboard(commit.subject || '', '커밋 메시지') }
    ]);
  });

  for (const containerId of ['staged-files', 'unstaged-files']) {
    $(containerId)?.addEventListener('contextmenu', event => {
      const row = event.target.closest('.file-row');
      if (!row) return;
      const filePath = row.querySelector('.file-name')?.textContent;
      if (!filePath) return;
      appendContextItems([
        '---',
        { label: '상대 경로 복사', action: () => void copyToClipboard(filePath, '상대 경로') },
        {
          label: '이 파일만 스태시…',
          action: () => dialog(
            '선택 파일 스태시',
            `${filePath} 파일만 스태시에 보관합니다.`,
            [{ name: 'message', label: '설명', value: `stash: ${filePath}` }],
            v => mutate('stash', { action: 'save', message: v.message, includeUntracked: true, paths: [filePath] }),
            '스태시 저장'
          )
        }
      ]);
    });
  }

  // Also add "미리보기 (파일 & Diff)" to stash sidebar context menu
  $('sidebar-sections')?.addEventListener('contextmenu', event => {
    const item = event.target.closest('.tree-item');
    const group = event.target.closest('.sidebar-group');
    if (!item || !group || group.dataset.title !== '스태시') return;
    const stash = (state.stashes || []).find(s => s.message === item.textContent.trim());
    if (!stash) return;
    appendContextItems([
      '---',
      { label: '미리보기 (파일 & Diff)…', action: () => void openStashInspector(stash) }
    ]);
  });

  // =========================================================================
  // 8. Inline Conflict Block Resolution (Accept Current / Incoming / Both)
  // =========================================================================
  async function renderConflictResolver(target, filePath) {
    let info;
    try {
      info = await api('conflict-blocks', { path: filePath });
    } catch {
      return;
    }
    if (!info?.blocks?.length) return;
    if (state.selection?.path !== filePath || state.selection?.staged) return;

    const panel = el('div', undefined, 'conflict-resolver-panel');
    const header = el('div', undefined, 'conflict-resolver-header');
    header.append(el('strong', `충돌 블록 ${info.blocks.length}개 · 블록별 즉시 해결`));

    const bulkActions = el('div', undefined, 'conflict-bulk-actions');
    const resolveBlock = async (blockIndex, choice) => {
      await run('충돌 해결', async () => {
        const res = await api('resolve-conflict-block', { path: filePath, blockIndex, choice, stageIfDone: true }, 'POST');
        await refresh();
        if (res?.staged) {
          $('status-message').textContent = '모든 충돌이 해결되어 스테이지에 올라갔습니다.';
        } else {
          await ST.getShowDiff()(filePath, false);
        }
      });
    };

    bulkActions.append(
      button('모두 현재 수락', () => void resolveBlock('all', 'current'), 'conflict-btn current'),
      button('모두 수신 수락', () => void resolveBlock('all', 'incoming'), 'conflict-btn incoming'),
      button('모두 둘 다 수락', () => void resolveBlock('all', 'both'), 'conflict-btn both')
    );
    header.append(bulkActions);
    panel.append(header);

    for (const block of info.blocks) {
      const card = el('div', undefined, 'conflict-block-card');
      const cardHeader = el('div', undefined, 'conflict-block-header');
      cardHeader.append(el('span', `충돌 #${block.index + 1} (줄 ${block.startLine + 1}–${block.endLine + 1})`, 'conflict-block-title'));

      const btns = el('div', undefined, 'conflict-block-actions');
      btns.append(
        button('현재 변경 수락 (Current)', () => void resolveBlock(block.index, 'current'), 'conflict-btn current'),
        button('수신 변경 수락 (Incoming)', () => void resolveBlock(block.index, 'incoming'), 'conflict-btn incoming'),
        button('둘 다 수락 (Both)', () => void resolveBlock(block.index, 'both'), 'conflict-btn both')
      );
      cardHeader.append(btns);

      const cols = el('div', undefined, 'conflict-block-sides');
      const curSide = el('div', undefined, 'conflict-side current');
      curSide.append(el('div', `현재 (${block.currentLabel})`, 'conflict-side-label'), el('pre', block.current || '(빈 내용)', 'conflict-side-code'));

      const incSide = el('div', undefined, 'conflict-side incoming');
      incSide.append(el('div', `수신 (${block.incomingLabel})`, 'conflict-side-label'), el('pre', block.incoming || '(빈 내용)', 'conflict-side-code'));

      cols.append(curSide, incSide);
      card.append(cardHeader, cols);
      panel.append(card);
    }

    target.prepend(panel);
  }

  const prevShowDiff = ST.getShowDiff();
  ST.setShowDiff(async (filePath, isStaged) => {
    await prevShowDiff(filePath, isStaged);
    if (isStaged) return;
    const file = (state.status?.files || []).find(f => f.path === filePath);
    if (file?.conflicted && state.selection?.path === filePath && !state.selection?.staged) {
      await renderConflictResolver($('working-diff'), filePath);
    }
  });

  // =========================================================================
  // 9. Word-Level Inline Diff Highlight + Prev/Next Hunk Jump (↑ / ↓)
  // =========================================================================
  function computeInlineParts(oldStr, newStr) {
    if (oldStr === newStr) return null;
    if (oldStr.length > 2000 || newStr.length > 2000) return null;
    let prefix = 0;
    const minLen = Math.min(oldStr.length, newStr.length);
    while (prefix < minLen && oldStr[prefix] === newStr[prefix]) prefix++;
    let suffix = 0;
    while (
      suffix < minLen - prefix &&
      oldStr[oldStr.length - 1 - suffix] === newStr[newStr.length - 1 - suffix]
    ) suffix++;
    // Only highlight if there is meaningful shared context or short changed span
    if (prefix === 0 && suffix === 0) return null;
    return {
      oldPrefix: oldStr.slice(0, prefix),
      oldMid: oldStr.slice(prefix, oldStr.length - suffix),
      oldSuffix: suffix ? oldStr.slice(oldStr.length - suffix) : '',
      newPrefix: newStr.slice(0, prefix),
      newMid: newStr.slice(prefix, newStr.length - suffix),
      newSuffix: suffix ? newStr.slice(newStr.length - suffix) : ''
    };
  }

  function replaceRowCodeWithInline(row, sign, pre, mid, suf, cls) {
    // Preserve leading .line-number spans; replace trailing text nodes
    const keep = [...row.querySelectorAll('.line-number')];
    const buttons = [...row.querySelectorAll('button')];
    row.replaceChildren(...keep);
    row.append(document.createTextNode(sign + pre));
    if (mid) row.append(el('span', mid, cls));
    if (suf) row.append(document.createTextNode(suf));
    if (buttons.length) row.append(...buttons);
  }

  function applyWordDiffHighlights(target) {
    // Unified diff mode
    const rows = [...target.querySelectorAll(':scope > .diff-line')];
    if (rows.length) {
      let i = 0;
      while (i < rows.length) {
        if (!rows[i].classList.contains('deletion')) { i++; continue; }
        const dels = [];
        while (i < rows.length && rows[i].classList.contains('deletion')) dels.push(rows[i++]);
        const adds = [];
        while (i < rows.length && rows[i].classList.contains('addition')) adds.push(rows[i++]);
        const pairCount = Math.min(dels.length, adds.length);
        for (let k = 0; k < pairCount; k++) {
          const dRow = dels[k];
          const aRow = adds[k];
          const dText = [...dRow.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('');
          const aText = [...aRow.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('');
          if (!dText.startsWith('-') || !aText.startsWith('+')) continue;
          const parts = computeInlineParts(dText.slice(1), aText.slice(1));
          if (!parts) continue;
          replaceRowCodeWithInline(dRow, '-', parts.oldPrefix, parts.oldMid, parts.oldSuffix, 'diff-word-del');
          replaceRowCodeWithInline(aRow, '+', parts.newPrefix, parts.newMid, parts.newSuffix, 'diff-word-add');
        }
      }
      return;
    }

    // Split diff mode
    target.querySelectorAll('.split-diff-table tr').forEach(tr => {
      const delCell = tr.querySelector('td.split-code.deletion');
      const addCell = tr.querySelector('td.split-code.addition');
      if (!delCell || !addCell) return;
      const parts = computeInlineParts(delCell.textContent || '', addCell.textContent || '');
      if (!parts) return;
      delCell.replaceChildren(
        document.createTextNode(parts.oldPrefix),
        ...(parts.oldMid ? [el('span', parts.oldMid, 'diff-word-del')] : []),
        document.createTextNode(parts.oldSuffix)
      );
      addCell.replaceChildren(
        document.createTextNode(parts.newPrefix),
        ...(parts.newMid ? [el('span', parts.newMid, 'diff-word-add')] : []),
        document.createTextNode(parts.newSuffix)
      );
    });
  }

  // Prev/Next Hunk Jump buttons in .diff-controls
  let activeHunkIndex = -1;
  let hunkCounter = null;

  function getWorkingHunks() {
    return [...$('working-diff').querySelectorAll('.diff-line.hunk')];
  }

  function updateHunkCounter() {
    if (!hunkCounter) return;
    const hunks = getWorkingHunks();
    if (!hunks.length) {
      hunkCounter.textContent = '';
      hunkCounter.hidden = true;
    } else {
      const idx = activeHunkIndex >= 0 && activeHunkIndex < hunks.length ? activeHunkIndex + 1 : 0;
      hunkCounter.textContent = idx ? `${idx}/${hunks.length}` : `${hunks.length}개 블록`;
      hunkCounter.hidden = false;
    }
  }

  function jumpHunk(delta) {
    const hunks = getWorkingHunks();
    if (!hunks.length) return;
    hunks.forEach(h => h.classList.remove('hunk-focused'));
    if (activeHunkIndex < 0) activeHunkIndex = delta > 0 ? 0 : hunks.length - 1;
    else activeHunkIndex = (activeHunkIndex + delta + hunks.length) % hunks.length;
    const target = hunks[activeHunkIndex];
    target.classList.add('hunk-focused');
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    updateHunkCounter();
  }

  const diffControls = document.querySelector('.diff-controls');
  if (diffControls && !diffControls.querySelector('.hunk-nav-group')) {
    const navGroup = el('span', undefined, 'hunk-nav-group');
    const prevBtn = button('↑', () => jumpHunk(-1), 'hunk-nav-btn');
    prevBtn.title = '이전 변경 블록으로 이동';
    prevBtn.setAttribute('aria-label', '이전 변경 블록');
    const nextBtn = button('↓', () => jumpHunk(1), 'hunk-nav-btn');
    nextBtn.title = '다음 변경 블록으로 이동';
    nextBtn.setAttribute('aria-label', '다음 변경 블록');
    hunkCounter = el('span', '', 'hunk-nav-counter');
    hunkCounter.hidden = true;
    navGroup.append(prevBtn, nextBtn, hunkCounter);
    diffControls.prepend(navGroup);
  }

  const prevRenderDiff = ST.getRenderDiff();
  ST.setRenderDiff((target, text) => {
    prevRenderDiff(target, text);
    if (text) applyWordDiffHighlights(target);
    if (target.id === 'working-diff') {
      activeHunkIndex = -1;
      updateHunkCounter();
    }
  });

  // =========================================================================
  // 10. Click File Row to Toggle Checkbox (in Staged & Unstaged lists)
  // =========================================================================
  const lastClickedByList = new Map();
  for (const listId of ['staged-files', 'unstaged-files']) {
    const box = $(listId);
    if (!box) continue;

    box.addEventListener('change', event => {
      if (!event.target.classList?.contains('file-select')) return;
      const row = event.target.closest('.file-row');
      if (row) row.classList.toggle('row-checked', event.target.checked);
    });

    box.addEventListener('click', event => {
      if (event.target.closest('button') || event.target.closest('input.file-select')) return;
      const row = event.target.closest('.file-row');
      if (!row) return;
      const checkbox = row.querySelector('input.file-select');
      if (!checkbox) return;

      const allRows = [...box.querySelectorAll('.file-row')];
      const currentIdx = allRows.indexOf(row);
      const lastIdx = lastClickedByList.get(listId);

      if (event.shiftKey && lastIdx !== undefined && lastIdx >= 0 && lastIdx < allRows.length) {
        const [start, end] = currentIdx > lastIdx ? [lastIdx, currentIdx] : [currentIdx, lastIdx];
        const targetState = !checkbox.checked;
        for (let k = start; k <= end; k++) {
          const cb = allRows[k].querySelector('input.file-select');
          if (cb) {
            cb.checked = targetState;
            allRows[k].classList.toggle('row-checked', targetState);
          }
        }
      } else {
        checkbox.checked = !checkbox.checked;
        row.classList.toggle('row-checked', checkbox.checked);
      }
      lastClickedByList.set(listId, currentIdx);
    });
  }
})();
