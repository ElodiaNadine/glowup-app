const API_URL = 'https://script.google.com/macros/s/AKfycby7MSIZOGl3XPGaviPIrM4fPw-TP3_i2v73dtb0xXz5O-LK1uPxnBOCaS51Y2-GqDQJ/exec';
const LS_TOKEN = 'glowup_token';
const LS_DEVICE_ID = 'glowup_device_id';
const LS_BOOTSTRAP = 'glowup_bootstrap_cache';
const LS_THEME = 'glowup_theme';
const LS_ACCENT = 'glowup_accent';

let selectedProfile = 'El';
let selectedMood = '';
let habits = { steps: false, workout: false, diet: false, water: false };
let pendingMeal = null;
let activeTab = 'home';
let currentFeedPage = 0;
let feedHasMore = false;
let feedBusy = false;
let feedRequestId = 0;
let selectedCollection = '';
let selectedTag = '';
let currentTags = [];
let inspoPage = 0;
let inspoHasMore = false;
let inspoBusy = false;
let inspoRequestId = 0;
let deepTalkCountdownTimer = null;
let deepTalkRequestId = 0;
let photoViewerRequestId = 0;
let activePhotoCommentTarget = null;
let checkinHistoryPage = 0;
let checkinHistoryLoaded = false;
let checkinHistoryLoading = false;
const mediaCache = new Map();
const mediaRequests = new Map();
const deferredMediaLoads = new WeakMap();
const queuedMediaLoads = new Map();
let mediaFlushTimer = null;
const mediaObserver = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
  entries.forEach(entry => {
    if (!entry.target.isConnected) {
      mediaObserver.unobserve(entry.target);
      deferredMediaLoads.delete(entry.target);
      return;
    }
    if (!entry.isIntersecting) return;
    mediaObserver.unobserve(entry.target);
    const load = deferredMediaLoads.get(entry.target);
    deferredMediaLoads.delete(entry.target);
    if (load) load();
  });
}, { rootMargin: '480px 0px' }) : null;

function getDeviceId() {
  let id = localStorage.getItem(LS_DEVICE_ID);
  if (!id) {
    id = crypto.randomUUID ? crypto.randomUUID() : `dev-${Math.random().toString(36).slice(2)}-${Date.now()}`;
    localStorage.setItem(LS_DEVICE_ID, id);
  }
  return id;
}

function shanghaiDateString(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date);
  const value = {};
  parts.forEach(part => { value[part.type] = part.value; });
  return `${value.year}-${value.month}-${value.day}`;
}

function applySavedTheme() {
  const theme = localStorage.getItem(LS_THEME) || 'light';
  document.documentElement.setAttribute('data-theme', theme);
  const themeButton = document.getElementById('theme-toggle-btn');
  themeButton.textContent = theme === 'dark' ? '☀️ Switch to strawberry paper' : '🌙 Switch to cocoa journal';
  const accent = localStorage.getItem(LS_ACCENT);
  if (accent) {
    document.documentElement.style.setProperty('--accent', accent);
    document.getElementById('custom-color-picker').value = accent;
  }
}

async function apiGet(action, extraParams = {}) {
  if (API_URL === 'PASTE_YOUR_WEB_APP_URL_HERE') throw new Error('Set API_URL in app.js to your deployed Apps Script Web App URL.');
  const params = new URLSearchParams({ action, token: localStorage.getItem(LS_TOKEN) || '', ...extraParams });
  const response = await fetch(`${API_URL}?${params.toString()}`);
  if (!response.ok) throw new Error(`API request failed (${response.status}).`);
  const result = await response.json();
  if (!result.ok) throw new Error(result.message || result.error || 'API request failed.');
  return result.data;
}

async function apiPost(payload) {
  if (API_URL === 'PASTE_YOUR_WEB_APP_URL_HERE') throw new Error('Set API_URL in app.js to your deployed Apps Script Web App URL.');
  const response = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ ...payload, token: localStorage.getItem(LS_TOKEN) || '' })
  });
  if (!response.ok) throw new Error(`API request failed (${response.status}).`);
  const result = await response.json();
  if (!result.ok) {
    const error = new Error(result.message || result.error || 'API request failed.');
    error.code = result.error;
    throw error;
  }
  return result.data;
}

function showGate() {
  document.getElementById('gate-screen').classList.remove('hidden');
  document.getElementById('app-shell').classList.add('hidden');
}

