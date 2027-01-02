function doGet(e) {
  try {
    const params = e && e.parameter ? e.parameter : {};
    const identity = verifyToken_(params.token);
    const action = String(params.action || '');
    let data;
    switch (action) {
      case 'getBootstrap': data = getBootstrap_(identity); break;
      case 'getCheckinHistory': data = getCheckinHistory_(params); break;
      case 'getMedia': data = getMedia_(params.fileId, identity); break;
      case 'getMediaBatch': data = getMediaBatch_(params, identity); break;
      case 'getFeed': data = getFeed_(params); break;
      case 'getComments': data = getComments_(params); break;
      case 'getInspo': data = getInspo_(params); break;
      case 'getDeepTalk': data = getDeepTalk_(identity); break;
      default: throw new Error('UNKNOWN_ACTION');
    }
    return jsonOutput_({ ok: true, data: data });
  } catch (error) {
    return jsonOutput_({ ok: false, error: error.message || 'REQUEST_FAILED' });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    const payload = JSON.parse(e && e.postData && e.postData.contents || '{}');
    const action = String(payload.action || '');
    if (action === 'unlock') {
      const result = unlock_(payload);
      return jsonOutput_(result.ok ? { ok: true, data: result } : result);
    }
    const identity = verifyToken_(payload.token);
    let data;
    switch (action) {
      case 'saveCheckin': data = saveCheckin_(payload, identity); break;
      case 'saveConfig': data = saveConfig_(payload); break;
      case 'savePost': data = savePost_(payload, identity); break;
      case 'addReaction': data = addReaction_(payload, identity); break;
      case 'addComment': data = addComment_(payload, identity); break;
      case 'deletePost': data = deletePost_(payload, identity); break;
      case 'savePin': data = savePin_(payload, identity); break;
      case 'saveCollection': data = saveCollection_(payload, identity); break;
      case 'saveDeepTalkAnswer': data = saveDeepTalkAnswer_(payload, identity); break;
      default: throw new Error('UNKNOWN_ACTION');
    }
    return jsonOutput_({ ok: true, data: data });
  } catch (error) {
    return jsonOutput_({ ok: false, error: error.message || 'REQUEST_FAILED' });
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

function jsonOutput_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}

function unlock_(payload) {
  const props = PropertiesService.getScriptProperties();
  const profile = String(payload.profile || '');
  const deviceId = String(payload.deviceId || '');
  const passphrase = String(payload.passphrase || '');
  if (!deviceId || deviceId.length > 200 || ['El', 'JT'].indexOf(profile) < 0) throw new Error('INVALID_UNLOCK_REQUEST');
  const cache = CacheService.getScriptCache();
  const lockKey = 'unlock_lock_global';
  if (cache.get(lockKey)) return { ok: false, error: 'LOCKED_OUT', message: 'Too many attempts. Try again in 10 minutes.' };
  const salt = props.getProperty('PASSPHRASE_SALT');
  const expected = props.getProperty('PASSPHRASE_HASH');
  if (!salt || !expected) throw new Error('SECRETS_NOT_CONFIGURED');
  if (digestHex_(salt + passphrase) !== expected) {
    const attemptsKey = 'unlock_tries_global';
    const attempts = Number(cache.get(attemptsKey) || 0) + 1;
    if (attempts >= 5) {
      cache.put(lockKey, '1', 600);
      cache.remove(attemptsKey);
      return { ok: false, error: 'LOCKED_OUT', message: 'Too many attempts. Try again in 10 minutes.' };
    }
    cache.put(attemptsKey, String(attempts), 600);
    return { ok: false, error: 'INVALID_PASSPHRASE', message: 'That passphrase does not match.', triesLeft: 5 - attempts };
  }
  cache.remove('unlock_tries_global');
  const token = Utilities.getUuid() + Utilities.getUuid();
  const tokenHash = digestHex_(token);
  const expiresAt = Date.now() + 30 * 24 * 60 * 60 * 1000;
  const grant = { deviceId: deviceId, profile: profile, expiresAt: expiresAt };
  const all = props.getProperties();
  Object.keys(all).forEach(function (key) {
    if (key.indexOf('grant_') === 0) {
      try {
        const existing = JSON.parse(all[key]);
        if (existing.deviceId === deviceId) {
          props.deleteProperty(key);
          cache.remove(key);
        }
      } catch (ignored) {
        props.deleteProperty(key);
        cache.remove(key);
      }
    }
  });
  props.setProperty('grant_' + tokenHash, JSON.stringify(grant));
  cache.put('grant_' + tokenHash, JSON.stringify(grant), 21600);
  return { ok: true, token: token, profile: profile };
}

function verifyToken_(token) {
  if (!token || String(token).length > 200) throw new Error('UNAUTHORIZED');
  const tokenHash = digestHex_(String(token));
  const cache = CacheService.getScriptCache();
  const key = 'grant_' + tokenHash;
  let grantText = cache.get(key);
  if (!grantText) {
    grantText = PropertiesService.getScriptProperties().getProperty(key);
    if (!grantText) throw new Error('UNAUTHORIZED');
    cache.put(key, grantText, 21600);
  }
  const grant = JSON.parse(grantText);
  if (!grant.expiresAt || Number(grant.expiresAt) <= Date.now()) {
    PropertiesService.getScriptProperties().deleteProperty(key);
    cache.remove(key);
    throw new Error('UNAUTHORIZED');
  }
  return { profile: grant.profile, deviceId: grant.deviceId };
}

function getBootstrap_(identity) {
  const today = Utilities.formatDate(new Date(), APP_TIME_ZONE, 'yyyy-MM-dd');
  const startDate = getConfig_('POC_Start_Date', today);
  const start = parseLocalDate_(startDate);
  const current = parseLocalDate_(today);
  const pocDay = Math.max(1, Math.floor((current.getTime() - start.getTime()) / 86400000) + 1);
  const checkins = activeRows_('Daily_Checkin').filter(function (row) {
    return sheetLocalDate_(row.Local_Date_Text) >= shiftLocalDate_(today, -27);
  }).map(checkinToClient_);
  return { me: identity.profile, today: today, pocDay: pocDay, pocStartDate: startDate, checkins: checkins };
}

function getCheckinHistory_(params) {
  const page = Math.max(0, Math.floor(Number(params.page) || 0));
  const pageSize = 10;
  const entries = activeRows_('Daily_Checkin').map(checkinToClient_)
    .filter(function (entry) { return /^\d{4}-\d{2}-\d{2}$/.test(entry.localDate); })
    .sort(function (a, b) { return b.localDate.localeCompare(a.localDate) || b.timestamp.localeCompare(a.timestamp); });
  const grouped = {};
  entries.forEach(function (entry) {
    if (!grouped[entry.localDate]) grouped[entry.localDate] = [];
    grouped[entry.localDate].push(entry);
  });
  const dates = Object.keys(grouped).sort().reverse();
  const selectedDates = dates.slice(page * pageSize, (page + 1) * pageSize);
  return {
    days: selectedDates.map(function (date) { return { date: date, entries: grouped[date] }; }),
    hasMore: dates.length > (page + 1) * pageSize
  };
}

function checkinToClient_(row) {
  return {
    id: row.Checkin_ID, localDate: sheetLocalDate_(row.Local_Date_Text), timestamp: String(row.Timestamp_UTC || ''),
    author: row.Author, stepsDone: bool_(row.Steps_Done),
    workoutDone: bool_(row.Workout_Done), dietDone: bool_(row.Diet_Done), waterDone: bool_(row.Water_Done),
    moodEmoji: row.Mood_Emoji, weight: row.Weight_Optional, mealPhotoId: row.Meal_Photo_ID, highlightNote: row.Highlight_Note
  };
}

function sheetLocalDate_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) return Utilities.formatDate(value, APP_TIME_ZONE, 'yyyy-MM-dd');
  return String(value || '');
}

