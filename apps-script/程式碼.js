const SHEET_NAME = 'AppSheet資料庫';
const VISITS_SHEET_NAME = '造訪紀錄';
const ELECTRICITY_SHEET_NAME = '電費';
const ELECTRICITY_UNIT_PRICE = 5;
const CLEANING_SHEET_NAME = '清洗提醒';
const PHOTO_FOLDER_NAME = '安安吃貨大全_照片';

const DEFAULT_CLEANING_ITEMS = [
  { name: '睡覺枕頭套', cycleDays: 7 },
  { name: '床單', cycleDays: 14 },
  { name: '沙發上的枕頭套', cycleDays: 20 },
  { name: '阿賢賢的被被', cycleDays: 25 },
  { name: '阿安安的被被', cycleDays: 25 },
  { name: '沙發套', cycleDays: 30 },
  { name: '勁柴', cycleDays: 30 },
  { name: '栗ちゃん', cycleDays: 30 },
  { name: 'タコピー', cycleDays: 30 },
  { name: '鮑勃', cycleDays: 15 }
];

/**
 * 網頁版 & iOS App JSON API 共用入口
 * - 一般開啟網址：回傳原本的 Index.html 網頁版（向下相容）
 * - ?action=list：回傳所有餐廳 + 所有造訪紀錄 JSON，供 iOS App / GitHub Pages 讀取
 * - ?action=visits&restaurantId=R001：讀取單一餐廳造訪紀錄
 * - ?action=ping：測試 API 連線狀態
 */
function doGet(e) {
  const action = e && e.parameter ? e.parameter.action : '';

  if (action === 'ping') {
    return jsonResponse_({
      success: true,
      app: '安安吃貨大全',
      version: '5.0',
      supportsVisits: true,
      supportsElectricity: true,
      supportsCleaning: true
    });
  }

  if (action === 'list') {
    try {
      return jsonResponse_({
        success: true,
        updatedAt: new Date().toISOString(),
        list: getRestaurants(),
        visits: getAllVisits(),
        electricity: getElectricityRecords(),
        cleaning: getCleaningItems()
      });
    } catch (err) {
      return jsonResponse_({
        success: false,
        error: err.message || String(err)
      });
    }
  }

  if (action === 'electricity') {
    try {
      return jsonResponse_({
        success: true,
        updatedAt: new Date().toISOString(),
        electricity: getElectricityRecords()
      });
    } catch (err) {
      return jsonResponse_({
        success: false,
        error: err.message || String(err)
      });
    }
  }

  if (action === 'cleaning') {
    try {
      return jsonResponse_({
        success: true,
        updatedAt: new Date().toISOString(),
        cleaning: getCleaningItems()
      });
    } catch (err) {
      return jsonResponse_({
        success: false,
        error: err.message || String(err)
      });
    }
  }

  if (action === 'visits') {
    try {
      const restaurantId = e.parameter.restaurantId || '';
      return jsonResponse_({
        success: true,
        updatedAt: new Date().toISOString(),
        visits: getAllVisits(restaurantId)
      });
    } catch (err) {
      return jsonResponse_({
        success: false,
        error: err.message || String(err)
      });
    }
  }

  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('安安吃貨大全')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * iOS App / 網頁端寫入端點（餐廳 CRUD + 造訪紀錄與照片上傳）
 * 使用 text/plain 傳送 JSON 字串以避免 CORS 預檢問題
 */
function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const body = JSON.parse(raw);
    const action = body.action || '';

    if (action === 'save') {
      return jsonResponse_(saveRestaurant(body.payload || {}));
    }

    if (action === 'delete') {
      return jsonResponse_(deleteRestaurant(body.rowNumber, body.id));
    }

    if (action === 'saveVisit') {
      return jsonResponse_(saveVisit(body.payload || {}));
    }

    if (action === 'deleteVisit') {
      return jsonResponse_(deleteVisit(body.visitId));
    }

    if (action === 'saveElectricity') {
      return jsonResponse_(saveElectricityRecord(body.payload || {}));
    }

    if (action === 'deleteElectricity') {
      return jsonResponse_(deleteElectricityRecord(body.rowNumber, body.date));
    }

    if (action === 'saveCleaningItem') {
      return jsonResponse_(saveCleaningItem(body.payload || {}));
    }

    if (action === 'markCleaned') {
      return jsonResponse_(markCleaningItemDone(body.payload || {}));
    }

    if (action === 'deleteCleaningItem') {
      return jsonResponse_(deleteCleaningItem(body.id));
    }

    if (action === 'list') {
      return jsonResponse_({
        success: true,
        updatedAt: new Date().toISOString(),
        list: getRestaurants(),
        visits: getAllVisits(),
        electricity: getElectricityRecords(),
        cleaning: getCleaningItems()
      });
    }

    return jsonResponse_({
      success: false,
      error: '未知的操作類型：' + action
    });
  } catch (err) {
    return jsonResponse_({
      success: false,
      error: err.message || String(err)
    });
  }
}

