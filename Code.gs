const SCHEMA_VERSION = '1';
const TAB_SCHEMAS = {
  Feed_Posts: ['Post_ID', 'Timestamp_UTC', 'Author', 'Full_Image_ID', 'Thumb_ID', 'Caption', 'Is_FitCheck', 'Rating', 'Is_Deleted'],
  Reactions: ['Reaction_ID', 'Post_ID', 'Author', 'Emoji', 'Timestamp_UTC', 'Is_Deleted'],
  Comments: ['Comment_ID', 'Target_Type', 'Target_ID', 'Author', 'Text', 'Timestamp_UTC', 'Is_Deleted'],
  Inspo_Board: ['Pin_ID', 'Timestamp_UTC', 'Author', 'Collection_Name', 'Tags_CSV', 'Full_Image_ID', 'Thumb_ID', 'Note', 'Link_URL', 'Is_Deleted'],
  Collections: ['Collection_ID', 'Name', 'Emoji', 'Created_By', 'Is_Deleted'],
  Tags: ['Tag_Name', 'Usage_Count'],
  Daily_Checkin: ['Checkin_ID', 'Local_Date_Text', 'Timestamp_UTC', 'Author', 'Steps_Done', 'Workout_Done', 'Diet_Done', 'Mood_Emoji', 'Weight_Optional', 'Water_Done', 'Meal_Photo_ID', 'Highlight_Note'],
  Deep_Talk: ['Row_ID', 'Couple_Date_Text', 'Prompt_Created_UTC', 'Question_ID', 'Question', 'Author', 'Content_Or_AudioID', 'Transcript_Cache', 'Translation_Cache', 'Timestamp_UTC'],
  App_Config: ['Key', 'Value']
};
const DEFAULT_COLLECTIONS = [
  ['Outfit Inspo', '👗'],
  ['Next Trip', '✈️'],
  ['Wishlist', '💝']
];
const APP_TIME_ZONE = 'Asia/Shanghai';

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('NeoBerry Setup')
    .addItem('Set private app secrets', 'setupSecrets')
    .addToUi();
}

function setupDatabase() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(TAB_SCHEMAS).forEach(function (name) {
    let sheet = ss.getSheetByName(name);
    if (!sheet) sheet = ss.insertSheet(name);
    const headers = TAB_SCHEMAS[name];
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sheet.setFrozenRows(1);
    headers.forEach(function (header, index) {
      if (header === 'Local_Date_Text' || header === 'Couple_Date_Text' ||
          header === 'Timestamp_UTC' || header === 'Prompt_Created_UTC' ||
          (name === 'App_Config' && header === 'Value')) {
        sheet.getRange(1, index + 1, sheet.getMaxRows(), 1).setNumberFormat('@');
      }
    });
    if (name === 'App_Config') {
      const rows = getRows_(sheet);
      if (!rows.some(function (row) { return row.Key === 'Schema_Version'; })) {
        sheet.appendRow(['Schema_Version', SCHEMA_VERSION]);
      }
      if (!rows.some(function (row) { return row.Key === 'POC_Start_Date'; })) {
        sheet.appendRow(['POC_Start_Date', Utilities.formatDate(new Date(), APP_TIME_ZONE, 'yyyy-MM-dd')]);
      }
    }
    if (name === 'Collections' && sheet.getLastRow() < 2) {
      DEFAULT_COLLECTIONS.forEach(function (item) {
        sheet.appendRow([Utilities.getUuid(), item[0], item[1], 'System', false]);
      });
    }
  });
  migrateLegacyProfiles_();
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === 'dailyDeepTalkTrigger') ScriptApp.deleteTrigger(trigger);
  });
  ScriptApp.newTrigger('dailyDeepTalkTrigger').timeBased()
    .everyDays(1).atHour(0).nearMinute(0).inTimezone(APP_TIME_ZONE).create();
  return 'Database ready. Configure secrets with setupSecrets().';
}

function migrateLegacyProfiles_() {
  const profileColumns = {
    Feed_Posts: 'Author',
    Reactions: 'Author',
    Comments: 'Author',
    Inspo_Board: 'Author',
    Collections: 'Created_By',
    Daily_Checkin: 'Author',
    Deep_Talk: 'Author'
  };
  Object.keys(profileColumns).forEach(function (sheetName) {
    const sheet = getSheet_(sheetName);
    const column = TAB_SCHEMAS[sheetName].indexOf(profileColumns[sheetName]) + 1;
    if (sheet.getLastRow() < 2) return;
    const range = sheet.getRange(2, column, sheet.getLastRow() - 1, 1);
    const values = range.getValues();
    let changed = false;
    values.forEach(function (row) {
      if (row[0] === 'Me') {
        row[0] = 'El';
        changed = true;
      } else if (row[0] === 'BF') {
        row[0] = 'JT';
        changed = true;
      }
    });
    if (changed) range.setValues(values);
  });

  const properties = PropertiesService.getScriptProperties();
  const cache = CacheService.getScriptCache();
  const grants = properties.getProperties();
  Object.keys(grants).forEach(function (key) {
    if (!key.startsWith('grant_')) return;
    const grant = JSON.parse(grants[key]);
    if (grant.profile === 'Me') grant.profile = 'El';
    else if (grant.profile === 'BF') grant.profile = 'JT';
    else return;
    properties.setProperty(key, JSON.stringify(grant));
    cache.remove(key);
  });
}