function saveCheckin_(p, identity) {
  const localDate = String(p.localDate || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(localDate)) throw new Error('INVALID_LOCAL_DATE');
  let photoId = '';
  if (p.mealPhotoBase64) photoId = savePrivateImage_(p.mealPhotoBase64, 'Meal Check-ins', localDate, 'meal-' + identity.profile + '-' + localDate + '-' + Utilities.getUuid() + '.jpg');
  const sheet = getSheet_('Daily_Checkin');
  const rows = getRows_(sheet);
  const existing = rows.findIndex(function (row) { return sheetLocalDate_(row.Local_Date_Text) === localDate && row.Author === identity.profile; });
  const record = {
    Checkin_ID: existing >= 0 ? rows[existing].Checkin_ID : Utilities.getUuid(),
    Local_Date_Text: localDate, Timestamp_UTC: new Date().toISOString(), Author: identity.profile,
    Steps_Done: p.stepsDone === true, Workout_Done: p.workoutDone === true, Diet_Done: p.dietDone === true,
    Mood_Emoji: cleanText_(p.moodEmoji, 12), Weight_Optional: p.weight === '' || p.weight == null ? '' : finiteNumber_(p.weight, 0, 1000),
    Water_Done: p.waterDone === true, Meal_Photo_ID: photoId || (existing >= 0 ? rows[existing].Meal_Photo_ID : ''),
    Highlight_Note: cleanText_(p.highlightNote, 140)
  };
  if (existing >= 0) {
    const headers = TAB_SCHEMAS.Daily_Checkin;
    sheet.getRange(existing + 2, 1, 1, headers.length).setValues([headers.map(function (h) { return record[h] === undefined ? '' : record[h]; })]);
  } else appendRecord_('Daily_Checkin', record);
  return { checkinId: record.Checkin_ID, checkin: checkinToClient_(record) };
}