// 試算表開啟時建立自訂工具選單
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('🍜 吃貨工具')
    .addItem('依地區與綜合評分自動排序', 'sortDatabaseSheet')
    .addItem('初始化造訪紀錄工作表與照片資料夾', 'authorizeDriveAndInit')
    .addToUi();
}

/**
 * 可在 Apps Script 編輯器手動執行一次，建立「造訪紀錄」工作表與 Google Drive 照片資料夾並完成授權
 */
function authorizeDriveAndInit() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureVisitsSheet_(ss);
  const folder = getOrCreatePhotoFolder_();
  Logger.log('已初始化造訪紀錄分頁與照片資料夾：' + folder.getName() + ' (' + folder.getId() + ')');
}

// ===== 餐廳 CRUD =====

function getRestaurants() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) throw new Error('找不到工作表：' + SHEET_NAME);

  const data = sheet.getDataRange().getValues();
  const list = [];

  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    if (!row[1]) continue;

    const anan = parseScore_(row[4]);
    const axian = parseScore_(row[5]);
    let avg = parseScore_(row[6]);

    if (avg === null) {
      const valid = [anan, axian].filter(v => v !== null);
      if (valid.length > 0) {
        avg = Math.round((valid.reduce((a, b) => a + b, 0) / valid.length) * 100) / 100;
      }
    }

    list.push({
      rowNumber: i + 1,
      id: String(row[0] || ''),
      name: String(row[1] || ''),
      region: String(row[2] || '其他'),
      cuisine: String(row[3] || '小吃/麵食'),
      anan: anan,
      axian: axian,
      avg: avg,
      status: String(row[7] || '已吃過'),
      address: String(row[8] || ''),
      photo: String(row[9] || ''),
      note: String(row[10] || '')
    });
  }
  return list;
}

function saveRestaurant(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(SHEET_NAME);
    if (!sheet) throw new Error('找不到工作表：' + SHEET_NAME);

    const ananVal = (payload.anan === null || payload.anan === '' || payload.anan === undefined) ? '' : Number(payload.anan);
    const axianVal = (payload.axian === null || payload.axian === '' || payload.axian === undefined) ? '' : Number(payload.axian);

    const targetRow = resolveTargetRow_(sheet, payload.rowNumber, payload.id);

    if (targetRow) {
      sheet.getRange(targetRow, 2, 1, 5).setValues([[
        String(payload.name || '').trim(),
        payload.region || '台南',
        payload.cuisine || '小吃/麵食',
        ananVal,
        axianVal
      ]]);
      sheet.getRange(targetRow, 7).setFormula(`=IFERROR(AVERAGE(E${targetRow}:F${targetRow}), "")`);
      sheet.getRange(targetRow, 8, 1, 4).setValues([[
        payload.status || '已吃過',
        String(payload.address || '').trim(),
        payload.photo || '',
        String(payload.note || '').trim()
      ]]);
    } else {
      const lastRow = sheet.getLastRow();
      const newRow = lastRow + 1;
      const nextId = generateNextId_(sheet);

      sheet.getRange(newRow, 1, 1, 6).setValues([[
        nextId,
        String(payload.name || '').trim(),
        payload.region || '台南',
        payload.cuisine || '小吃/麵食',
        ananVal,
        axianVal
      ]]);
      sheet.getRange(newRow, 7).setFormula(`=IFERROR(AVERAGE(E${newRow}:F${newRow}), "")`);
      sheet.getRange(newRow, 8, 1, 4).setValues([[
        payload.status || '已吃過',
        String(payload.address || '').trim(),
        payload.photo || '',
        String(payload.note || '').trim()
      ]]);
    }

    SpreadsheetApp.flush();
    return {
      success: true,
      updatedAt: new Date().toISOString(),
      list: getRestaurants(),
      visits: getAllVisits()
    };
  } finally {
    lock.releaseLock();
  }
}

