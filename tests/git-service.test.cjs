const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const git = require('../src/gitService');

test('Submodule inspection/update, optional LFS tracking and transport options', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'rea-git-extra-'));
  const main = path.join(base, 'main'), child = path.join(base, 'child');
  try {
    for (const dir of [main, child]) {
      await git.init(dir); await git.setConfig(dir, { name: 'Extra Test', email: 'extra@example.invalid' });
      await fs.writeFile(path.join(dir, 'file.txt'), 'base\n'); await git.stage(dir, ['file.txt']); await git.commit(dir, { message: 'base' });
    }
    execFileSync('git', ['-c', 'protocol.file.allow=always', 'submodule', 'add', child, 'modules/child space'], { cwd: main, encoding: 'utf8', stdio: 'pipe' });
    assert.equal((await git.submodules(main))[0].path, 'modules/child space');
    assert.equal((await git.submodules(main))[0].state, 'clean');
    await git.updateSubmodules(main, { paths: ['modules/child space'], recursive: true });
    await assert.rejects(git.updateSubmodules(main, { recursive: 'false' }));
    await assert.rejects(git.updateSubmodules(main, { paths: ['../outside'] }));
    const info = await git.lfsInfo(main);
    assert.equal(typeof info.available, 'boolean');
    if (info.available) {
      await git.lfs(main, { action: 'track', patterns: ['*.asset-test'] });
      assert.match((await git.lfsInfo(main)).patterns, /\*\.asset-test/);
      assert.match(await fs.readFile(path.join(main, '.gitattributes'), 'utf8'), /filter=lfs/);
      await git.lfs(main, { action: 'untrack', patterns: ['*.asset-test'] });
      assert.doesNotMatch((await git.lfsInfo(main)).patterns, /\*\.asset-test/);
    }
    await assert.rejects(git.lfs(main, { action: 'track', patterns: ['../outside'] }));
    await assert.rejects(git.fetch(main, { prune: 'false' }));
    await assert.rejects(git.pull(main, { rebase: true, ffOnly: true }));
    await assert.rejects(git.push(main, { forceWithLease: 'false' }));
    await git.setExternalTools(main, { diffTool: 'vimdiff', mergeTool: 'meld' });
    assert.deepEqual(((await git.externalTools(main)).diffTool), 'vimdiff');
    assert.equal((await git.externalTools(main)).mergeTool, 'meld');
    await assert.rejects(git.setExternalTools(main, { diffTool: 'bad tool;cmd', mergeTool: '' }));
  } finally { await fs.rm(base, { recursive: true, force: true }); }
});