function saveConfig_(p) {
  if (p.key !== 'POC_Start_Date') throw new Error('INVALID_CONFIG_KEY');
  const value = String(p.value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('INVALID_DATE');
  parseLocalDate_(value);
  setConfig_('POC_Start_Date', value);
  return { key: p.key, value: value };
}

function savePrivateImage_(base64, section, localDate, name) {
  if (typeof base64 !== 'string' || base64.length > 7000000) throw new Error('IMAGE_TOO_LARGE');
  if (['Meal Check-ins', 'Feed Posts', 'Inspo Board'].indexOf(section) < 0) throw new Error('INVALID_MEDIA_SECTION');
  parseLocalDate_(localDate);
  const folderId = PropertiesService.getScriptProperties().getProperty('DRIVE_FOLDER_ID');
  if (!folderId) throw new Error('DRIVE_FOLDER_NOT_CONFIGURED');
  const root = DriveApp.getFolderById(folderId);
  if (root.getSharingAccess() !== DriveApp.Access.PRIVATE) throw new Error('DRIVE_FOLDER_NOT_PRIVATE');
  const sectionFolder = getOrCreatePrivateFolder_(root, section);
  const folder = getOrCreatePrivateFolder_(sectionFolder, localDate);
  const bytes = Utilities.base64Decode(base64);
  const blob = Utilities.newBlob(bytes, 'image/jpeg', name);
  const file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
  return file.getId();
}

function getOrCreatePrivateFolder_(parent, name) {
  const folders = parent.getFoldersByName(name);
  const folder = folders.hasNext() ? folders.next() : parent.createFolder(name);
  folder.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
  return folder;
}

function getMedia_(fileId, identity) {
  if (!fileId || String(fileId).length > 200) throw new Error('INVALID_MEDIA_ID');
  const folderId = PropertiesService.getScriptProperties().getProperty('DRIVE_FOLDER_ID');
  if (!folderId || DriveApp.getFolderById(folderId).getSharingAccess() !== DriveApp.Access.PRIVATE) throw new Error('MEDIA_NOT_FOUND');
  if (isLockedDeepTalkMedia_(String(fileId), identity)) throw new Error('MEDIA_LOCKED');
  const file = DriveApp.getFileById(String(fileId));
  if (!fileIsInFolderTree_(file, folderId) || file.getSharingAccess() !== DriveApp.Access.PRIVATE) throw new Error('MEDIA_NOT_FOUND');
  const blob = file.getBlob();
  return { dataUrl: 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes()) };
}

function getMediaBatch_(params, identity) {
  const fileIds = Array.from(new Set(String(params.fileIds || '').split(',').filter(Boolean)));
  if (fileIds.length > 20) throw new Error('TOO_MANY_MEDIA_FILES');
  return {
    items: fileIds.map(function (fileId) {
      try {
        return { fileId: fileId, dataUrl: getMedia_(fileId, identity).dataUrl };
      } catch (error) {
        return { fileId: fileId, error: error.message || 'MEDIA_NOT_FOUND' };
      }
    })
  };
}

function fileIsInFolderTree_(file, rootFolderId) {
  const folders = [];
  const parents = file.getParents();
  while (parents.hasNext()) folders.push(parents.next());
  const visited = {};
  while (folders.length) {
    const folder = folders.pop();
    const id = folder.getId();
    if (id === rootFolderId) return true;
    if (visited[id]) continue;
    visited[id] = true;
    const ancestors = folder.getParents();
    while (ancestors.hasNext()) folders.push(ancestors.next());
  }
  return false;
}

