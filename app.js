const API_URL = 'https://script.google.com/macros/s/AKfycbw1N13AF1lpxn-T_e2jKZiffkubJ8k7Cqse4E-m64jdEjb3-d5E3WThW8YVY09iBBKx/exec';

// LocalStorage Keys
const LS_TOKEN = 'glowup_token';
const LS_PROFILE = 'glowup_profile';
const LS_DEVICE_ID = 'glowup_device_id';
const LS_BOOTSTRAP = 'glowup_bootstrap_cache';
const LS_THEME = 'glowup_theme';
const LS_ACCENT = 'glowup_accent';

let selectedProfile = 'Me';
let selectedMood = '';
let bootstrapData = null;

// ==========================================
// 1. INIT & THEME
// ==========================================

function getDeviceId() {
  let id = localStorage.getItem(LS_DEVICE_ID);
  if (!id) {
    id = (crypto.randomUUID ? crypto.randomUUID() : 'dev-' + Math.random().toString(36).slice(2) + Date.now());
    localStorage.setItem(LS_DEVICE_ID, id);
  }
  return id;
}

function getLocalDateString() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function applySavedTheme() {
  const theme = localStorage.getItem(LS_THEME) || 'light';
  document.documentElement.setAttribute('data-theme', theme);
  document.getElementById('theme-toggle-btn').textContent = theme === 'dark' ? '☀️' : '🌙';

  const accent = localStorage.getItem(LS_ACCENT);
  if (accent) {
    document.documentElement.style.setProperty('--accent-primary', accent);
    document.getElementById('custom-color-picker').value = accent;
  }
}

// ==========================================
// 2. API HELPERS (CORS-safe text/plain POST)
// ==========================================

async function apiGet(action, extraParams = {}) {
  const token = localStorage.getItem(LS_TOKEN) || '';
  const qs = new URLSearchParams({ action, token, ...extraParams });
  const res = await fetch(`${API_URL}?${qs.toString()}`);
  return res.json();
}

async function apiPost(payload) {
  const token = localStorage.getItem(LS_TOKEN) || '';
  const res = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ ...payload, token })
  });
  return res.json();
}

// ==========================================
// 3. AUTH & BOOTSTRAP (Stale-While-Revalidate)
// ==========================================

function showGate() {
  document.getElementById('gate-screen').classList.remove('hidden');
  document.getElementById('app-shell').classList.add('hidden');
}

function showApp() {
  document.getElementById('gate-screen').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');
}

async function loadBootstrap() {
  // 1. Render immediately from localStorage cache if available
  const cached = localStorage.getItem(LS_BOOTSTRAP);
  if (cached) {
    try {
      bootstrapData = JSON.parse(cached);
      renderHome(bootstrapData);
    } catch (_) {}
  }

  // 2. Fetch fresh data in background
  try {
    const res = await apiGet('getBootstrap');
    if (!res.ok) {
      if (res.error === 'UNAUTHORIZED') {
        localStorage.removeItem(LS_TOKEN);
        showGate();
      }
      return;
    }
    bootstrapData = res.data;
    localStorage.setItem(LS_BOOTSTRAP, JSON.stringify(bootstrapData));
    renderHome(bootstrapData);
  } catch (err) {
    console.error('Bootstrap fetch failed:', err);
  }
}

// ==========================================
// 4. RENDER HOME (CHECK-IN & HEATMAP)
// ==========================================

function renderHome(data) {
  const todayLocal = getLocalDateString();
  document.getElementById('poc-pill').textContent = `Day ${data.pocDay}`;
  document.getElementById('profile-badge').textContent = data.me;
  document.getElementById('checkin-date-label').textContent = todayLocal;

  // Pre-fill today's check-in for current user
  const myToday = (data.checkins || []).find(
    c => c.localDate === todayLocal && c.author === data.me
  );
  document.getElementById('chk-steps').checked = !!(myToday && myToday.stepsDone);
  document.getElementById('chk-workout').checked = !!(myToday && myToday.workoutDone);
  document.getElementById('chk-diet').checked = !!(myToday && myToday.dietDone);
  document.getElementById('chk-weight').value = myToday && myToday.weight ? myToday.weight : '';
  selectedMood = (myToday && myToday.moodEmoji) || '';
  document.querySelectorAll('.mood-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mood === selectedMood);
  });

  renderHeatmap(data.checkins || []);
}