function deleteRestaurant(rowNumber, id) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(SHEET_NAME);
    if (!sheet) throw new Error('找不到工作表：' + SHEET_NAME);

    const targetRow = resolveTargetRow_(sheet, rowNumber, id);
    if (targetRow && targetRow >= 2 && targetRow <= sheet.getLastRow()) {
      sheet.deleteRow(targetRow);
    }
    SpreadsheetApp.flush();
    return {
      success: true,
      updatedAt: new Date().toISOString(),
      list: getRestaurants(),
      visits: getAllVisits()
    };
  } finally {
    lock.releaseLock();
  }
}

// ===== 造訪紀錄（日期 / 照片 / 消費金額 / 單次備註） =====

function getAllVisits(filterRestaurantId) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(VISITS_SHEET_NAME);
  if (!sheet) return [];

  const data = sheet.getDataRange().getValues();
  const tz = ss.getSpreadsheetTimeZone() || 'Asia/Taipei';
  const visits = [];

  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    if (!row[0] && !row[1]) continue;

    const rId = String(row[1] || '');
    if (filterRestaurantId && rId !== String(filterRestaurantId)) continue;

    let visitDate = '';
    if (row[3] instanceof Date) {
      visitDate = Utilities.formatDate(row[3], tz, 'yyyy-MM-dd');
    } else {
      visitDate = String(row[3] || '').trim();
    }

    let amount = null;
    if (row[4] !== '' && row[4] !== null && row[4] !== undefined) {
      const n = Number(row[4]);
      if (!isNaN(n)) amount = n;
    }

    let photos = [];
    if (row[5]) {
      try {
        const parsed = JSON.parse(String(row[5]));
        if (Array.isArray(parsed)) {
          photos = parsed.map(p => {
            if (typeof p === 'string') return { id: '', url: p };
            return { id: String(p.id || ''), url: String(p.url || '') };
          }).filter(p => p.url);
        }
      } catch (_) {
        const rawUrl = String(row[5]).trim();
        if (rawUrl) photos = [{ id: '', url: rawUrl }];
      }
    }

    let createdAt = '';
    if (row[7] instanceof Date) {
      createdAt = row[7].toISOString();
    } else {
      createdAt = String(row[7] || '');
    }

    visits.push({
      visitId: String(row[0] || ''),
      restaurantId: rId,
      restaurantName: String(row[2] || ''),
      visitDate: visitDate,
      amount: amount,
      photos: photos,
      note: String(row[6] || ''),
      createdAt: createdAt
    });
  }

  // 依造訪日期由新到舊排序，同天則依建立時間由新到舊
  visits.sort((a, b) => {
    const dCmp = (b.visitDate || '').localeCompare(a.visitDate || '');
    if (dCmp !== 0) return dCmp;
    return (b.createdAt || '').localeCompare(a.createdAt || '');
  });

  return visits;
}

