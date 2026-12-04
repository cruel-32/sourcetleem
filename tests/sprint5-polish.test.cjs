'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const git = require('../src/gitService');
const store = require('../src/store');

test('Sprint 5: discardPatch, compareCommits/Diff, advanced history search, patch create/apply, worktrees, commit.template, secretCodec', async () => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'rea-s5-'));
  const dir = path.join(base, 'repo');
  const wtDir = path.join(base, 'wt-branch');
  const cfgPath = path.join(base, 'store.json');
  try {
    await git.init(dir);
    await git.setConfig(dir, { name: 'Alice Dev', email: 'alice@example.invalid' });
    await fs.writeFile(path.join(dir, 'doc.txt'), 'line1\nline2\nline3\n');
    await git.stage(dir, ['doc.txt']);
    await git.commit(dir, { message: 'first commit' });
    const c1 = (await git.history(dir, { limit: 1 }))[0].oid;

    await fs.writeFile(path.join(dir, 'doc.txt'), 'line1\nline2-changed\nline3\n');
    await git.stage(dir, ['doc.txt']);
    await git.commit(dir, { message: 'second commit', author: { name: 'Bob Reviewer', email: 'bob@example.invalid' } });
    const c2 = (await git.history(dir, { limit: 1 }))[0].oid;

    // Advanced history search: author, pickaxe (-S), sha
    assert.equal((await git.history(dir, { author: 'Bob Reviewer' })).length, 1);
    assert.equal((await git.history(dir, { pickaxe: 'line2-changed' })).length, 1);
    assert.equal((await git.history(dir, { sha: c1.slice(0, 7) }))[0].oid, c1);

    // compareCommits & compareDiff
    const cmp = await git.compareCommits(dir, { base: c1, target: c2 });
    assert.equal(cmp.files.length, 1);
    assert.equal(cmp.files[0].path, 'doc.txt');
    assert.match(await git.compareDiff(dir, { base: c1, target: c2, path: 'doc.txt' }), /\+line2-changed/);

    // discardPatch (reverse hunk on working tree)
    await fs.writeFile(path.join(dir, 'doc.txt'), 'line1\nline2-changed\nline3-temp\n');
    const diffText = await git.diff(dir, { path: 'doc.txt' });
    assert.match(diffText, /\+line3-temp/);
    await git.discardPatch(dir, { patch: diffText });
    assert.equal((await fs.readFile(path.join(dir, 'doc.txt'), 'utf8')).replace(/\r\n/g, '\n'), 'line1\nline2-changed\nline3\n');

    // createPatch & applyPatch
    await fs.writeFile(path.join(dir, 'doc.txt'), 'line1\nline2-changed\nline3-patched\n');
    const patch = await git.createPatch(dir, { staged: false });
    assert.match(patch, /\+line3-patched/);
    await git.discard(dir, ['doc.txt']);
    await git.applyPatch(dir, { patch, checkOnly: true });
    await git.applyPatch(dir, { patch });
    assert.match(await fs.readFile(path.join(dir, 'doc.txt'), 'utf8'), /line3-patched/);
    await git.discard(dir, ['doc.txt']);

    // worktrees add / list / remove
    await git.addWorktree(dir, { path: wtDir, branch: 'wt-feature', createBranch: true });
    const wts = await git.worktrees(dir);
    assert.equal(wts.length, 2);
    assert.ok(wts.some(w => w.branch === 'wt-feature'));
    await git.removeWorktree(dir, { path: wtDir });
    assert.equal((await git.worktrees(dir)).length, 1);

    // commit.template in getConfig
    await fs.writeFile(path.join(dir, '.gitmessage'), 'feat: \n\nRefs: #');
    const { execFileSync } = require('node:child_process');
    execFileSync('git', ['config', '--local', 'commit.template', '.gitmessage'], { cwd: dir });
    assert.match((await git.getConfig(dir)).commitTemplate, /^feat: /);

    // undoLastCommit: normal commit & root commit & unborn rejection
    const u1 = await git.undoLastCommit(dir);
    assert.equal(u1.undoneOid, c2);
    assert.equal(u1.message, 'second commit');
    assert.equal((await git.history(dir, { ref: 'HEAD', limit: 1 }))[0].oid, c1);
    assert.ok((await git.status(dir)).files.some(f => f.path === 'doc.txt' && f.index === 'M'));

    const u2 = await git.undoLastCommit(dir);
    assert.equal(u2.undoneOid, c1);
    assert.equal(u2.message, 'first commit');
    assert.equal((await git.status(dir)).unborn, true);
    assert.ok((await git.status(dir)).files.some(f => f.path === 'doc.txt' && f.index === 'A'));
    await assert.rejects(git.undoLastCommit(dir));

    // DPAPI secretCodec round-trip in store.js
    store.setSecretCodec({
      encrypt: s => Buffer.from('ENC:' + s).toString('base64'),
      decrypt: b => Buffer.from(b, 'base64').toString('utf8').replace(/^ENC:/, '')
    });
    const accs = await store.saveHostingAccount({ provider: 'github', username: 'encuser', token: 'ghp_dpapi_test' }, cfgPath);
    const rawJson = await fs.readFile(cfgPath, 'utf8');
    assert.equal(rawJson.includes('ghp_dpapi_test'), false, 'token must be encrypted on disk when codec is set');
    const secret = await store.getHostingAccountSecret(accs[0].id, cfgPath);
    assert.equal(secret.token, 'ghp_dpapi_test');
    store.setSecretCodec(null);
  } finally {
    await fs.rm(base, { recursive: true, force: true });
  }
});