function showApp() {
  document.getElementById('gate-screen').classList.add('hidden');
  document.getElementById('app-shell').classList.remove('hidden');
}

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function compressImage(file, maxWidth, quality) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error('The selected file is not a readable image.'));
      image.onload = () => {
        const scale = Math.min(1, maxWidth / image.width);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext('2d');
        if (!context) return reject(new Error('Image compression is not available in this browser.'));
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        resolve({ dataUrl, base64: dataUrl.split(',')[1] });
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function compressVariants(file) {
  const [full, thumb] = await Promise.all([compressImage(file, 1080, 0.8), compressImage(file, 220, 0.6)]);
  return { full, thumb };
}

function updateFileName(inputId, labelId) {
  const input = document.getElementById(inputId);
  const label = document.getElementById(labelId);
  const file = input.files[0];
  label.textContent = file ? file.name : 'No photo chosen';
  label.title = file ? file.name : '';
  label.classList.toggle('has-file', !!file);
}

function launchConfetti() {
  ['🍓', '✨', '💖', '🌸'].forEach((emoji, index) => {
    for (let count = 0; count < 4; count += 1) {
      const piece = document.createElement('span');
      piece.className = 'confetti-piece';
      piece.textContent = emoji;
      piece.style.left = `${Math.random() * 95}vw`;
      piece.style.animationDelay = `${Math.random() * 0.3}s`;
      document.body.appendChild(piece);
      window.setTimeout(() => piece.remove(), 1800);
    }
  });
}

function createLoadingIndicator(message, compact) {
  const wrapper = document.createElement('div');
  wrapper.className = `loading-indicator${compact ? ' compact' : ''}`;
  wrapper.setAttribute('role', 'status');
  const spinner = document.createElement('span');
  spinner.className = 'loading-spinner';
  spinner.setAttribute('aria-hidden', 'true');
  const label = document.createElement('span');
  label.textContent = message;
  wrapper.append(spinner, label);
  return wrapper;
}

function showLoading(target, message, compact) {
  target.replaceChildren(createLoadingIndicator(message, compact));
}

function setButtonBusy(button, busy) {
  button.disabled = busy;
  button.classList.toggle('is-loading', busy);
}

function prepareMediaRequests(fileIds) {
  const ids = Array.from(new Set(fileIds.filter(Boolean)));
  const pending = ids.filter(id => !mediaCache.has(id) && !mediaRequests.has(id));
  if (!pending.length) return;
  const batchRequest = apiGet('getMediaBatch', { fileIds: pending.join(',') });
  pending.forEach(fileId => {
    const request = batchRequest.then(result => {
      const item = result.items.find(entry => entry.fileId === fileId);
      if (!item || !item.dataUrl) throw new Error(item?.error || 'MEDIA_NOT_FOUND');
      mediaCache.set(fileId, item.dataUrl);
      return item.dataUrl;
    });
    mediaRequests.set(fileId, request);
    request.then(
      () => { if (mediaRequests.get(fileId) === request) mediaRequests.delete(fileId); },
      () => { if (mediaRequests.get(fileId) === request) mediaRequests.delete(fileId); }
    );
  });
}

function fetchMediaData(fileId) {
  if (mediaCache.has(fileId)) return Promise.resolve(mediaCache.get(fileId));
  prepareMediaRequests([fileId]);
  return mediaRequests.get(fileId);
}

function queueMediaLoad(target, fileId, alt, className, viewerTarget) {
  queuedMediaLoads.set(target, { fileId, alt, className, viewerTarget });
  if (mediaFlushTimer !== null) return;
  mediaFlushTimer = window.setTimeout(flushMediaLoads, 0);
}

async function flushMediaLoads() {
  mediaFlushTimer = null;
  const entries = Array.from(queuedMediaLoads.entries()).filter(([target]) => target.isConnected);
  queuedMediaLoads.clear();
  if (!entries.length) return;
  prepareMediaRequests(entries.map(([, item]) => item.fileId));
  await Promise.all(entries.map(async ([target, item]) => {
    try {
      const dataUrl = await fetchMediaData(item.fileId);
      if (!target.isConnected) return;
      const viewerOptions = item.viewerTarget ? { ...item.viewerTarget, previewId: item.fileId } : null;
      target.replaceChildren(createImageElement(dataUrl, item.alt, item.className, viewerOptions));
      target.classList.remove('is-loading');
    } catch (error) {
      if (!target.isConnected) return;
      target.classList.remove('is-loading');
      target.textContent = 'Photo unavailable';
      target.setAttribute('aria-label', `Photo unavailable: ${error.message}`);
    }
  }));
}

async function loadMediaInto(frame, fileId, alt, viewerTarget) {
  if (!fileId) {
    frame.textContent = 'A little yum?';
    return;
  }
  showLoading(frame, 'Fetching photo…', true);
  frame.classList.add('is-loading');
  try {
    const dataUrl = await fetchMediaData(fileId);
    const viewerOptions = viewerTarget ? { ...viewerTarget, previewId: fileId } : null;
    const image = createImageElement(dataUrl, alt, '', viewerOptions);
    frame.replaceChildren(image);
  } catch (error) {
    frame.textContent = error.message === 'UNAUTHORIZED' ? 'Unlock to view' : 'Photo unavailable';
  } finally {
    frame.classList.remove('is-loading');
  }
}

function loadMediaWhenVisible(target, fileId, alt, className, viewerTarget) {
  const load = () => queueMediaLoad(target, fileId, alt, className, viewerTarget);
  target.classList.add('is-loading');
  showLoading(target, 'Photo ready when you are…', true);
  if (!mediaObserver) {
    load();
    return;
  }
  deferredMediaLoads.set(target, load);
  mediaObserver.observe(target);
}

async function loadBootstrap() {
  const cached = localStorage.getItem(LS_BOOTSTRAP);
  if (cached) {
    try {
      const saved = migrateCachedProfiles(JSON.parse(cached));
      localStorage.setItem(LS_BOOTSTRAP, JSON.stringify(saved));
      renderHome(saved);
    } catch (error) { console.warn('Ignoring invalid saved scrapbook cache.', error); }
  }
  if (!cached) showLoading(document.getElementById('checkin-status'), 'Gathering your scrapbook…', true);
  try {
    const data = await apiGet('getBootstrap');
    localStorage.setItem(LS_BOOTSTRAP, JSON.stringify(data));
    renderHome(data);
  } catch (error) {
    if (error.code === 'UNAUTHORIZED' || error.message === 'UNAUTHORIZED') {
      localStorage.removeItem(LS_TOKEN);
      showGate();
      return;
    }
    if (!cached) document.getElementById('checkin-status').textContent = `Couldn't refresh: ${error.message}`;
    console.error('Could not refresh the scrapbook.', error);
  }
}

function migrateCachedProfiles(data) {
  const rename = profile => profile === 'Me' ? 'El' : profile === 'BF' ? 'JT' : profile;
  data.me = rename(data.me);
  (data.checkins || []).forEach(entry => { entry.author = rename(entry.author); });
  return data;
}

function cacheSavedCheckin(checkin) {
  const cached = localStorage.getItem(LS_BOOTSTRAP);
  if (!cached) return;
  let data;
  try {
    data = migrateCachedProfiles(JSON.parse(cached));
  } catch (error) {
    console.warn('Could not update the saved check-in cache.', error);
    return;
  }
  if (!Array.isArray(data.checkins)) data.checkins = [];
  const index = data.checkins.findIndex(entry => entry.localDate === checkin.localDate && entry.author === checkin.author);
  if (index < 0) data.checkins.push(checkin);
  else data.checkins[index] = checkin;
  localStorage.setItem(LS_BOOTSTRAP, JSON.stringify(data));
  renderHome(data);
}

function renderHome(data) {
  const today = data.today || shanghaiDateString();
  document.getElementById('hero-day').innerHTML = `Day ${Number(data.pocDay) || 1} of our <em>glow-up</em>`;
  document.getElementById('checkin-date-label').textContent = today;
  document.getElementById('poc-start-input').value = data.pocStartDate || today;
  const checkins = data.checkins || [];
  let peopleCheckedIn = 0;
  ['El', 'JT'].forEach(profile => {
    const entry = checkins.find(item => item.localDate === today && item.author === profile);
    const mood = document.getElementById(`status-mood-${profile}`);
    const status = document.getElementById(`status-text-${profile}`);
    if (!entry) {
      mood.textContent = '🤍';
      status.textContent = 'Not logged yet';
      loadMediaInto(document.getElementById(`polaroid-${profile}`), '', `${profile} meal`);
      return;
    }
    peopleCheckedIn += 1;
    mood.textContent = entry.moodEmoji || '🍓';
    const done = [entry.stepsDone, entry.workoutDone, entry.dietDone, entry.waterDone].filter(Boolean).length;
    status.textContent = entry.highlightNote ? `“${entry.highlightNote}”` : `${done}/4 little steps`;
    loadMediaInto(document.getElementById(`polaroid-${profile}`), entry.mealPhotoId, `${profile}'s meal`, {
      fullImageId: entry.mealPhotoId, targetType: 'checkin', targetId: entry.id
    });
  });
  document.getElementById('streak-badge').classList.toggle('hidden', peopleCheckedIn < 2);
  const me = checkins.find(item => item.localDate === today && item.author === data.me);
  habits = {
    steps: !!(me && me.stepsDone), workout: !!(me && me.workoutDone),
    diet: !!(me && me.dietDone), water: !!(me && me.waterDone)
  };
  document.querySelectorAll('.sticker-tile').forEach(button => button.classList.toggle('active', !!habits[button.dataset.habit]));
  selectedMood = me && me.moodEmoji || '';
  document.querySelectorAll('.mood-btn').forEach(button => button.classList.toggle('active', button.dataset.mood === selectedMood));
  document.getElementById('chk-highlight').value = me && me.highlightNote || '';
  document.getElementById('chk-weight').value = me && me.weight || '';
  renderHeatmap(checkins);
}

function renderHeatmap(checkins) {
  const byDate = new Map();
  checkins.forEach(entry => {
    if (!byDate.has(entry.localDate)) byDate.set(entry.localDate, new Set());
    byDate.get(entry.localDate).add(entry.author);
  });
  const today = shanghaiDateString();
  const [year, month, day] = today.split('-').map(Number);
  const base = new Date(Date.UTC(year, month - 1, day));
  const grid = document.getElementById('heatmap-grid');
  grid.replaceChildren();
  for (let offset = 27; offset >= 0; offset -= 1) {
    const date = new Date(base);
    date.setUTCDate(date.getUTCDate() - offset);
    const key = date.toISOString().slice(0, 10);
    const count = byDate.get(key)?.size || 0;
    const cell = document.createElement('div');
    cell.className = `heat-cell level-${Math.min(count, 2)}`;
    cell.textContent = String(date.getUTCDate());
    cell.title = `${key}: ${count === 2 ? 'both checked in' : count === 1 ? 'one check-in' : 'no check-ins'}`;
    grid.appendChild(cell);
  }
}

function renderCheckinHistoryDay(day) {
  const article = document.createElement('article');
  article.className = 'history-day';
  const heading = document.createElement('h3');
  heading.textContent = day.date;
  article.append(heading);

  day.entries.forEach(entry => {
    const record = document.createElement('div');
    record.className = 'history-entry';
    const title = document.createElement('strong');
    title.textContent = `${entry.author} ${entry.moodEmoji || '✿'}`;
    record.append(title);
    const completed = [
      entry.stepsDone && '👟 Steps',
      entry.workoutDone && '💪 Workout',
      entry.dietDone && '🥗 Ate well',
      entry.waterDone && '💧 Water'
    ].filter(Boolean);
    const summary = document.createElement('p');
    summary.textContent = completed.length ? completed.join(' · ') : 'Check-in saved';
    record.append(summary);
    if (entry.highlightNote) {
      const note = document.createElement('p');
      note.className = 'handwritten';
      note.textContent = entry.highlightNote;
      record.append(note);
    }
    if (entry.weight !== '' && entry.weight != null) {
      const weight = document.createElement('small');
      weight.textContent = `Weight: ${entry.weight} kg`;
      record.append(weight);
    }
    if (entry.mealPhotoId) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn-secondary history-photo-button';
      button.textContent = 'Show meal photo';
      const photo = document.createElement('div');
      photo.className = 'history-photo hidden';
      let loaded = false;
      button.addEventListener('click', async () => {
        if (loaded) {
          photo.classList.toggle('hidden');
          return;
        }
        setButtonBusy(button, true);
        button.textContent = 'Opening photo…';
        showLoading(photo, 'Opening this memory…', true);
        photo.classList.remove('hidden');
        try {
          const dataUrl = await fetchMediaData(entry.mealPhotoId);
          photo.replaceChildren(createImageElement(dataUrl, `${entry.author}'s meal on ${day.date}`, 'history-image', {
            fullImageId: entry.mealPhotoId, targetType: 'checkin', targetId: entry.id, previewId: entry.mealPhotoId
          }));
          loaded = true;
          button.textContent = 'Hide meal photo';
        } catch (error) {
          button.textContent = `Photo unavailable: ${error.message}`;
        } finally {
          setButtonBusy(button, false);
        }
      });
      record.append(button, photo);
    }
    article.append(record);
  });
  return article;
}