test('History remains topological when commit timestamps are reversed', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rea-git-topology-'));
  try {
    await git.init(dir); await git.setConfig(dir, { name: 'Topology', email: 'topology@example.invalid' });
    for (const [message, date] of [['parent', '2030-01-01T12:00:00Z'], ['child', '2020-01-01T12:00:00Z']]) {
      execFileSync('git', ['commit', '--allow-empty', '-m', message], { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
    }
    assert.deepEqual((await git.history(dir, { limit: 1, skip: 1 })).map(commit => commit.subject), ['parent']);
    await assert.rejects(git.history(dir, { skip: -1 }));
    const history = await git.history(dir); assert.equal(history[0].subject, 'child'); assert.equal(history[1].subject, 'parent');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('Git Flow initializes, starts and finishes feature and release branches', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rea-git-flow-'));
  const raw = (args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await git.init(dir); await git.setConfig(dir, { name: 'Flow Test', email: 'flow@example.invalid' });
    await fs.writeFile(path.join(dir, 'base.txt'), 'base\n'); await git.stage(dir, ['base.txt']); await git.commit(dir, { message: 'base' });
    const master = (await git.status(dir)).branch;
    await git.configureGitFlow(dir, { master, develop: 'develop' });
    assert.equal((await git.gitFlowInfo(dir)).configured, true);
    await git.gitFlow(dir, { action: 'start', kind: 'feature', name: 'search' });
    assert.equal((await git.status(dir)).branch, 'feature/search');
    raw(['commit', '--allow-empty', '-m', 'feature work']);
    await git.gitFlow(dir, { action: 'finish', kind: 'feature', name: 'feature/search' });
    assert.equal((await git.status(dir)).branch, 'develop');
    assert.ok((await git.history(dir)).some(commit => commit.subject === 'feature work'));
    await git.gitFlow(dir, { action: 'start', kind: 'release', name: '1.0.0' });
    assert.ok((await git.history(dir, { ref: 'release/1.0.0' })).some(commit => commit.subject === 'feature work'), 'release branch must start from develop');
    raw(['commit', '--allow-empty', '-m', 'release work']);
    await git.gitFlow(dir, { action: 'finish', kind: 'release', name: 'release/1.0.0', version: '1.0.0' });
    assert.ok((await git.history(dir, { ref: master })).some(commit => commit.subject === 'feature work'), 'master must receive develop features on release finish');
    assert.ok((await git.tags(dir)).some(tag => tag.name === 'v1.0.0'));
    assert.ok((await git.branches(dir)).some(branch => !branch.remote && branch.name === 'develop'));
    await assert.rejects(git.gitFlow(dir, { action: 'start', kind: 'feature', name: '../outside' }));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('Git service preserves configured identity, index semantics, filenames and attributes', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rea-git-test-'));
  try {
    await git.init(dir);
    await git.setConfig(dir, { name: 'REA Test Author', email: 'rea-test@example.invalid' });
    assert.equal((await git.status(dir)).unborn, true);
    await fs.writeFile(path.join(dir, '한글 file.txt'), 'first\r\n');
    await fs.writeFile(path.join(dir, '.gitattributes'), '*.txt text eol=lf\n');
    await git.stage(dir, ['한글 file.txt', '.gitattributes']);
    await fs.writeFile(path.join(dir, '한글 file.txt'), 'edited after stage\r\n');
    await git.unstage(dir, ['한글 file.txt']);
    assert.equal(await fs.readFile(path.join(dir, '한글 file.txt'), 'utf8'), 'edited after stage\r\n');
    assert.equal((await git.status(dir)).files.find(f => f.path === '한글 file.txt').index, '?');
    await fs.writeFile(path.join(dir, '한글 file.txt'), 'first\r\n');
    await git.stage(dir, ['한글 file.txt']);
    await fs.writeFile(path.join(dir, '한글 file.txt'), 'second\r\n');
    await git.commit(dir, { message: 'Initial <script>text</script>' });
    const log = await git.history(dir);
    assert.equal(log.length, 1);
    assert.equal(log[0].author, 'REA Test Author');
    assert.equal(log[0].email, 'rea-test@example.invalid');
    assert.equal(execFileSync('git', ['show', 'HEAD:한글 file.txt'], { cwd: dir, encoding: 'utf8' }), 'first\n');
    assert.equal((await git.status(dir)).files[0].worktree, 'M');
    assert.match(await git.diff(dir, { path: '한글 file.txt' }), /second/);
    assert.equal((await git.commitFiles(dir, 'HEAD')).length, 2);
    await git.discard(dir, ['한글 file.txt']);
    assert.equal((await git.status(dir)).files.length, 0);
    await git.createBranch(dir, { name: 'feature', checkout: true });
    assert.equal((await git.branches(dir)).find(b => b.current).name, 'feature');
    await git.tag(dir, { name: 'v1' });
    assert.equal((await git.tags(dir))[0].name, 'v1');
    await fs.writeFile(path.join(dir, 'new.txt'), 'stash me');
    assert.match(await git.diff(dir, { path: 'new.txt' }), /\+stash me/);
    await assert.rejects(git.checkout(dir, 'new.txt'));
    assert.equal(await fs.readFile(path.join(dir, 'new.txt'), 'utf8'), 'stash me');
    await git.stash(dir, {});
    assert.equal((await git.stashes(dir)).length, 1);
    await git.stash(dir, { action: 'pop' });
    assert.equal(await fs.readFile(path.join(dir, 'new.txt'), 'utf8'), 'stash me');
    await assert.rejects(git.checkout(dir, '--help'));
    await assert.rejects(git.stage(dir, ['../outside']));
    await assert.rejects(git.reset(dir, { ref: 'HEAD', mode: 'invalid' }));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('Remote management, safe branch deletion, file history and conflict resolution', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rea-git-manage-'));
  try {
    await git.init(dir); await git.setConfig(dir, { name: 'Management Test', email: 'manage@example.invalid' });
    await git.manageRemote(dir, { action: 'add', name: 'local', url: dir });
    assert.equal((await git.remotes(dir))[0].name, 'local');
    await git.manageRemote(dir, { action: 'set-url', name: 'local', url: path.join(dir, 'other') });
    assert.equal((await git.remotes(dir))[0].url, path.join(dir, 'other'));
    await git.manageRemote(dir, { action: 'remove', name: 'local' }); assert.deepEqual(await git.remotes(dir), []);
    await fs.writeFile(path.join(dir, 'file.txt'), 'base\n'); await git.stage(dir, ['file.txt']); await git.commit(dir, { message: 'base' });
    const initial = (await git.status(dir)).branch;
    await git.createBranch(dir, { name: 'feature', checkout: true });
    await git.renameBranch(dir, { name: 'feature', newName: 'renamed' });
    await fs.writeFile(path.join(dir, 'file.txt'), 'theirs\n'); await git.stage(dir, ['file.txt']); await git.commit(dir, { message: 'theirs' });
    await git.checkout(dir, initial);
    await assert.rejects(git.deleteBranch(dir, { name: 'renamed' }));
    await fs.writeFile(path.join(dir, 'file.txt'), 'ours\n'); await git.stage(dir, ['file.txt']); await git.commit(dir, { message: 'ours' });
    await assert.rejects(git.merge(dir, { ref: 'renamed' }));
    await git.resolveConflict(dir, { paths: ['file.txt'], side: 'ours' });
    assert.equal((await fs.readFile(path.join(dir, 'file.txt'), 'utf8')).trim(), 'ours');
    assert.equal((await git.status(dir)).files.some(file => file.conflicted), false);
    await git.commit(dir, { message: 'resolved' });
    await git.deleteBranch(dir, { name: 'renamed' });
    await fs.rename(path.join(dir, 'file.txt'), path.join(dir, 'renamed.txt'));
    await git.stage(dir, ['file.txt', 'renamed.txt']);
    await fs.appendFile(path.join(dir, 'renamed.txt'), 'x\n');
    await git.stage(dir, ['file.txt', 'renamed.txt']);
    await assert.rejects(git.stage(dir, ['genuinely-missing.txt', 'renamed.txt']));
    await git.commit(dir, { message: 'renamed file' });
    assert.ok((await git.fileHistory(dir, { path: 'renamed.txt' })).length >= 2);
    assert.match(await git.blame(dir, { path: 'renamed.txt' }), /Management Test/);
    await git.createBranch(dir, { name: 'unmerged', checkout: true });
    await fs.appendFile(path.join(dir, 'renamed.txt'), 'unmerged\n'); await git.stage(dir, ['renamed.txt']); await git.commit(dir, { message: 'unmerged' });
    await git.checkout(dir, initial); await assert.rejects(git.deleteBranch(dir, { name: 'unmerged' }));
    await git.deleteBranch(dir, { name: 'unmerged', force: true });
    await fs.writeFile(path.join(dir, '-notes.txt'), 'dash filename\n'); await git.stage(dir, ['-notes.txt']);
    assert.ok((await git.status(dir)).files.some(file => file.path === '-notes.txt' && file.index === 'A'));
    await assert.rejects(git.commit(dir, { message: 'invalid boolean', amend: 'false' }));
    await assert.rejects(git.deleteBranch(dir, { name: 'missing', force: 'false' }));
    await assert.rejects(git.createBranch(dir, { name: 'invalid', checkout: 'false' }));
    await assert.rejects(git.stash(dir, { includeUntracked: 'false' }));
    await assert.rejects(git.stagePatch(dir, { patch: 'invalid', reverse: 'false' }));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('Git service reports renamed paths and merge conflicts and can abort', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rea-git-conflict-'));
  try {
    await git.init(dir);
    await git.setConfig(dir, { name: 'Conflict Test', email: 'conflict@example.invalid' });
    await fs.writeFile(path.join(dir, 'original.txt'), 'base\n');
    await git.stage(dir, ['original.txt']); await git.commit(dir, { message: 'base' });
    const initial = (await git.status(dir)).branch;
    await fs.rename(path.join(dir, 'original.txt'), path.join(dir, 'renamed 한글.txt'));
    await git.stage(dir, ['original.txt', 'renamed 한글.txt']);
    const renamed = (await git.status(dir)).files[0];
    assert.equal(renamed.path, 'renamed 한글.txt'); assert.equal(renamed.originalPath, 'original.txt'); assert.equal(renamed.index, 'R');
    await git.commit(dir, { message: 'rename' });
    assert.equal((await git.commitFiles(dir, 'HEAD'))[0].originalPath, 'original.txt');
    await git.createBranch(dir, { name: 'other', checkout: true });
    await fs.writeFile(path.join(dir, 'renamed 한글.txt'), 'other\n');
    await git.stage(dir, ['renamed 한글.txt']); await git.commit(dir, { message: 'other' });
    await git.checkout(dir, initial);
    await fs.writeFile(path.join(dir, 'renamed 한글.txt'), 'main\n');
    await git.stage(dir, ['renamed 한글.txt']); await git.commit(dir, { message: 'main' });
    await assert.rejects(git.merge(dir, { ref: 'other' }));
    const state = await git.status(dir);
    assert.equal(state.operation, 'merge'); assert.equal(state.files[0].conflicted, true); assert.equal(state.files[0].path, 'renamed 한글.txt');
    await git.merge(dir, { action: 'abort' });
    assert.equal((await git.status(dir)).operation, null);
    assert.equal((await git.history(dir, { search: 'other' })).length, 1);
    await assert.rejects(git.merge(dir, { ref: 'other' }));
    await fs.writeFile(path.join(dir, 'renamed 한글.txt'), 'resolved\n');
    await git.stage(dir, ['renamed 한글.txt']); await git.commit(dir, { message: 'resolved merge' });
    assert.equal((await git.history(dir, { limit: 1 }))[0].parents.length, 2);
    assert.equal((await git.commitFiles(dir, 'HEAD'))[0].path, 'renamed 한글.txt');
    assert.match(await git.diff(dir, { commit: 'HEAD', path: 'renamed 한글.txt' }), /\+resolved/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('Local remote workflows, worktrees, hooks and patch staging use Git semantics', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'rea-git-remote-'));
  const source = path.join(base, 'source'), remote = path.join(base, 'remote.git'), clone = path.join(base, 'clone'), worktree = path.join(base, 'worktree');
  const raw = (dir, args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await git.init(source); await git.setConfig(source, { name: 'Remote Test', email: 'remote@example.invalid' });
    await fs.writeFile(path.join(source, 'file.txt'), 'one\n'); await git.stage(source, ['file.txt']); await git.commit(source, { message: 'initial' });
    const branch = (await git.status(source)).branch;
    raw(base, ['clone', '--bare', source, remote]); raw(source, ['remote', 'add', 'origin', remote]);
    await git.clone(clone, { url: remote }); await git.setConfig(clone, { name: 'Clone Test', email: 'clone@example.invalid' });
    await fs.writeFile(path.join(clone, 'file.txt'), 'two\n');
    const patch = await git.diff(clone, { path: 'file.txt' });
    await git.stagePatch(clone, { patch }); assert.match(await git.diff(clone, { staged: true }), /\+two/);
    await git.stagePatch(clone, { patch, reverse: true }); assert.equal(await git.diff(clone, { staged: true }), '');
    await assert.rejects(git.stagePatch(clone, { patch: '--- a/../outside\n+++ b/../outside\n@@ -1 +1 @@\n-a\n+b\n' }));
    await git.stage(clone, ['file.txt']);
    const hook = path.join(clone, '.git', 'hooks', 'pre-commit');
    await fs.writeFile(hook, '#!/bin/sh\necho hook-ran > .git/rea-hook-marker\nexit 1\n', { mode: 0o755 });
    await assert.rejects(git.commit(clone, { message: 'hook must reject' }));
    assert.match(await fs.readFile(path.join(clone, '.git', 'rea-hook-marker'), 'utf8'), /hook-ran/);
    await assert.rejects(git.commit(clone, { message: 'invalid bypass', noVerify: 'true' }));
    await assert.rejects(git.commit(clone, { message: 'bad author', author: { name: 'Injected\nName', email: 'person@example.invalid' } }));
    await git.commit(clone, { message: 'remote change', noVerify: true, signoff: true, author: { name: 'Custom Author', email: 'custom@example.invalid' } });
    const custom = (await git.history(clone, { limit: 1 }))[0]; assert.equal(custom.author, 'Custom Author'); assert.equal(custom.email, 'custom@example.invalid');
    assert.match(raw(clone, ['log', '-1', '--format=%B']), /Signed-off-by: Clone Test <clone@example.invalid>/);
    await fs.unlink(hook);
    await git.createBranch(clone, { name: 'secondary' });
    await git.push(clone, { refs: [branch, 'secondary'], forceWithLease: true });
    assert.match(raw(remote, ['show-ref', '--heads']), /refs\/heads\/secondary/);
    await git.fetch(source, { prune: true, tags: true }); await git.pull(source, { ref: branch, ffOnly: true });
    await git.pull(source, { ref: branch, rebase: true });
    assert.equal((await fs.readFile(path.join(source, 'file.txt'), 'utf8')).replace(/\r\n/g, '\n'), 'two\n');
    raw(source, ['worktree', 'add', '-b', 'linked', worktree]);
    assert.equal(await git.validateRepository(worktree), await fs.realpath(worktree));
    assert.equal((await git.status(worktree)).branch, 'linked');
    await fs.rename(path.join(worktree, 'file.txt'), path.join(worktree, 'new name.txt'));
    await git.stage(worktree, ['file.txt', 'new name.txt']); await git.unstage(worktree, ['file.txt', 'new name.txt']);
    const state = await git.status(worktree);
    assert.equal(state.files.find(f => f.path === 'file.txt').worktree, 'D');
    assert.equal(state.files.find(f => f.path === 'new name.txt').index, '?');
  } finally { await fs.rm(base, { recursive: true, force: true }); }
});
