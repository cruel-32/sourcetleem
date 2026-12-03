'use strict';

function validateHttpsUrl(raw) {
  const url = new URL(raw);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Only HTTP(S) hosting URLs are supported');
  return url;
}

async function listHostingRepos(account, query = '') {
  const host = validateHttpsUrl(account.host).origin + validateHttpsUrl(account.host).pathname.replace(/\/+$/, '');
  const headers = { 'User-Agent': 'SourceTleem/1.0', Accept: 'application/json' };
  let endpoint;
  if (account.provider === 'github') {
    if (account.token) headers.Authorization = `Bearer ${account.token}`;
    endpoint = account.token
      ? `${host}/user/repos?per_page=50&sort=updated`
      : `${host}/users/${encodeURIComponent(account.username)}/repos?per_page=50&sort=updated`;
  } else if (account.provider === 'gitlab') {
    if (account.token) headers['PRIVATE-TOKEN'] = account.token;
    endpoint = account.token
      ? `${host}/api/v4/projects?membership=true&per_page=50&order_by=last_activity_at`
      : `${host}/api/v4/users/${encodeURIComponent(account.username)}/projects?per_page=50&order_by=last_activity_at`;
  } else if (account.provider === 'bitbucket') {
    if (account.token) headers.Authorization = `Basic ${Buffer.from(`${account.username}:${account.token}`).toString('base64')}`;
    endpoint = `${host}/repositories/${encodeURIComponent(account.username)}?pagelen=50&sort=-updated_on`;
  } else {
    throw new Error('Unsupported provider');
  }

  const response = await fetch(endpoint, { headers, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`호스팅 API 오류 (${response.status})`);
  const data = await response.json();

  let items = [];
  if (account.provider === 'github' && Array.isArray(data)) {
    items = data.map(r => ({
      name: r.full_name || r.name,
      description: r.description || '',
      cloneUrl: r.clone_url || '',
      webUrl: r.html_url || '',
      private: Boolean(r.private),
      updatedAt: r.updated_at || ''
    }));
  } else if (account.provider === 'gitlab' && Array.isArray(data)) {
    items = data.map(r => ({
      name: r.path_with_namespace || r.name,
      description: r.description || '',
      cloneUrl: r.http_url_to_repo || '',
      webUrl: r.web_url || '',
      private: r.visibility !== 'public',
      updatedAt: r.last_activity_at || ''
    }));
  } else if (account.provider === 'bitbucket' && Array.isArray(data.values)) {
    items = data.values.map(r => ({
      name: r.full_name || r.name,
      description: r.description || '',
      cloneUrl: (r.links?.clone || []).find(c => c.name === 'https')?.href || '',
      webUrl: r.links?.html?.href || '',
      private: Boolean(r.is_private),
      updatedAt: r.updated_on || ''
    }));
  }

  const needle = String(query || '').trim().toLowerCase();
  if (needle) items = items.filter(r => r.name.toLowerCase().includes(needle) || r.description.toLowerCase().includes(needle));
  return items;
}

function buildPullRequestUrl(remoteUrl, branch) {
  if (!remoteUrl || !branch || branch === '(detached)') return null;
  let cleaned = String(remoteUrl).trim().replace(/\.git$/, '');
  const sshMatch = cleaned.match(/^git@([^:]+):(.+)$/);
  if (sshMatch) cleaned = `https://${sshMatch[1]}/${sshMatch[2]}`;
  let parsed;
  try { parsed = new URL(cleaned); } catch { return null; }
  if (!['http:', 'https:'].includes(parsed.protocol)) return null;
  const host = parsed.hostname.toLowerCase();
  const repoPath = parsed.pathname.replace(/^\/+|\/+$/g, '');
  if (!repoPath) return null;
  const encBranch = encodeURIComponent(branch);
  if (host.includes('github')) return `${parsed.origin}/${repoPath}/pull/new/${encBranch}`;
  if (host.includes('gitlab')) return `${parsed.origin}/${repoPath}/-/merge_requests/new?merge_request[source_branch]=${encBranch}`;
  if (host.includes('bitbucket')) return `${parsed.origin}/${repoPath}/pull-requests/new?source=${encBranch}`;
  return `${parsed.origin}/${repoPath}`;
}

module.exports = { listHostingRepos, buildPullRequestUrl };
