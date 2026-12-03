'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

let secretCodec = null;
function setSecretCodec(codec) { secretCodec = codec; }
function encodeSecret(plain) {
  if (!plain) return '';
  if (secretCodec?.encrypt) return 'enc:' + secretCodec.encrypt(plain);
  return plain;
}
function decodeSecret(stored) {
  if (!stored) return '';
  if (stored.startsWith('enc:') && secretCodec?.decrypt) {
    try { return secretCodec.decrypt(stored.slice(4)); } catch { return ''; }
  }
  return stored;
}
function defaultConfigPath() {
  if (process.env.SOURCETLEEM_CONFIG_PATH) return path.resolve(process.env.SOURCETLEEM_CONFIG_PATH);
  const base = process.env.APPDATA || path.join(os.homedir(), '.config');
  return path.join(base, 'SourceTleem', 'store.json');
}

const DEFAULT_STORE = {
  settings: {
    theme: 'light',
    fontSize: 12,
    tabSize: 4,
    autoRefreshSeconds: 0,
    diffIgnoreWhitespace: false,
    diffContextLines: 3,
    diffViewMode: 'unified',
    fileListMode: 'flat'
  },
  bookmarks: [],
  bookmarkGroups: ['기본'],
  customActions: [],
  hostingAccounts: []
};

async function readStore(configPath = defaultConfigPath()) {
  try {
    const raw = await fs.readFile(configPath, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      settings: { ...DEFAULT_STORE.settings, ...(parsed.settings || {}) },
      bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks : [],
      bookmarkGroups: Array.isArray(parsed.bookmarkGroups) && parsed.bookmarkGroups.length ? parsed.bookmarkGroups : ['기본'],
      customActions: Array.isArray(parsed.customActions) ? parsed.customActions : [],
      hostingAccounts: Array.isArray(parsed.hostingAccounts) ? parsed.hostingAccounts : []
    };
  } catch (error) {
    if (error.code === 'ENOENT') return JSON.parse(JSON.stringify(DEFAULT_STORE));
    return JSON.parse(JSON.stringify(DEFAULT_STORE));
  }
}

async function writeStore(data, configPath = defaultConfigPath()) {
  await fs.mkdir(path.dirname(configPath), { recursive: true });
  await fs.writeFile(configPath, JSON.stringify(data, null, 2), 'utf8');
  return data;
}

async function updateSettings(patch, configPath) {
  const store = await readStore(configPath);
  const next = { ...store.settings };
  if (patch.theme !== undefined) {
    if (!['light', 'dark'].includes(patch.theme)) throw new Error('Invalid theme');
    next.theme = patch.theme;
  }
  if (patch.fontSize !== undefined) {
    const n = Number(patch.fontSize);
    if (!Number.isInteger(n) || n < 10 || n > 20) throw new Error('Font size must be 10..20');
    next.fontSize = n;
  }
  if (patch.tabSize !== undefined) {
    const n = Number(patch.tabSize);
    if (!Number.isInteger(n) || n < 1 || n > 16) throw new Error('Tab size must be 1..16');
    next.tabSize = n;
  }
  if (patch.autoRefreshSeconds !== undefined) {
    const n = Number(patch.autoRefreshSeconds);
    if (!Number.isInteger(n) || n < 0 || n > 3600) throw new Error('Auto refresh must be 0..3600');
    next.autoRefreshSeconds = n;
  }
  if (patch.diffIgnoreWhitespace !== undefined) next.diffIgnoreWhitespace = Boolean(patch.diffIgnoreWhitespace);
  if (patch.diffContextLines !== undefined) {
    const n = Number(patch.diffContextLines);
    if (!Number.isInteger(n) || n < 0 || n > 100) throw new Error('Context lines must be 0..100');
    next.diffContextLines = n;
  }
  if (patch.diffViewMode !== undefined) {
    if (!['unified', 'split'].includes(patch.diffViewMode)) throw new Error('Invalid diff view mode');
    next.diffViewMode = patch.diffViewMode;
  }
  if (patch.fileListMode !== undefined) {
    if (!['flat', 'tree'].includes(patch.fileListMode)) throw new Error('Invalid file list mode');
    next.fileListMode = patch.fileListMode;
  }
  store.settings = next;
  await writeStore(store, configPath);
  return next;
}