function isLockedDeepTalkMedia_(fileId, identity) {
  const rows = activeRows_('Deep_Talk');
  const answer = rows.find(function (row) {
    return row.Author !== 'System' && row.Author !== identity.profile && row.Content_Or_AudioID === fileId;
  });
  if (!answer) return false;
  const ownAnswer = rows.some(function (row) {
    return row.Question_ID === answer.Question_ID && row.Author === identity.profile;
  });
  const prompt = rows.find(function (row) {
    return row.Question_ID === answer.Question_ID && row.Author === 'System';
  });
  if (!prompt) throw new Error('QUESTION_NOT_FOUND');
  return !ownAnswer && Date.now() - new Date(prompt.Prompt_Created_UTC).getTime() < 24 * 60 * 60 * 1000;
}

function savePost_(p, identity) {
  const timestamp = new Date();
  const localDate = Utilities.formatDate(timestamp, APP_TIME_ZONE, 'yyyy-MM-dd');
  const fullId = p.imageBase64 ? savePrivateImage_(p.imageBase64, 'Feed Posts', localDate, 'post-' + Utilities.getUuid() + '.jpg') : '';
  if (!fullId) throw new Error('IMAGE_REQUIRED');
  const thumbId = p.thumbBase64 ? savePrivateImage_(p.thumbBase64, 'Feed Posts', localDate, 'thumb-' + Utilities.getUuid() + '.jpg') : fullId;
  const fitCheck = p.isFitCheck === true;
  const postId = Utilities.getUuid();
  const caption = cleanText_(p.caption, 500);
  const rating = fitCheck ? finiteNumber_(p.rating, 1, 10) : '';
  appendRecord_('Feed_Posts', {
    Post_ID: postId, Timestamp_UTC: timestamp.toISOString(), Author: identity.profile,
    Full_Image_ID: fullId, Thumb_ID: thumbId, Caption: caption,
    Is_FitCheck: fitCheck, Rating: rating, Is_Deleted: false
  });
  return { saved: true, post: {
    id: postId, timestamp: timestamp.toISOString(), author: identity.profile, imageId: thumbId,
    fullImageId: fullId, caption: caption, fitCheck: fitCheck, rating: rating, reactions: [], comments: []
  } };
}

function getFeed_(params) {
  const page = Math.max(0, Math.floor(Number(params.page) || 0));
  const pageSize = 10;
  const posts = activeRows_('Feed_Posts').sort(function (a, b) { return String(b.Timestamp_UTC).localeCompare(String(a.Timestamp_UTC)); });
  const selected = posts.slice(page * pageSize, page * pageSize + pageSize);
  const ids = selected.map(function (post) { return post.Post_ID; });
  const reactions = activeRows_('Reactions').filter(function (r) { return ids.indexOf(r.Post_ID) >= 0; });
  const comments = activeRows_('Comments').filter(function (c) { return c.Target_Type === 'post' && ids.indexOf(c.Target_ID) >= 0; });
  return { posts: selected.map(function (p) {
    return { id: p.Post_ID, author: p.Author, timestamp: p.Timestamp_UTC, imageId: p.Thumb_ID || p.Full_Image_ID,
      fullImageId: p.Full_Image_ID, caption: p.Caption, fitCheck: bool_(p.Is_FitCheck), rating: p.Rating,
      reactions: reactions.filter(function (r) { return r.Post_ID === p.Post_ID; }).map(function (r) { return { author: r.Author, emoji: r.Emoji }; }),
      comments: comments.filter(function (c) { return c.Target_ID === p.Post_ID; }).map(function (c) { return { author: c.Author, text: c.Text, timestamp: c.Timestamp_UTC }; }) };
  }), hasMore: posts.length > (page + 1) * pageSize };
}

function addReaction_(p, identity) {
  const postId = String(p.postId || '');
  if (!activeRows_('Feed_Posts').some(function (row) { return row.Post_ID === postId; })) throw new Error('POST_NOT_FOUND');
  const emoji = cleanText_(p.emoji, 12);
  if (!emoji) throw new Error('INVALID_EMOJI');
  const sheet = getSheet_('Reactions');
  const rows = getRows_(sheet);
  const idx = rows.findIndex(function (row) { return row.Post_ID === postId && row.Author === identity.profile && row.Is_Deleted !== true; });
  const record = { Reaction_ID: idx < 0 ? Utilities.getUuid() : rows[idx].Reaction_ID, Post_ID: postId, Author: identity.profile, Emoji: emoji, Timestamp_UTC: new Date().toISOString(), Is_Deleted: false };
  if (idx < 0) appendRecord_('Reactions', record);
  else sheet.getRange(idx + 2, 1, 1, TAB_SCHEMAS.Reactions.length).setValues([TAB_SCHEMAS.Reactions.map(function (h) { return record[h] || ''; })]);
  return { saved: true };
}

