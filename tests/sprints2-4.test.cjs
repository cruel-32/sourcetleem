'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const git = require('../src/gitService');
const store = require('../src/store');
const hosting = require('../src/hostingService');
const jobs = require('../src/processManager');

test('Store: settings, bookmarks, custom actions, and sanitized hosting accounts', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rea-store-'));
  const cfg = path.join(dir, 'store.json');
  try {
    const initial = await store.readStore(cfg);
    assert.equal(initial.settings.theme, 'light');

    const updated = await store.updateSettings({ theme: 'dark', fontSize: 14, tabSize: 2, autoRefreshSeconds: 30 }, cfg);
    assert.equal(updated.theme, 'dark');
    assert.equal(updated.fontSize, 14);
    await assert.rejects(store.updateSettings({ theme: 'neon' }, cfg));
    await assert.rejects(store.updateSettings({ fontSize: 99 }, cfg));

    const bm = await store.saveBookmarks({
      bookmarkGroups: ['기본', '업무'],
      bookmarks: [{ name: 'RepoA', path: dir, group: '업무' }]
    }, cfg);
    assert.equal(bm.bookmarks.length, 1);
    assert.equal(bm.bookmarks[0].group, '업무');

    const actions = await store.saveCustomAction({ name: 'Git Ver', command: 'git', args: '--version' }, cfg);
    assert.equal(actions.length, 1);
    const afterDel = await store.saveCustomAction({ deleteId: actions[0].id }, cfg);
    assert.equal(afterDel.length, 0);

    const accounts = await store.saveHostingAccount({ provider: 'github', username: 'alice', token: 'ghp_secret123' }, cfg);
    assert.equal(accounts.length, 1);
    assert.equal(accounts[0].hasToken, true);
    assert.equal(accounts[0].token, undefined);
    const secret = await store.getHostingAccountSecret(accounts[0].id, cfg);
    assert.equal(secret.token, 'ghp_secret123');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Hosting: Pull Request URL builder handles GitHub, GitLab, Bitbucket, SSH and invalid inputs', () => {
  assert.equal(hosting.buildPullRequestUrl('https://github.com/org/app.git', 'feature/x'), 'https://github.com/org/app/pull/new/feature%2Fx');
  assert.equal(hosting.buildPullRequestUrl('git@github.com:org/app.git', 'main'), 'https://github.com/org/app/pull/new/main');
  assert.equal(hosting.buildPullRequestUrl('https://gitlab.com/team/proj.git', 'dev'), 'https://gitlab.com/team/proj/-/merge_requests/new?merge_request[source_branch]=dev');
  assert.equal(hosting.buildPullRequestUrl('https://bitbucket.org/team/repo.git', 'fix'), 'https://bitbucket.org/team/repo/pull-requests/new?source=fix');
  assert.equal(hosting.buildPullRequestUrl('https://github.com/org/app.git', '(detached)'), null);
  assert.equal(hosting.buildPullRequestUrl('not-a-url', 'main'), null);
});

test('ProcessManager: runs streaming git job and reports completion', async () => {
  const started = jobs.startGitJob({ label: 'Git Version', cwd: process.cwd(), args: ['--version'] });
  assert.ok(started.id);
  let current = started;
  for (let i = 0; i < 40 && current.status === 'running'; i++) {
    await new Promise(r => setTimeout(r, 100));
    current = jobs.getJob(started.id);
  }
  assert.equal(current.status, 'done');
  assert.match(current.output, /git version/i);
  assert.ok(jobs.listJobs().some(j => j.id === started.id));
});

