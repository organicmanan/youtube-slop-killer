const keys = Object.keys(SLOP_DEFAULTS);
function load() {
  chrome.storage.sync.get(SLOP_DEFAULTS, s => keys.forEach(k => {
    const el = document.getElementById(k);
    if (el.type === 'checkbox') el.checked = s[k]; else el.value = s[k];
  }));
}
function save() {
  const out = {};
  keys.forEach(k => {
    const el = document.getElementById(k);
    out[k] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? (parseFloat(el.value) || 0) : el.value;
  });
  chrome.storage.sync.set(out, () => {
    const s = document.getElementById('saved');
    s.textContent = 'Saved ✓'; setTimeout(() => s.textContent = '', 1200);
  });
}
keys.forEach(k => document.getElementById(k).addEventListener('change', save));
// Reset also clears the cached video/channel results.
document.getElementById('reset').addEventListener('click', () => chrome.storage.local.clear(() => chrome.storage.sync.set(SLOP_DEFAULTS, load)));
load();