function addComment_(p, identity) {
  const targetId = String(p.targetId || '');
  const targetType = String(p.targetType || '');
  assertCommentTarget_(targetType, targetId);
  const text = cleanText_(p.text, 500);
  if (!text) throw new Error('COMMENT_TEXT_REQUIRED');
  appendRecord_('Comments', { Comment_ID: Utilities.getUuid(), Target_Type: targetType, Target_ID: targetId, Author: identity.profile, Text: text, Timestamp_UTC: new Date().toISOString(), Is_Deleted: false });
  return { saved: true };
}

function getComments_(params) {
  const targetType = String(params.targetType || '');
  const targetId = String(params.targetId || '');
  assertCommentTarget_(targetType, targetId);
  return activeRows_('Comments').filter(function (comment) {
    return comment.Target_Type === targetType && comment.Target_ID === targetId;
  }).sort(function (a, b) {
    return String(a.Timestamp_UTC).localeCompare(String(b.Timestamp_UTC));
  }).map(function (comment) {
    return { author: comment.Author, text: comment.Text, timestamp: comment.Timestamp_UTC };
  });
}

function assertCommentTarget_(targetType, targetId) {
  if (!targetId) throw new Error('INVALID_COMMENT_TARGET');
  let exists = false;
  if (targetType === 'post') {
    exists = activeRows_('Feed_Posts').some(function (row) { return row.Post_ID === targetId; });
  } else if (targetType === 'pin') {
    exists = activeRows_('Inspo_Board').some(function (row) { return row.Pin_ID === targetId; });
  } else if (targetType === 'checkin') {
    exists = activeRows_('Daily_Checkin').some(function (row) { return row.Checkin_ID === targetId; });
  } else {
    throw new Error('INVALID_COMMENT_TARGET');
  }
  if (!exists) throw new Error('COMMENT_TARGET_NOT_FOUND');
}

function deletePost_(p, identity) {
  const sheet = getSheet_('Feed_Posts');
  const rows = getRows_(sheet);
  const index = rows.findIndex(function (row) { return row.Post_ID === p.postId && row.Author === identity.profile && row.Is_Deleted !== true; });
  if (index < 0) throw new Error('POST_NOT_FOUND_OR_FORBIDDEN');
  sheet.getRange(index + 2, TAB_SCHEMAS.Feed_Posts.indexOf('Is_Deleted') + 1).setValue(true);
  return { deleted: true };
}

function savePin_(p, identity) {
  const timestamp = new Date();
  const localDate = Utilities.formatDate(timestamp, APP_TIME_ZONE, 'yyyy-MM-dd');
  const imageId = p.imageBase64 ? savePrivateImage_(p.imageBase64, 'Inspo Board', localDate, 'inspo-' + Utilities.getUuid() + '.jpg') : '';
  if (!imageId) throw new Error('IMAGE_REQUIRED');
  const thumbId = p.thumbBase64 ? savePrivateImage_(p.thumbBase64, 'Inspo Board', localDate, 'inspo-thumb-' + Utilities.getUuid() + '.jpg') : imageId;
  const tags = Array.isArray(p.tags) ? p.tags.map(function (tag) { return cleanText_(tag, 32); }).filter(Boolean).slice(0, 12) : [];
  appendRecord_('Inspo_Board', { Pin_ID: Utilities.getUuid(), Timestamp_UTC: timestamp.toISOString(), Author: identity.profile,
    Collection_Name: cleanText_(p.collection, 80), Tags_CSV: tags.join(','), Full_Image_ID: imageId, Thumb_ID: thumbId,
    Note: cleanText_(p.note, 300), Link_URL: safeUrl_(p.linkUrl), Is_Deleted: false });
  updateTagCounts_(tags);
  return { saved: true };
}

