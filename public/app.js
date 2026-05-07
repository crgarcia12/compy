// Use relative URLs so the Liliput dev-prefix is preserved automatically.
const $ = (sel) => document.querySelector(sel);

let barChart, pieChart;

async function init() {
  try {
    const h = await fetch('api/health').then((r) => r.json());
    $('#status').textContent = h.foundry
      ? '✓ Azure AI Foundry endpoint configured — answers are real.'
      : 'ℹ Foundry endpoint not configured — using deterministic simulation.';
  } catch (e) {
    $('#status').textContent = '⚠ Could not reach API: ' + e.message;
  }

  await refreshHistory();
  $('#ask').addEventListener('click', ask);
}

function parseBuckets(text) {
  const labels = text.split(',').map((s) => s.trim()).filter(Boolean);
  return labels.map((l) => ({ label: l, aliases: [] }));
}

async function ask() {
  const question = $('#question').value.trim();
  const buckets = parseBuckets($('#buckets').value);
  if (!question || buckets.length < 2) {
    alert('Need a question and at least 2 allowed answers.');
    return;
  }
  const btn = $('#ask');
  btn.disabled = true;
  btn.textContent = 'Asking…';
  try {
    const res = await fetch('api/compare', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question, buckets }),
    });
    if (!res.ok) throw new Error('HTTP ' + res.status + ' — ' + (await res.text()));
    const data = await res.json();
    render(data);
    refreshHistory();
  } catch (e) {
    alert('Error: ' + e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Compare';
  }
}

async function refreshHistory() {
  try {
    const data = await fetch('api/history').then((r) => r.json());
    const list = $('#history-list');
    const entries = data.entries || [];
    if (!entries.length) {
      list.innerHTML = '<li class="empty muted">No questions yet.</li>';
      return;
    }
    list.innerHTML = entries.map((e) => `
      <li>
        <button type="button" class="history-item" data-id="${escape(e.id)}">
          <div class="hist-q">${escape(e.question)}</div>
          <div class="hist-meta">${escape(formatDate(e.createdAt))} · ${(e.buckets || []).map(escape).join(', ')}</div>
        </button>
      </li>
    `).join('');
    list.querySelectorAll('button.history-item').forEach((b) => {
      b.addEventListener('click', () => loadHistory(b.getAttribute('data-id')));
    });
  } catch (e) {
    // best-effort
  }
}