function setupSecrets() {
  const ui = SpreadsheetApp.getUi();
  const passphrase = ui.prompt('Private passphrase', 'Enter the shared passphrase (at least 6 characters).', ui.ButtonSet.OK_CANCEL);
  if (passphrase.getSelectedButton() !== ui.Button.OK) {
    ui.alert('Setup cancelled', 'No secrets were changed.', ui.ButtonSet.OK);
    return 'Cancelled.';
  }
  const secret = passphrase.getResponseText();
  if (secret.length < 6) throw new Error('Passphrase must be at least 6 characters.');
  const folder = ui.prompt('Private Drive folder ID', 'Paste the ID of the private Google Drive folder.', ui.ButtonSet.OK_CANCEL);
  if (folder.getSelectedButton() !== ui.Button.OK) {
    ui.alert('Setup cancelled', 'No secrets were changed.', ui.ButtonSet.OK);
    return 'Cancelled.';
  }
  const folderId = folder.getResponseText().trim();
  if (!folderId) throw new Error('A private Drive folder ID is required.');
  const driveFolder = DriveApp.getFolderById(folderId);
  driveFolder.getName();
  if (driveFolder.getSharingAccess() !== DriveApp.Access.PRIVATE) {
    throw new Error('The Drive folder must be private. Remove link or domain sharing before continuing.');
  }
  const gemini = ui.prompt('Gemini API key', 'Paste the Gemini API key. Leave blank, then press OK to configure it later.', ui.ButtonSet.OK_CANCEL);
  if (gemini.getSelectedButton() !== ui.Button.OK) {
    ui.alert('Setup cancelled', 'No secrets were changed.', ui.ButtonSet.OK);
    return 'Cancelled.';
  }

  const salt = Utilities.getUuid() + Utilities.getUuid();
  const props = PropertiesService.getScriptProperties();
  props.setProperties({
    PASSPHRASE_SALT: salt,
    PASSPHRASE_HASH: digestHex_(salt + secret),
    DRIVE_FOLDER_ID: folderId,
    GEMINI_API_KEY: gemini.getResponseText().trim()
  }, true);
  const required = ['PASSPHRASE_SALT', 'PASSPHRASE_HASH', 'DRIVE_FOLDER_ID'];
  const missing = required.filter(function (key) { return !props.getProperty(key); });
  if (missing.length) throw new Error('Script Properties were not saved: ' + missing.join(', '));
  ui.alert('NeoBerry secrets saved', 'Passphrase hash and Drive folder are saved in this Apps Script project.', ui.ButtonSet.OK);
  return 'Secrets saved in Script Properties.';
}

function digestHex_(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8)
    .map(function (byte) { return ('0' + ((byte + 256) % 256).toString(16)).slice(-2); }).join('');
}

function getSheet_(name) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sheet) throw new Error('Missing sheet: ' + name + '. Run setupDatabase() first.');
  return sheet;
}

function getRows_(sheet) {
  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return [];
  const headers = values[0];
  return values.slice(1).map(function (row) {
    const obj = {};
    headers.forEach(function (header, index) { obj[header] = row[index]; });
    return obj;
  });
}

function appendRecord_(sheetName, record) {
  const headers = TAB_SCHEMAS[sheetName];
  getSheet_(sheetName).appendRow(headers.map(function (header) {
    return record[header] === undefined ? '' : record[header];
  }));
}

function activeRows_(sheetName) {
  return getRows_(getSheet_(sheetName)).filter(function (row) { return row.Is_Deleted !== true && row.Is_Deleted !== 'TRUE'; });
}

function getConfig_(key, fallback) {
  const row = getRows_(getSheet_('App_Config')).find(function (item) { return item.Key === key; });
  return row ? String(row.Value) : fallback;
}

function setConfig_(key, value) {
  const sheet = getSheet_('App_Config');
  const rows = getRows_(sheet);
  const index = rows.findIndex(function (row) { return row.Key === key; });
  if (index < 0) sheet.appendRow([key, value]);
  else sheet.getRange(index + 2, 2).setValue(value);
}