function saveVisit(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ensureVisitsSheet_(ss);

    const restaurantId = String(payload.restaurantId || '').trim();
    const restaurantName = String(payload.restaurantName || '').trim();
    if (!restaurantId && !restaurantName) {
      throw new Error('缺少餐廳識別資訊');
    }

    const tz = ss.getSpreadsheetTimeZone() || 'Asia/Taipei';
    const visitDate = String(payload.visitDate || '').trim() || Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
    const amountVal = (payload.amount === null || payload.amount === '' || payload.amount === undefined)
      ? ''
      : Number(payload.amount);
    const noteVal = String(payload.note || '').trim();

    // 保留既有的照片
    const keptPhotos = Array.isArray(payload.existingPhotos)
      ? payload.existingPhotos.map(p => ({ id: String(p.id || ''), url: String(p.url || '') })).filter(p => p.url)
      : [];

    // 上傳新照片到 Google Drive
    const newPhotos = Array.isArray(payload.newPhotos) ? payload.newPhotos : [];
    const uploadedPhotos = [];
    if (newPhotos.length > 0) {
      const folder = getOrCreatePhotoFolder_();
      newPhotos.forEach((photoObj, idx) => {
        if (!photoObj || !photoObj.dataUrl) return;
        const uploaded = uploadBase64PhotoToDrive_(
          folder,
          photoObj.dataUrl,
          `${restaurantId || 'R'}_${visitDate}_${Date.now()}_${idx + 1}.jpg`
        );
        if (uploaded) uploadedPhotos.push(uploaded);
      });
    }

    const finalPhotos = keptPhotos.concat(uploadedPhotos);
    const photosJson = JSON.stringify(finalPhotos);

    const visitId = String(payload.visitId || '').trim();
    let existingRow = null;
    let previousPhotos = [];

    if (visitId) {
      const lastRow = sheet.getLastRow();
      if (lastRow >= 2) {
        const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
        for (let i = 0; i < ids.length; i++) {
          if (String(ids[i][0] || '') === visitId) {
            existingRow = i + 2;
            break;
          }
        }
      }
    }

    if (existingRow) {
      try {
        const prevRaw = sheet.getRange(existingRow, 6).getValue();
        if (prevRaw) previousPhotos = JSON.parse(String(prevRaw));
      } catch (_) {}

      const dateCell = sheet.getRange(existingRow, 4);
      dateCell.setNumberFormat('@');
      sheet.getRange(existingRow, 2, 1, 6).setValues([[
        restaurantId,
        restaurantName,
        visitDate,
        amountVal,
        photosJson,
        noteVal
      ]]);

      // 若編輯時有移除舊照片，將對應檔案移至雲端垃圾桶
      const keptIds = new Set(finalPhotos.map(p => p.id).filter(Boolean));
      if (Array.isArray(previousPhotos)) {
        previousPhotos.forEach(p => {
          if (p && p.id && !keptIds.has(p.id)) {
            trashDriveFileQuietly_(p.id);
          }
        });
      }
    } else {
      const newRow = sheet.getLastRow() + 1;
      const nextVisitId = generateNextVisitId_(sheet);
      const nowIso = new Date().toISOString();

      sheet.getRange(newRow, 4).setNumberFormat('@');
      sheet.getRange(newRow, 1, 1, 8).setValues([[
        nextVisitId,
        restaurantId,
        restaurantName,
        visitDate,
        amountVal,
        photosJson,
        noteVal,
        nowIso
      ]]);
    }

    SpreadsheetApp.flush();
    return {
      success: true,
      updatedAt: new Date().toISOString(),
      visits: getAllVisits()
    };
  } finally {
    lock.releaseLock();
  }
}

function deleteVisit(visitId) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(VISITS_SHEET_NAME);
    if (!sheet) {
      return { success: true, updatedAt: new Date().toISOString(), visits: [] };
    }

    const lastRow = sheet.getLastRow();
    if (lastRow >= 2 && visitId) {
      const rows = sheet.getRange(2, 1, lastRow - 1, 6).getValues();
      for (let i = 0; i < rows.length; i++) {
        if (String(rows[i][0] || '') === String(visitId)) {
          // 將該次紀錄的照片安全移到 Drive 垃圾桶（30 天內可還原）
          try {
            const photos = JSON.parse(String(rows[i][5] || '[]'));
            if (Array.isArray(photos)) {
              photos.forEach(p => {
                if (p && p.id) trashDriveFileQuietly_(p.id);
              });
            }
          } catch (_) {}

          sheet.deleteRow(i + 2);
          break;
        }
      }
    }

    SpreadsheetApp.flush();
    return {
      success: true,
      updatedAt: new Date().toISOString(),
      visits: getAllVisits()
    };
  } finally {
    lock.releaseLock();
  }
}

// ===== 電費紀錄（每日電表度數 / 固定每度 NT$5） =====

function getElectricityRecords() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(ELECTRICITY_SHEET_NAME);
  if (!sheet) return [];

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  const tz = ss.getSpreadsheetTimeZone() || 'Asia/Taipei';
  const rows = sheet.getRange(2, 1, lastRow - 1, 5).getValues();
  const records = [];
  let prevMeter = null;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const dateStr = normalizeSheetDate_(row[0], tz);
    const meterNum = parseScore_(row[2]);
    if (!dateStr || meterNum === null) continue;

    const isBaseline = prevMeter === null;
    const kwh = isBaseline ? null : Math.max(0, Math.round((meterNum - prevMeter) * 100) / 100);
    const cost = isBaseline ? null : Math.round(kwh * ELECTRICITY_UNIT_PRICE * 100) / 100;

    records.push({
      rowNumber: i + 2,
      date: dateStr,
      weekday: String(row[1] || getWeekdayZh_(dateStr)),
      meter: meterNum,
      kwh: kwh,
      cost: cost,
      isBaseline: isBaseline
    });

    prevMeter = meterNum;
  }

  return records;
}