function getInspo_(params) {
  const collection = String(params.collection || '');
  const tag = String(params.tag || '').toLowerCase();
  const page = Math.max(0, Math.floor(Number(params.page) || 0));
  const pageSize = 20;
  const pins = activeRows_('Inspo_Board').filter(function (pin) {
    const tags = String(pin.Tags_CSV || '').split(',').map(function (value) { return value.toLowerCase(); });
    return (!collection || pin.Collection_Name === collection) && (!tag || tags.indexOf(tag) >= 0);
  }).sort(function (a, b) { return String(b.Timestamp_UTC).localeCompare(String(a.Timestamp_UTC)); });
  return {
    pins: pins.slice(page * pageSize, (page + 1) * pageSize).map(function (p) { return { id: p.Pin_ID, author: p.Author, timestamp: p.Timestamp_UTC, collection: p.Collection_Name, tags: String(p.Tags_CSV || '').split(',').filter(Boolean), imageId: p.Thumb_ID || p.Full_Image_ID, fullImageId: p.Full_Image_ID, note: p.Note, linkUrl: p.Link_URL }; }),
    hasMore: pins.length > (page + 1) * pageSize,
    collections: activeRows_('Collections').map(function (c) { return { name: c.Name, emoji: c.Emoji }; }),
    tags: getRows_(getSheet_('Tags')).sort(function (a, b) { return Number(b.Usage_Count) - Number(a.Usage_Count); }).slice(0, 100).map(function (t) { return t.Tag_Name; })
  };
}

function saveCollection_(p, identity) {
  const name = cleanText_(p.name, 80);
  if (!name) throw new Error('COLLECTION_NAME_REQUIRED');
  if (activeRows_('Collections').some(function (row) { return String(row.Name).toLowerCase() === name.toLowerCase(); })) throw new Error('COLLECTION_EXISTS');
  appendRecord_('Collections', { Collection_ID: Utilities.getUuid(), Name: name, Emoji: cleanText_(p.emoji || '🍓', 12), Created_By: identity.profile, Is_Deleted: false });
  return { saved: true };
}

function updateTagCounts_(tags) {
  const sheet = getSheet_('Tags');
  const rows = getRows_(sheet);
  const counts = {};
  rows.forEach(function (row, index) { counts[String(row.Tag_Name).toLowerCase()] = { row: index + 2, count: Number(row.Usage_Count) || 0 }; });
  tags.forEach(function (tag) {
    const key = tag.toLowerCase();
    if (counts[key]) sheet.getRange(counts[key].row, 2).setValue(counts[key].count + 1);
    else sheet.appendRow([tag, 1]);
  });
}

function dailyDeepTalkTrigger() {
  ensureDailyPrompt_();
}

function getDeepTalk_(identity) {
  const prompt = ensureDailyPrompt_();
  const rows = activeRows_('Deep_Talk').filter(function (row) { return row.Question_ID === prompt.Question_ID; });
  const own = rows.find(function (row) { return row.Author === identity.profile; });
  const partnerName = identity.profile === 'El' ? 'JT' : 'El';
  const partner = rows.find(function (row) { return row.Author === partnerName; });
  const partnerUnlocked = !!own || Date.now() - new Date(prompt.Prompt_Created_UTC).getTime() >= 24 * 60 * 60 * 1000;
  return { coupleDate: sheetLocalDate_(prompt.Couple_Date_Text), questionId: prompt.Question_ID, question: prompt.Question,
    answer: own ? own.Content_Or_AudioID : '', ownAnswered: !!own,
    partnerAnswer: partnerUnlocked && partner ? partner.Content_Or_AudioID : '', partnerAnswered: !!partner,
    partnerAnswerLocked: !!partner && !partnerUnlocked,
    partnerName: partnerName, canAnswer: true };
}