async function loadCheckinHistory(reset) {
  if (checkinHistoryLoading) return;
  const list = document.getElementById('checkin-history-list');
  const status = document.getElementById('checkin-history-status');
  const more = document.getElementById('checkin-history-more');
  if (reset) {
    checkinHistoryPage = 0;
    checkinHistoryLoaded = false;
    list.replaceChildren();
  }
  checkinHistoryLoading = true;
  setButtonBusy(more, true);
  showLoading(status, 'Turning back the pages…', true);
  try {
    const data = await apiGet('getCheckinHistory', { page: checkinHistoryPage });
    data.days.forEach(day => list.append(renderCheckinHistoryDay(day)));
    checkinHistoryPage += 1;
    checkinHistoryLoaded = true;
    status.textContent = data.days.length ? '' : 'No check-ins saved yet.';
    more.classList.toggle('hidden', !data.hasMore);
  } catch (error) {
    status.textContent = `Couldn't open the logbook: ${error.message}`;
    checkinHistoryLoaded = false;
  } finally {
    checkinHistoryLoading = false;
    setButtonBusy(more, false);
  }
}

function stopDeepTalkCountdown() {
  if (deepTalkCountdownTimer !== null) {
    window.clearInterval(deepTalkCountdownTimer);
    deepTalkCountdownTimer = null;
  }
}

function millisecondsUntilShanghaiMidnight(now) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).formatToParts(now);
  const time = {};
  parts.forEach(part => { time[part.type] = Number(part.value); });
  return ((24 - time.hour) * 3600 - time.minute * 60 - time.second) * 1000 - now.getMilliseconds();
}

function startDeepTalkCountdown(coupleDate) {
  stopDeepTalkCountdown();
  const label = document.getElementById('deep-talk-countdown');
  const update = () => {
    if (shanghaiDateString() !== coupleDate) {
      stopDeepTalkCountdown();
      label.textContent = 'A new daily question is ready…';
      loadDeepTalk();
      return;
    }
    const remaining = Math.max(0, Math.ceil(millisecondsUntilShanghaiMidnight(new Date()) / 1000));
    const hours = String(Math.floor(remaining / 3600)).padStart(2, '0');
    const minutes = String(Math.floor((remaining % 3600) / 60)).padStart(2, '0');
    const seconds = String(remaining % 60).padStart(2, '0');
    label.textContent = `New question in ${hours}:${minutes}:${seconds} · China time`;
  };
  update();
  deepTalkCountdownTimer = window.setInterval(update, 1000);
}

function setTab(tab) {
  if (tab !== 'talk') stopDeepTalkCountdown();
  activeTab = tab;
  document.querySelectorAll('.tab-panel').forEach(panel => {
    const selected = panel.id === `tab-${tab}`;
    panel.classList.toggle('hidden', !selected);
    panel.classList.toggle('active', selected);
  });
  document.querySelectorAll('.nav-item').forEach(button => button.classList.toggle('active', button.dataset.tab === tab));
  if (tab === 'talk') loadDeepTalk();
  if (tab === 'feed' && currentFeedPage === 0) loadFeed(true);
  if (tab === 'inspo') loadInspo();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function createImageElement(dataUrl, alt, className, viewerOptions) {
  const image = document.createElement('img');
  image.src = dataUrl;
  image.alt = alt;
  image.className = className || '';
  image.loading = 'lazy';
  image.decoding = 'async';
  image.fetchPriority = 'low';
  if (viewerOptions) {
    image.classList.add('zoomable-photo');
    image.tabIndex = 0;
    image.setAttribute('role', 'button');
    image.setAttribute('aria-label', `Open ${alt} in photo viewer`);
    const open = () => openPhotoViewer({ ...viewerOptions, alt });
    image.addEventListener('click', open);
    image.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        open();
      }
    });
  }
  return image;
}

