'use strict';

const { spawn } = require('node:child_process');
const crypto = require('node:crypto');

const jobs = new Map();
const MAX_JOBS = 40;
const MAX_OUTPUT_BYTES = 512 * 1024;

function pruneJobs() {
  if (jobs.size <= MAX_JOBS) return;
  for (const [id, job] of jobs) {
    if (job.status !== 'running') {
      jobs.delete(id);
      if (jobs.size <= MAX_JOBS) break;
    }
  }
}

function startGitJob({ label, cwd, args, onComplete }) {
  pruneJobs();
  const id = crypto.randomBytes(12).toString('hex');
  const job = {
    id,
    label,
    status: 'running',
    output: '',
    error: '',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    exitCode: null,
    canceled: false,
    _child: null,
    _listeners: new Set()
  };

  const append = chunk => {
    const text = chunk.toString('utf8');
    if (Buffer.byteLength(job.output) < MAX_OUTPUT_BYTES) {
      job.output += text;
    }
    for (const listener of job._listeners) listener({ type: 'chunk', text });
  };

  const child = spawn(process.env.GIT_EXECUTABLE || 'git', ['-c', 'core.quotepath=false', ...args], {
    cwd,
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_SEQUENCE_EDITOR: 'true' }
  });
  job._child = child;
  jobs.set(id, job);

  child.stdout.on('data', append);
  child.stderr.on('data', append);

  child.on('error', err => {
    job.status = 'failed';
    job.error = err.message;
    job.finishedAt = new Date().toISOString();
    job._child = null;
    for (const listener of job._listeners) listener({ type: 'done', status: job.status, error: job.error });
    job._listeners.clear();
  });

  child.on('close', async code => {
    job.exitCode = code;
    job._child = null;
    if (job.canceled) {
      job.status = 'canceled';
      job.error = '사용자가 작업을 취소했습니다.';
    } else if (code === 0) {
      try {
        if (onComplete) await onComplete(job);
        job.status = 'done';
      } catch (err) {
        job.status = 'failed';
        job.error = err.message;
      }
    } else {
      job.status = 'failed';
      job.error = job.output.trim().split(/\r?\n/).slice(-8).join('\n') || `Git exited with code ${code}`;
    }
    job.finishedAt = new Date().toISOString();
    for (const listener of job._listeners) listener({ type: 'done', status: job.status, error: job.error });
    job._listeners.clear();
  });

  return serializeJob(job);
}

function serializeJob(job) {
  return {
    id: job.id,
    label: job.label,
    status: job.status,
    output: job.output,
    error: job.error,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    exitCode: job.exitCode,
    canceled: job.canceled
  };
}

function getJob(id) {
  const job = jobs.get(id);
  if (!job) throw new Error('작업을 찾을 수 없습니다.');
  return serializeJob(job);
}

function cancelJob(id) {
  const job = jobs.get(id);
  if (!job) throw new Error('작업을 찾을 수 없습니다.');
  if (job.status === 'running' && job._child) {
    job.canceled = true;
    try { job._child.kill(); } catch {}
  }
  return serializeJob(job);
}

function listJobs() {
  return [...jobs.values()].map(serializeJob).reverse();
}

module.exports = { startGitJob, getJob, cancelJob, listJobs };
