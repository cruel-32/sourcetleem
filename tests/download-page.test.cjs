const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('../docs/download.js'), 'utf8');
async function page(platform, assets, options = {}) {
  const elements = new Map();
  const document = { getElementById(id) {
    if (!elements.has(id)) elements.set(id, { addEventListener(name, fn) { this[name] = fn; }, setAttribute(name, value) { this[name] = value; } });
    return elements.get(id);
  } };
  await vm.runInNewContext(source, {
    document, navigator: { platform, maxTouchPoints: options.touch || 0 },
    fetch: async () => {
      if (options.fail) throw new Error('offline');
      return { ok: true, json: async () => ({ tag_name: 'v0.1.4', assets }) };
    }
  });
  return id => elements.get(id);
}
const assets = ['SourceTleem-Setup-0.1.4.exe', 'SourceTleem-Portable-0.1.4.exe', 'SourceTleem-0.1.4-mac-arm64.dmg', 'SourceTleem-0.1.4-mac-x64.dmg']
  .map(name => ({ name, browser_download_url: `https://example.com/${name}` }));
test('Mac downloads select DMGs, Windows selects EXEs, and manual selection updates links', async () => {
  const mac = await page('MacIntel', assets);
  assert.match(mac('btn-setup').href, /arm64\.dmg$/);
  assert.match(mac('btn-portable').href, /x64\.dmg$/);
  assert.equal(mac('platform-mac')['aria-pressed'], 'true');
  assert.equal(mac('detected-mac').hidden, false);
  mac('platform-win').click();
  assert.equal(mac('platform-win')['aria-pressed'], 'true');
  assert.equal(mac('platform-mac')['aria-pressed'], 'false');
  assert.match(mac('btn-setup').href, /Setup.*\.exe$/);
  assert.match(mac('btn-portable').href, /Portable.*\.exe$/);
  const win = await page('Win32', assets);
  assert.match(win('btn-setup').href, /Setup.*\.exe$/);
  win('platform-mac').click();
  assert.match(win('btn-setup').href, /arm64\.dmg$/);
  assert.match(win('btn-portable').href, /x64\.dmg$/);
});
test('Missing Mac assets and API errors fall back to releases without downloading a Windows exe', async () => {
  for (const options of [{}, { fail: true }]) {
    const mac = await page('MacIntel', assets.slice(0, 2), options);
    assert.match(mac('btn-setup').href, /releases\/latest$/);
    assert.match(mac('btn-portable').href, /releases\/latest$/);
    assert.match(mac('btn-setup').textContent, /macOS/);
  }
});
test('iPad desktop user agent is not selected as macOS', async () => {
  const ipad = await page('MacIntel', assets, { touch: 5 });
  assert.equal(ipad('platform-win')['aria-pressed'], 'true');
  assert.equal(ipad('detected-mac').hidden, true);
});