async function openPhotoViewer(options) {
  const requestId = ++photoViewerRequestId;
  const viewer = document.getElementById('photo-viewer');
  const imageWrap = document.getElementById('photo-viewer-image-wrap');
  const target = options.targetType && options.targetId
    ? { targetType: options.targetType, targetId: options.targetId }
    : null;
  activePhotoCommentTarget = target;
  document.getElementById('photo-viewer-caption').textContent = options.alt || '';
  document.getElementById('photo-viewer-title').textContent = 'A closer look';
  const zoomButton = document.getElementById('photo-zoom-btn');
  zoomButton.disabled = true;
  zoomButton.textContent = '⌕';
  zoomButton.setAttribute('aria-label', 'Zoom photo');
  setButtonBusy(document.getElementById('photo-comment-submit'), false);
  document.getElementById('photo-comment-form').classList.toggle('hidden', !target);
  document.getElementById('photo-comment-status').textContent = '';
  showLoading(imageWrap, 'Opening the full-size photo…', false);
  showLoading(document.getElementById('photo-comment-list'), 'Finding your little notes…', true);
  viewer.classList.remove('hidden');
  document.body.classList.add('photo-view-open');
  document.getElementById('close-photo-viewer').focus();

  if (target) loadViewerComments(requestId, target);
  else document.getElementById('photo-comment-list').textContent = 'Comments are not available for this photo.';
  try {
    const fileId = options.fullImageId || options.previewId;
    if (!fileId) throw new Error('PHOTO_NOT_FOUND');
    const dataUrl = await fetchMediaData(fileId);
    if (requestId !== photoViewerRequestId) return;
    const fullImage = document.createElement('img');
    fullImage.id = 'photo-viewer-image';
    fullImage.className = 'photo-viewer-image';
    fullImage.src = dataUrl;
    fullImage.alt = options.alt || 'Scrapbook photo';
    fullImage.decoding = 'async';
    fullImage.addEventListener('click', togglePhotoZoom);
    imageWrap.replaceChildren(fullImage);
    zoomButton.disabled = false;
  } catch (error) {
    if (requestId !== photoViewerRequestId) return;
    const failure = document.createElement('p');
    failure.className = 'muted photo-viewer-error';
    failure.textContent = `Couldn't open photo: ${error.message}`;
    imageWrap.replaceChildren(failure);
  }
}

async function loadViewerComments(requestId, target) {
  const list = document.getElementById('photo-comment-list');
  try {
    const comments = await apiGet('getComments', target);
    if (requestId !== photoViewerRequestId || activePhotoCommentTarget !== target) return;
    list.replaceChildren();
    if (!comments.length) {
      const empty = document.createElement('p');
      empty.className = 'muted photo-comments-empty';
      empty.textContent = 'No notes yet. Leave the first little message.';
      list.append(empty);
      return;
    }
    comments.forEach(comment => {
      const note = document.createElement('article');
      note.className = 'photo-comment';
      const author = document.createElement('strong');
      author.textContent = comment.author;
      const text = document.createElement('p');
      text.textContent = comment.text;
      note.append(author, text);
      list.append(note);
    });
  } catch (error) {
    if (requestId !== photoViewerRequestId || activePhotoCommentTarget !== target) return;
    const failure = document.createElement('p');
    failure.className = 'muted';
    failure.textContent = `Couldn't load comments: ${error.message}`;
    list.replaceChildren(failure);
  }
}

function togglePhotoZoom() {
  const image = document.getElementById('photo-viewer-image');
  if (!image) return;
  const zoomed = image.classList.toggle('zoomed');
  const button = document.getElementById('photo-zoom-btn');
  button.textContent = zoomed ? '↙' : '⌕';
  button.setAttribute('aria-label', zoomed ? 'Zoom out' : 'Zoom photo');
}

function closePhotoViewer() {
  photoViewerRequestId += 1;
  activePhotoCommentTarget = null;
  document.getElementById('photo-viewer').classList.add('hidden');
  document.getElementById('photo-viewer-image-wrap').replaceChildren();
  document.getElementById('photo-comment-list').replaceChildren();
  document.getElementById('photo-comment-form').reset();
  document.body.classList.remove('photo-view-open');
}

async function loadFeed(reset) {
  if (!reset && feedBusy) return;
  const requestId = reset ? ++feedRequestId : feedRequestId;
  const target = document.getElementById(reset ? 'feed-list' : 'feed-archive-list');
  const status = document.getElementById(reset ? 'feed-status' : 'feed-archive-status');
  const more = document.getElementById('feed-more-btn');
  if (reset) {
    currentFeedPage = 0;
    feedHasMore = false;
    document.getElementById('feed-list').replaceChildren();
    document.getElementById('feed-archive-list').replaceChildren();
    document.getElementById('feed-status').textContent = '';
    document.getElementById('feed-archive-status').textContent = '';
    more.classList.add('hidden');
    showLoading(target, 'Gathering your recent moments…', true);
  } else if (!currentFeedPage) {
    status.textContent = 'Your recent moments are still opening…';
    return;
  } else if (!target.childElementCount) {
    showLoading(target, 'Turning back the pages…', true);
  }
  feedBusy = true;
  setButtonBusy(more, true);
  try {
    const data = await apiGet('getFeed', { page: currentFeedPage });
    if (requestId !== feedRequestId) return;
    if (reset) target.replaceChildren();
    feedHasMore = data.hasMore;
    data.posts.forEach(post => renderPost(post, target));
    currentFeedPage += 1;
    if (!data.posts.length && reset) status.textContent = 'No moments pinned yet. Add the first one above.';
    else status.textContent = '';
    more.classList.toggle('hidden', !feedHasMore);
  } catch (error) {
    if (requestId !== feedRequestId) return;
    target.replaceChildren();
    status.textContent = `Couldn't load moments: ${error.message}`;
  } finally {
    if (requestId === feedRequestId) {
      feedBusy = false;
      setButtonBusy(more, false);
    }
  }
  if (reset && requestId === feedRequestId && feedHasMore &&
      document.getElementById('feed-archive-details').open) {
    await loadFeed(false);
  }
}

