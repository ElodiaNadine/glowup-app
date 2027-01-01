const API_URL = 'PASTE_YOUR_WEB_APP_URL_HERE';

const LS_TOKEN = 'glowup_token';
const LS_DEVICE_ID = 'glowup_device_id';
const LS_BOOTSTRAP = 'glowup_bootstrap_cache';
const LS_THEME = 'glowup_theme';
const LS_ACCENT = 'glowup_accent';

let selectedProfile = 'Me';
let selectedMood = '';
let habits = { steps: false, workout: false, diet: false, water: false };
let pendingMealBase64 = '';
let mediaCache = {}; // fileId -> dataUrl in memory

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
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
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

function showGate() {
  document.getElementById('gate-screen').classList.remove('hidden');
  document.getElementById('app-shell').classList.add('hidden');
}

function showApp() {
  document.getElementById('gate-screen').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');
}

// Client-side image compression (~600px JPEG 0.75 for fast meal polaroids)
function compressImage(file, maxWidth = 600, quality = 0.75) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        resolve({ dataUrl, base64: dataUrl.split(',')[1] });
      };
      img.onerror = reject;
      img.src = e.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function launchConfetti() {
  const emojis = ['🍓', '✨', '💖', '🎉'];
  for (let i = 0; i < 18; i++) {
    const el = document.createElement('div');
    el.className = 'confetti-piece';
    el.textContent = emojis[i % emojis.length];
    el.style.left = Math.random() * 95 + 'vw';
    el.style.animationDelay = (Math.random() * 0.4) + 's';
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1900);
  }
}

async function loadPolaroidImage(profile, fileId) {
  const frame = document.getElementById(`polaroid-${profile}`);
  if (!fileId) {
    frame.textContent = 'No pic yet';
    return;
  }
  if (mediaCache[fileId]) {
    frame.innerHTML = `<img src="${mediaCache[fileId]}" alt="${profile} meal" />`;
    return;
  }
  frame.textContent = 'Loading...';
  try {
    const res = await apiGet('getMedia', { fileId });
    if (res.ok && res.dataUrl) {
      mediaCache[fileId] = res.dataUrl;
      frame.innerHTML = `<img src="${res.dataUrl}" alt="${profile} meal" />`;
    } else {
      frame.textContent = 'No pic yet';
    }
  } catch (_) {
    frame.textContent = 'Load failed';
  }
}

async function loadBootstrap() {
  const cached = localStorage.getItem(LS_BOOTSTRAP);
  if (cached) {
    try { renderHome(JSON.parse(cached)); } catch (_) {}
  }

  try {
    const res = await apiGet('getBootstrap');
    if (!res.ok) {
      if (res.error === 'UNAUTHORIZED') {
        localStorage.removeItem(LS_TOKEN);
        showGate();
      }
      return;
    }
    localStorage.setItem(LS_BOOTSTRAP, JSON.stringify(res.data));
    renderHome(res.data);
  } catch (err) {
    console.error('Bootstrap error:', err);
  }
}

function renderHome(data) {
  const todayLocal = getLocalDateString();
  document.getElementById('hero-day').textContent = `🍓 Day ${data.pocDay} of Glow-Up`;
  document.getElementById('checkin-date-label').textContent = todayLocal;
  document.getElementById('poc-start-input').value = data.pocStartDate || todayLocal;

  const checkins = data.checkins || [];
  let bothDone = 0;

  ['Me', 'BF'].forEach(p => {
    const entry = checkins.find(c => c.localDate === todayLocal && c.author === p);
    const moodEl = document.getElementById(`status-mood-${p}`);
    const textEl = document.getElementById(`status-text-${p}`);

    if (entry) {
      bothDone++;
      const count = [entry.stepsDone, entry.workoutDone, entry.dietDone, entry.waterDone].filter(Boolean).length;
      moodEl.textContent = entry.moodEmoji || '🍓';
      textEl.textContent = entry.highlightNote ? `"${entry.highlightNote}"` : `${count}/4 stickers done`;
      loadPolaroidImage(p, entry.mealPhotoId);
    } else {
      moodEl.textContent = '🤍';
      textEl.textContent = 'Not logged yet';
      loadPolaroidImage(p, '');
    }
  });

  document.getElementById('streak-badge').classList.toggle('hidden', bothDone < 2);

  // Fill current user's form
  const myToday = checkins.find(c => c.localDate === todayLocal && c.author === data.me);
  habits = {
    steps: !!(myToday && myToday.stepsDone),
    workout: !!(myToday && myToday.workoutDone),
    diet: !!(myToday && myToday.dietDone),
    water: !!(myToday && myToday.waterDone)
  };
  document.querySelectorAll('.sticker-tile').forEach(btn => {
    btn.classList.toggle('active', habits[btn.dataset.habit]);
  });

  selectedMood = (myToday && myToday.moodEmoji) || '';
  document.querySelectorAll('.mood-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mood === selectedMood);
  });

  document.getElementById('chk-highlight').value = (myToday && myToday.highlightNote) || '';
  document.getElementById('chk-weight').value = (myToday && myToday.weight) || '';

  renderHeatmap(checkins);
}

