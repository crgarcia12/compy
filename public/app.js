// Use relative URLs (no leading slash) so they resolve against the current
// page URL. That way the Liliput dev-prefix is preserved automatically and we
// never have to know what BASE_PATH is.
const $ = (sel) => document.querySelector(sel);

let presets = [];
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

  const p = await fetch('api/presets').then((r) => r.json());
  presets = p.presets;
  const sel = $('#preset');
  sel.innerHTML = '<option value="">— custom —</option>' +
    presets.map((p, i) => `<option value="${i}">${p.title}</option>`).join('');
  sel.addEventListener('change', () => applyPreset(sel.value));
  sel.value = '0';
  applyPreset(0);

  $('#ask').addEventListener('click', ask);
}

function applyPreset(idx) {
  if (idx === '' || idx === null || idx === undefined) return;
  const p = presets[Number(idx)];
  if (!p) return;
  $('#question').value = p.question;
  $('#buckets').value = p.buckets.map((b) => b.label).join(', ');
}

function parseBuckets(text) {
  const labels = text.split(',').map((s) => s.trim()).filter(Boolean);
  // For custom buckets we still let the server use a preset's aliases when
  // the labels happen to match — but most importantly we send labels.
  const presetByLabel = {};
  for (const p of presets) for (const b of p.buckets) presetByLabel[b.label.toLowerCase()] = b;
  return labels.map((l) => presetByLabel[l.toLowerCase()] || { label: l, aliases: [] });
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
  } catch (e) {
    alert('Error: ' + e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Ask all models';
  }
}

function render(data) {
  $('#results').classList.remove('hidden');
  const labels = [...data.buckets, 'OTHER'];
  const values = labels.map((l) => data.counts[l] || 0);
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

  const tbody = $('#answers tbody');
  tbody.innerHTML = data.perModel.map((m) => `
    <tr>
      <td>${escape(m.id)}</td>
      <td>${escape(m.vendor)}</td>
      <td><span class="pill">${escape(m.bucket)}</span></td>
      <td>${escape(m.source)}</td>
      <td>${escape(m.answer)}</td>
    </tr>
  `).join('');
}

function escape(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
}

init();