function renderPost(post, destination) {
  const card = document.createElement('article');
  card.className = 'feed-card paper-card';
  card.dataset.postId = post.id;
  card.postData = post;
  const header = document.createElement('div');
  header.className = 'feed-card-head';
  const author = document.createElement('strong');
  author.textContent = `${post.author} ✿${post.fitCheck ? ` · Fit check ${post.rating}/10` : ''}`;
  const date = document.createElement('small');
  date.textContent = new Date(post.timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  header.append(author, date);
  card.append(header);
  const media = document.createElement('div');
  media.className = 'feed-media';
  media.textContent = '';
  card.append(media);
  loadMediaWhenVisible(media, post.imageId, `${post.author}'s scrapbook photo`, 'feed-image', {
    fullImageId: post.fullImageId, targetType: 'post', targetId: post.id
  });
  if (post.caption) {
    const caption = document.createElement('p');
    caption.className = 'feed-caption';
    caption.textContent = post.caption;
    card.append(caption);
  }
  const actions = document.createElement('div');
  actions.className = 'feed-actions';
  ['❤️', '✨', '😍', '👏'].forEach(emoji => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.reactionEmoji = emoji;
    button.className = `reaction-btn${post.reactions.some(reaction => reaction.emoji === emoji && reaction.author === currentProfile()) ? ' active' : ''}`;
    button.textContent = `${emoji} ${post.reactions.filter(reaction => reaction.emoji === emoji).length || ''}`;
    button.addEventListener('click', () => savePostReaction(post.id, emoji, button));
    actions.append(button);
  });
  const customReaction = document.createElement('button');
  customReaction.type = 'button';
  customReaction.className = 'reaction-btn';
  customReaction.textContent = '＋ Emoji';
  customReaction.addEventListener('click', () => openEmojiReaction(post.id));
  actions.append(customReaction);
  const commentButton = document.createElement('button');
  commentButton.type = 'button';
  commentButton.className = 'reaction-btn';
  commentButton.textContent = '💬 Add a note';
  commentButton.addEventListener('click', () => openCommentForm(post.id));
  actions.append(commentButton);
  if (post.author === currentProfile()) {
    const deleteButton = document.createElement('button');
    deleteButton.type = 'button';
    deleteButton.className = 'reaction-btn';
    deleteButton.textContent = '🗑 Delete my post';
    deleteButton.addEventListener('click', async () => {
      if (!window.confirm('Delete this post from your feed?')) return;
      setButtonBusy(deleteButton, true);
      try {
        await apiPost({ action: 'deletePost', postId: post.id });
        document.querySelectorAll('.feed-card').forEach(item => {
          if (item.dataset.postId === post.id) item.remove();
        });
      }
      catch (error) { showActionMessage(error.message); }
      finally { setButtonBusy(deleteButton, false); }
    });
    actions.append(deleteButton);
  }
  card.append(actions);
  if (post.comments.length) {
    const comments = document.createElement('div');
    comments.className = 'comment-list';
    post.comments.forEach(comment => {
      const line = document.createElement('p');
      const strong = document.createElement('strong');
      strong.textContent = `${comment.author}: `;
      line.append(strong, document.createTextNode(comment.text));
      comments.append(line);
    });
    card.append(comments);
  }
  destination.append(card);
  return card;
}

async function savePostReaction(postId, emoji, button) {
  setButtonBusy(button, true);
  try {
    await apiPost({ action: 'addReaction', postId, emoji });
    updatePostReaction(postId, emoji);
  } catch (error) {
    showActionMessage(error.message);
  } finally {
    setButtonBusy(button, false);
  }
}

function updatePostReaction(postId, emoji) {
  document.querySelectorAll('.feed-card').forEach(card => {
    if (card.dataset.postId !== postId || !card.postData) return;
    const reactions = card.postData.reactions;
    const existing = reactions.find(reaction => reaction.author === currentProfile());
    if (existing) existing.emoji = emoji;
    else reactions.push({ author: currentProfile(), emoji });
    card.querySelectorAll('[data-reaction-emoji]').forEach(button => {
      const value = button.dataset.reactionEmoji;
      const count = reactions.filter(reaction => reaction.emoji === value).length;
      button.textContent = `${value} ${count || ''}`;
      button.classList.toggle('active', reactions.some(reaction => reaction.emoji === value && reaction.author === currentProfile()));
    });
  });
}

function prependNewPost(post) {
  const recent = document.getElementById('feed-list');
  if (currentFeedPage === 0) {
    loadFeed(true);
    return;
  }
  feedRequestId += 1;
  feedBusy = false;
  setButtonBusy(document.getElementById('feed-more-btn'), false);
  document.getElementById('feed-status').textContent = '';
  renderPost(post, recent);
  const cards = recent.querySelectorAll('.feed-card');
  recent.prepend(cards[cards.length - 1]);
  if (cards.length > 10) {
    recent.querySelector('.feed-card:last-of-type')?.remove();
    currentFeedPage = 1;
    feedHasMore = true;
    document.getElementById('feed-more-btn').classList.remove('hidden');
    document.getElementById('feed-archive-list').replaceChildren();
    document.getElementById('feed-archive-status').textContent = '';
    if (document.getElementById('feed-archive-details').open) loadFeed(false);
  }
}

function appendPostComment(postId, comment) {
  document.querySelectorAll('.feed-card').forEach(card => {
    if (card.dataset.postId !== postId) return;
    if (card.postData) card.postData.comments.push(comment);
    let list = card.querySelector('.comment-list');
    if (!list) {
      list = document.createElement('div');
      list.className = 'comment-list';
      card.append(list);
    }
    const line = document.createElement('p');
    const author = document.createElement('strong');
    author.textContent = `${comment.author}: `;
    line.append(author, document.createTextNode(comment.text));
    list.append(line);
  });
}

function currentProfile() {
  try { return JSON.parse(localStorage.getItem(LS_BOOTSTRAP) || '{}').me || selectedProfile; }
  catch (error) { return selectedProfile; }
}

function openModal(title, content) {
  document.getElementById('action-title').textContent = title;
  document.getElementById('action-content').replaceChildren(content);
  document.getElementById('action-modal').classList.remove('hidden');
}

function showActionMessage(message) {
  const content = document.createElement('p');
  content.className = 'muted';
  content.textContent = message;
  openModal('A little note', content);
}

function openCommentForm(postId) {
  const form = document.createElement('form');
  form.className = 'comment-form';
  const input = document.createElement('input');
  input.maxLength = 500;
  input.placeholder = 'Write a little note…';
  input.required = true;
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.textContent = 'Send';
  form.append(input, submit);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    setButtonBusy(submit, true);
    const text = input.value.trim();
    try {
      await apiPost({ action: 'addComment', targetType: 'post', targetId: postId, text });
      appendPostComment(postId, { author: currentProfile(), text });
      document.getElementById('action-modal').classList.add('hidden');
    } catch (error) {
      setButtonBusy(submit, false);
      showActionMessage(error.message);
    }
  });
  openModal('Leave a little note', form);
  input.focus();
}

function openEmojiReaction(postId) {
  const form = document.createElement('form');
  const input = document.createElement('input');
  input.maxLength = 12;
  input.required = true;
  input.placeholder = 'Add an emoji 💖';
  const button = document.createElement('button');
  button.type = 'submit';
  button.className = 'btn-primary';
  button.textContent = 'React →';
  form.append(input, button);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    setButtonBusy(button, true);
    const emoji = input.value.trim();
    try {
      await apiPost({ action: 'addReaction', postId, emoji });
      updatePostReaction(postId, emoji);
      document.getElementById('action-modal').classList.add('hidden');
    } catch (error) {
      setButtonBusy(button, false);
      showActionMessage(error.message);
    }
  });
  openModal('Choose your reaction', form);
  input.focus();
}