function renderHeatmap(checkins) {
  const grid = document.getElementById('heatmap-grid');
  grid.innerHTML = '';

  // Map localDate -> Set of authors who checked in
  const byDate = {};
  checkins.forEach(c => {
    const didSomething = c.stepsDone || c.workoutDone || c.dietDone || c.moodEmoji;
    if (!didSomething) return;
    if (!byDate[c.localDate]) byDate[c.localDate] = new Set();
    byDate[c.localDate].add(c.author);
  });

  // Last 28 days (oldest -> today)
  const today = new Date();
  for (let i = 27; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const key = `${y}-${m}-${day}`;

    const count = byDate[key] ? byDate[key].size : 0;
    const cell = document.createElement('div');
    cell.className = `heat-cell level-${Math.min(count, 2)}`;
    cell.textContent = d.getDate();
    cell.title = `${key}: ${count} checked in`;
    grid.appendChild(cell);
  }
}

// ==========================================
// 5. EVENT LISTENERS
// ==========================================

document.querySelectorAll('.profile-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    selectedProfile = btn.dataset.profile;
    document.querySelectorAll('.profile-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
  });
});

document.getElementById('unlock-btn').addEventListener('click', async () => {
  const btn = document.getElementById('unlock-btn');
  const errEl = document.getElementById('gate-error');
  const passphrase = document.getElementById('passphrase-input').value;
  errEl.textContent = '';

  if (!passphrase) {
    errEl.textContent = 'Please enter the passphrase.';
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Unlocking...';
  try {
    const res = await apiPost({
      action: 'unlock',
      passphrase,
      deviceId: getDeviceId(),
      profile: selectedProfile
    });

    if (!res.ok) {
      errEl.textContent = res.message || `Error: ${res.error}` + (res.triesLeft !== undefined ? ` (${res.triesLeft} tries left)` : '');
      return;
    }

    localStorage.setItem(LS_TOKEN, res.token);
    localStorage.setItem(LS_PROFILE, res.profile);
    document.getElementById('passphrase-input').value = '';
    showApp();
    loadBootstrap();
  } catch (err) {
    errEl.textContent = 'Network error. Check your API_URL.';
  } finally {
    btn.disabled = false;
    btn.textContent = 'Unlock';
  }
});

document.querySelectorAll('.mood-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    selectedMood = selectedMood === btn.dataset.mood ? '' : btn.dataset.mood;
    document.querySelectorAll('.mood-btn').forEach(b => b.classList.toggle('active', b.dataset.mood === selectedMood));
  });
});

document.getElementById('save-checkin-btn').addEventListener('click', async () => {
  const btn = document.getElementById('save-checkin-btn');
  const statusEl = document.getElementById('checkin-status');
  btn.disabled = true;
  statusEl.textContent = 'Saving...';

  try {
    const res = await apiPost({
      action: 'saveCheckin',
      localDate: getLocalDateString(),
      stepsDone: document.getElementById('chk-steps').checked,
      workoutDone: document.getElementById('chk-workout').checked,
      dietDone: document.getElementById('chk-diet').checked,
      moodEmoji: selectedMood,
      weight: document.getElementById('chk-weight').value
    });

    if (!res.ok) {
      statusEl.textContent = `Failed: ${res.error}`;
      return;
    }

    statusEl.textContent = 'Saved! 🍓';
    await loadBootstrap();
    setTimeout(() => { statusEl.textContent = ''; }, 2500);
  } catch (err) {
    statusEl.textContent = 'Network error while saving.';
  } finally {
    btn.disabled = false;
  }
});

// Bottom Navigation
document.querySelectorAll('.nav-item').forEach(btn => {
  btn.addEventListener('click', () => {
    const target = btn.dataset.tab;
    document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.tab-view').forEach(v => v.classList.toggle('hidden', v.id !== `tab-${target}`));
  });
});

// Topbar & Settings
document.getElementById('refresh-btn').addEventListener('click', loadBootstrap);

document.getElementById('theme-toggle-btn').addEventListener('click', () => {
  const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  localStorage.setItem(LS_THEME, next);
  applySavedTheme();
});

document.getElementById('settings-btn').addEventListener('click', () => {
  document.getElementById('settings-modal').classList.remove('hidden');
});
document.getElementById('close-settings-btn').addEventListener('click', () => {
  document.getElementById('settings-modal').classList.add('hidden');
});

document.querySelectorAll('.swatch').forEach(s => {
  s.addEventListener('click', () => {
    localStorage.setItem(LS_ACCENT, s.dataset.color);
    applySavedTheme();
  });
});
document.getElementById('custom-color-picker').addEventListener('input', e => {
  localStorage.setItem(LS_ACCENT, e.target.value);
  applySavedTheme();
});

document.getElementById('logout-btn').addEventListener('click', () => {
  localStorage.removeItem(LS_TOKEN);
  document.getElementById('settings-modal').classList.add('hidden');
  showGate();
});

// Boot
applySavedTheme();
if (localStorage.getItem(LS_TOKEN)) {
  showApp();
  loadBootstrap();
} else {
  showGate();
}