test('GitService Sprint 2-4: deleteUntracked, ignorePaths, deleteTag, diff opts, imageDiff, transport mappings, customAction, GitFlow squash/keep', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rea-s24-'));
  const raw = args => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await git.init(dir);
    await git.setConfig(dir, { name: 'Sprint Test', email: 'sprint@example.invalid' });
    await fs.writeFile(path.join(dir, 'a.txt'), 'hello   world\nline2\n');
    await git.stage(dir, ['a.txt']);
    await git.commit(dir, { message: 'base commit' });
    const master = (await git.status(dir)).branch;

    // deleteUntracked & ignorePaths
    await fs.writeFile(path.join(dir, 'junk.tmp'), 'tmp');
    await git.deleteUntracked(dir, ['junk.tmp']);
    await assert.rejects(fs.access(path.join(dir, 'junk.tmp')));
    await assert.rejects(git.deleteUntracked(dir, ['a.txt']));

    await git.ignorePaths(dir, { patterns: ['*.log', 'dist/'] });
    await git.ignorePaths(dir, { patterns: ['*.log'] });
    const ig = await fs.readFile(path.join(dir, '.gitignore'), 'utf8');
    assert.equal(ig.split('\n').filter(l => l.trim() === '*.log').length, 1);

    // deleteTag
    await git.tag(dir, { name: 'temp-tag' });
    assert.ok((await git.tags(dir)).some(t => t.name === 'temp-tag'));
    await git.deleteTag(dir, { name: 'temp-tag' });
    assert.equal((await git.tags(dir)).some(t => t.name === 'temp-tag'), false);

    // diff ignoreWhitespace & contextLines
    await fs.writeFile(path.join(dir, 'a.txt'), 'hello world\nline2\n');
    assert.match(await git.diff(dir, { path: 'a.txt', ignoreWhitespace: false }), /hello   world/);
    assert.equal((await git.diff(dir, { path: 'a.txt', ignoreWhitespace: true })).trim(), '');
    await git.discard(dir, ['a.txt']);

    // imageDiff
    const png1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    await fs.writeFile(path.join(dir, 'pixel.png'), png1);
    const imgInfo = await git.imageDiff(dir, { path: 'pixel.png' });
    assert.equal(imgInfo.isImage, true);
    assert.equal(imgInfo.mime, 'image/png');
    assert.equal(imgInfo.before, null);
    assert.match(imgInfo.after, /^data:image\/png;base64,/);
    assert.equal((await git.imageDiff(dir, { path: 'a.txt' })).isImage, false);
    await git.deleteUntracked(dir, ['pixel.png']);
    await git.deleteUntracked(dir, ['.gitignore']);

    // checkSubmodulesForPush
    const subCheck = await git.checkSubmodulesForPush(dir);
    assert.equal(subCheck.hasSubmodules, false);
    assert.equal(subCheck.issues.length, 0);

    // buildTransportArgs push mappings
    await git.manageRemote(dir, { action: 'add', name: 'origin', url: dir });
    const pushArgs = await git.buildTransportArgs(dir, 'push', {
      remote: 'origin',
      mappings: [{ local: master, remoteBranch: 'prod', track: true }],
      forceWithLease: true
    });
    assert.ok(pushArgs.includes('--set-upstream'));
    assert.ok(pushArgs.includes('--force-with-lease'));
    assert.ok(pushArgs.includes(`refs/heads/${master}:refs/heads/prod`));
    await assert.rejects(git.buildTransportArgs(dir, 'push', { remote: 'origin', force: true, forceWithLease: true }));

    // runCustomAction
    const act = await git.runCustomAction(dir, { command: 'git', args: 'rev-parse --show-toplevel' });
    assert.equal(act.exitCode, 0);
    assert.ok(act.stdout.trim().length > 0);

    // Git Flow finish with squash + keepBranch
    await git.configureGitFlow(dir, { master, develop: 'develop' });
    await git.gitFlow(dir, { action: 'start', kind: 'feature', name: 'sq' });
    await fs.writeFile(path.join(dir, 'sq1.txt'), '1\n'); await git.stage(dir, ['sq1.txt']); await git.commit(dir, { message: 'sq 1' });
    await fs.writeFile(path.join(dir, 'sq2.txt'), '2\n'); await git.stage(dir, ['sq2.txt']); await git.commit(dir, { message: 'sq 2' });
    const res = await git.gitFlow(dir, { action: 'finish', kind: 'feature', name: 'feature/sq', squash: true, deleteBranch: false });
    assert.equal(res.deleted, false);
    assert.ok((await git.branches(dir)).some(b => !b.remote && b.name === 'feature/sq'));
    assert.equal((await git.history(dir, { ref: 'develop', limit: 1 }))[0].subject, 'Finish feature/sq');

    // rebasePlan
    const baseOid = (await git.history(dir, { ref: master, limit: 1 }))[0].oid;
    const plan = await git.rebasePlan(dir, { base: baseOid });
    assert.ok(plan.commits.length >= 1);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