async function loadDeepTalk() {
  const requestId = ++deepTalkRequestId;
  const container = document.getElementById('deep-talk-content');
  showLoading(container, "Opening today's page…", false);
  try {
    const data = await apiGet('getDeepTalk');
    if (requestId !== deepTalkRequestId) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data.coupleDate)) throw new Error('The daily question date is invalid. Refresh the Apps Script deployment.');
    startDeepTalkCountdown(data.coupleDate);
    const question = document.createElement('p');
    question.className = 'talk-question';
    question.textContent = data.question;
    container.replaceChildren(question);
    const status = document.createElement('div');
    status.className = 'talk-status-card';
    if (data.partnerAnswered && !data.ownAnswered) {
      status.classList.add('is-curious');
      status.textContent = data.partnerAnswer
        ? `${data.partnerName} left a little note for you. Curious? Read it below, then add yours 💌`
        : `${data.partnerName} has answered. Curious what they wrote? Add yours to open their note 💌`;
    } else if (data.ownAnswered && !data.partnerAnswered) {
      status.classList.add('is-waiting');
      status.textContent = `Your answer is saved. ${data.partnerName} hasn't answered yet—you can still edit yours below.`;
    } else if (data.ownAnswered && data.partnerAnswered) {
      status.classList.add('is-complete');
      status.textContent = 'You both shared a thought for today 💞';
    } else {
      status.classList.add('is-open');
      status.textContent = 'A little page for today, ready for your thoughts.';
    }
    container.append(status);

    if (data.partnerAnswer) {
      const partner = document.createElement('div');
      partner.className = 'answer-card partner-answer-card';
      const heading = document.createElement('strong');
      heading.textContent = `${data.partnerName}'s note`;
      const answerText = document.createElement('p');
      answerText.textContent = data.partnerAnswer;
      partner.append(heading, answerText);
      container.append(partner);
    }

    const form = document.createElement('form');
    form.className = 'deep-talk-form';
    const label = document.createElement('label');
    label.className = 'field-label';
    label.htmlFor = 'deep-talk-answer';
    label.textContent = data.ownAnswered ? 'Your saved answer · edit any time' : 'Your note for today';
    const answer = document.createElement('textarea');
    answer.id = 'deep-talk-answer';
    answer.maxLength = 4000;
    answer.required = true;
    answer.value = data.answer || '';
    answer.placeholder = 'Take your time. This is just for the two of you…';
    const helper = document.createElement('p');
    helper.className = 'answer-helper';
    helper.textContent = data.ownAnswered ? 'Only you can edit this note.' : 'A few honest words are more than enough.';
    const button = document.createElement('button');
    button.className = 'btn-primary';
    button.textContent = data.ownAnswered ? 'Save changes →' : 'Send my answer →';
    form.append(label, answer, helper, button);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      setButtonBusy(button, true);
      try {
        await apiPost({ action: 'saveDeepTalkAnswer', questionId: data.questionId, answer: answer.value });
        await loadDeepTalk();
      } catch (error) {
        setButtonBusy(button, false);
        status.textContent = `Couldn't save your answer: ${error.message}`;
      }
    });
    container.append(form);
  } catch (error) {
    if (requestId !== deepTalkRequestId) return;
    const message = document.createElement('p');
    message.className = 'muted';
    message.textContent = error.message;
    container.replaceChildren(message);
  }
}

async function loadInspo(reset = true) {
  if (!reset && inspoBusy) return;
  const requestId = reset ? ++inspoRequestId : inspoRequestId;
  const params = {};
  if (selectedCollection) params.collection = selectedCollection;
  if (selectedTag) params.tag = selectedTag;
  const grid = document.getElementById('inspo-grid');
  const status = document.getElementById('inspo-load-status');
  const more = document.getElementById('inspo-more-btn');
  if (reset) {
    inspoPage = 0;
    inspoHasMore = false;
    grid.replaceChildren();
    status.textContent = '';
    more.classList.add('hidden');
    showLoading(grid, 'Gathering your little treasures…', true);
  } else if (!inspoHasMore) {
    return;
  } else if (!grid.childElementCount) {
    showLoading(grid, 'Turning the next page…', true);
  }
  params.page = inspoPage;
  inspoBusy = true;
  setButtonBusy(more, true);
  try {
    const data = await apiGet('getInspo', params);
    if (requestId !== inspoRequestId) return;
    renderInspoControls(data);
    if (reset) grid.replaceChildren();
    data.pins.forEach(pin => {
      const figure = document.createElement('figure');
      figure.className = 'inspo-card';
      const image = document.createElement('div');
      image.className = 'inspo-media';
      loadMediaWhenVisible(image, pin.imageId, pin.note || `${pin.collection} inspiration`, 'inspo-image', {
        fullImageId: pin.fullImageId, targetType: 'pin', targetId: pin.id
      });
      const caption = document.createElement('figcaption');
      if (pin.note) {
        const note = document.createElement('p');
        note.textContent = pin.note;
        caption.append(note);
      }
      const metadata = document.createElement('small');
      metadata.textContent = `${pin.collection || 'Inspo'}${pin.tags.length ? ` · ${pin.tags.map(tag => `#${tag}`).join(' ')}` : ''}`;
      caption.append(metadata);
      const notes = document.createElement('button');
      notes.type = 'button';
      notes.className = 'reaction-btn inspo-note-button';
      notes.textContent = '💬 Open notes';
      notes.addEventListener('click', () => openPhotoViewer({
        previewId: pin.imageId, fullImageId: pin.fullImageId, alt: pin.note || `${pin.collection} inspiration`,
        targetType: 'pin', targetId: pin.id
      }));
      caption.append(document.createElement('br'), notes);
      if (pin.linkUrl) {
        const link = document.createElement('a');
        link.href = pin.linkUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'Open link →';
        caption.append(document.createElement('br'), link);
      }
      figure.append(image, caption);
      grid.append(figure);
    });
    inspoHasMore = data.hasMore;
    inspoPage += 1;
    status.textContent = '';
    if (!data.pins.length && reset) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'Nothing pinned here just yet.';
      grid.replaceChildren(empty);
    }
    more.classList.toggle('hidden', !inspoHasMore);
  } catch (error) {
    if (requestId !== inspoRequestId) return;
    if (reset) grid.replaceChildren();
    status.textContent = `Couldn't open the moodboard: ${error.message}`;
  } finally {
    if (requestId === inspoRequestId) {
      inspoBusy = false;
      setButtonBusy(more, false);
    }
  }
}

