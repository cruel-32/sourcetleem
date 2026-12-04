'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const git = require('../src/gitService');

async function makeTempRepo() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sourcetleem-s6-'));
  await git.init(dir);
  await git.setConfig(dir, { name: 'Tester', email: 'tester@example.com' });
  await fs.writeFile(path.join(dir, 'a.txt'), 'line1\nline2\n', 'utf8');
  await fs.writeFile(path.join(dir, 'b.txt'), 'hello\n', 'utf8');
  await git.stage(dir, ['a.txt', 'b.txt']);
  await git.commit(dir, { message: 'initial commit' });
  return dir;
}

const norm = s => s.replace(/\r\n/g, '\n');

test('stashShow returns files & diff, and partial stash (--staged / paths) works', async t => {
  const dir = await makeTempRepo();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  // Modify both files, stage only a.txt, stash only staged
  await fs.writeFile(path.join(dir, 'a.txt'), 'line1\nline2-staged\n', 'utf8');
  await fs.writeFile(path.join(dir, 'b.txt'), 'hello-unstaged\n', 'utf8');
  await git.stage(dir, ['a.txt']);
  await git.stash(dir, { action: 'save', message: 'staged only', stagedOnly: true, includeUntracked: false });

  // b.txt should still have unstaged edit, a.txt should be clean
  assert.equal(norm(await fs.readFile(path.join(dir, 'a.txt'), 'utf8')), 'line1\nline2\n');
  assert.equal(norm(await fs.readFile(path.join(dir, 'b.txt'), 'utf8')), 'hello-unstaged\n');

  const preview = await git.stashShow(dir, { ref: 'stash@{0}' });
  assert.equal(preview.files.length, 1);
  assert.equal(preview.files[0].path, 'a.txt');
  assert.match(preview.diff, /line2-staged/);

  // Stash only b.txt by explicit paths
  await git.stash(dir, { action: 'save', message: 'only b', paths: ['b.txt'], includeUntracked: false });
  assert.equal(norm(await fs.readFile(path.join(dir, 'b.txt'), 'utf8')), 'hello\n');
  const previewB = await git.stashShow(dir, { ref: 'stash@{0}' });
  assert.equal(previewB.files[0].path, 'b.txt');
  assert.match(previewB.diff, /hello-unstaged/);
});

test('discardAll reverts tracked changes while preserving untracked files', async t => {
  const dir = await makeTempRepo();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  await fs.writeFile(path.join(dir, 'a.txt'), 'modified-a\n', 'utf8');
  await fs.writeFile(path.join(dir, 'b.txt'), 'modified-b\n', 'utf8');
  await fs.writeFile(path.join(dir, 'untracked.txt'), 'keep me\n', 'utf8');

  const res = await git.discardAll(dir);
  assert.equal(res.discarded, 2);
  assert.equal(norm(await fs.readFile(path.join(dir, 'a.txt'), 'utf8')), 'line1\nline2\n');
  assert.equal(norm(await fs.readFile(path.join(dir, 'b.txt'), 'utf8')), 'hello\n');
  assert.equal(norm(await fs.readFile(path.join(dir, 'untracked.txt'), 'utf8')), 'keep me\n');
});

test('conflictBlocks and resolveConflictBlock resolve current, incoming, both and auto-stage', async t => {
  const dir = await makeTempRepo();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  const conflictedContent = [
    'header',
    '<<<<<<< HEAD',
    'current-1',
    '=======',
    'incoming-1',
    '>>>>>>> feature',
    'middle',
    '<<<<<<< HEAD',
    'current-2',
    '=======',
    'incoming-2',
    '>>>>>>> feature',
    'footer'
  ].join('\n') + '\n';
  await fs.writeFile(path.join(dir, 'a.txt'), conflictedContent, 'utf8');

  const parsed = await git.conflictBlocks(dir, { path: 'a.txt' });
  assert.equal(parsed.blocks.length, 2);
  assert.equal(parsed.blocks[0].current, 'current-1');
  assert.equal(parsed.blocks[0].incoming, 'incoming-1');
  assert.equal(parsed.blocks[1].current, 'current-2');
  assert.equal(parsed.blocks[1].incoming, 'incoming-2');

  // Resolve block 0 with 'current'
  const step1 = await git.resolveConflictBlock(dir, { path: 'a.txt', blockIndex: 0, choice: 'current', stageIfDone: true });
  assert.equal(step1.remaining, 1);
  assert.equal(step1.staged, false);

  // Resolve remaining block 0 with 'both' -> 0 remaining -> auto-staged
  const step2 = await git.resolveConflictBlock(dir, { path: 'a.txt', blockIndex: 0, choice: 'both', stageIfDone: true });
  assert.equal(step2.remaining, 0);
  assert.equal(step2.staged, true);

  const finalText = await fs.readFile(path.join(dir, 'a.txt'), 'utf8');
  assert.equal(finalText, 'header\ncurrent-1\nmiddle\ncurrent-2\nincoming-2\nfooter\n');

  const st = await git.status(dir);
  const entry = st.files.find(f => f.path === 'a.txt');
  assert.equal(entry.index, 'M');
});