async function loadHistory(id) {
  try {
    const data = await fetch('api/history/' + encodeURIComponent(id)).then((r) => {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
    $('#question').value = data.question || '';
    $('#buckets').value = (data.buckets || []).join(', ');
    render(data);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (e) {
    alert('Could not load cached entry: ' + e.message);
  }
}

function formatDate(s) {
  if (!s) return '';
  try { return new Date(s).toLocaleString(); } catch { return s; }
}

function render(data) {
  $('#results').classList.remove('hidden');

  // Prompt block
  $('#prompt-text').textContent = data.prompt || '(prompt unavailable)';

  const rowsAll = data.rows || data.perModel || [];
  const erroredCount = rowsAll.filter((r) => r.bucket === 'ERROR' || r.source === 'error').length;
  const votingCount = rowsAll.length - erroredCount;
  const banner = $('#error-banner');
  if (banner) {
    if (erroredCount > 0) {
      banner.classList.remove('hidden');
      banner.innerHTML = `⚠ ${erroredCount} of ${rowsAll.length} model${rowsAll.length === 1 ? '' : 's'} failed and did <strong>not</strong> vote in the chart below. Only ${votingCount} model${votingCount === 1 ? '' : 's'} actually answered. Open the failing rows for details.`;
    } else {
      banner.classList.add('hidden');
      banner.innerHTML = '';
    }
  }

  const labels = [...(data.buckets || []), 'OTHER'];
  const values = labels.map((l) => (data.counts && data.counts[l]) || 0);
  const palette = ['#7c5cff','#2bd4a4','#ffb84d','#ff5c8a','#4dc3ff','#c8a2ff','#7affd1','#ffd76b','#ff9aae','#a0d8ff','#888eaa','#5b647d'];
  const colors = labels.map((_, i) => palette[i % palette.length]);

  if (barChart) barChart.destroy();
  barChart = new Chart($('#bar'), {
    type: 'bar',
    data: { labels, datasets: [{ label: 'Models picking', data: values, backgroundColor: colors }] },
    options: {
      plugins: { legend: { display: false }, title: { display: true, text: 'Votes per option', color: '#e6e9f4' } },
      scales: {
        x: { ticks: { color: '#e6e9f4' }, grid: { color: '#283155' } },
        y: { ticks: { color: '#e6e9f4', stepSize: 1, precision: 0 }, grid: { color: '#283155' }, beginAtZero: true },
      },
    },
  });

  if (pieChart) pieChart.destroy();
  pieChart = new Chart($('#pie'), {
    type: 'pie',
    data: { labels, datasets: [{ data: values, backgroundColor: colors }] },
    options: { plugins: { legend: { labels: { color: '#e6e9f4' } }, title: { display: true, text: 'Share of votes', color: '#e6e9f4' } } },
  });

  const rows = data.rows || data.perModel || [];
  const wrap = $('#rows');
  wrap.innerHTML = rows.map((m, i) => {
    const isErr = m.bucket === 'ERROR' || m.source === 'error';
    const pill = isErr
      ? `<span class="pill pill-error">✗ ERROR</span>`
      : `<span class="pill">${escape(m.bucket || 'OTHER')}</span>`;
    return `
    <details class="row" data-i="${i}"${isErr ? ' open' : ''}>
      <summary class="row-summary">
        <span class="row-model">${escape(m.alias || m.model || m.id)}</span>
        <span class="row-vendor muted">${escape(m.vendor || '')}</span>
        ${pill}
        <span class="row-time muted" title="round-trip latency">${formatMs(m.durationMs)}</span>
        <span class="row-source muted">${escape(m.source || '')}</span>
      </summary>
      <div class="row-body">
        ${isErr ? '' : `<h4>Answer</h4><pre class="answer">${escape(m.answer || '(no answer)')}</pre>`}
        ${typeof m.durationMs === 'number' ? `<p class="muted">⏱ Took ${m.durationMs} ms</p>` : ''}
        ${m.prompt && m.prompt !== data.prompt ? `<h4>Prompt for this model</h4><pre class="answer">${escape(m.prompt)}</pre>` : ''}
        ${m.error ? `<div class="error-block"><p class="error">⚠ ${escape(m.error)}</p>${errorHint(m.error)}</div>` : ''}
      </div>
    </details>`;
  }).join('');
}

function formatMs(ms) {
  if (typeof ms !== 'number' || !isFinite(ms)) return '';
  if (ms < 1000) return ms + ' ms';
  return (ms / 1000).toFixed(2) + ' s';
}

function errorHint(err) {
  const s = String(err || '');
  if (/MaaS\/chat\/completions/i.test(s) || /PermissionDenied/i.test(s)) {
    return `<p class="hint">
      ↳ This non-OpenAI deployment is reached via the Foundry <code>/models</code> ("MaaS")
      data plane. The app's service principal only has <code>Cognitive Services OpenAI User</code>,
      which doesn't cover MaaS. An Azure <strong>Owner</strong> needs to grant
      <code>Cognitive Services User</code> (or <code>Azure AI User</code>) on the Foundry account.
      See <code>scripts/grant-foundry-rbac.sh</code>.
    </p>`;
  }
  if (/InsufficientQuota/i.test(s)) {
    return `<p class="hint">↳ Model deployed but TPM quota = 0. Request quota in the Azure portal under "Model + endpoint" → quotas.</p>`;
  }
  if (/ServiceModelDeprecat/i.test(s)) {
    return `<p class="hint">↳ Model version is deprecated by Foundry. Pick a newer version.</p>`;
  }
  return '';
}

function escape(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}

init();