function renderInspoControls(data) {
  const select = document.getElementById('inspo-collection');
  const previous = select.value;
  select.replaceChildren(new Option('Choose a collection', ''));
  data.collections.forEach(item => select.add(new Option(`${item.emoji || '🍓'} ${item.name}`, item.name)));
  select.value = previous;
  const suggestions = document.getElementById('known-tags');
  suggestions.replaceChildren(...data.tags.map(tag => new Option(tag, tag)));
  const filters = document.getElementById('collection-filters');
  filters.replaceChildren();
  [['All', ''], ...data.collections.map(item => [item.name, item.name])].forEach(([label, value]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `filter-pill${selectedCollection === value ? ' active' : ''}`;
    button.textContent = value ? `${data.collections.find(item => item.name === value)?.emoji || '🍓'} ${label}` : label;
    button.addEventListener('click', () => { selectedCollection = value; loadInspo(); });
    filters.append(button);
  });
  const tagFilters = document.getElementById('tag-filters');
  tagFilters.replaceChildren();
  [['# All tags', ''], ...data.tags.map(tag => [`#${tag}`, tag])].forEach(([label, value]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `filter-pill${selectedTag === value ? ' active' : ''}`;
    button.textContent = label;
    button.addEventListener('click', () => { selectedTag = value; loadInspo(); });
    tagFilters.append(button);
  });
}

function addCurrentTag() {
  const input = document.getElementById('tag-input');
  const tag = input.value.trim().replace(/^#/, '').slice(0, 32);
  if (!tag || currentTags.some(item => item.toLowerCase() === tag.toLowerCase())) return;
  currentTags.push(tag);
  input.value = '';
  renderTagChips();
}

function renderTagChips() {
  const area = document.getElementById('tag-chips');
  area.replaceChildren();
  currentTags.forEach((tag, index) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'tag-chip';
    chip.textContent = `#${tag} ×`;
    chip.addEventListener('click', () => { currentTags.splice(index, 1); renderTagChips(); });
    area.append(chip);
  });
}

document.querySelectorAll('.profile-btn').forEach(button => {
  button.addEventListener('click', () => {
    selectedProfile = button.dataset.profile;
    document.querySelectorAll('.profile-btn').forEach(item => item.classList.toggle('active', item === button));
  });
});

async function unlock() {
  const button = document.getElementById('unlock-btn');
  const error = document.getElementById('gate-error');
  const passphrase = document.getElementById('passphrase-input').value;
  error.textContent = '';
  if (!passphrase) { error.textContent = 'Please enter your shared passphrase.'; return; }
  setButtonBusy(button, true);
  button.innerHTML = 'Opening our scrapbook…';
  try {
    const result = await apiPost({ action: 'unlock', passphrase, deviceId: getDeviceId(), profile: selectedProfile });
    localStorage.setItem(LS_TOKEN, result.token);
    document.getElementById('passphrase-input').value = '';
    showApp();
    await loadBootstrap();
  } catch (failure) {
    error.textContent = failure.message;
  } finally {
    setButtonBusy(button, false);
    button.innerHTML = 'Unlock <span>→</span>';
  }
}

document.getElementById('unlock-btn').addEventListener('click', unlock);
document.getElementById('passphrase-input').addEventListener('keydown', event => { if (event.key === 'Enter') unlock(); });
document.querySelectorAll('.sticker-tile').forEach(button => button.addEventListener('click', () => {
  const habit = button.dataset.habit;
  habits[habit] = !habits[habit];
  button.classList.toggle('active', habits[habit]);
}));
document.querySelectorAll('.mood-btn').forEach(button => button.addEventListener('click', () => {
  selectedMood = selectedMood === button.dataset.mood ? '' : button.dataset.mood;
  document.querySelectorAll('.mood-btn').forEach(item => item.classList.toggle('active', item.dataset.mood === selectedMood));
}));

[
  ['meal-photo-input', 'meal-photo-name'],
  ['feed-photo', 'feed-photo-name'],
  ['inspo-photo', 'inspo-photo-name']
].forEach(([inputId, labelId]) => {
  document.getElementById(inputId).addEventListener('change', () => updateFileName(inputId, labelId));
});

document.getElementById('meal-photo-input').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  const note = document.getElementById('photo-preview-note');
  note.textContent = 'Making a tiny, lovely photo…';
  try {
    pendingMeal = await compressImage(file, 1080, 0.8);
    note.textContent = 'Photo ready. Save your check-in to add it to the page.';
    const data = JSON.parse(localStorage.getItem(LS_BOOTSTRAP) || '{}');
    if (data.me) {
      const image = document.createElement('img');
      image.src = pendingMeal.dataUrl;
      image.alt = 'Meal photo preview';
      document.getElementById(`polaroid-${data.me}`).replaceChildren(image);
    }
  } catch (error) {
    note.textContent = error.message;
  }
});

document.getElementById('save-checkin-btn').addEventListener('click', async event => {
  const button = event.currentTarget;
  const status = document.getElementById('checkin-status');
  setButtonBusy(button, true);
  status.textContent = pendingMeal ? 'Saving your check-in and photo…' : 'Saving your check-in…';
  try {
    const result = await apiPost({
      action: 'saveCheckin', localDate: shanghaiDateString(), stepsDone: habits.steps,
      workoutDone: habits.workout, dietDone: habits.diet, waterDone: habits.water,
      moodEmoji: selectedMood, highlightNote: document.getElementById('chk-highlight').value.trim(),
      weight: document.getElementById('chk-weight').value, mealPhotoBase64: pendingMeal ? pendingMeal.base64 : ''
    });
    if (result.checkin) cacheSavedCheckin(result.checkin);
    pendingMeal = null;
    document.getElementById('meal-photo-input').value = '';
    updateFileName('meal-photo-input', 'meal-photo-name');
    document.getElementById('photo-preview-note').textContent = '';
    status.textContent = 'Saved in our scrapbook 🍓';
    launchConfetti();
    await loadBootstrap();
    if (document.getElementById('checkin-history-details').open) await loadCheckinHistory(true);
  } catch (error) {
    status.textContent = `Couldn't save: ${error.message}`;
  } finally {
    setButtonBusy(button, false);
  }
});

document.getElementById('save-poc-btn').addEventListener('click', async event => {
  const button = event.currentTarget;
  const status = document.getElementById('settings-status');
  setButtonBusy(button, true);
  try {
    await apiPost({ action: 'saveConfig', key: 'POC_Start_Date', value: document.getElementById('poc-start-input').value });
    status.textContent = 'Start date saved for both of you.';
    await loadBootstrap();
  } catch (error) {
    status.textContent = `Couldn't save: ${error.message}`;
  } finally {
    setButtonBusy(button, false);
  }
});

document.getElementById('publish-post-btn').addEventListener('click', async event => {
  const button = event.currentTarget;
  const status = document.getElementById('feed-compose-status');
  const file = document.getElementById('feed-photo').files[0];
  if (!file) { status.textContent = 'Choose a photo first.'; return; }
  setButtonBusy(button, true);
  status.textContent = 'Compressing and saving your photo…';
  try {
    const images = await compressVariants(file);
    const result = await apiPost({
      action: 'savePost', imageBase64: images.full.base64, thumbBase64: images.thumb.base64,
      caption: document.getElementById('feed-caption').value.trim(),
      isFitCheck: document.getElementById('fit-check-toggle').checked,
      rating: document.getElementById('fit-rating').value
    });
    document.getElementById('feed-photo').value = '';
    updateFileName('feed-photo', 'feed-photo-name');
    document.getElementById('feed-caption').value = '';
    status.textContent = 'Moment added to your feed 🍓';
    document.getElementById('feed-compose-modal').classList.add('hidden');
    if (result.post) prependNewPost(result.post);
    else await loadFeed(true);
  } catch (error) {
    status.textContent = `Couldn't post: ${error.message}`;
  } finally {
    setButtonBusy(button, false);
  }
});