async function saveBookmarks({ bookmarks, bookmarkGroups }, configPath) {
  const store = await readStore(configPath);
  if (Array.isArray(bookmarks)) {
    store.bookmarks = bookmarks
      .filter(b => b && typeof b.path === 'string' && b.path.trim())
      .map(b => ({
        id: typeof b.id === 'string' && b.id ? b.id : crypto.randomBytes(6).toString('hex'),
        name: typeof b.name === 'string' && b.name.trim() ? b.name.trim() : path.basename(b.path),
        path: b.path.trim(),
        group: typeof b.group === 'string' && b.group.trim() ? b.group.trim() : '기본'
      }));
  }
  if (Array.isArray(bookmarkGroups) && bookmarkGroups.length) {
    store.bookmarkGroups = [...new Set(bookmarkGroups.filter(g => typeof g === 'string' && g.trim()).map(g => g.trim()))];
  }
  await writeStore(store, configPath);
  return { bookmarks: store.bookmarks, bookmarkGroups: store.bookmarkGroups };
}

async function saveCustomAction(action, configPath) {
  const store = await readStore(configPath);
  if (action.deleteId) {
    store.customActions = store.customActions.filter(a => a.id !== action.deleteId);
    await writeStore(store, configPath);
    return store.customActions;
  }
  const name = typeof action.name === 'string' ? action.name.trim() : '';
  const command = typeof action.command === 'string' ? action.command.trim() : '';
  const args = typeof action.args === 'string' ? action.args : '';
  if (!name || !command) throw new Error('액션 이름과 실행할 명령을 입력하세요.');
  const entry = {
    id: typeof action.id === 'string' && action.id ? action.id : crypto.randomBytes(6).toString('hex'),
    name,
    command,
    args,
    showOutput: action.showOutput !== false
  };
  const idx = store.customActions.findIndex(a => a.id === entry.id);
  if (idx >= 0) store.customActions[idx] = entry;
  else store.customActions.push(entry);
  await writeStore(store, configPath);
  return store.customActions;
}

async function saveHostingAccount(account, configPath) {
  const store = await readStore(configPath);
  if (account.deleteId) {
    store.hostingAccounts = store.hostingAccounts.filter(a => a.id !== account.deleteId);
    await writeStore(store, configPath);
    return sanitizeAccounts(store.hostingAccounts);
  }
  const provider = account.provider;
  if (!['github', 'gitlab', 'bitbucket'].includes(provider)) throw new Error('Unsupported hosting provider');
  const host = typeof account.host === 'string' && account.host.trim() ? account.host.trim().replace(/\/+$/, '') :
    provider === 'github' ? 'https://api.github.com' : provider === 'gitlab' ? 'https://gitlab.com' : 'https://api.bitbucket.org/2.0';
  const username = typeof account.username === 'string' ? account.username.trim() : '';
  const token = typeof account.token === 'string' ? account.token.trim() : '';
  if (!username) throw new Error('사용자 이름을 입력하세요.');
  const id = typeof account.id === 'string' && account.id ? account.id : crypto.randomBytes(6).toString('hex');
  const existing = store.hostingAccounts.find(a => a.id === id);
  const entry = {
    id,
    provider,
    host,
    username,
    token: token ? encodeSecret(token) : (existing?.token || '')
  };
  const idx = store.hostingAccounts.findIndex(a => a.id === id);
  if (idx >= 0) store.hostingAccounts[idx] = entry;
  else store.hostingAccounts.push(entry);
  await writeStore(store, configPath);
  return sanitizeAccounts(store.hostingAccounts);
}

function sanitizeAccounts(accounts) {
  return accounts.map(({ id, provider, host, username, token }) => ({
    id, provider, host, username, hasToken: Boolean(token)
  }));
}

async function getHostingAccountSecret(id, configPath) {
  const store = await readStore(configPath);
  const found = store.hostingAccounts.find(a => a.id === id);
  if (!found) throw new Error('호스팅 계정을 찾을 수 없습니다.');
  return { ...found, token: decodeSecret(found.token) };
}

module.exports = {
  setSecretCodec,
  readStore,
  writeStore,
  updateSettings,
  saveBookmarks,
  saveCustomAction,
  saveHostingAccount,
  sanitizeAccounts,
  getHostingAccountSecret
};