function saveElectricityRecord(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(ELECTRICITY_SHEET_NAME);
    if (!sheet) throw new Error('找不到工作表：' + ELECTRICITY_SHEET_NAME);

    const tz = ss.getSpreadsheetTimeZone() || 'Asia/Taipei';
    const dateStr = normalizeSheetDate_(payload.date, tz) || Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
    const meterNum = Number(payload.meter);
    if (isNaN(meterNum) || meterNum <= 0) {
      throw new Error('請輸入正確的電表度數');
    }

    const parts = dateStr.split('-').map(Number);
    const dateObj = new Date(parts[0], parts[1] - 1, parts[2]);

    const lastRow = sheet.getLastRow();
    let existingRow = null;
    let insertBeforeRow = null;

    if (lastRow >= 2) {
      const colA = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < colA.length; i++) {
        const rDate = normalizeSheetDate_(colA[i][0], tz);
        if (!rDate) continue;
        if (rDate === dateStr) {
          existingRow = i + 2;
          break;
        }
        if (insertBeforeRow === null && rDate > dateStr) {
          insertBeforeRow = i + 2;
        }
      }
    }

    let targetRow;
    if (existingRow) {
      targetRow = existingRow;
      sheet.getRange(targetRow, 1).setValue(dateObj);
      sheet.getRange(targetRow, 3).setValue(meterNum);
      applyElectricityRowFormulas_(sheet, targetRow);
    } else if (insertBeforeRow) {
      sheet.insertRowBefore(insertBeforeRow);
      targetRow = insertBeforeRow;
      sheet.getRange(targetRow, 1).setValue(dateObj);
      sheet.getRange(targetRow, 3).setValue(meterNum);
      copyElectricityRowFormat_(sheet, targetRow + 1, targetRow);
      applyElectricityRowFormulas_(sheet, targetRow);
      applyElectricityRowFormulas_(sheet, targetRow + 1);
    } else {
      targetRow = Math.max(2, lastRow + 1);
      sheet.getRange(targetRow, 1).setValue(dateObj);
      sheet.getRange(targetRow, 3).setValue(meterNum);
      if (targetRow > 2) {
        copyElectricityRowFormat_(sheet, targetRow - 1, targetRow);
      }
      applyElectricityRowFormulas_(sheet, targetRow);
    }

    SpreadsheetApp.flush();
    return {
      success: true,
      updatedAt: new Date().toISOString(),
      electricity: getElectricityRecords()
    };
  } finally {
    lock.releaseLock();
  }
}

function deleteElectricityRecord(rowNumber, dateStr) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(ELECTRICITY_SHEET_NAME);
    if (!sheet) throw new Error('找不到工作表：' + ELECTRICITY_SHEET_NAME);

    const tz = ss.getSpreadsheetTimeZone() || 'Asia/Taipei';
    const lastRow = sheet.getLastRow();
    let targetRow = null;

    if (dateStr && lastRow >= 2) {
      const norm = normalizeSheetDate_(dateStr, tz);
      const colA = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < colA.length; i++) {
        if (normalizeSheetDate_(colA[i][0], tz) === norm) {
          targetRow = i + 2;
          break;
        }
      }
    }

    if (!targetRow && rowNumber) {
      const r = Number(rowNumber);
      if (r >= 2 && r <= lastRow) targetRow = r;
    }

    if (targetRow && targetRow >= 2 && targetRow <= sheet.getLastRow()) {
      sheet.deleteRow(targetRow);
      // 修復下方上移那一列的公式，避免產生 #REF!
      if (targetRow <= sheet.getLastRow()) {
        applyElectricityRowFormulas_(sheet, targetRow);
      }
    }

    SpreadsheetApp.flush();
    return {
      success: true,
      updatedAt: new Date().toISOString(),
      electricity: getElectricityRecords()
    };
  } finally {
    lock.releaseLock();
  }
}

function applyElectricityRowFormulas_(sheet, rowNum) {
  if (rowNum < 2) return;
  sheet.getRange(rowNum, 2).setFormula(`=CHOOSE(WEEKDAY(A${rowNum},1), "日", "一", "二", "三", "四", "五", "六")`);
  if (rowNum === 2) {
    sheet.getRange(rowNum, 4, 1, 2).clearContent();
  } else {
    sheet.getRange(rowNum, 4).setFormula(`=IF(C${rowNum}-C${rowNum - 1}<=0, "", C${rowNum}-C${rowNum - 1})`);
    sheet.getRange(rowNum, 5).setFormula(`=IF(D${rowNum}*${ELECTRICITY_UNIT_PRICE}<=0, "", D${rowNum}*${ELECTRICITY_UNIT_PRICE})`);
  }
}

