const SHEET_NAME = 'AppSheet資料庫';

/**
 * 網頁版 & iOS App JSON API 共用入口
 * - 一般開啟網址：回傳原本的 Index.html 網頁版（完全向下相容）
 * - ?action=list：回傳所有餐廳 JSON，供 iOS App 讀取
 * - ?action=ping：測試 API 連線狀態
 */
function doGet(e) {
  const action = e && e.parameter ? e.parameter.action : '';

  if (action === 'ping') {
    return jsonResponse_({
      success: true,
      app: '安安吃貨大全',
      version: '2.0'
    });
  }

  if (action === 'list') {
    try {
      return jsonResponse_({
        success: true,
        updatedAt: new Date().toISOString(),
        list: getRestaurants()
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
 * iOS App 寫入端點（新增、編輯、刪除）
 * 使用 text/plain 傳送 JSON 字串以避免 CORS 預檢問題
 */
function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const body = JSON.parse(raw);
    const action = body.action || '';

    if (action === 'save') {
      const result = saveRestaurant(body.payload || {});
      return jsonResponse_(result);
    }

    if (action === 'delete') {
      const result = deleteRestaurant(body.rowNumber, body.id);
      return jsonResponse_(result);
    }

    if (action === 'list') {
      return jsonResponse_({
        success: true,
        updatedAt: new Date().toISOString(),
        list: getRestaurants()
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
    .addToUi();
}

// 讀取所有餐廳資料
function getRestaurants() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) throw new Error('找不到工作表：' + SHEET_NAME);

  const data = sheet.getDataRange().getValues();
  const list = [];

  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    if (!row[1]) continue; // 略過無店名之空列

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

// 新增或更新餐廳紀錄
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
      list: getRestaurants()
    };
  } finally {
    lock.releaseLock();
  }
}

// 刪除餐廳紀錄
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
      list: getRestaurants()
    };
  } finally {
    lock.releaseLock();
  }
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

// 若試算表被重新排序過，優先以 餐廳ID 精準定位列號，避免誤改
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
