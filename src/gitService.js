'use strict';

const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const queues = new Map();
const externalToolNames = new Set(['bc','bc3','vimdiff','nvimdiff','meld','kdiff3','tkdiff','xxdiff','opendiff','p4merge','araxis','winmerge','tortoisemerge','codecompare','kompare','diffuse','ecmerge','emerge']);

function value(input, label = 'value') {
  if (typeof input !== 'string' || !input.trim() || input.includes('\0') || input.startsWith('-')) throw new Error(`Invalid ${label}`);
  return input;
}
function textValue(input, label = 'text') {
  if (typeof input !== 'string' || !input.trim() || input.includes('\0')) throw new Error(`Invalid ${label}`);
  return input;
}
function files(input) {
  if (!Array.isArray(input) || !input.length) throw new Error('Select at least one file');
  return input.map(p => { if (typeof p !== 'string' || !p || p.includes('\0')) throw new Error('Invalid file path'); if (path.isAbsolute(p) || p.split(/[\\/]/).includes('..')) throw new Error('Path must be inside repository'); return `:(literal)${p}`; });
}
function boolean(input, label) { if (typeof input !== 'boolean') throw new Error(`${label} must be a boolean`); return input; }
function run(dir, args, input) {
  return new Promise((resolve, reject) => {
    const child = execFile(process.env.GIT_EXECUTABLE || 'git', ['-c', 'core.quotepath=false', ...args], {
    cwd: dir, encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024, timeout: 120000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_SEQUENCE_EDITOR: 'true' }
  }, (error, stdout, stderr) => {
    if (error) { const failure = new Error(error.killed ? 'Git command timed out after 120 seconds' : stderr.trim() || stdout.trim() || error.message); failure.code = error.code; reject(failure); } else resolve(stdout);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}
const repoMetaCache = new Map();
async function repoInfo(dir) {
  value(dir, 'repository directory');
  const resolved = await fs.realpath(path.resolve(dir));
  const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  const cached = repoMetaCache.get(key);
  if (cached && Date.now() - cached.at < 10000) return cached;
  const out = (await run(resolved, ['rev-parse', '--is-inside-work-tree', '--show-toplevel', '--git-dir'])).trim().split(/\r?\n/);
  if (out[0]?.trim() !== 'true' || !out[1] || !out[2]) throw new Error('Not a working tree');
  const root = await fs.realpath(out[1].trim());
  const gitDir = path.resolve(resolved, out[2].trim());
  const info = { root, gitDir, at: Date.now() };
  repoMetaCache.set(key, info);
  const rootKey = process.platform === 'win32' ? root.toLowerCase() : root;
  repoMetaCache.set(rootKey, info);
  return info;
}
async function repository(dir) {
  return (await repoInfo(dir)).root;
}
async function read(dir, callback) { return callback(await repository(dir)); }
async function mutate(dir, callback) {
  const root = await repository(dir), key = process.platform === 'win32' ? root.toLowerCase() : root;
  const previous = queues.get(key) || Promise.resolve();
  const current = previous.catch(() => {}).then(() => callback(root)); queues.set(key, current);
  try { return await current; } finally { if (queues.get(key) === current) queues.delete(key); }
}
async function refExists(dir, ref) { value(ref, 'revision'); return (await run(dir, ['rev-parse', '--verify', `${ref}^{commit}`])).trim(); }
async function branchName(dir, name) { value(name, 'branch'); await run(dir, ['check-ref-format', '--branch', name]); return name; }
const api = {
  repository,
  validateRepository: repository,
  gitInfo: async () => ({ version: (await run(process.cwd(), ['--version'])).trim() }),
  status: async dir => {
    const { root, gitDir } = await repoInfo(dir);
    const chunks = (await run(root, ['status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all'])).split('\0');
    const result = { branch: '', oid: '', ahead: 0, behind: 0, files: [], unborn: false };
    for (let i = 0; i < chunks.length; i++) {
      const line = chunks[i];
      if (line.startsWith('# branch.oid ')) { result.oid = line.slice(13); result.unborn = result.oid === '(initial)'; }
      else if (line.startsWith('# branch.head ')) result.branch = line.slice(14);
      else if (line.startsWith('# branch.ab ')) { const m = line.match(/\+(\d+) -(\d+)/); if (m) { result.ahead = +m[1]; result.behind = +m[2]; } }
      else if (/^[12u] /.test(line)) {
        const count = line[0] === '1' ? 8 : line[0] === '2' ? 9 : 10;
        const fields = line.split(' '), xy = fields[1];
        const entry = { path: fields.slice(count).join(' '), index: xy[0] === '.' ? ' ' : xy[0], worktree: xy[1] === '.' ? ' ' : xy[1], conflicted: line[0] === 'u' };
        if (line[0] === '2') entry.originalPath = chunks[++i]; result.files.push(entry);
      } else if (line.startsWith('? ')) result.files.push({ path: line.slice(2), index: '?', worktree: '?', conflicted: false });
    }
    result.operation = null;
    result.mergeMessage = '';
    for (const [marker, operation] of [['MERGE_HEAD', 'merge'], ['rebase-merge', 'rebase'], ['rebase-apply', 'rebase'], ['CHERRY_PICK_HEAD', 'cherryPick'], ['REVERT_HEAD', 'revert']]) {
      try { await fs.access(path.join(gitDir, marker)); result.operation = operation; break; } catch {}
    }
    if (result.operation === 'merge' || result.operation === 'cherryPick' || result.operation === 'revert') {
      try {
        const raw = await fs.readFile(path.join(gitDir, 'MERGE_MSG'), 'utf8');
        result.mergeMessage = raw.split(/\r?\n/).filter(line => !line.startsWith('#')).join('\n').trim();
      } catch {}
    }
    return result;
  },
  recentMessages: (dir, { limit = 20 } = {}) => read(dir, async root => {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Invalid recent messages limit');
    let stdout;
    try { stdout = await run(root, ['log', `--max-count=${limit}`, '--format=%B%x00']); }
    catch (error) { if (/does not have any commits yet|ambiguous argument 'HEAD'/i.test(error.message)) return []; throw error; }
    const entries = stdout.split('\0');
    const seen = new Set(), result = [];
    for (const raw of entries) {
      const msg = raw.trim();
      if (!msg || seen.has(msg)) continue;
      seen.add(msg); result.push(msg);
    }
    return result;
  }),
  remoteBranches: (dir, { remote = 'origin' } = {}) => read(dir, async root => {
    value(remote, 'remote');
    const names = (await run(root, ['remote'])).trim().split('\n').filter(Boolean);
    if (!names.includes(remote)) throw new Error('Select a configured remote');
    const output = await run(root, ['ls-remote', '--heads', '--', remote]);
    return output.trim().split('\n').filter(Boolean).map(line => {
      const ref = line.split('\t')[1] || '';
      return ref.replace(/^refs\/heads\//, '');
    }).filter(Boolean);
  }),
  history: (dir, { limit = 200, skip = 0, search, ref, author, pickaxe, since, until, sha } = {}) => read(dir, async root => {
    if (!Number.isInteger(limit) || limit < 1 || limit > 5000 || !Number.isInteger(skip) || skip < 0 || skip > 1000000) throw new Error('Invalid history page');
    if (sha) {
      let oid;
      try { oid = await refExists(root, sha); } catch { return []; }
      const fields = (await run(root, ['log', '-n', '1', '--date=iso-strict', '--format=%H%x00%P%x00%s%x00%an%x00%ae%x00%aI%x00%D%x00', '-z', oid])).split('\0');
      if (!fields[0]) return [];
      const [h, parents, subject, an, ae, date, refs] = fields.slice(0, 7);
      return [{ oid: h, parents: parents ? parents.split(' ') : [], subject, author: an, email: ae, date, refs }];
    }
    try { await refExists(root, ref || 'HEAD'); } catch (error) { if (!ref && (await api.status(root)).unborn) return []; throw error; }
    const args = ['log', '--topo-order', `--max-count=${limit}`, ...(skip ? [`--skip=${skip}`] : []), '--date=iso-strict', '--format=%H%x00%P%x00%s%x00%an%x00%ae%x00%aI%x00%D%x00', '-z'];
    if (search) args.push('--fixed-strings', `--grep=${textValue(search, 'search')}`);
    if (author) args.push(`--author=${textValue(author, 'author')}`);
    if (pickaxe) args.push(`-S${textValue(pickaxe, 'pickaxe')}`);
    if (since) args.push(`--since=${textValue(since, 'since date')}`);
    if (until) args.push(`--until=${textValue(until, 'until date')}`);
    args.push(ref ? value(ref, 'revision') : '--all', '--');
    const fields = (await run(root, args)).split('\0'); const result = [];
    for (let i = 0; i < fields.length;) {
      if (!fields[i]) { i++; continue; }
      const [oid, parents, subject, author, email, date, refs] = fields.slice(i, i + 7); i += 7;
      result.push({ oid, parents: parents ? parents.split(' ') : [], subject, author, email, date, refs });
    }
    return result;
  }),
  diff: (dir, { path: file, staged = false, commit, ignoreWhitespace = false, contextLines = 3 } = {}) => read(dir, async root => {
    boolean(staged, 'staged');
    boolean(ignoreWhitespace, 'ignoreWhitespace');
    if (!Number.isInteger(contextLines) || contextLines < 0 || contextLines > 100) throw new Error('Invalid contextLines');
    if (file && !staged && !commit) {
      files([file]);
      const untracked = (await run(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', ...files([file])])).split('\0').includes(file);
      if (untracked) {
        const target = path.resolve(root, file), stat = await fs.lstat(target);
        if (stat.isSymbolicLink()) return `diff --git a/${file} b/${file}\nnew file mode 120000\nSymlink preview omitted\n`;
        const real = await fs.realpath(target), relative = path.relative(root, real);
        if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('File resolves outside repository');
        if (!stat.isFile() || stat.size > 2 * 1024 * 1024) return 'File is too large for diff preview (2 MiB limit).\n';
        const data = await fs.readFile(real);
        if (data.includes(0)) return `Binary files /dev/null and b/${file} differ\n`;
        const text = data.toString('utf8'), lines = text.split('\n'); if (lines.at(-1) === '') lines.pop();
        return `diff --git a/${file} b/${file}\nnew file mode 100644\n--- /dev/null\n+++ b/${file}\n@@ -0,0 +1,${lines.length} @@\n${lines.map(line => '+' + line).join('\n')}\n${text && !text.endsWith('\n') ? '\\ No newline at end of file\n' : ''}`;
      }
    }
    const extra = [`-U${contextLines}`, ...(ignoreWhitespace ? ['-w'] : [])];
    const args = commit ? ['show', '--first-parent', '--format=', '--no-ext-diff', '--no-textconv', ...extra, await refExists(root, commit)] : ['diff', '--no-ext-diff', '--no-textconv', ...extra, ...(staged ? ['--cached'] : [])];
    args.push('--', ...(file ? files([file]) : [])); return run(root, args);
  }),
  imageDiff: (dir, { path: file, staged = false, commit } = {}) => read(dir, async root => {
    boolean(staged, 'staged');
    files([file]);
    const ext = path.extname(file).toLowerCase();
    const mimeMap = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.svg': 'image/svg+xml' };
    const mime = mimeMap[ext];
    if (!mime) return { isImage: false };
    const maxBytes = 5 * 1024 * 1024;
    const readGitBlob = spec => new Promise(resolve => {
      const chunks = [];
      let total = 0;
      const child = spawn(process.env.GIT_EXECUTABLE || 'git', ['-c', 'core.quotepath=false', 'show', spec], { cwd: root, windowsHide: true });
      child.stdout.on('data', c => { total += c.length; if (total <= maxBytes) chunks.push(c); });
      child.on('error', () => resolve(null));
      child.on('close', code => resolve(code === 0 && total <= maxBytes && chunks.length ? Buffer.concat(chunks) : null));
    });
    const toDataUrl = buf => buf ? `data:${mime};base64,${buf.toString('base64')}` : null;
    let beforeBuf = null, afterBuf = null;
    if (commit) {
      const oid = await refExists(root, commit);
      const parents = (await run(root, ['rev-list', '--parents', '-n', '1', oid])).trim().split(' ').slice(1);
      if (parents.length) beforeBuf = await readGitBlob(`${parents[0]}:${file}`);
      afterBuf = await readGitBlob(`${oid}:${file}`);
    } else if (staged) {
      beforeBuf = await readGitBlob(`HEAD:${file}`);
      afterBuf = await readGitBlob(`:${file}`);
    } else {
      beforeBuf = await readGitBlob(`:${file}`);
      try {
        const target = path.resolve(root, file), stat = await fs.lstat(target);
        if (stat.isFile() && stat.size <= maxBytes) {
          const real = await fs.realpath(target), rel = path.relative(root, real);
          if (!rel.startsWith('..') && !path.isAbsolute(rel)) afterBuf = await fs.readFile(real);
        }
      } catch {}
    }
    return { isImage: true, mime, before: toDataUrl(beforeBuf), after: toDataUrl(afterBuf) };
  }),
  commitFiles: (dir, commit) => read(dir, async root => {
    const oid = await refExists(root, commit);
    const parents = (await run(root, ['rev-list', '--parents', '-n', '1', oid])).trim().split(' ').slice(1);
    const entries = (await run(root, ['diff-tree', '--root', '--no-commit-id', '--name-status', '-M', '-r', '-z', ...(parents.length ? [parents[0], oid] : [oid])])).split('\0');
    const result = []; for (let i = 0; i + 1 < entries.length;) {
      const status = entries[i++], first = entries[i++];
      result.push(/^[RC]/.test(status) ? { status, originalPath: first, path: entries[i++] } : { status, path: first });
    } return result;
  }),
  stage: (dir, paths) => mutate(dir, async root => {
    files(paths); const state = await api.status(root); const filtered = [];
    for (const selected of paths) {
      const rename = state.files.find(entry => entry.index === 'R' && entry.originalPath === selected && paths.includes(entry.path));
      if (rename) {
        const indexed = (await run(root, ['ls-files', '-z', '--', ...files([selected])])).length > 0;
        let exists = true; try { await fs.lstat(path.resolve(root, selected)); } catch (error) { if (error.code === 'ENOENT') exists = false; else throw error; }
        if (!indexed && !exists) continue;
      }
      filtered.push(selected);
    }
    return run(root, ['add', '--', ...files(filtered)]);
  }),
  unstage: (dir, paths) => mutate(dir, async root => {
    const selected = files(paths); const state = await api.status(root);
    return run(root, state.unborn ? ['rm', '--cached', '-f', '-r', '--', ...selected] : ['restore', '--staged', '--', ...selected]);
  }),
  commit: (dir, { message, amend = false, signoff = false, sign = false, noVerify = false, author }) => mutate(dir, root => {
    for (const [name, input] of Object.entries({ amend, signoff, sign, noVerify })) boolean(input, name);
    if (typeof message !== 'string' || !message.trim() || message.includes('\0')) throw new Error('Commit message is required');
    const options = [];
    if (author !== undefined) {
      if (!author || typeof author !== 'object' || Array.isArray(author) || typeof author.name !== 'string' || !author.name.trim() || /[\r\n\0<>]/.test(author.name) || typeof author.email !== 'string' || !/^[^\s<>@]+@[^\s<>@]+$/.test(author.email)) throw new Error('Author requires a name and valid email without line breaks');
      options.push('--author', `${author.name.trim()} <${author.email}>`);
    }
    if (amend) options.push('--amend'); if (signoff) options.push('--signoff'); if (sign) options.push('--gpg-sign'); if (noVerify) options.push('--no-verify');
    return run(root, ['commit', ...options, '-m', message]);
  }),
  checkout: (dir, ref) => mutate(dir, async root => {
    value(ref, 'branch');
    const local = (await api.branches(root)).find(branch => !branch.remote && (branch.name === ref || `refs/heads/${branch.name}` === ref));
    return local ? run(root, ['switch', '--', local.name]) : run(root, ['checkout', '--detach', await refExists(root, ref)]);
  }),
  stagePatch: (dir, { patch, reverse = false }) => mutate(dir, async root => {
    boolean(reverse, 'reverse');
    if (typeof patch !== 'string' || !patch.trim() || Buffer.byteLength(patch) > 2 * 1024 * 1024 || patch.includes('\0') || patch.includes('GIT binary patch')) throw new Error('Invalid text patch (2 MiB limit)');
    let headers = 0;
    for (const line of patch.split('\n')) if (line.startsWith('--- ') || line.startsWith('+++ ')) {
      headers++; let filename = line.slice(4).split('\t')[0];
      if (filename.startsWith('"')) { try { filename = JSON.parse(filename); } catch { throw new Error('Unsupported quoted patch path'); } }
      if (filename === '/dev/null') continue;
      if (!/^[ab]\//.test(filename)) throw new Error('Patch requires a/ and b/ paths');
      filename = filename.slice(2); files([filename]);
      if (filename.split(/[\\/]/).some(part => part.toLowerCase() === '.git')) throw new Error('Patch cannot modify Git metadata');
    }
    if (!headers) throw new Error('Patch has no file headers');
    const args = ['apply', '--cached', '--recount', ...(reverse ? ['--reverse'] : [])];
    await run(root, [...args, '--check', '-'], patch); return run(root, [...args, '-'], patch);
  }),
  createBranch: (dir, { name, startPoint, checkout = false }) => mutate(dir, async root => {
    boolean(checkout, 'checkout');
    await branchName(root, name); const start = startPoint ? [await refExists(root, startPoint)] : [];
    return run(root, checkout ? ['checkout', '-b', name, ...start] : ['branch', name, ...start]);
  }),
  deleteBranch: (dir, { name, force = false }) => mutate(dir, async root => {
    boolean(force, 'force');
    await branchName(root, name); return run(root, ['branch', force ? '-D' : '-d', '--', name]);
  }),
  renameBranch: (dir, { name, newName }) => mutate(dir, async root => {
    await branchName(root, name); await branchName(root, newName); return run(root, ['branch', '-m', '--', name, newName]);
  }),
  manageRemote: (dir, { action, name, url }) => mutate(dir, async root => {
    value(name, 'remote name');
    if (!['add', 'set-url', 'remove'].includes(action)) throw new Error('Invalid remote action');
    return run(root, ['remote', action, name, ...(action === 'remove' ? [] : [value(url, 'remote URL')])]);
  }),
  resolveConflict: (dir, { paths, side }) => mutate(dir, async root => {
    const selected = files(paths); if (!['ours', 'theirs'].includes(side)) throw new Error('Invalid conflict side');
    const state = await api.status(root);
    if (paths.some(file => !state.files.some(entry => entry.path === file && entry.conflicted))) throw new Error('Select only conflicted files');
    await run(root, ['checkout', `--${side}`, '--', ...selected]); return run(root, ['add', '--', ...selected]);
  }),
  conflictBlocks: (dir, { path: file } = {}) => read(dir, async root => {
    files([file]);
    const target = path.resolve(root, file);
    const real = await fs.realpath(target);
    const rel = path.relative(root, real);
    if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('File resolves outside repository');
    const raw = await fs.readFile(real, 'utf8');
    const blocks = parseConflictBlocks(raw);
    return { path: file, blocks };
  }),
  resolveConflictBlock: (dir, { path: file, blockIndex, choice, stageIfDone = true } = {}) => mutate(dir, async root => {
    files([file]);
    boolean(stageIfDone, 'stageIfDone');
    if (!['current', 'incoming', 'both'].includes(choice)) throw new Error('Invalid conflict resolution choice');
    const target = path.resolve(root, file);
    const real = await fs.realpath(target);
    const rel = path.relative(root, real);
    if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('File resolves outside repository');
    const raw = await fs.readFile(real, 'utf8');
    const eol = raw.includes('\r\n') ? '\r\n' : '\n';
    const lines = raw.split(/\r?\n/);
    const blocks = parseConflictBlocks(raw);
    if (!blocks.length) throw new Error('파일에 충돌 마커가 없습니다.');
    const targets = blockIndex === 'all' ? blocks : [blocks[Number(blockIndex)]];
    if (!targets.length || targets.some(b => !b)) throw new Error('유효한 충돌 블록 인덱스가 아닙니다.');
    // Apply from bottom to top so line indices remain valid
    const sorted = [...targets].sort((a, b) => b.startLine - a.startLine);
    for (const b of sorted) {
      let replacement = [];
      if (choice === 'current') replacement = b.currentLines;
      else if (choice === 'incoming') replacement = b.incomingLines;
      else replacement = [...b.currentLines, ...b.incomingLines];
      lines.splice(b.startLine, b.endLine - b.startLine + 1, ...replacement);
    }
    const updated = lines.join(eol);
    await fs.writeFile(real, updated, 'utf8');
    const remaining = parseConflictBlocks(updated).length;
    let staged = false;
    if (remaining === 0 && stageIfDone) {
      await run(root, ['add', '--', ...files([file])]);
      staged = true;
    }
    return { path: file, remaining, staged };
  }),
  discardAll: dir => mutate(dir, async root => {
    const st = await api.status(root);
    const tracked = (st.files || []).filter(f => f.worktree && ![' ', '.', '?'].includes(f.worktree));
    if (!tracked.length) return { discarded: 0 };
    if (st.unborn) throw new Error('첫 커밋 전에는 추적 파일 변경을 폐기할 수 없습니다.');
    await run(root, ['checkout', '--', '.']);
    return { discarded: tracked.length };
  }),
  fileHistory: (dir, { path: file, limit = 200 }) => read(dir, async root => {
    if (!Number.isInteger(limit) || limit < 1 || limit > 5000) throw new Error('Invalid history limit');
    const selected = files([file]); if ((await api.status(root)).unborn) return [];
    const entries = (await run(root, ['log', '--topo-order', '--follow', `--max-count=${limit}`, '--format=%H%x00%P%x00%s%x00%an%x00%ae%x00%aI%x00%D%x00', '-z', '--', ...selected])).split('\0');
    const result = []; for (let i = 0; i < entries.length;) {
      if (!entries[i]) { i++; continue; }
      const [oid, parents, subject, author, email, date, refs] = entries.slice(i, i + 7); i += 7;
      result.push({ oid, parents: parents ? parents.split(' ') : [], subject, author, email, date, refs });
    } return result;
  }),
  blame: (dir, { path: file, ref }) => read(dir, async root => {
    files([file]); return run(root, ['blame', '--date=iso', ...(ref ? [await refExists(root, ref)] : []), '--', file]);
  }),
  branches: dir => read(dir, async root => (await run(root, ['for-each-ref', '--format=%(refname)%00%(HEAD)%00%(upstream:short)', 'refs/heads', 'refs/remotes'])).trim().split('\n').filter(Boolean).map(line => {
    const [name, current, upstream] = line.trimEnd().split('\0'); return { name: name.replace(/^refs\/(heads|remotes)\//, ''), current: current === '*', remote: name.startsWith('refs/remotes/'), upstream: upstream || '' };
  })),
  remotes: dir => read(dir, async root => {
    const out = (await run(root, ['remote', '-v'])).trim();
    if (!out) return [];
    const map = new Map();
    for (const line of out.split(/\r?\n/)) {
      const m = line.match(/^(\S+)\t(.+?)\s+\((fetch|push)\)$/);
      if (m && (!map.has(m[1]) || m[3] === 'fetch')) map.set(m[1], m[2]);
    }
    return [...map.entries()].map(([name, url]) => ({ name, url }));
  }),
  tags: dir => read(dir, async root => (await run(root, ['for-each-ref', '--format=%(refname:short)%00%(objectname)', 'refs/tags'])).trim().split('\n').filter(Boolean).map(line => { const [name, oid] = line.trimEnd().split('\0'); return { name, oid }; })),
  stashes: dir => read(dir, async root => (await run(root, ['stash', 'list', '--format=%gd%x00%s'])).trim().split('\n').filter(Boolean).map(line => { const [ref, message] = line.split('\0'); return { ref, message }; })),
  stashShow: (dir, { ref = 'stash@{0}' } = {}) => read(dir, async root => {
    const target = value(ref, 'stash reference');
    let nameStatus = '';
    let diffText = '';
    try {
      nameStatus = await run(root, ['stash', 'show', '--include-untracked', '--name-status', target]);
      diffText = await run(root, ['stash', 'show', '--include-untracked', '-p', target]);
    } catch {
      nameStatus = await run(root, ['stash', 'show', '--name-status', target]);
      diffText = await run(root, ['stash', 'show', '-p', target]);
    }
    const list = nameStatus.split(/\r?\n/).filter(Boolean).map(line => {
      const parts = line.split('\t');
      return { status: (parts[0] || 'M').slice(0, 1), path: parts[parts.length - 1] || '' };
    }).filter(f => f.path);
    return { ref: target, files: list, diff: diffText };
  }),
  stash: (dir, { action = 'save', message, ref, includeUntracked = true, stagedOnly = false, paths } = {}) => mutate(dir, root => {
    boolean(includeUntracked, 'includeUntracked');
    boolean(stagedOnly, 'stagedOnly');
    if (action === 'save') {
      if (stagedOnly) {
        return run(root, ['stash', 'push', '--staged', ...(message ? ['-m', textValue(message, 'message')] : [])]);
      }
      if (Array.isArray(paths) && paths.length) {
        return run(root, ['stash', 'push', ...(includeUntracked ? ['--include-untracked'] : []), ...(message ? ['-m', textValue(message, 'message')] : []), '--', ...files(paths)]);
      }
      return run(root, ['stash', 'push', ...(includeUntracked ? ['--include-untracked'] : []), ...(message ? ['-m', textValue(message, 'message')] : [])]);
    }
    if (!['apply', 'pop', 'drop'].includes(action)) throw new Error('Invalid stash action');
    return run(root, ['stash', action, ...(ref ? [value(ref, 'stash reference')] : [])]);
  }),
  tag: (dir, { name, ref = 'HEAD', message }) => mutate(dir, async root => {
    value(name, 'tag'); await run(root, ['check-ref-format', `refs/tags/${name}`]);
    return run(root, ['tag', ...(message ? ['-a', '-m', textValue(message, 'message')] : []), name, await refExists(root, ref)]);
  }),
  deleteTag: (dir, { name, remote } = {}) => mutate(dir, async root => {
    value(name, 'tag'); await run(root, ['check-ref-format', `refs/tags/${name}`]);
    await run(root, ['tag', '-d', '--', name]);
    if (remote) {
      value(remote, 'remote');
      const names = (await run(root, ['remote'])).trim().split('\n').filter(Boolean);
      if (!names.includes(remote)) throw new Error('Select a configured remote');
      await run(root, ['push', remote, `:refs/tags/${name}`]);
    }
    return { deleted: name };
  }),
  deleteUntracked: (dir, paths) => mutate(dir, async root => {
    files(paths);
    const untracked = new Set((await run(root, ['ls-files', '--others', '--exclude-standard', '-z'])).split('\0').filter(Boolean));
    for (const p of paths) {
      if (!untracked.has(p)) throw new Error(`Not an untracked file: ${p}`);
      const target = path.resolve(root, p);
      const real = await fs.realpath(target), rel = path.relative(root, real);
      if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('File resolves outside repository');
      await fs.unlink(real);
    }
    return { deleted: paths.length };
  }),
  ignorePaths: (dir, { patterns } = {}) => mutate(dir, async root => {
    if (!Array.isArray(patterns) || !patterns.length) throw new Error('Enter at least one ignore pattern');
    const clean = patterns.map(p => {
      const s = textValue(p, 'ignore pattern').trim();
      if (/[\r\n]/.test(s)) throw new Error('Ignore pattern must be single line');
      return s;
    });
    const ignoreFile = path.join(root, '.gitignore');
    let existing = '';
    try { existing = await fs.readFile(ignoreFile, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const existingLines = new Set(existing.split(/\r?\n/).map(l => l.trim()));
    const toAdd = clean.filter(p => !existingLines.has(p));
    if (toAdd.length) {
      const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
      await fs.writeFile(ignoreFile, existing + prefix + toAdd.join('\n') + '\n', 'utf8');
    }
    return { added: toAdd };
  }),
  checkSubmodulesForPush: dir => read(dir, async root => {
    const subs = await api.submodules(root);
    const issues = subs.filter(s => s.state !== 'clean');
    return { hasSubmodules: subs.length > 0, submodules: subs, issues };
  }),
  rebasePlan: (dir, { base } = {}) => read(dir, async root => {
    const baseOid = await refExists(root, base);
    const entries = (await run(root, ['log', '--reverse', '--format=%H%x00%s%x00%an%x00%aI%x00', `${baseOid}..HEAD`])).split('\0');
    const commits = [];
    for (let i = 0; i + 3 < entries.length;) {
      if (!entries[i]) { i++; continue; }
      const [oid, subject, author, date] = entries.slice(i, i + 4); i += 4;
      commits.push({ oid, shortOid: oid.slice(0, 8), subject, author, date, action: 'pick' });
    }
    return { base: baseOid, commits };
  }),
  interactiveRebase: (dir, { base, entries } = {}) => mutate(dir, async root => {
    const baseOid = await refExists(root, base);
    if (!Array.isArray(entries) || !entries.length) throw new Error('Rebase entries required');
    const allowedActions = new Set(['pick', 'reword', 'edit', 'squash', 'fixup', 'drop']);
    const todoLines = [];
    const rewordMessages = [];
    for (const item of entries) {
      if (!item || !allowedActions.has(item.action)) throw new Error('Invalid rebase action');
      const oid = await refExists(root, item.oid);
      todoLines.push(`${item.action} ${oid} ${String(item.subject || '').replace(/[\r\n]/g, ' ').slice(0, 80)}`);
      if (item.action === 'reword') {
        rewordMessages.push(textValue(item.message || item.subject || '', 'reword message'));
      }
    }
    const os = require('node:os');
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sourcetleem-rebase-'));
    try {
      const todoFile = path.join(tmpDir, 'todo.txt');
      const seqScript = path.join(tmpDir, 'seq.cjs');
      const msgScript = path.join(tmpDir, 'msg.cjs');
      const msgQueueFile = path.join(tmpDir, 'msgs.json');
      await fs.writeFile(todoFile, todoLines.join('\n') + '\n', 'utf8');
      await fs.writeFile(msgQueueFile, JSON.stringify(rewordMessages), 'utf8');
      await fs.writeFile(seqScript, `const fs=require('fs');fs.copyFileSync(${JSON.stringify(todoFile)},process.argv[2]);`, 'utf8');
      await fs.writeFile(msgScript, `const fs=require('fs');const q=JSON.parse(fs.readFileSync(${JSON.stringify(msgQueueFile)},'utf8'));if(q.length){const m=q.shift();fs.writeFileSync(${JSON.stringify(msgQueueFile)},JSON.stringify(q));fs.writeFileSync(process.argv[2],m+'\\n');}`, 'utf8');
      const nodeBin = process.execPath;
      const quote = p => `"${p.replace(/"/g, '\\"')}"`;
      const env = {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        GIT_TERMINAL_PROMPT: '0',
        GIT_SEQUENCE_EDITOR: `${quote(nodeBin)} ${quote(seqScript)}`,
        GIT_EDITOR: rewordMessages.length ? `${quote(nodeBin)} ${quote(msgScript)}` : 'true'
      };
      return await new Promise((resolve, reject) => {
        execFile(process.env.GIT_EXECUTABLE || 'git', ['-c', 'core.quotepath=false', 'rebase', '-i', baseOid], {
          cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024, timeout: 120000, env
        }, (error, stdout, stderr) => {
          if (error) reject(new Error(stderr.trim() || stdout.trim() || error.message));
          else resolve(stdout);
        });
      });
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }),
  runCustomAction: (dir, { command, args = '', file = '', sha = '', branch = '' } = {}) => read(dir, async root => {
    const cmd = textValue(command, 'command').trim();
    const tokenRegex = /"([^"]*)"|'([^']*)'|(\S+)/g;
    const parsedArgs = [];
    let match;
    while ((match = tokenRegex.exec(String(args || ''))) !== null) {
      const raw = match[1] ?? match[2] ?? match[3] ?? '';
      parsedArgs.push(
        raw
          .replace(/\$REPO/g, root)
          .replace(/\$FILE/g, file ? path.resolve(root, file) : '')
          .replace(/\$SHA/g, sha || '')
          .replace(/\$BRANCH/g, branch || '')
      );
    }
    return new Promise((resolve, reject) => {
      execFile(cmd, parsedArgs, { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024, timeout: 60000 }, (error, stdout, stderr) => {
        if (error && error.code === 'ENOENT') reject(new Error(`명령을 찾을 수 없습니다: ${cmd}`));
        else resolve({ exitCode: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout: stdout || '', stderr: stderr || (error ? error.message : '') });
      });
    });
  }),
  reset: (dir, { ref, mode = 'mixed' }) => mutate(dir, async root => {
    if (!['soft', 'mixed', 'hard'].includes(mode)) throw new Error('Invalid reset mode'); return run(root, ['reset', `--${mode}`, await refExists(root, ref)]);
  }),
  undoLastCommit: dir => mutate(dir, async root => {
    const state = await api.status(root);
    if (state.unborn) throw new Error('취소할 커밋이 없습니다.');
    const headOid = await refExists(root, 'HEAD');
    const message = (await run(root, ['log', '-1', '--format=%B', headOid])).trim();
    const parents = (await run(root, ['rev-list', '--parents', '-n', '1', headOid])).trim().split(' ').slice(1);
    if (parents.length > 0) {
      await run(root, ['reset', '--soft', 'HEAD~1']);
    } else {
      await run(root, ['update-ref', '-d', 'HEAD']);
    }
    return { undoneOid: headOid, message };
  }),
  discard: (dir, paths) => mutate(dir, root => run(root, ['restore', '--worktree', '--', ...files(paths)])),
  submodules: dir => read(dir, async root => {
    const result = [], visited = new Set();
    async function walk(directory, prefix = '') {
      const canonical = await fs.realpath(directory); if (visited.has(canonical)) return; visited.add(canonical);
      const entries = (await run(directory, ['ls-files', '--stage', '-z'])).split('\0');
      const links = new Map();
      for (const entry of entries) {
        const match = entry.match(/^160000 ([a-f0-9]+) ([0-3])\t([\s\S]+)$/);
        if (match) links.set(match[3], { oid: match[1], conflicted: match[2] !== '0' });
      }
      for (const [file, link] of links) {
        files([file]); const fullPath = path.join(directory, file), displayPath = prefix + file;
        let initialized = false;
        try { await fs.lstat(path.join(fullPath, '.git')); initialized = true; } catch (error) { if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error; }
        let oid = link.oid, state = link.conflicted ? 'conflicted' : 'uninitialized';
        if (initialized) { oid = await refExists(fullPath, 'HEAD'); if (!link.conflicted) state = oid === link.oid ? 'clean' : 'modified'; }
        result.push({ path: displayPath, oid, state, description: '' });
        if (initialized) await walk(fullPath, displayPath + '/');
      }
    }
    await walk(root); return result;
  }),
  updateSubmodules: (dir, { paths, recursive = true } = {}) => mutate(dir, root => {
    boolean(recursive, 'recursive');
    return run(root, ['submodule', 'update', '--init', ...(recursive ? ['--recursive'] : []), ...(paths === undefined ? [] : ['--', ...files(paths)])]);
  }),
  lfsInfo: dir => read(dir, async root => {
    let version;
    try { version = (await run(root, ['lfs', 'version'])).trim(); }
    catch (error) { return { available: false, version: '', status: '', patterns: '', error: error.message }; }
    return { available: true, version, status: await run(root, ['lfs', 'status']), patterns: await run(root, ['lfs', 'track']) };
  }),
  lfs: (dir, { action, patterns }) => mutate(dir, async root => {
    if (!['track', 'untrack'].includes(action)) throw new Error('Invalid LFS action');
    if (!Array.isArray(patterns) || !patterns.length) throw new Error('Enter at least one LFS pattern');
    for (const pattern of patterns) { value(pattern, 'LFS pattern'); if (pattern.includes('\n') || pattern.includes('\r') || path.isAbsolute(pattern) || pattern.split(/[\\/]/).includes('..')) throw new Error('LFS patterns must be relative to repository'); }
    await run(root, ['lfs', 'version']); return run(root, ['lfs', action, '--', ...patterns]);
  }),
  init: async dir => { value(dir, 'directory'); await fs.mkdir(path.resolve(dir), { recursive: true }); return run(path.resolve(dir), ['init']); },
  clone: async (dir, { url }) => {
    value(dir, 'directory'); value(url, 'clone URL'); const destination = path.resolve(dir);
    try { if ((await fs.readdir(destination)).length) throw new Error('Clone destination must be empty'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    await fs.mkdir(path.dirname(destination), { recursive: true }); return run(path.dirname(destination), ['clone', '--', url, destination]);
  },
  getConfig: dir => read(dir, async root => {
    const cfg = { name: '', email: '', commitTemplate: '' };
    try {
      const raw = await run(root, ['config', '--get-regexp', '^(user\\.name|user\\.email|commit\\.template)$']);
      for (const line of raw.split(/\r?\n/)) {
        const sp = line.indexOf(' ');
        if (sp < 0) continue;
        const k = line.slice(0, sp), v = line.slice(sp + 1).trim();
        if (k === 'user.name') cfg.name = v;
        else if (k === 'user.email') cfg.email = v;
        else if (k === 'commit.template') cfg.commitTemplate = v;
      }
    } catch (error) { if (error.code !== 1) throw error; }
    let commitTemplate = '';
    if (cfg.commitTemplate) {
      try {
        const resolved = path.isAbsolute(cfg.commitTemplate) ? cfg.commitTemplate : path.resolve(root, cfg.commitTemplate);
        const stat = await fs.stat(resolved);
        if (stat.isFile() && stat.size <= 64 * 1024) commitTemplate = await fs.readFile(resolved, 'utf8');
      } catch {}
    }
    return { name: cfg.name, email: cfg.email, commitTemplate };
  }),
  discardPatch: (dir, { patch } = {}) => mutate(dir, async root => {
    if (typeof patch !== 'string' || !patch.trim() || Buffer.byteLength(patch) > 2 * 1024 * 1024 || patch.includes('\0') || patch.includes('GIT binary patch')) throw new Error('Invalid text patch (2 MiB limit)');
    let headers = 0;
    for (const line of patch.split('\n')) if (line.startsWith('--- ') || line.startsWith('+++ ')) {
      headers++; let filename = line.slice(4).split('\t')[0];
      if (filename.startsWith('"')) { try { filename = JSON.parse(filename); } catch { throw new Error('Unsupported quoted patch path'); } }
      if (filename === '/dev/null') continue;
      if (!/^[ab]\//.test(filename)) throw new Error('Patch requires a/ and b/ paths');
      filename = filename.slice(2); files([filename]);
      if (filename.split(/[\\/]/).some(part => part.toLowerCase() === '.git')) throw new Error('Patch cannot modify Git metadata');
    }
    if (!headers) throw new Error('Patch has no file headers');
    const args = ['apply', '--reverse', '--recount'];
    await run(root, [...args, '--check', '-'], patch);
    return run(root, [...args, '-'], patch);
  }),
  compareCommits: (dir, { base, target } = {}) => read(dir, async root => {
    const baseOid = await refExists(root, base), targetOid = await refExists(root, target);
    const entries = (await run(root, ['diff', '--name-status', '-M', '-z', baseOid, targetOid])).split('\0');
    const result = [];
    for (let i = 0; i + 1 < entries.length;) {
      const status = entries[i++], first = entries[i++];
      if (!status) continue;
      result.push(/^[RC]/.test(status) ? { status, originalPath: first, path: entries[i++] } : { status, path: first });
    }
    return { base: baseOid, target: targetOid, files: result };
  }),
  compareDiff: (dir, { base, target, path: file, ignoreWhitespace = false, contextLines = 3 } = {}) => read(dir, async root => {
    boolean(ignoreWhitespace, 'ignoreWhitespace');
    if (!Number.isInteger(contextLines) || contextLines < 0 || contextLines > 100) throw new Error('Invalid contextLines');
    const baseOid = await refExists(root, base), targetOid = await refExists(root, target);
    const args = ['diff', '--no-ext-diff', '--no-textconv', `-U${contextLines}`, ...(ignoreWhitespace ? ['-w'] : []), baseOid, targetOid, '--', ...(file ? files([file]) : [])];
    return run(root, args);
  }),
  createPatch: (dir, { commit, staged = false } = {}) => read(dir, async root => {
    boolean(staged, 'staged');
    if (commit) return run(root, ['format-patch', '-1', '--stdout', await refExists(root, commit)]);
    return run(root, ['diff', '--no-ext-diff', '--no-textconv', ...(staged ? ['--cached'] : [])]);
  }),
  applyPatch: (dir, { patch, checkOnly = false } = {}) => mutate(dir, async root => {
    boolean(checkOnly, 'checkOnly');
    if (typeof patch !== 'string' || !patch.trim() || Buffer.byteLength(patch) > 4 * 1024 * 1024 || patch.includes('\0')) throw new Error('Invalid patch content');
    let headers = 0;
    for (const line of patch.split('\n')) if (line.startsWith('--- ') || line.startsWith('+++ ')) {
      headers++; let filename = line.slice(4).split('\t')[0];
      if (filename.startsWith('"')) { try { filename = JSON.parse(filename); } catch { throw new Error('Unsupported quoted patch path'); } }
      if (filename === '/dev/null') continue;
      if (/^[ab]\//.test(filename)) filename = filename.slice(2);
      files([filename]);
      if (filename.split(/[\\/]/).some(part => part.toLowerCase() === '.git')) throw new Error('Patch cannot modify Git metadata');
    }
    if (!headers) throw new Error('Patch has no file headers');
    await run(root, ['apply', '--check', '-'], patch);
    if (checkOnly) return { valid: true };
    await run(root, ['apply', '-'], patch);
    return { applied: true };
  }),
  addSubmodule: (dir, { url, path: subPath } = {}) => mutate(dir, async root => {
    value(url, 'submodule URL'); files([subPath]);
    return run(root, ['submodule', 'add', '--', url, subPath]);
  }),
  removeSubmodule: (dir, { path: subPath } = {}) => mutate(dir, async root => {
    files([subPath]);
    await run(root, ['submodule', 'deinit', '-f', '--', subPath]);
    await run(root, ['rm', '-f', '--', subPath]);
    const gitModulesDir = path.join(root, '.git', 'modules', subPath);
    await fs.rm(gitModulesDir, { recursive: true, force: true }).catch(() => {});
    return { removed: subPath };
  }),
  lfsAction: (dir, { action, path: filePath } = {}) => mutate(dir, async root => {
    await run(root, ['lfs', 'version']);
    if (['install', 'pull', 'push', 'fetch', 'locks'].includes(action)) {
      return run(root, ['lfs', action]);
    }
    if (['lock', 'unlock'].includes(action)) {
      files([filePath]);
      return run(root, ['lfs', action, '--', filePath]);
    }
    throw new Error('Invalid LFS action');
  }),
  worktrees: dir => read(dir, async root => {
    const raw = await run(root, ['worktree', 'list', '--porcelain']);
    const list = [];
    let current = null;
    for (const line of raw.split(/\r?\n/)) {
      if (line.startsWith('worktree ')) {
        if (current) list.push(current);
        current = { path: line.slice(9).trim(), head: '', branch: '', bare: false };
      } else if (current && line.startsWith('HEAD ')) current.head = line.slice(5).trim();
      else if (current && line.startsWith('branch ')) current.branch = line.slice(7).trim().replace(/^refs\/heads\//, '');
      else if (current && line === 'bare') current.bare = true;
    }
    if (current) list.push(current);
    return list;
  }),
  addWorktree: (dir, { path: wtPath, branch, createBranch = false } = {}) => mutate(dir, async root => {
    boolean(createBranch, 'createBranch');
    value(wtPath, 'worktree path');
    const dest = path.resolve(wtPath);
    const args = ['worktree', 'add'];
    if (createBranch) {
      await branchName(root, branch);
      args.push('-b', branch, dest);
    } else {
      args.push(dest, ...(branch ? [value(branch, 'branch')] : []));
    }
    return run(root, args);
  }),
  removeWorktree: (dir, { path: wtPath, force = false } = {}) => mutate(dir, async root => {
    boolean(force, 'force');
    value(wtPath, 'worktree path');
    return run(root, ['worktree', 'remove', ...(force ? ['--force'] : []), path.resolve(wtPath)]);
  }),
  sshKeys: async () => {
    const os = require('node:os');
    const sshDir = path.join(os.homedir(), '.ssh');
    try {
      const names = await fs.readdir(sshDir);
      const pubs = names.filter(n => n.endsWith('.pub'));
      const keys = [];
      for (const name of pubs) {
        const full = path.join(sshDir, name);
        const content = (await fs.readFile(full, 'utf8')).trim();
        keys.push({ name, path: full, publicKey: content });
      }
      return { sshDir, keys };
    } catch (err) {
      if (err.code === 'ENOENT') return { sshDir, keys: [] };
      throw err;
    }
  },
  generateSshKey: async ({ name = 'id_ed25519_sourcetleem', comment = '' } = {}) => {
    const os = require('node:os');
    if (typeof name !== 'string' || !/^[a-zA-Z0-9._-]{1,64}$/.test(name)) throw new Error('올바른 키 파일 이름을 입력하세요 (영문/숫자/._-).');
    const sshDir = path.join(os.homedir(), '.ssh');
    await fs.mkdir(sshDir, { recursive: true });
    const keyPath = path.join(sshDir, name);
    try { await fs.access(keyPath); throw new Error('같은 이름의 SSH 키가 이미 존재합니다.'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    await new Promise((resolve, reject) => {
      execFile('ssh-keygen', ['-t', 'ed25519', '-N', '', '-C', String(comment || 'SourceTleem').replace(/[\r\n\0]/g, ''), '-f', keyPath], { windowsHide: true, timeout: 30000 }, (err, stdout, stderr) => {
        if (err) reject(new Error(stderr?.trim() || err.message)); else resolve(stdout);
      });
    });
    const publicKey = (await fs.readFile(keyPath + '.pub', 'utf8')).trim();
    return { name: name + '.pub', path: keyPath + '.pub', publicKey };
  },
  externalTools: dir => read(dir, async root => {
    const get = async key => { try { return (await run(root, ['config', '--get', key])).trim(); } catch (error) { if (error.code === 1) return ''; throw error; } };
    return { diffTool: await get('diff.tool'), mergeTool: await get('merge.tool'), available: [...externalToolNames] };
  }),
  setExternalTools: (dir, { diffTool = '', mergeTool = '' } = {}) => mutate(dir, async root => {
    for (const [label, tool] of Object.entries({ diffTool, mergeTool })) {
      if (typeof tool !== 'string' || (tool && !/^[a-zA-Z0-9_.-]{1,80}$/.test(tool))) throw new Error(`Unsupported ${label}`);
      const key = label === 'diffTool' ? 'diff.tool' : 'merge.tool';
      if (tool) await run(root, ['config', '--local', key, tool]);
      else { try { await run(root, ['config', '--local', '--unset-all', key]); } catch (error) { if (error.code !== 5 && error.code !== 1) throw error; } }
    }
    return api.externalTools(root);
  }),
  openExternalTool: (dir, { kind, path: file, staged = false } = {}) => read(dir, async root => {
    if (!['diff', 'merge'].includes(kind)) throw new Error('Select diff or merge tool');
    boolean(staged, 'staged'); files([file]);
    const config = await api.externalTools(root);
    if (!(kind === 'diff' ? config.diffTool : config.mergeTool)) throw new Error(`Configure a ${kind} tool in external tools settings first`);
    const args = ['-c', 'core.quotepath=false', kind === 'diff' ? 'difftool' : 'mergetool', '--no-prompt', ...(kind === 'diff' && staged ? ['--cached'] : []), '--', ...files([file])];
    const child = spawn(process.env.GIT_EXECUTABLE || 'git', args, { cwd: root, detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    child.on('error', () => {}); child.unref();
    return { started: true };
  }),
  gitFlowInfo: dir => read(dir, async root => {
    const get = async key => { try { return (await run(root, ['config', '--get', `gitflow.${key}`])).trim(); } catch (error) { if (error.code === 1) return ''; throw error; } };
    const config = { master: await get('branch.master'), develop: await get('branch.develop'), feature: await get('prefix.feature'), release: await get('prefix.release'), hotfix: await get('prefix.hotfix'), tag: await get('prefix.versiontag') };
    return { configured: !!(config.master && config.develop), config };
  }),
  configureGitFlow: (dir, { master, develop, feature = 'feature/', release = 'release/', hotfix = 'hotfix/', tag = 'v' }) => mutate(dir, async root => {
    for (const [key, input] of Object.entries({ master, develop, feature, release, hotfix, tag })) value(input, `Git Flow ${key}`);
    await branchName(root, master); await branchName(root, develop);
    const branches = new Set((await api.branches(root)).filter(branch => !branch.remote).map(branch => branch.name));
    if (!branches.has(master)) throw new Error(`Base branch does not exist: ${master}`);
    if (!branches.has(develop)) await run(root, ['branch', develop, master]);
    for (const prefix of [feature, release, hotfix]) {
      if (/[\0\r\n]/.test(prefix) || !prefix.endsWith('/') || prefix.includes('..') || prefix.startsWith('-')) throw new Error('Git Flow prefixes must be safe folder prefixes ending in /');
      await run(root, ['check-ref-format', `refs/heads/${prefix}probe`]);
    }
    if (/[\0\r\n]/.test(tag) || tag.startsWith('-')) throw new Error('Invalid Git Flow tag prefix');
    for (const [key, setting] of Object.entries({ 'branch.master': master, 'branch.develop': develop, 'prefix.feature': feature, 'prefix.release': release, 'prefix.hotfix': hotfix, 'prefix.versiontag': tag })) await run(root, ['config', '--local', `gitflow.${key}`, setting]);
    return api.gitFlowInfo(root);
  }),
  gitFlow: (dir, { action, kind, name, version, deleteBranch = true, squash = false, tagMessage = '', push = false, remote = 'origin' } = {}) => mutate(dir, async root => {
    for (const [label, input] of Object.entries({ deleteBranch, squash, push })) boolean(input, label);
    const info = await api.gitFlowInfo(root); if (!info.configured) throw new Error('Configure Git Flow branches first');
    if (!['feature', 'release', 'hotfix'].includes(kind)) throw new Error('Invalid Git Flow branch type');
    const prefix = info.config[kind];
    const cleanStatus = await api.status(root);
    if (cleanStatus.files.length) throw new Error('Commit or stash working changes before using Git Flow');
    if (action === 'start') {
      const suffix = value(name, 'Git Flow name');
      const branch = `${prefix}${suffix}`; await branchName(root, branch);
      const base = kind === 'hotfix' ? info.config.master : info.config.develop;
      const existing = (await api.branches(root)).some(item => !item.remote && item.name === branch);
      if (existing) throw new Error(`Branch already exists: ${branch}`);
      return run(root, ['switch', '-c', branch, base]);
    }
    if (action !== 'finish') throw new Error('Invalid Git Flow action');
    const source = value(name, 'Git Flow branch');
    if (!source.startsWith(prefix) || source.length <= prefix.length) throw new Error(`Check out a ${kind} branch before finishing it`);
    if (!(await api.branches(root)).some(item => !item.remote && item.name === source)) throw new Error(`Branch does not exist: ${source}`);
    const baseTargets = kind === 'feature' ? [info.config.develop] : [info.config.master, info.config.develop];
    const tagName = kind === 'feature' ? '' : `${info.config.tag}${value(version, 'release version')}`;
    if (tagName) { await run(root, ['check-ref-format', `refs/tags/${tagName}`]); try { await run(root, ['show-ref', '--verify', '--quiet', `refs/tags/${tagName}`]); throw new Error(`Tag already exists: ${tagName}`); } catch (error) { if (error.message.startsWith('Tag already exists:')) throw error; if (error.code !== 1) throw error; } }
    for (const target of baseTargets) {
      let merged = true;
      try { await run(root, ['merge-base', '--is-ancestor', source, target]); } catch (error) { if (error.code === 1) merged = false; else throw error; }
      if (merged) continue;
      const current = (await api.status(root)).branch;
      if (current !== target) await run(root, ['switch', target]);
      if (squash && kind === 'feature') {
        await run(root, ['merge', '--squash', source]);
        await run(root, ['commit', '-m', `Finish ${source}`]);
      } else {
        await run(root, ['merge', '--no-ff', '--no-edit', source]);
      }
    }
    if (tagName) {
      const msg = tagMessage && tagMessage.trim() ? textValue(tagMessage, 'tag message') : `${kind} ${version}`;
      await run(root, ['tag', '-a', '-m', msg, tagName, info.config.master]);
    }
    if ((await api.status(root)).branch !== info.config.develop) await run(root, ['switch', info.config.develop]);
    if (deleteBranch) await run(root, ['branch', squash && kind === 'feature' ? '-D' : '-d', '--', source]);
    if (push) {
      value(remote, 'remote');
      const names = (await run(root, ['remote'])).trim().split('\n').filter(Boolean);
      if (!names.includes(remote)) throw new Error('Select a configured remote');
      await run(root, ['push', remote, ...baseTargets, ...(tagName ? [tagName] : [])]);
    }
    return { finished: source, tag: tagName, deleted: deleteBranch, pushed: push };
  }),
  setConfig: (dir, { name, email }) => mutate(dir, async root => { await run(root, ['config', '--local', 'user.name', value(name, 'name')]); await run(root, ['config', '--local', 'user.email', value(email, 'email')]); return api.getConfig(root); })
};
async function buildTransportArgs(root, command, { remote = 'origin', ref, refs, mappings, all = false, prune = false, tags = false, overwriteTags = false, rebase = false, ffOnly = false, noCommit = false, noFf = false, includeLog = false, forceWithLease = false, force = false, setUpstream = false } = {}) {
  for (const [label, input] of Object.entries({ all, prune, tags, overwriteTags, rebase, ffOnly, noCommit, noFf, includeLog, forceWithLease, force, setUpstream })) boolean(input, label);
  if (rebase && (ffOnly || noCommit || noFf || includeLog)) throw new Error('Rebase cannot be combined with merge commit or fast-forward-only options');
  if (ffOnly && (noCommit || noFf)) throw new Error('Fast-forward-only cannot be combined with no-commit or no-ff options');
  if (force && forceWithLease) throw new Error('Select force or force-with-lease, not both');
  if ((command !== 'fetch' && (all || prune || overwriteTags)) || (command !== 'pull' && (rebase || ffOnly || noCommit || noFf || includeLog)) || (command !== 'push' && (forceWithLease || force || setUpstream))) throw new Error('Option does not apply to this operation');
  if (overwriteTags && !tags) throw new Error('Overwrite local tags requires fetching all tags');
  const names = (await run(root, ['remote'])).trim().split('\n').filter(Boolean);
  if (all) {
    if (!names.length) throw new Error('No remotes are configured');
  } else {
    value(remote, 'remote');
    if (!names.includes(remote)) throw new Error('Select a configured remote');
  }
  const options = command === 'pull' ? [rebase ? '--rebase' : '--no-rebase', ...(ffOnly ? ['--ff-only'] : []), ...(noCommit ? ['--no-commit'] : []), ...(noFf ? ['--no-ff'] : []), ...(includeLog ? ['--log'] : [])] : [];
  if (all) options.push('--all');
  if (prune) options.push('--prune'); if (tags) options.push('--tags'); if (overwriteTags || force) options.push('--force'); if (forceWithLease) options.push('--force-with-lease'); if (setUpstream) options.push('--set-upstream');
  let targets = !all && ref ? [value(ref, 'reference')] : [];
  if (mappings !== undefined) {
    if (command !== 'push' || !Array.isArray(mappings) || !mappings.length || mappings.length > 500) throw new Error('Select one or more branch mappings to push');
    const local = new Set((await api.branches(root)).filter(branch => !branch.remote).map(branch => branch.name));
    const unique = new Set();
    let wantTrack = setUpstream;
    targets = [];
    for (const row of mappings) {
      if (!row || typeof row.local !== 'string') throw new Error('Invalid branch mapping');
      const localName = value(row.local, 'local branch');
      const remoteName = row.remoteBranch ? value(row.remoteBranch, 'remote branch') : localName;
      await branchName(root, remoteName);
      if (!local.has(localName) || unique.has(localName)) throw new Error('Select distinct local branches only');
      unique.add(localName);
      if (row.track) wantTrack = true;
      targets.push(`refs/heads/${localName}:refs/heads/${remoteName}`);
    }
    if (wantTrack && !options.includes('--set-upstream')) options.push('--set-upstream');
  } else if (refs !== undefined) {
    if (command !== 'push' || !Array.isArray(refs) || !refs.length || refs.length > 500 || refs.some(item => typeof item !== 'string')) throw new Error('Select one or more local branches to push');
    const local = new Set((await api.branches(root)).filter(branch => !branch.remote).map(branch => branch.name));
    const unique = new Set();
    targets = refs.map(name => {
      value(name, 'local branch');
      if (!local.has(name) || unique.has(name)) throw new Error('Select distinct local branches only');
      unique.add(name); return `refs/heads/${name}:refs/heads/${name}`;
    });
  }
  return [command, '--progress', ...options, ...(all ? [] : [remote]), ...targets];
}
api.buildTransportArgs = (dir, command, opts) => read(dir, root => buildTransportArgs(root, command, opts));
for (const command of ['fetch', 'pull', 'push']) api[command] = (dir, opts = {}) => mutate(dir, async root => run(root, await buildTransportArgs(root, command, opts)));
for (const [method, command] of [['merge', 'merge'], ['rebase', 'rebase'], ['cherryPick', 'cherry-pick'], ['revert', 'revert']]) api[method] = (dir, { ref, action } = {}) => mutate(dir, async root => {
  if (action) { if (!['abort', 'continue', 'skip'].includes(action) || (method === 'merge' && action === 'skip')) throw new Error('Invalid operation action'); return run(root, [command, `--${action}`]); }
  return run(root, [command, ...(['merge', 'revert'].includes(method) ? ['--no-edit'] : []), await refExists(root, ref)]);
});
function parseConflictBlocks(text) {
  const lines = String(text || '').split(/\r?\n/);
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    const startMatch = lines[i].match(/^<{7}(?:\s+(.*))?$/);
    if (!startMatch) { i++; continue; }
    const startLine = i;
    const currentLabel = (startMatch[1] || 'Current (HEAD)').trim();
    const currentLines = [];
    const incomingLines = [];
    let state = 'current';
    let endLine = -1;
    let incomingLabel = 'Incoming';
    i++;
    while (i < lines.length) {
      if (state === 'current' && /^\|{7}(?:\s+.*)?$/.test(lines[i])) {
        state = 'base';
      } else if ((state === 'current' || state === 'base') && /^={7}$/.test(lines[i])) {
        state = 'incoming';
      } else if (state === 'incoming' && /^>{7}(?:\s+(.*))?$/.test(lines[i])) {
        const endMatch = lines[i].match(/^>{7}(?:\s+(.*))?$/);
        incomingLabel = (endMatch[1] || 'Incoming').trim();
        endLine = i;
        break;
      } else if (state === 'current') {
        currentLines.push(lines[i]);
      } else if (state === 'incoming') {
        incomingLines.push(lines[i]);
      }
      i++;
    }
    if (endLine !== -1) {
      blocks.push({
        index: blocks.length,
        startLine,
        endLine,
        currentLabel,
        incomingLabel,
        currentLines,
        incomingLines,
        current: currentLines.join('\n'),
        incoming: incomingLines.join('\n')
      });
    }
    i++;
  }
  return blocks;
}
module.exports = api;