function copyElectricityRowFormat_(sheet, sourceRow, targetRow) {
  if (sourceRow < 2 || targetRow < 2) return;
  try {
    sheet.getRange(sourceRow, 1, 1, 5).copyTo(
      sheet.getRange(targetRow, 1, 1, 5),
      SpreadsheetApp.CopyPasteType.PASTE_FORMAT,
      false
    );
  } catch (_) {}
}

function normalizeSheetDate_(val, tz) {
  if (!val) return '';
  if (val instanceof Date) {
    return Utilities.formatDate(val, tz || 'Asia/Taipei', 'yyyy-MM-dd');
  }
  const s = String(val).trim();
  const m = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  if (m) {
    return `${m[1]}-${String(Number(m[2])).padStart(2, '0')}-${String(Number(m[3])).padStart(2, '0')}`;
  }
  return '';
}

function getWeekdayZh_(dateStr) {
  const parts = String(dateStr).split('-').map(Number);
  if (parts.length !== 3) return '';
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return ['日', '一', '二', '三', '四', '五', '六'][d.getDay()] || '';
}

// ===== 清洗提醒（動態依實際清洗日推算下次週期） =====

function ensureCleaningSheet_(ss) {
  let sheet = ss.getSheetByName(CLEANING_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(CLEANING_SHEET_NAME);
    const headers = [['物品ID', '物品名稱', '清洗週期(天)', '上次清洗日期', '下次建議清洗', '累計次數', '清洗紀錄JSON']];
    sheet.getRange(1, 1, 1, 7).setValues(headers);
    sheet.getRange(1, 1, 1, 7)
      .setFontWeight('bold')
      .setBackground('#4b89a8')
      .setFontColor('#ffffff');
    sheet.setFrozenRows(1);
    sheet.getRange('D:E').setNumberFormat('@');

    // 初始化預設 10 項房間用品（尚未開始計時）
    const seedRows = DEFAULT_CLEANING_ITEMS.map((item, idx) => {
      const r = idx + 2;
      const id = 'C' + String(idx + 1).padStart(3, '0');
      return [
        id,
        item.name,
        item.cycleDays,
        '',
        `=IF(D${r}="", "", TEXT(DATEVALUE(D${r})+C${r}, "yyyy-mm-dd"))`,
        0,
        '[]'
      ];
    });
    sheet.getRange(2, 1, seedRows.length, 7).setValues(seedRows);
    SpreadsheetApp.flush();
  }
  return sheet;
}

function getCleaningItems() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ensureCleaningSheet_(ss);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  const tz = ss.getSpreadsheetTimeZone() || 'Asia/Taipei';
  const rows = sheet.getRange(2, 1, lastRow - 1, 7).getValues();
  const items = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const name = String(row[1] || '').trim();
    if (!name) continue;

    const id = String(row[0] || ('C' + String(i + 1).padStart(3, '0')));
    const cycleDays = Math.max(1, Number(row[2]) || 7);
    const lastWashedDate = normalizeSheetDate_(row[3], tz);
    const nextDueDate = lastWashedDate ? addDaysToDateStr_(lastWashedDate, cycleDays) : '';

    let history = [];
    if (row[6]) {
      try {
        const parsed = JSON.parse(String(row[6]));
        if (Array.isArray(parsed)) {
          history = parsed.map(d => normalizeSheetDate_(d, tz)).filter(Boolean);
        }
      } catch (_) {}
    }

    const washCount = Math.max(Number(row[5]) || 0, history.length);

    items.push({
      rowNumber: i + 2,
      id: id,
      name: name,
      cycleDays: cycleDays,
      lastWashedDate: lastWashedDate,
      nextDueDate: nextDueDate,
      washCount: washCount,
      history: history
    });
  }

  return items;
}