function renderHeatmap(checkins) {
  const grid = document.getElementById('heatmap-grid');
  grid.innerHTML = '';

  const byDate = {};
  checkins.forEach(c => {
    const didAny = c.stepsDone || c.workoutDone || c.dietDone || c.waterDone || c.moodEmoji || c.mealPhotoId;
    if (!didAny) return;
    if (!byDate[c.localDate]) byDate[c.localDate] = new Set();
    byDate[c.localDate].add(c.author);
  });

  const today = new Date();
  for (let i = 27; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const count = byDate[key] ? byDate[key].size : 0;
    const cell = document.createElement('div');
    cell.className = `heat-cell level-${Math.min(count, 2)}`;
    cell.textContent = d.getDate();
    grid.appendChild(cell);
  }
}

// ==========================================
// EVENT LISTENERS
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
  if (!passphrase) { errEl.textContent = 'Please enter the passphrase.'; return; }

  btn.disabled = true;
  btn.textContent = 'Unlocking...';
  try {
    const res = await apiPost({ action: 'unlock', passphrase, deviceId: getDeviceId(), profile: selectedProfile });
    if (!res.ok) {
      errEl.textContent = res.message || `Error: ${res.error}` + (res.triesLeft !== undefined ? ` (${res.triesLeft} tries left)` : '');
      return;
    }
    localStorage.setItem(LS_TOKEN, res.token);
    document.getElementById('passphrase-input').value = '';
    showApp();
    loadBootstrap();
  } catch (_) {
    errEl.textContent = 'Network error. Check your API_URL.';
  } finally {
    btn.disabled = false;
    btn.textContent = 'Unlock';
  }
});

document.querySelectorAll('.sticker-tile').forEach(btn => {
  btn.addEventListener('click', () => {
    const h = btn.dataset.habit;
    habits[h] = !habits[h];
    btn.classList.toggle('active', habits[h]);
  });
});

document.querySelectorAll('.mood-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    selectedMood = selectedMood === btn.dataset.mood ? '' : btn.dataset.mood;
    document.querySelectorAll('.mood-btn').forEach(b => b.classList.toggle('active', b.dataset.mood === selectedMood));
  });
});

document.getElementById('meal-photo-input').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  const note = document.getElementById('photo-preview-note');
  note.textContent = 'Compressing photo...';
  try {
    const { dataUrl, base64 } = await compressImage(file, 600, 0.75);
    pendingMealBase64 = base64;
    note.textContent = 'Photo ready! Tap Save Today\'s Check-in to upload 📸';
    const cached = JSON.parse(localStorage.getItem(LS_BOOTSTRAP) || '{}');
    if (cached.me) {
      document.getElementById(`polaroid-${cached.me}`).innerHTML = `<img src="${dataUrl}" alt="preview" />`;
    }
  } catch (_) {
    note.textContent = 'Could not read image.';
  }
});

document.getElementById('save-checkin-btn').addEventListener('click', async () => {
  const btn = document.getElementById('save-checkin-btn');
  const statusEl = document.getElementById('checkin-status');
  btn.disabled = true;
  statusEl.textContent = pendingMealBase64 ? 'Uploading photo & saving...' : 'Saving...';

  try {
    const res = await apiPost({
      action: 'saveCheckin',
      localDate: getLocalDateString(),
      stepsDone: habits.steps,
      workoutDone: habits.workout,
      dietDone: habits.diet,
      waterDone: habits.water,
      moodEmoji: selectedMood,
      highlightNote: document.getElementById('chk-highlight').value.trim(),
      weight: document.getElementById('chk-weight').value,
      mealPhotoBase64: pendingMealBase64 || ''
    });

    if (!res.ok) {
      statusEl.textContent = `Failed: ${res.error}`;
      return;
    }

    pendingMealBase64 = '';
    document.getElementById('photo-preview-note').textContent = '';
    statusEl.textContent = 'Saved! 🍓';
    launchConfetti();
    await loadBootstrap();
    setTimeout(() => { statusEl.textContent = ''; }, 2500);
  } catch (_) {
    statusEl.textContent = 'Network error while saving.';
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('save-poc-btn').addEventListener('click', async () => {
  const val = document.getElementById('poc-start-input').value;
  if (!val) return;
  const btn = document.getElementById('save-poc-btn');
  btn.textContent = '...';
  await apiPost({ action: 'saveConfig', key: 'POC_Start_Date', value: val });
  btn.textContent = 'Saved!';
  await loadBootstrap();
  setTimeout(() => { btn.textContent = 'Save'; }, 1500);
});

document.getElementById('refresh-btn').addEventListener('click', loadBootstrap);
document.getElementById('theme-toggle-btn').addEventListener('click', () => {
  const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  localStorage.setItem(LS_THEME, next);
  applySavedTheme();
});
document.getElementById('settings-btn').addEventListener('click', () => document.getElementById('settings-modal').classList.remove('hidden'));
document.getElementById('close-settings-btn').addEventListener('click', () => document.getElementById('settings-modal').classList.add('hidden'));

document.querySelectorAll('.swatch').forEach(s => {
  s.addEventListener('click', () => { localStorage.setItem(LS_ACCENT, s.dataset.color); applySavedTheme(); });
});
document.getElementById('custom-color-picker').addEventListener('input', e => {
  localStorage.setItem(LS_ACCENT, e.target.value); applySavedTheme();
});
document.getElementById('logout-btn').addEventListener('click', () => {
  localStorage.removeItem(LS_TOKEN);
  document.getElementById('settings-modal').classList.add('hidden');
  showGate();
});

applySavedTheme();
if (localStorage.getItem(LS_TOKEN)) { showApp(); loadBootstrap(); } else { showGate(); }