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
async function repository(dir) {
  value(dir, 'repository directory');
  const root = await fs.realpath(path.resolve(dir));
  if ((await run(root, ['rev-parse', '--is-inside-work-tree'])).trim() !== 'true') throw new Error('Not a working tree');
  return fs.realpath((await run(root, ['rev-parse', '--show-toplevel'])).trim());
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
  status: dir => read(dir, async root => {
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
    for (const [marker, operation] of [['MERGE_HEAD', 'merge'], ['rebase-merge', 'rebase'], ['rebase-apply', 'rebase'], ['CHERRY_PICK_HEAD', 'cherryPick'], ['REVERT_HEAD', 'revert']]) {
      const gitPath = (await run(root, ['rev-parse', '--git-path', marker])).trim();
      try { await fs.access(path.resolve(root, gitPath)); result.operation = operation; break; } catch {}
    }
    return result;
  }),
  history: (dir, { limit = 200, skip = 0, search, ref } = {}) => read(dir, async root => {
    if (!Number.isInteger(limit) || limit < 1 || limit > 5000 || !Number.isInteger(skip) || skip < 0 || skip > 1000000) throw new Error('Invalid history page');
    try { await refExists(root, ref || 'HEAD'); } catch (error) { if (!ref && (await api.status(root)).unborn) return []; throw error; }
    const args = ['log', '--topo-order', `--max-count=${limit}`, ...(skip ? [`--skip=${skip}`] : []), '--date=iso-strict', '--format=%H%x00%P%x00%s%x00%an%x00%ae%x00%aI%x00%D%x00', '-z'];
    if (search) args.push('--fixed-strings', `--grep=${value(search, 'search')}`);
    args.push(ref ? value(ref, 'revision') : '--all', '--');
    const fields = (await run(root, args)).split('\0'); const result = [];
    for (let i = 0; i < fields.length;) {
      if (!fields[i]) { i++; continue; }
      const [oid, parents, subject, author, email, date, refs] = fields.slice(i, i + 7); i += 7;
      result.push({ oid, parents: parents ? parents.split(' ') : [], subject, author, email, date, refs });
    }
    return result;
  }),
  diff: (dir, { path: file, staged = false, commit } = {}) => read(dir, async root => {
    boolean(staged, 'staged');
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
    const args = commit ? ['show', '--first-parent', '--format=', '--no-ext-diff', '--no-textconv', await refExists(root, commit)] : ['diff', '--no-ext-diff', '--no-textconv', ...(staged ? ['--cached'] : [])];
    args.push('--', ...(file ? files([file]) : [])); return run(root, args);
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
  remotes: dir => read(dir, async root => Promise.all((await run(root, ['remote'])).trim().split('\n').filter(Boolean).map(async name => ({ name, url: (await run(root, ['remote', 'get-url', name])).trim() })))),
  tags: dir => read(dir, async root => (await run(root, ['for-each-ref', '--format=%(refname:short)%00%(objectname)', 'refs/tags'])).trim().split('\n').filter(Boolean).map(line => { const [name, oid] = line.trimEnd().split('\0'); return { name, oid }; })),
  stashes: dir => read(dir, async root => (await run(root, ['stash', 'list', '--format=%gd%x00%s'])).trim().split('\n').filter(Boolean).map(line => { const [ref, message] = line.split('\0'); return { ref, message }; })),
  stash: (dir, { action = 'save', message, ref, includeUntracked = true } = {}) => mutate(dir, root => {
    boolean(includeUntracked, 'includeUntracked');
    if (action === 'save') return run(root, ['stash', 'push', ...(includeUntracked ? ['--include-untracked'] : []), ...(message ? ['-m', value(message, 'message')] : [])]);
    if (!['apply', 'pop', 'drop'].includes(action)) throw new Error('Invalid stash action');
    return run(root, ['stash', action, ...(ref ? [value(ref, 'stash reference')] : [])]);
  }),
  tag: (dir, { name, ref = 'HEAD', message }) => mutate(dir, async root => {
    value(name, 'tag'); await run(root, ['check-ref-format', `refs/tags/${name}`]);
    return run(root, ['tag', ...(message ? ['-a', '-m', value(message, 'message')] : []), name, await refExists(root, ref)]);
  }),
  reset: (dir, { ref, mode = 'mixed' }) => mutate(dir, async root => {
    if (!['soft', 'mixed', 'hard'].includes(mode)) throw new Error('Invalid reset mode'); return run(root, ['reset', `--${mode}`, await refExists(root, ref)]);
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
    const get = async key => { try { return (await run(root, ['config', '--get', key])).trim(); } catch (error) { if (error.code === 1) return ''; throw error; } };
    return { name: await get('user.name'), email: await get('user.email') };
  }),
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
  gitFlow: (dir, { action, kind, name, version } = {}) => mutate(dir, async root => {
    const info = await api.gitFlowInfo(root); if (!info.configured) throw new Error('Configure Git Flow branches first');
    if (!['feature', 'release', 'hotfix'].includes(kind)) throw new Error('Invalid Git Flow branch type');
    const prefix = info.config[kind];
    const cleanStatus = await api.status(root);
    if (cleanStatus.files.length) throw new Error('Commit or stash working changes before using Git Flow');
    if (action === 'start') {
      const suffix = value(name, 'Git Flow name');
      const branch = `${prefix}${suffix}`; await branchName(root, branch);
      const base = kind === 'feature' ? info.config.develop : info.config.master;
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
      await run(root, ['merge', '--no-ff', '--no-edit', source]);
    }
    if (tagName) await run(root, ['tag', '-a', '-m', `${kind} ${version}`, tagName, source]);
    if ((await api.status(root)).branch !== info.config.develop) await run(root, ['switch', info.config.develop]);
    await run(root, ['branch', '-d', '--', source]);
    return { finished: source, tag: tagName };
  }),
  setConfig: (dir, { name, email }) => mutate(dir, async root => { await run(root, ['config', '--local', 'user.name', value(name, 'name')]); await run(root, ['config', '--local', 'user.email', value(email, 'email')]); return api.getConfig(root); })
};
for (const command of ['fetch', 'pull', 'push']) api[command] = (dir, { remote = 'origin', ref, refs, prune = false, tags = false, rebase = false, ffOnly = false, forceWithLease = false } = {}) => mutate(dir, async root => {
  for (const [label, input] of Object.entries({ prune, tags, rebase, ffOnly, forceWithLease })) boolean(input, label);
  if (rebase && ffOnly) throw new Error('Select rebase or fast-forward-only, not both');
  if ((command !== 'fetch' && prune) || (command !== 'pull' && (rebase || ffOnly)) || (command !== 'push' && forceWithLease)) throw new Error('Option does not apply to this operation');
  value(remote, 'remote'); const names = (await run(root, ['remote'])).trim().split('\n'); if (!names.includes(remote)) throw new Error('Select a configured remote');
  const options = command === 'pull' ? [rebase ? '--rebase' : '--no-rebase', ...(ffOnly ? ['--ff-only'] : [])] : [];
  if (prune) options.push('--prune'); if (tags) options.push('--tags'); if (forceWithLease) options.push('--force-with-lease');
  let targets = ref ? [value(ref, 'reference')] : [];
  if (refs !== undefined) {
    if (command !== 'push' || !Array.isArray(refs) || !refs.length || refs.length > 500 || refs.some(item => typeof item !== 'string')) throw new Error('Select one or more local branches to push');
    const local = new Set((await api.branches(root)).filter(branch => !branch.remote).map(branch => branch.name));
    const unique = new Set();
    targets = refs.map(name => {
      value(name, 'local branch');
      if (!local.has(name) || unique.has(name)) throw new Error('Select distinct local branches only');
      unique.add(name); return `refs/heads/${name}:refs/heads/${name}`;
    });
  }
  return run(root, [command, ...options, remote, ...targets]);
});
for (const [method, command] of [['merge', 'merge'], ['rebase', 'rebase'], ['cherryPick', 'cherry-pick'], ['revert', 'revert']]) api[method] = (dir, { ref, action } = {}) => mutate(dir, async root => {
  if (action) { if (!['abort', 'continue', 'skip'].includes(action) || (method === 'merge' && action === 'skip')) throw new Error('Invalid operation action'); return run(root, [command, `--${action}`]); }
  return run(root, [command, ...(['merge', 'revert'].includes(method) ? ['--no-edit'] : []), await refExists(root, ref)]);
});
module.exports = api;