function saveCleaningItem(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ensureCleaningSheet_(ss);
    const tz = ss.getSpreadsheetTimeZone() || 'Asia/Taipei';

    const name = String(payload.name || '').trim();
    const cycleDays = Math.max(1, Math.round(Number(payload.cycleDays) || 0));
    if (!name) throw new Error('請輸入物品名稱');
    if (!cycleDays || cycleDays < 1) throw new Error('請輸入正確的清洗週期天數');

    const lastWashedInput = payload.lastWashedDate ? normalizeSheetDate_(payload.lastWashedDate, tz) : '';
    const itemId = String(payload.id || '').trim();
    const targetRow = findCleaningRowById_(sheet, itemId);

    if (targetRow) {
      const existingRow = sheet.getRange(targetRow, 1, 1, 7).getValues()[0];
      let history = [];
      try {
        const parsed = JSON.parse(String(existingRow[6] || '[]'));
        if (Array.isArray(parsed)) history = parsed.map(d => normalizeSheetDate_(d, tz)).filter(Boolean);
      } catch (_) {}

      let washCount = Number(existingRow[5]) || 0;
      const prevDate = normalizeSheetDate_(existingRow[3], tz);

      if (payload.clearLastWashed) {
        history = [];
        washCount = 0;
      } else if (lastWashedInput && lastWashedInput !== prevDate) {
        if (history.length > 0 && history[0] === prevDate) {
          history[0] = lastWashedInput;
        } else if (!history.includes(lastWashedInput)) {
          history.unshift(lastWashedInput);
        }
        history = Array.from(new Set(history)).sort((a, b) => b.localeCompare(a)).slice(0, 30);
        washCount = Math.max(washCount, history.length);
      }

      const finalLastDate = payload.clearLastWashed ? '' : lastWashedInput;
      sheet.getRange(targetRow, 4, 1, 2).setNumberFormat('@');
      sheet.getRange(targetRow, 2, 1, 6).setValues([[
        name,
        cycleDays,
        finalLastDate,
        `=IF(D${targetRow}="", "", TEXT(DATEVALUE(D${targetRow})+C${targetRow}, "yyyy-mm-dd"))`,
        washCount,
        JSON.stringify(history)
      ]]);
    } else {
      const newRow = sheet.getLastRow() + 1;
      const nextId = generateNextCleaningId_(sheet);
      const history = lastWashedInput ? [lastWashedInput] : [];
      const washCount = history.length;

      sheet.getRange(newRow, 4, 1, 2).setNumberFormat('@');
      sheet.getRange(newRow, 1, 1, 7).setValues([[
        nextId,
        name,
        cycleDays,
        lastWashedInput,
        `=IF(D${newRow}="", "", TEXT(DATEVALUE(D${newRow})+C${newRow}, "yyyy-mm-dd"))`,
        washCount,
        JSON.stringify(history)
      ]]);
    }

    SpreadsheetApp.flush();
    return {
      success: true,
      updatedAt: new Date().toISOString(),
      cleaning: getCleaningItems()
    };
  } finally {
    lock.releaseLock();
  }
}

function markCleaningItemDone(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ensureCleaningSheet_(ss);
    const tz = ss.getSpreadsheetTimeZone() || 'Asia/Taipei';

    const itemId = String(payload.id || '').trim();
    const targetRow = findCleaningRowById_(sheet, itemId);
    if (!targetRow) throw new Error('找不到該清洗項目');

    const washedDate = normalizeSheetDate_(payload.date, tz) || Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
    const existingRow = sheet.getRange(targetRow, 1, 1, 7).getValues()[0];

    let history = [];
    try {
      const parsed = JSON.parse(String(existingRow[6] || '[]'));
      if (Array.isArray(parsed)) history = parsed.map(d => normalizeSheetDate_(d, tz)).filter(Boolean);
    } catch (_) {}

    if (!history.includes(washedDate)) {
      history.unshift(washedDate);
    }
    history = Array.from(new Set(history)).sort((a, b) => b.localeCompare(a)).slice(0, 30);

    // 以最新一次實際清洗日作為推算下一次週期的基準
    const latestWashed = history[0] || washedDate;
    const prevCount = Number(existingRow[5]) || 0;
    const washCount = Math.max(prevCount + (existingRow[3] === washedDate ? 0 : 1), history.length);

    sheet.getRange(targetRow, 4, 1, 2).setNumberFormat('@');
    sheet.getRange(targetRow, 4, 1, 4).setValues([[
      latestWashed,
      `=IF(D${targetRow}="", "", TEXT(DATEVALUE(D${targetRow})+C${targetRow}, "yyyy-mm-dd"))`,
      washCount,
      JSON.stringify(history)
    ]]);

    SpreadsheetApp.flush();
    return {
      success: true,
      updatedAt: new Date().toISOString(),
      cleaning: getCleaningItems()
    };
  } finally {
    lock.releaseLock();
  }
}

