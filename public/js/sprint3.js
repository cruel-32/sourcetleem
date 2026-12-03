'use strict';
(() => {
  const ST = window.SourceTleem;
  if (!ST) return;
  const { $, state, api, mutate, refresh, dialog, notice, run, el, button, svgNode, placeholder } = ST;

  // =========================================================================
  // 1. Diff Toolbar: Unified/Split, Ignore Whitespace (-w), Context Lines (-U)
  // =========================================================================
  state.diffOpts = {
    viewMode: localStorage.getItem('sourcetleem.diffViewMode') || 'unified',
    ignoreWhitespace: localStorage.getItem('sourcetleem.diffIgnoreWs') === 'true',
    contextLines: Number(localStorage.getItem('sourcetleem.diffContext') || '3')
  };

  const diffHeader = $('diff-title')?.parentElement;
  if (diffHeader) {
    const controls = el('div', undefined, 'diff-controls');
    const modeSel = el('select');
    modeSel.setAttribute('aria-label', 'Diff 보기 방식');
    for (const [v, label] of [['unified', '통합 Diff'], ['split', '좌우 비교 (Split)']]) {
      const o = el('option', label); o.value = v; modeSel.append(o);
    }
    modeSel.value = state.diffOpts.viewMode;

    const ctxSel = el('select');
    ctxSel.setAttribute('aria-label', '컨텍스트 줄 수');
    for (const n of [3, 10, 25, 50]) {
      const o = el('option', `${n}줄`); o.value = String(n); ctxSel.append(o);
    }
    ctxSel.value = String(state.diffOpts.contextLines);

    const wsLabel = el('label', undefined, 'diff-ws-toggle');
    const wsBox = el('input'); wsBox.type = 'checkbox'; wsBox.checked = state.diffOpts.ignoreWhitespace;
    wsLabel.append(wsBox, document.createTextNode(' 공백 무시'));

    const reloadCurrentDiff = () => {
      state.diffOpts.viewMode = modeSel.value;
      state.diffOpts.contextLines = Number(ctxSel.value);
      state.diffOpts.ignoreWhitespace = wsBox.checked;
      try {
        localStorage.setItem('sourcetleem.diffViewMode', state.diffOpts.viewMode);
        localStorage.setItem('sourcetleem.diffContext', String(state.diffOpts.contextLines));
        localStorage.setItem('sourcetleem.diffIgnoreWs', String(state.diffOpts.ignoreWhitespace));
      } catch {}
      if (state.selection) void ST.getShowDiff()(state.selection.path, state.selection.staged).catch(notice);
    };
    modeSel.onchange = reloadCurrentDiff;
    ctxSel.onchange = reloadCurrentDiff;
    wsBox.onchange = reloadCurrentDiff;

    controls.append(modeSel, ctxSel, wsLabel);
    diffHeader.append(controls);
  }

  // =========================================================================
  // 2. Image Diff Viewer (Side-by-Side, Swipe Slider, Onion-Skin)
  // =========================================================================
  const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|ico|svg)$/i;

  function renderImageDiff(target, imgData) {
    target.replaceChildren();
    const wrap = el('div', undefined, 'image-diff-wrap');
    const bar = el('div', undefined, 'image-diff-bar');
    const modes = [
      ['side', '나란히 보기'],
      ['swipe', '슬라이더 비교'],
      ['onion', '오버레이 (투명도)']
    ];
    let currentMode = 'side';
    const stage = el('div', undefined, 'image-diff-stage');

    const draw = () => {
      stage.replaceChildren();
      bar.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.mode === currentMode));
      if (currentMode === 'side') {
        const grid = el('div', undefined, 'image-side-grid');
        for (const [label, src] of [['이전 (Before)', imgData.before], ['이후 (After)', imgData.after]]) {
          const card = el('div', undefined, 'image-card');
          card.append(el('div', label, 'image-card-label'));
          if (src) { const img = el('img'); img.src = src; img.alt = label; card.append(img); }
          else card.append(el('div', '이미지 없음', 'placeholder'));
          grid.append(card);
        }
        stage.append(grid);
      } else if (currentMode === 'swipe') {
        if (!imgData.before || !imgData.after) {
          stage.append(el('div', '슬라이더 비교는 이전/이후 이미지가 모두 있을 때 사용할 수 있습니다.', 'placeholder'));
          return;
        }
        const slider = el('input'); slider.type = 'range'; slider.min = '0'; slider.max = '100'; slider.value = '50'; slider.className = 'image-slider';
        const box = el('div', undefined, 'image-overlay-box');
        const imgBefore = el('img'); imgBefore.src = imgData.before; imgBefore.alt = 'Before';
        const clip = el('div', undefined, 'image-swipe-clip');
        clip.style.width = '50%';
        const imgAfter = el('img'); imgAfter.src = imgData.after; imgAfter.alt = 'After';
        clip.append(imgAfter);
        box.append(imgBefore, clip);
        slider.oninput = () => { clip.style.width = slider.value + '%'; };
        stage.append(slider, box);
      } else {
        if (!imgData.before || !imgData.after) {
          stage.append(el('div', '오버레이 비교는 이전/이후 이미지가 모두 있을 때 사용할 수 있습니다.', 'placeholder'));
          return;
        }
        const slider = el('input'); slider.type = 'range'; slider.min = '0'; slider.max = '100'; slider.value = '50'; slider.className = 'image-slider';
        const box = el('div', undefined, 'image-overlay-box');
        const imgBefore = el('img'); imgBefore.src = imgData.before; imgBefore.alt = 'Before';
        const imgAfter = el('img', undefined, 'image-onion-top'); imgAfter.src = imgData.after; imgAfter.alt = 'After';
        imgAfter.style.opacity = '0.5';
        box.append(imgBefore, imgAfter);
        slider.oninput = () => { imgAfter.style.opacity = String(Number(slider.value) / 100); };
        stage.append(slider, box);
      }
    };

    for (const [mode, label] of modes) {
      const btn = button(label, () => { currentMode = mode; draw(); }, 'image-mode-btn');
      btn.dataset.mode = mode;
      bar.append(btn);
    }
    wrap.append(bar, stage);
    target.append(wrap);
    draw();
  }
  ST.renderImageDiff = renderImageDiff;
  ST.buildLineSelectionPatch = buildLineSelectionPatch;

  // Override showDiff to pass diffOpts & handle Image Diff automatically
  ST.setShowDiff(async (filePath, isStaged) => {
    state.selection = { path: filePath, staged: isStaged };
    const selection = state.selection;
    const version = state.version;
    $('diff-title').textContent = filePath + (isStaged ? ' · 스테이지' : ' · 작업 디렉터리');
    document.querySelectorAll('#staged-files .file-row,#unstaged-files .file-row').forEach(row =>
      row.classList.toggle('selected', row.querySelector('.file-name')?.textContent === filePath && row.closest('#staged-files,#unstaged-files')?.id === (isStaged ? 'staged-files' : 'unstaged-files'))
    );
    if (IMAGE_EXT_RE.test(filePath)) {
      const imgData = await api('image-diff', { path: filePath, staged: isStaged });
      if (version !== state.version || selection !== state.selection) return;
      if (imgData.isImage) { renderImageDiff($('working-diff'), imgData); return; }
    }
    const diff = await api('diff', {
      path: filePath,
      staged: isStaged,
      ignoreWhitespace: state.diffOpts.ignoreWhitespace,
      contextLines: state.diffOpts.contextLines
    });
    if (version !== state.version || selection !== state.selection) return;
    ST.getRenderDiff()($('working-diff'), diff);
  });

  // =========================================================================
  // 3. Side-by-Side Split Diff + Line-Level Staging inside Hunks
  // =========================================================================
  function buildLineSelectionPatch(header, hunkLines, selectedIndices, isReverse) {
    const out = [hunkLines[0]];
    for (let i = 1; i < hunkLines.length; i++) {
      const line = hunkLines[i];
      const chosen = selectedIndices.has(i);
      if (line.startsWith('+')) {
        if (isReverse) {
          out.push(chosen ? line : ' ' + line.slice(1));
        } else {
          if (chosen) out.push(line);
        }
      } else if (line.startsWith('-')) {
        if (isReverse) {
          if (chosen) out.push(line);
        } else {
          out.push(chosen ? line : ' ' + line.slice(1));
        }
      } else {
        out.push(line);
      }
    }
    return header + out.join('\n').replace(/\n*$/, '\n');
  }

  function renderSplitDiff(target, text) {
    target.replaceChildren();
    if (!text) { placeholder(target, '표시할 텍스트 변경이 없습니다.'); return; }
    const table = el('table', undefined, 'split-diff-table');
    const tbody = el('tbody');
    let oldLine = 0, newLine = 0;
    const lines = String(text).split('\n');
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/);
      if (hunk) {
        oldLine = Number(hunk[1]); newLine = Number(hunk[2]);
        const tr = el('tr', undefined, 'diff-line hunk');
        const td = el('td', line); td.colSpan = 4; tr.append(td); tbody.append(tr); i++; continue;
      }
      if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ') || line.startsWith('new file') || line.startsWith('deleted file')) {
        const tr = el('tr', undefined, 'diff-line meta');
        const td = el('td', line); td.colSpan = 4; tr.append(td); tbody.append(tr); i++; continue;
      }
      if (line.startsWith('-') || line.startsWith('+')) {
        const dels = [], adds = [];
        while (i < lines.length && lines[i].startsWith('-')) dels.push({ num: oldLine++, text: lines[i++].slice(1) });
        while (i < lines.length && lines[i].startsWith('+')) adds.push({ num: newLine++, text: lines[i++].slice(1) });
        const max = Math.max(dels.length, adds.length);
        for (let k = 0; k < max; k++) {
          const d = dels[k], a = adds[k];
          const tr = el('tr');
          tr.append(
            el('td', d ? String(d.num) : '', 'split-num' + (d ? ' deletion' : '')),
            el('td', d ? d.text : '', 'split-code' + (d ? ' deletion' : '')),
            el('td', a ? String(a.num) : '', 'split-num' + (a ? ' addition' : '')),
            el('td', a ? a.text : '', 'split-code' + (a ? ' addition' : ''))
          );
          tbody.append(tr);
        }
        continue;
      }
      const tr = el('tr');
      const code = line.startsWith(' ') ? line.slice(1) : line;
      const o = line.startsWith(' ') ? String(oldLine++) : '';
      const n = line.startsWith(' ') ? String(newLine++) : '';
      tr.append(el('td', o, 'split-num'), el('td', code, 'split-code'), el('td', n, 'split-num'), el('td', code, 'split-code'));
      tbody.append(tr);
      i++;
    }
    table.append(tbody);
    target.append(table);
  }

  const prevRenderDiff = ST.getRenderDiff();
  ST.setRenderDiff((target, text) => {
    if (state.diffOpts.viewMode === 'split' && text && !/^(Binary)/m.test(text)) {
      renderSplitDiff(target, text);
      return;
    }
    prevRenderDiff(target, text);
    // Attach line-level selection checkboxes for partial line staging on working-diff
    if (target.id !== 'working-diff' || !text || !state.selection) return;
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
      const selected = new Set();
      const hunkRow = allRows[startIdx];
      if (!hunkRow) return;
      const stageLinesBtn = button(selection.staged ? '선택 줄 내리기' : '선택 줄 올리기', () => {
        if (!selected.size) { notice(new Error('변경된 줄(+/-)을 클릭해 선택한 뒤 실행하세요.')); return; }
        const patch = buildLineSelectionPatch(header, hunkLines, selected, selection.staged);
        void run('선택 줄 처리', () => mutate('stage-patch', { patch, reverse: selection.staged }));
      }, 'hunk-action line-stage-btn');
      stageLinesBtn.hidden = true;
      hunkRow.append(stageLinesBtn);

      for (let rel = 1; rel < hunkLines.length; rel++) {
        const line = hunkLines[rel];
        if (!line.startsWith('+') && !line.startsWith('-')) continue;
        const row = allRows[startIdx + rel];
        if (!row) continue;
        row.classList.add('selectable-line');
        row.title = '클릭하여 이 줄만 부분 스테이지 선택';
        row.addEventListener('click', () => {
          if (selected.has(rel)) { selected.delete(rel); row.classList.remove('line-chosen'); }
          else { selected.add(rel); row.classList.add('line-chosen'); }
          stageLinesBtn.hidden = selected.size === 0;
        });
      }
    });
  });

  // =========================================================================
  // 4. Interactive Rebase Editor UI
  // =========================================================================
  async function openInteractiveRebase(baseOid) {
    if (!state.repo || state.busy) return;
    try {
      const plan = await api('rebase-plan', { base: baseOid });
      if (!plan.commits.length) {
        notice(new Error('선택한 커밋 이후에 리베이스할 커밋이 없습니다. 이전 부모 커밋을 선택하세요.'));
        return;
      }
      const entries = plan.commits.map(c => ({ ...c, message: c.subject }));

      dialog(
        '인터랙티브 리베이스 (Interactive Rebase)',
        `기준 커밋: ${plan.base.slice(0, 8)} (${entries.length}개 커밋)\n순서와 액션을 조정한 뒤 실행하세요. 충돌 시 파일 상태에서 해결 후 계속/중단할 수 있습니다.`,
        [],
        async () => {
          await mutate('interactive-rebase', {
            base: plan.base,
            entries: entries.map(e => ({ oid: e.oid, action: e.action, subject: e.subject, message: e.message }))
          });
        },
        '리베이스 실행',
        true
      );

      const listWrap = el('div', undefined, 'rebase-list-wrap');
      const renderRows = () => {
        listWrap.replaceChildren();
        entries.forEach((entry, idx) => {
          const row = el('div', undefined, 'rebase-row');
          const sel = el('select');
          for (const act of ['pick', 'reword', 'edit', 'squash', 'fixup', 'drop']) {
            const o = el('option', act); o.value = act; sel.append(o);
          }
          sel.value = entry.action;

          const msgInput = el('input');
          msgInput.type = 'text';
          msgInput.value = entry.message;
          msgInput.className = 'rebase-msg';
          msgInput.disabled = entry.action !== 'reword';
          msgInput.oninput = () => { entry.message = msgInput.value; };
          sel.onchange = () => { entry.action = sel.value; msgInput.disabled = entry.action !== 'reword'; };

          const up = button('↑', () => {
            if (idx === 0) return;
            [entries[idx - 1], entries[idx]] = [entries[idx], entries[idx - 1]];
            renderRows();
          }, 'rebase-move');
          const down = button('↓', () => {
            if (idx === entries.length - 1) return;
            [entries[idx + 1], entries[idx]] = [entries[idx], entries[idx + 1]];
            renderRows();
          }, 'rebase-move');
          up.disabled = idx === 0;
          down.disabled = idx === entries.length - 1;

          row.append(sel, el('code', entry.shortOid, 'rebase-sha'), msgInput, up, down);
          listWrap.append(row);
        });
      };
      renderRows();
      $('dialog-fields').append(listWrap);
    } catch (err) {
      notice(err);
    }
  }
  ST.openInteractiveRebase = openInteractiveRebase;

  // Add Interactive Rebase button to commit detail commands
  const commitCommands = $('commit-commands');
  if (commitCommands && !commitCommands.querySelector('[data-commit-action="interactive-rebase"]')) {
    const btn = button('인터랙티브 리베이스…', () => {
      if (state.commit) void openInteractiveRebase(state.commit.oid);
    });
    btn.dataset.commitAction = 'interactive-rebase';
    commitCommands.append(btn);
  }

  // =========================================================================
  // 5. Multi-Color Branch Lane Graph + Windowed Rendering for Large History
  // =========================================================================
  const LANE_COLORS = ['#2684ff', '#36b37e', '#ff5630', '#6554c0', '#ffab00', '#00b8d9', '#e91e63', '#8d6e63'];
  const ROW_HEIGHT = 22;

  ST.setRenderHistory(() => {
    const target = $('history-rows');
    const wrap = document.querySelector('.history-table-wrap');
    target.replaceChildren();
    if (!state.history.length && !(state.status.files || []).length) {
      const row = el('tr'), cell = el('td', '커밋이 없습니다.', 'placeholder');
      cell.colSpan = 5; row.append(cell); target.append(row);
      return;
    }

    // Precompute lane topology once for all loaded commits
    const topology = [];
    let lanes = [];
    for (const commit of state.history) {
      let lane = lanes.indexOf(commit.oid);
      if (lane < 0) { lane = lanes.length; lanes.push(commit.oid); }
      const before = [...lanes];
      lanes.splice(lane, 1);
      for (const [i, parent] of (commit.parents || []).entries()) {
        if (!lanes.includes(parent)) lanes.splice(Math.min(lane + i, lanes.length), 0, parent);
      }
      topology.push({ commit, lane, before, after: [...lanes] });
    }

    const renderRow = item => {
      const { commit, lane, before, after } = item;
      const color = i => LANE_COLORS[i % LANE_COLORS.length];
      const svg = svgNode('svg', { viewBox: '0 0 110 22', width: 110, height: 22, class: 'graph', 'aria-label': `${(commit.parents || []).length}개 부모 커밋` });
      const x = i => 10 + Math.min(i, 7) * 12;
      before.forEach((oid, i) => {
        if (i === lane) return;
        const end = after.indexOf(oid);
        if (end < 0) return;
        const p = svgNode('path', { d: `M ${x(i)} 0 L ${x(i)} 11 L ${x(end)} 22`, class: 'graph-line' });
        p.style.stroke = color(i);
        svg.append(p);
      });
      const topLine = svgNode('path', { d: `M ${x(lane)} 0 L ${x(lane)} 11`, class: 'graph-line' });
      topLine.style.stroke = color(lane);
      svg.append(topLine);
      for (const parent of commit.parents || []) {
        const end = after.indexOf(parent);
        if (end < 0) continue;
        const p = svgNode('path', { d: `M ${x(lane)} 11 L ${x(end)} 22`, class: 'graph-line' });
        p.style.stroke = color(end);
        svg.append(p);
      }
      const dot = svgNode('circle', { cx: x(lane), cy: 11, r: 3.8, class: 'graph-dot' });
      dot.style.fill = color(lane);
      svg.append(dot);

      const row = el('tr');
      row.tabIndex = 0;
      row.dataset.oid = commit.oid;
      if (state.commit?.oid === commit.oid) row.classList.add('selected');
      const graphCell = el('td'); graphCell.append(svg);
      const subject = el('td');
      const refs = Array.isArray(commit.refs) ? commit.refs : String(commit.refs || '').split(',').map(s => s.trim()).filter(Boolean);
      for (const ref of refs) subject.append(el('span', ref, 'ref-badge'));
      subject.append(document.createTextNode(commit.subject));
      subject.title = commit.subject;
      const date = new Date(commit.date);
      row.append(
        graphCell, subject,
        el('td', commit.oid.slice(0, 8)),
        el('td', commit.author),
        el('td', Number.isNaN(date.getTime()) ? commit.date : date.toLocaleString('ko-KR', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }))
      );
      row.onclick = () => void ST.selectCommit(commit).catch(notice);
      row.onkeydown = e => { if (e.key === 'Enter') row.click(); };
      return row;
    };

    // Virtual windowing when > 250 commits
    const paintWindow = () => {
      const frag = document.createDocumentFragment();
      if (!state.fileHistoryPath && (state.status.files || []).length) {
        const working = el('tr', undefined, 'working-copy-row');
        working.tabIndex = 0;
        working.append(el('td', ''), el('td', '커밋하지 않은 변경'), el('td', ''), el('td', ''), el('td', ''));
        working.onclick = () => ST.showView('status');
        working.onkeydown = e => { if (e.key === 'Enter') working.click(); };
        frag.append(working);
      }
      if (topology.length <= 250 || !wrap) {
        for (const item of topology) frag.append(renderRow(item));
        target.replaceChildren(frag);
        return;
      }
      const scrollTop = wrap.scrollTop;
      const viewH = wrap.clientHeight || 400;
      const start = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - 15);
      const end = Math.min(topology.length, Math.ceil((scrollTop + viewH) / ROW_HEIGHT) + 25);
      if (start > 0) {
        const pad = el('tr'); const td = el('td'); td.colSpan = 5; td.style.height = (start * ROW_HEIGHT) + 'px'; pad.append(td); frag.append(pad);
      }
      for (let i = start; i < end; i++) frag.append(renderRow(topology[i]));
      if (end < topology.length) {
        const pad = el('tr'); const td = el('td'); td.colSpan = 5; td.style.height = ((topology.length - end) * ROW_HEIGHT) + 'px'; pad.append(td); frag.append(pad);
      }
      target.replaceChildren(frag);
    };

    if (wrap) wrap.onscroll = topology.length > 250 ? paintWindow : null;
    paintWindow();
  });

  // =========================================================================
  // 6. Git Flow Finish Policy Options
  // =========================================================================
  ST.setGitFlowDialog(async () => {
    const info = await api('gitflow');
    if (!info.configured) {
      const local = state.branches.filter(b => !b.remote).map(b => b.name);
      dialog('Git Flow 설정', '기준 브랜치와 저장소별 prefix를 설정합니다. develop 브랜치가 없으면 master에서 생성합니다.', [
        { name: 'master', label: 'Main / master 브랜치', options: local.map(n => ({ value: n, label: n })) },
        { name: 'develop', label: 'Develop 브랜치', value: 'develop', required: true },
        { name: 'feature', label: 'Feature prefix', value: 'feature/', required: true },
        { name: 'release', label: 'Release prefix', value: 'release/', required: true },
        { name: 'hotfix', label: 'Hotfix prefix', value: 'hotfix/', required: true },
        { name: 'tag', label: '버전 태그 prefix', value: 'v' }
      ], async values => { await api('gitflow/config', values, 'POST'); await refresh(); }, '설정 저장');
      return;
    }
    const defaultRemote = state.remotes.some(r => r.name === 'origin') ? 'origin' : state.remotes[0]?.name || 'origin';
    dialog('Git Flow (고급 정책 포함)', 'feature/release는 develop에서, hotfix는 master에서 분기합니다. 완료 시 삭제·스쿼시·태그 메시지·원격 푸시 정책을 선택할 수 있습니다.', [
      { name: 'action', label: '작업', options: [{ value: 'start', label: '브랜치 시작' }, { value: 'finish', label: '브랜치 완료' }] },
      { name: 'kind', label: '종류', options: [{ value: 'feature', label: 'Feature' }, { value: 'release', label: 'Release' }, { value: 'hotfix', label: 'Hotfix' }] },
      { name: 'name', label: '새 이름 또는 완료할 전체 브랜치 이름', value: state.status.branch || '', required: true },
      { name: 'version', label: 'Release / hotfix 버전 (완료 시, 예: 1.2.0)' },
      { name: 'tagMessage', label: '태그 메시지 (선택, 비워두면 기본값)' },
      { name: 'deleteBranch', label: '완료 후 분기 브랜치 삭제', type: 'checkbox', value: true },
      { name: 'squash', label: 'Feature 완료 시 단일 커밋으로 스쿼시 (--squash)', type: 'checkbox', value: false },
      { name: 'push', label: '완료 후 기준 브랜치 및 태그를 원격에 푸시', type: 'checkbox', value: false },
      { name: 'remote', label: '푸시할 원격', value: defaultRemote, options: state.remotes.length ? state.remotes.map(r => r.name) : ['origin'] }
    ], values => values.action === 'start'
      ? mutate('gitflow', { action: 'start', kind: values.kind, name: values.name })
      : mutate('gitflow', { action: 'finish', kind: values.kind, name: values.name, version: values.version, tagMessage: values.tagMessage, deleteBranch: values.deleteBranch, squash: values.squash, push: values.push, remote: values.remote }),
    '실행');
  });
})();