function ensureDailyPrompt_() {
  const today = Utilities.formatDate(new Date(), APP_TIME_ZONE, 'yyyy-MM-dd');
  const findPrompt = function (rows) {
    return rows.reduce(function (latest, row) {
      if (sheetLocalDate_(row.Couple_Date_Text) !== today || row.Author !== 'System') return latest;
      if (!latest) return row;
      const rowTime = new Date(row.Timestamp_UTC || row.Prompt_Created_UTC || 0).getTime() || 0;
      const latestTime = new Date(latest.Timestamp_UTC || latest.Prompt_Created_UTC || 0).getTime() || 0;
      return rowTime >= latestTime ? row : latest;
    }, null);
  };
  let rows = activeRows_('Deep_Talk');
  let existing = findPrompt(rows);
  if (existing) return existing;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    rows = activeRows_('Deep_Talk');
    existing = findPrompt(rows);
    if (existing) return existing;
    const previousQuestions = rows.filter(function (row) { return row.Author === 'System'; }).map(function (row) { return row.Question; });
    let question = '';
    try {
      question = generateQuestion_(previousQuestions.slice(-30));
    } catch (error) {
      console.error('Daily question generation failed; using a fresh fallback question: ' + error.message);
    }
    const previousQuestionKeys = {};
    previousQuestions.forEach(function (value) { previousQuestionKeys[normalizeQuestion_(value)] = true; });
    if (!question || previousQuestionKeys[normalizeQuestion_(question)]) {
      question = fallbackQuestion_(today, previousQuestionKeys);
    }
    const record = { Row_ID: Utilities.getUuid(), Couple_Date_Text: today, Prompt_Created_UTC: new Date().toISOString(),
      Question_ID: Utilities.getUuid(), Question: question, Author: 'System', Content_Or_AudioID: '', Transcript_Cache: '', Translation_Cache: '', Timestamp_UTC: new Date().toISOString() };
    appendRecord_('Deep_Talk', record);
    return record;
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

function normalizeQuestion_(value) {
  return String(value || '').toLowerCase().replace(/[.,!?;:'"()\-–—]/g, '').replace(/\s+/g, ' ').trim();
}

function fallbackQuestion_(today, previousQuestionKeys) {
  const questions = [
    'What small thing do I do that helps you feel cared for?',
    'Which ordinary moment from this week would you like to keep?',
    'What is something new you would enjoy trying together?',
    'When did you feel most like a team recently?',
    'What place would you love to revisit with me, and why?',
    'What is one little ritual you would like us to start?',
    'What quality in me have you appreciated lately?',
    'What would make an ordinary day together feel special?',
    'What is something you would like us to learn from each other?',
    'Which song, meal, or place reminds you of a happy moment with us?',
    'What kind of support feels best when you have had a long day?',
    'What is one hope you have for the next season of our life together?'
  ];
  for (let offset = 0; offset < questions.length; offset += 1) {
    const index = (offset + Number(today.replace(/-/g, ''))) % questions.length;
    if (!previousQuestionKeys[normalizeQuestion_(questions[index])]) return questions[index];
  }
  return 'On ' + today + ', what small moment from today would you like us to remember?';
}

function generateQuestion_(recentQuestions) {
  const apiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!apiKey) throw new Error('GEMINI_API_KEY_NOT_CONFIGURED');
  const prompt = 'Write one warm, specific, open-ended daily question for a romantic couple to answer in 1-3 minutes. Avoid repeating these recent questions: ' + JSON.stringify(recentQuestions) + '. Return only the question.';
  const response = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': apiKey }, muteHttpExceptions: true,
    payload: JSON.stringify({
      model: 'gemini-helium', input: prompt, store: false,
      generation_config: { max_output_tokens: 120, thinking_level: 'minimal' }
    })
  });
  const responseCode = response.getResponseCode();
  const responseBody = response.getContentText();
  if (responseCode < 200 || responseCode >= 300) {
    throw new Error('GEMINI_REQUEST_FAILED_' + responseCode + ': ' + responseBody.slice(0, 500));
  }
  const body = JSON.parse(responseBody);
  const text = body.output_text || (body.steps || [])
    .filter(function (step) { return step.type === 'model_output'; })
    .reduce(function (parts, step) {
      return parts.concat((step.content || [])
        .filter(function (item) { return item.type === 'text'; })
        .map(function (item) { return item.text || ''; }));
    }, []).join('\n').trim();
  if (!text) throw new Error('GEMINI_EMPTY_RESPONSE');
  return cleanText_(text, 300);
}

function saveDeepTalkAnswer_(p, identity) {
  const questionId = String(p.questionId || '');
  const question = activeRows_('Deep_Talk').find(function (row) { return row.Question_ID === questionId && row.Author === 'System'; });
  if (!question) throw new Error('QUESTION_NOT_FOUND');
  const answer = cleanText_(p.answer, 4000);
  if (!answer) throw new Error('ANSWER_REQUIRED');
  const rows = getRows_(getSheet_('Deep_Talk'));
  const existing = rows.findIndex(function (row) { return row.Question_ID === questionId && row.Author === identity.profile; });
  const record = { Row_ID: existing < 0 ? Utilities.getUuid() : rows[existing].Row_ID, Couple_Date_Text: question.Couple_Date_Text,
    Prompt_Created_UTC: question.Prompt_Created_UTC, Question_ID: questionId, Question: question.Question, Author: identity.profile,
    Content_Or_AudioID: answer, Transcript_Cache: '', Translation_Cache: '', Timestamp_UTC: new Date().toISOString() };
  if (existing < 0) appendRecord_('Deep_Talk', record);
  else getSheet_('Deep_Talk').getRange(existing + 2, 1, 1, TAB_SCHEMAS.Deep_Talk.length).setValues([TAB_SCHEMAS.Deep_Talk.map(function (h) { return record[h] || ''; })]);
  return { saved: true };
}