function deleteCleaningItem(id) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);

  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(CLEANING_SHEET_NAME);
    if (!sheet) {
      return { success: true, updatedAt: new Date().toISOString(), cleaning: [] };
    }

    const targetRow = findCleaningRowById_(sheet, id);
    if (targetRow && targetRow >= 2 && targetRow <= sheet.getLastRow()) {
      sheet.deleteRow(targetRow);
      // 修正下方列號位移後的公式參照
      const lastRow = sheet.getLastRow();
      for (let r = targetRow; r <= lastRow; r++) {
        sheet.getRange(r, 5).setFormula(`=IF(D${r}="", "", TEXT(DATEVALUE(D${r})+C${r}, "yyyy-mm-dd"))`);
      }
    }

    SpreadsheetApp.flush();
    return {
      success: true,
      updatedAt: new Date().toISOString(),
      cleaning: getCleaningItems()
    };
  } finally {
    lock.releaseLock();
  }
}

function findCleaningRowById_(sheet, id) {
  if (!id) return null;
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0] || '') === String(id)) return i + 2;
  }
  return null;
}

function generateNextCleaningId_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return 'C001';
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues().flat();
  let maxNum = 0;
  ids.forEach(id => {
    const m = String(id).match(/C(\d+)/i);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  });
  return 'C' + String(maxNum + 1).padStart(3, '0');
}

function addDaysToDateStr_(dateStr, days) {
  const parts = String(dateStr).split('-').map(Number);
  if (parts.length !== 3) return '';
  const d = new Date(parts[0], parts[1] - 1, parts[2] + Number(days || 0));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ===== 工具函式 =====

function ensureVisitsSheet_(ss) {
  let sheet = ss.getSheetByName(VISITS_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(VISITS_SHEET_NAME);
    const headers = [['紀錄ID', '餐廳ID', '店名', '造訪日期', '消費金額', '照片JSON', '備註', '建立時間']];
    sheet.getRange(1, 1, 1, 8).setValues(headers);
    sheet.getRange(1, 1, 1, 8)
      .setFontWeight('bold')
      .setBackground('#d96b43')
      .setFontColor('#ffffff');
    sheet.setFrozenRows(1);
    sheet.getRange('D:D').setNumberFormat('@');
  }
  return sheet;
}

function getOrCreatePhotoFolder_() {
  const folders = DriveApp.getFoldersByName(PHOTO_FOLDER_NAME);
  if (folders.hasNext()) {
    return folders.next();
  }
  return DriveApp.createFolder(PHOTO_FOLDER_NAME);
}

function uploadBase64PhotoToDrive_(folder, dataUrl, fileName) {
  const match = String(dataUrl).match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  const mimeType = match ? match[1] : 'image/jpeg';
  const base64Data = match ? match[2] : String(dataUrl);
  const bytes = Utilities.base64Decode(base64Data);
  const blob = Utilities.newBlob(bytes, mimeType, fileName);

  const file = folder.createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

  const fileId = file.getId();
  return {
    id: fileId,
    url: `https://lh3.googleusercontent.com/d/${fileId}=w1200`
  };
}

function trashDriveFileQuietly_(fileId) {
  try {
    DriveApp.getFileById(fileId).setTrashed(true);
  } catch (_) {}
}

function generateNextVisitId_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return 'V001';
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues().flat();
  let maxNum = 0;
  ids.forEach(id => {
    const match = String(id).match(/V(\d+)/i);
    if (match) {
      const n = parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  });
  return 'V' + String(maxNum + 1).padStart(3, '0');
}

// 試算表端一鍵排序（先依地區，再依綜合評分由高到低）
function sortDatabaseSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAME);
  const lastRow = sheet.getLastRow();
  if (lastRow <= 2) return;

  sheet.getRange(2, 1, lastRow - 1, 11).sort([
    { column: 3, ascending: true },
    { column: 7, ascending: false }
  ]);
}

function resolveTargetRow_(sheet, rowNumber, id) {
  const lastRow = sheet.getLastRow();
  const r = Number(rowNumber);

  if (id) {
    if (r >= 2 && r <= lastRow) {
      const currentId = String(sheet.getRange(r, 1).getValue() || '');
      if (currentId === String(id)) return r;
    }
    if (lastRow >= 2) {
      const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < ids.length; i++) {
        if (String(ids[i][0] || '') === String(id)) {
          return i + 2;
        }
      }
    }
  }

  if (r >= 2 && r <= lastRow) return r;
  return null;
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function parseScore_(val) {
  if (val === '' || val === null || val === undefined) return null;
  const num = Number(val);
  return isNaN(num) ? null : num;
}

function generateNextId_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return 'R001';
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues().flat();
  let maxNum = 0;
  ids.forEach(id => {
    const match = String(id).match(/R(\d+)/i);
    if (match) {
      const n = parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  });
  return 'R' + String(maxNum + 1).padStart(3, '0');
}
