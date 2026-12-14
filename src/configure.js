'use strict';

// The install page. Settings are encoded into the install URL in the browser,
// so the server stores nothing per user.

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

function configurePage(manifest, config) {
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(manifest.name)}: install</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; font: 16px/1.5 system-ui, sans-serif; background: #14121d; color: #e8e6f0; }
  main { max-width: 38rem; margin: 0 auto; padding: 2rem 1.25rem 3rem; }
  h1 { margin: 0 0 .25rem; font-size: 1.6rem; }
  p.lead { margin: 0 0 1.5rem; color: #b5b0c8; }
  .legend { display: flex; flex-wrap: wrap; gap: .5rem 1rem; margin: 0 0 1.5rem; padding: 0; list-style: none; font-size: .9rem; }
  fieldset { border: 1px solid #2f2b40; border-radius: .75rem; padding: 1rem 1.25rem; margin: 0 0 1.5rem; }
  legend { padding: 0 .4rem; font-weight: 600; }
  label { display: block; margin: .5rem 0; }
  textarea { box-sizing: border-box; width: 100%; min-height: 4.5rem; margin-top: .35rem; padding: .5rem; border-radius: .5rem; border: 1px solid #2f2b40; background: #1d1a29; color: inherit; font: .9rem ui-monospace, monospace; }
  small { color: #9b96ae; }
  .actions { display: flex; flex-wrap: wrap; gap: .75rem; }
  a.button, button { display: inline-block; padding: .65rem 1.2rem; border-radius: 999px; border: 0; background: #7b5bf5; color: #fff; font: inherit; font-weight: 600; text-decoration: none; cursor: pointer; }
  button.secondary { background: #2f2b40; }
  code#url { display: block; margin-top: 1rem; padding: .6rem; border-radius: .5rem; background: #1d1a29; word-break: break-all; font-size: .85rem; }
  ol { padding-left: 1.25rem; color: #b5b0c8; font-size: .9rem; }
</style>
</head>
<body>
<main>
  <h1>${escapeHtml(manifest.name)}</h1>
  <p class="lead">Open any anime episode in Stremio and the first row of its stream list says what kind of episode it is, which story arc it's in, and where the next canon episode is.</p>
  <ul class="legend">
    <li>🟢 Canon</li><li>🟡 Mixed</li><li>🔴 Filler</li><li>🔵 Recap</li><li>⚪ Not listed</li>
  </ul>

  <form id="settings">
    <fieldset>
      <legend>Settings</legend>
      <label><input type="checkbox" name="arcs" ${config.arcs ? 'checked' : ''}> Show story arcs</label>
      <label>AnimeFillerList slug overrides
        <textarea name="overrides" placeholder="tt0388629=one-piece, kitsu:11=naruto">${escapeHtml(config.overrides)}</textarea>
      </label>
      <small>Fixes a wrong or missing match: comma-separated <em>show-id=slug</em> pairs. The slug is the last part of the show's AnimeFillerList URL.</small>
    </fieldset>
  </form>

  <div class="actions">
    <a class="button" id="install" href="#">Install in Stremio</a>
    <button class="secondary" id="copy" type="button">Copy addon URL</button>
  </div>
  <code id="url"></code>

  <ol>
    <li><strong>This device:</strong> press <em>Install in Stremio</em>.</li>
    <li><strong>TV, phone or another computer:</strong> signed in to the same Stremio account, addons sync on their own. Otherwise copy the URL and paste it into Stremio's addon search box.</li>
  </ol>
</main>
<script>
  const form = document.getElementById('settings');
  const install = document.getElementById('install');
  const urlBox = document.getElementById('url');
  const defaults = ${JSON.stringify({ arcs: true, overrides: '' })};

  function encode(value) {
    const bytes = new TextEncoder().encode(JSON.stringify(value));
    let binary = '';
    bytes.forEach((b) => { binary += String.fromCharCode(b); });
    return btoa(binary).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
  }

  function update() {
    const config = { arcs: form.arcs.checked, overrides: form.overrides.value.trim() };
    const isDefault = config.arcs === defaults.arcs && config.overrides === defaults.overrides;
    const url = location.origin + (isDefault ? '' : '/' + encode(config)) + '/manifest.json';
    urlBox.textContent = url;
    install.href = url.replace(/^https?:\\/\\//, 'stremio://');
  }

  form.addEventListener('input', update);
  document.getElementById('copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(urlBox.textContent); } catch (_) { /* select it instead */ }
    getSelection().selectAllChildren(urlBox);
  });
  update();
</script>
</body>
</html>`;
}

module.exports = { configurePage };