function weeklyPurgeSoftDeleted() {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const references = {};
    const purgeCandidates = {};
    ['Feed_Posts', 'Inspo_Board', 'Daily_Checkin'].forEach(function (name) {
      const headers = TAB_SCHEMAS[name];
      const rows = getRows_(getSheet_(name));
      const survivors = rows.filter(function (row) { return row.Is_Deleted !== true && row.Is_Deleted !== 'TRUE'; });
      rows.filter(function (row) { return row.Is_Deleted === true || row.Is_Deleted === 'TRUE'; }).forEach(function (row) {
        ['Full_Image_ID', 'Thumb_ID', 'Meal_Photo_ID'].forEach(function (field) { if (row[field]) purgeCandidates[row[field]] = true; });
      });
      survivors.forEach(function (row) {
        ['Full_Image_ID', 'Thumb_ID', 'Meal_Photo_ID'].forEach(function (field) { if (row[field]) references[row[field]] = true; });
      });
      const sheet = getSheet_(name);
      if (rows.length !== survivors.length) {
        sheet.getRange(2, 1, Math.max(sheet.getMaxRows() - 1, rows.length), headers.length).clearContent();
        if (survivors.length) sheet.getRange(2, 1, survivors.length, headers.length).setValues(survivors.map(function (row) {
          return headers.map(function (header) { return row[header] === undefined ? '' : row[header]; });
        }));
      }
    });
    ['Reactions', 'Comments', 'Collections'].forEach(function (name) {
      const headers = TAB_SCHEMAS[name];
      const rows = getRows_(getSheet_(name));
      const survivors = rows.filter(function (row) { return row.Is_Deleted !== true && row.Is_Deleted !== 'TRUE'; });
      if (rows.length !== survivors.length) {
        const sheet = getSheet_(name);
        sheet.getRange(2, 1, Math.max(sheet.getMaxRows() - 1, rows.length), headers.length).clearContent();
        if (survivors.length) sheet.getRange(2, 1, survivors.length, headers.length).setValues(survivors.map(function (row) {
          return headers.map(function (header) { return row[header] === undefined ? '' : row[header]; });
        }));
      }
    });
    const folderId = PropertiesService.getScriptProperties().getProperty('DRIVE_FOLDER_ID');
    if (!folderId) throw new Error('DRIVE_FOLDER_NOT_CONFIGURED');
    Object.keys(purgeCandidates).forEach(function (fileId) {
      if (!references[fileId]) {
        const file = DriveApp.getFileById(fileId);
        const parents = file.getParents();
        let belongsToFolder = false;
        while (parents.hasNext()) if (parents.next().getId() === folderId) belongsToFolder = true;
        if (belongsToFolder) file.setTrashed(true);
      }
    });
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

function parseLocalDate_(value) {
  const parts = String(value).split('-').map(Number);
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  if (date.getUTCFullYear() !== parts[0] || date.getUTCMonth() !== parts[1] - 1 || date.getUTCDate() !== parts[2]) throw new Error('INVALID_DATE');
  return date;
}

function shiftLocalDate_(dateText, days) {
  const date = parseLocalDate_(dateText);
  date.setUTCDate(date.getUTCDate() + days);
  return [date.getUTCFullYear(), String(date.getUTCMonth() + 1).padStart(2, '0'), String(date.getUTCDate()).padStart(2, '0')].join('-');
}

function bool_(value) {
  return value === true || value === 'TRUE' || value === 1;
}

function cleanText_(value, maxLength) {
  return String(value == null ? '' : value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, maxLength);
}

function finiteNumber_(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) throw new Error('INVALID_NUMBER');
  return number;
}

function safeUrl_(value) {
  const url = cleanText_(value, 1000);
  if (!url) return '';
  if (!/^https?:\/\/[^\s]+$/i.test(url)) throw new Error('INVALID_URL');
  return url;
}