document.getElementById('fit-check-toggle').addEventListener('change', event => {
  document.getElementById('rating-wrap').classList.toggle('hidden', !event.target.checked);
});
document.getElementById('feed-more-btn').addEventListener('click', () => loadFeed(false));
document.getElementById('feed-compose-open').addEventListener('click', () => {
  document.getElementById('feed-compose-modal').classList.remove('hidden');
  document.getElementById('feed-caption').focus();
});
document.getElementById('close-feed-compose').addEventListener('click', () => {
  document.getElementById('feed-compose-modal').classList.add('hidden');
});

document.getElementById('add-tag-btn').addEventListener('click', addCurrentTag);
document.getElementById('tag-input').addEventListener('keydown', event => {
  if (event.key === 'Enter') { event.preventDefault(); addCurrentTag(); }
});
document.getElementById('save-pin-btn').addEventListener('click', async event => {
  const button = event.currentTarget;
  const status = document.getElementById('inspo-status');
  const file = document.getElementById('inspo-photo').files[0];
  if (!file) { status.textContent = 'Choose an inspiration photo first.'; return; }
  setButtonBusy(button, true);
  status.textContent = 'Saving your inspiration…';
  try {
    const images = await compressVariants(file);
    await apiPost({
      action: 'savePin', imageBase64: images.full.base64, thumbBase64: images.thumb.base64,
      collection: document.getElementById('inspo-collection').value,
      tags: currentTags, note: document.getElementById('inspo-note').value.trim(),
      linkUrl: document.getElementById('inspo-link').value.trim()
    });
    document.getElementById('inspo-photo').value = '';
    updateFileName('inspo-photo', 'inspo-photo-name');
    document.getElementById('inspo-note').value = '';
    document.getElementById('inspo-link').value = '';
    currentTags = [];
    renderTagChips();
    status.textContent = 'Pinned to your moodboard ✨';
    await loadInspo();
  } catch (error) {
    status.textContent = `Couldn't save: ${error.message}`;
  } finally {
    setButtonBusy(button, false);
  }
});

document.getElementById('new-collection-btn').addEventListener('click', () => {
  const form = document.createElement('form');
  const input = document.createElement('input');
  input.maxLength = 80;
  input.required = true;
  input.placeholder = 'Collection name';
  const button = document.createElement('button');
  button.type = 'submit';
  button.className = 'btn-primary';
  button.textContent = 'Create collection →';
  form.append(input, button);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    setButtonBusy(button, true);
    try {
      await apiPost({ action: 'saveCollection', name: input.value.trim(), emoji: '🍓' });
      document.getElementById('action-modal').classList.add('hidden');
      await loadInspo();
      document.getElementById('inspo-collection').value = input.value.trim();
    } catch (error) {
      setButtonBusy(button, false);
      showActionMessage(error.message);
    }
  });
  openModal('Make a new collection', form);
  input.focus();
});
document.getElementById('inspo-collection').addEventListener('change', () => loadInspo(true));
document.getElementById('inspo-more-btn').addEventListener('click', () => loadInspo(false));
document.getElementById('photo-zoom-btn').addEventListener('click', togglePhotoZoom);
document.getElementById('close-photo-viewer').addEventListener('click', closePhotoViewer);
document.getElementById('photo-comment-form').addEventListener('submit', async event => {
  event.preventDefault();
  const target = activePhotoCommentTarget;
  if (!target) return;
  const requestId = photoViewerRequestId;
  const input = document.getElementById('photo-comment-input');
  const button = document.getElementById('photo-comment-submit');
  const status = document.getElementById('photo-comment-status');
  setButtonBusy(button, true);
  status.textContent = 'Leaving your note…';
  try {
    const text = input.value.trim();
    await apiPost({
      action: 'addComment', targetType: target.targetType, targetId: target.targetId,
      text
    });
    if (requestId !== photoViewerRequestId) return;
    if (target.targetType === 'post') appendPostComment(target.targetId, { author: currentProfile(), text });
    input.value = '';
    status.textContent = 'Your note is tucked in 💌';
    await loadViewerComments(requestId, target);
  } catch (error) {
    if (requestId === photoViewerRequestId) status.textContent = `Couldn't add your note: ${error.message}`;
  } finally {
    if (requestId === photoViewerRequestId) setButtonBusy(button, false);
  }
});

document.querySelectorAll('.nav-item').forEach(button => button.addEventListener('click', () => setTab(button.dataset.tab)));
document.getElementById('checkin-history-details').addEventListener('toggle', event => {
  if (event.currentTarget.open && !checkinHistoryLoaded) loadCheckinHistory(true);
});
document.getElementById('checkin-history-more').addEventListener('click', () => loadCheckinHistory(false));
document.getElementById('feed-archive-details').addEventListener('toggle', event => {
  if (event.currentTarget.open && feedHasMore && currentFeedPage === 1) loadFeed(false);
});
document.getElementById('refresh-btn').addEventListener('click', async () => {
  await loadBootstrap();
  if (document.getElementById('checkin-history-details').open) await loadCheckinHistory(true);
  if (activeTab === 'feed') await loadFeed(true);
  if (activeTab === 'talk') await loadDeepTalk();
  if (activeTab === 'inspo') await loadInspo();
});
document.getElementById('settings-btn').addEventListener('click', () => document.getElementById('settings-modal').classList.remove('hidden'));
document.getElementById('close-settings-btn').addEventListener('click', () => document.getElementById('settings-modal').classList.add('hidden'));
document.getElementById('theme-toggle-btn').addEventListener('click', () => {
  localStorage.setItem(LS_THEME, document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  applySavedTheme();
});
document.querySelectorAll('.swatch').forEach(button => button.addEventListener('click', () => {
  localStorage.setItem(LS_ACCENT, button.dataset.color);
  applySavedTheme();
}));
document.getElementById('custom-color-picker').addEventListener('input', event => {
  localStorage.setItem(LS_ACCENT, event.target.value);
  applySavedTheme();
});
document.getElementById('logout-btn').addEventListener('click', () => {
  localStorage.removeItem(LS_TOKEN);
  document.getElementById('settings-modal').classList.add('hidden');
  showGate();
});
document.getElementById('close-action-btn').addEventListener('click', () => document.getElementById('action-modal').classList.add('hidden'));
document.querySelectorAll('.modal-backdrop').forEach(modal => modal.addEventListener('click', event => {
  if (event.target !== modal) return;
  if (modal.id === 'photo-viewer') closePhotoViewer();
  else modal.classList.add('hidden');
}));
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (!document.getElementById('photo-viewer').classList.contains('hidden')) closePhotoViewer();
  else document.getElementById('feed-compose-modal').classList.add('hidden');
});

applySavedTheme();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('./sw.js').catch(error => console.warn('Offline shell could not be installed.', error));
}
if (localStorage.getItem(LS_TOKEN)) {
  showApp();
  loadBootstrap();
} else showGate();
