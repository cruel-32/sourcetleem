'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const git = require('../src/gitService');

test('Sprint 1 parity: Git Flow release/hotfix base, recentMessages, dash search/messages, mergeMessage', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rea-sprint1-'));
  const raw = args => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await git.init(dir);
    await git.setConfig(dir, { name: 'Parity Test', email: 'parity@example.invalid' });
    assert.deepEqual(await git.recentMessages(dir), []);

    await fs.writeFile(path.join(dir, 'app.txt'), 'v0\n');
    await git.stage(dir, ['app.txt']);
    await git.commit(dir, { message: '-initial release' });
    const master = (await git.status(dir)).branch;

    // Dash-prefixed search, tag message, and stash message
    assert.equal((await git.history(dir, { search: '-initial' })).length, 1);
    await git.tag(dir, { name: 'v0.1', message: '-annotated tag' });
    await fs.writeFile(path.join(dir, 'temp.txt'), 'wip\n');
    await git.stash(dir, { action: 'save', message: '-wip stash' });
    assert.match((await git.stashes(dir))[0].message, /-wip stash/);
    await git.stash(dir, { action: 'drop' });

    // Recent messages deduplication
    raw(['commit', '--allow-empty', '-m', 'second commit']);
    raw(['commit', '--allow-empty', '-m', 'second commit']);
    const recent = await git.recentMessages(dir, { limit: 10 });
    assert.deepEqual(recent, ['second commit', '-initial release']);

    // Git Flow: release starts from develop, hotfix starts from master
    await git.configureGitFlow(dir, { master, develop: 'develop' });
    await git.gitFlow(dir, { action: 'start', kind: 'feature', name: 'feat1' });
    raw(['commit', '--allow-empty', '-m', 'feat1 work']);
    await git.gitFlow(dir, { action: 'finish', kind: 'feature', name: 'feature/feat1' });

    await git.gitFlow(dir, { action: 'start', kind: 'release', name: '1.0' });
    assert.ok((await git.history(dir, { ref: 'release/1.0' })).some(c => c.subject === 'feat1 work'));
    await git.gitFlow(dir, { action: 'finish', kind: 'release', name: 'release/1.0', version: '1.0' });
    assert.ok((await git.history(dir, { ref: master })).some(c => c.subject === 'feat1 work'));

    await git.checkout(dir, 'develop');
    raw(['commit', '--allow-empty', '-m', 'unreleased develop work']);
    await git.gitFlow(dir, { action: 'start', kind: 'hotfix', name: '1.0.1' });
    assert.equal((await git.history(dir, { ref: 'hotfix/1.0.1' })).some(c => c.subject === 'unreleased develop work'), false);
    await git.gitFlow(dir, { action: 'finish', kind: 'hotfix', name: 'hotfix/1.0.1', version: '1.0.1' });

    // Merge message populated on merge conflict
    await git.createBranch(dir, { name: 'side', checkout: true });
    await fs.writeFile(path.join(dir, 'app.txt'), 'side\n');
    await git.stage(dir, ['app.txt']);
    await git.commit(dir, { message: 'side edit' });
    await git.checkout(dir, master);
    await fs.writeFile(path.join(dir, 'app.txt'), 'master\n');
    await git.stage(dir, ['app.txt']);
    await git.commit(dir, { message: 'master edit' });
    await assert.rejects(git.merge(dir, { ref: 'side' }));
    const conflictState = await git.status(dir);
    assert.equal(conflictState.operation, 'merge');
    assert.match(conflictState.mergeMessage, /^Merge (branch|commit) '/);
    await git.merge(dir, { action: 'abort' });
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Sprint 1 parity: Fetch all/overwriteTags, Pull noCommit/noFf/includeLog, and live remoteBranches', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'rea-sprint1-net-'));
  const remote = path.join(base, 'remote.git');
  const a = path.join(base, 'a');
  const b = path.join(base, 'b');
  try {
    await git.init(a);
    await git.setConfig(a, { name: 'A', email: 'a@example.invalid' });
    await fs.writeFile(path.join(a, 'f.txt'), '1\n');
    await git.stage(a, ['f.txt']);
    await git.commit(a, { message: 'init' });
    const main = (await git.status(a)).branch;
    execFileSync('git', ['clone', '--bare', a, remote], { cwd: base, encoding: 'utf8', stdio: 'pipe' });
    await git.manageRemote(a, { action: 'add', name: 'origin', url: remote });
    await git.clone(b, { url: remote });
    await git.setConfig(b, { name: 'B', email: 'b@example.invalid' });

    // Validation checks
    await assert.rejects(git.fetch(b, { overwriteTags: true }));
    await assert.rejects(git.pull(b, { rebase: true, noFf: true }));
    await assert.rejects(git.pull(b, { ffOnly: true, noCommit: true }));

    // Remote branches live listing
    await git.createBranch(a, { name: 'extra-remote-branch', checkout: true });
    await git.push(a, { refs: ['extra-remote-branch'] });
    const live = await git.remoteBranches(b, { remote: 'origin' });
    assert.ok(live.includes(main));
    assert.ok(live.includes('extra-remote-branch'));

    // Fetch all + prune + tags + overwriteTags
    await git.fetch(b, { all: true, prune: true, tags: true, overwriteTags: true });

    // Pull with noFf + includeLog
    await git.checkout(a, main);
    await fs.writeFile(path.join(a, 'f.txt'), '2\n');
    await git.stage(a, ['f.txt']);
    await git.commit(a, { message: 'upstream change' });
    await git.push(a, { refs: [main] });
    await git.pull(b, { remote: 'origin', ref: main, noFf: true, includeLog: true });
    const top = (await git.history(b, { limit: 1 }))[0];
    assert.equal(top.parents.length, 2);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});
