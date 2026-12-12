const DEFAULT_API_URL =
  'https://script.google.com/macros/s/AKfycbzYu1csGpyKtwlK9fWJjLv__xq1xbuashcaionHfEVtLKqcyYlRa0lna07ji1NHEDqf3A/exec';

const STORAGE_KEYS = {
  API_URL: 'anan_foodie_api_url_v1',
  MAP_PROVIDER: 'anan_foodie_map_provider_v1',
  CACHE_LIST: 'anan_foodie_cache_list_v1',
  CACHE_VISITS: 'anan_foodie_cache_visits_v1',
  CACHE_TIME: 'anan_foodie_cache_time_v1'
};

const MAX_VISIT_PHOTOS = 6;

const BUILTIN_REGIONS = ['台南', '台中', '綜合(連鎖)', '花蓮', '綠島', '宜蘭', '高雄', '彰化', '台北'];
const BUILTIN_CUISINES = [
  '小吃/麵食',
  '早午餐',
  '日式/咖哩',
  '冰品/甜點/咖啡',
  '泰式/南洋',
  '火鍋/燒肉/Buffet',
  '義式/西式',
  '漢堡/炸物/排餐',
  '健康餐/便當',
  '韓式料理',
  '港式料理'
];

let allRestaurants = [];
let allVisits = [];
// 空 Set 代表「全部」，有值代表複選的地區集合（預設先選台南）
let selectedRegions = new Set(['台南']);
let filteredCache = [];
let currentRandomPick = null;
let currentVisitsRestaurant = null;
let formExistingPhotos = [];
let formNewPhotos = [];
let lightboxPhotos = [];
let lightboxIndex = 0;
let isSyncing = false;
let toastTimer = null;
let lastSliderHapticVal = null;

// ===== Capacitor 原生橋接工具 =====
function getCapPlugins() {
  return (window.Capacitor && window.Capacitor.Plugins) ? window.Capacitor.Plugins : null;
}

async function initNativeIOS() {
  const plugins = getCapPlugins();
  if (!plugins) return;

  try {
    if (plugins.StatusBar) {
      await plugins.StatusBar.setStyle({ style: 'LIGHT' });
    }
  } catch (_) {}

  try {
    if (plugins.SplashScreen) {
      await plugins.SplashScreen.hide();
    }
  } catch (_) {}
}

function hapticImpact(style = 'LIGHT') {
  const plugins = getCapPlugins();
  if (plugins && plugins.Haptics) {
    plugins.Haptics.impact({ style }).catch(() => {});
  }
}

function hapticSelection() {
  const plugins = getCapPlugins();
  if (plugins && plugins.Haptics) {
    plugins.Haptics.selectionChanged().catch(() => {});
  }
}

function hapticNotify(type = 'SUCCESS') {
  const plugins = getCapPlugins();
  if (plugins && plugins.Haptics) {
    plugins.Haptics.notification({ type }).catch(() => {});
  }
}

// ===== 設定與快取 =====
function getApiUrl() {
  return (localStorage.getItem(STORAGE_KEYS.API_URL) || DEFAULT_API_URL).trim();
}

function getMapProvider() {
  return localStorage.getItem(STORAGE_KEYS.MAP_PROVIDER) || 'google';
}

function saveCache(list, isoTime, visits) {
  try {
    localStorage.setItem(STORAGE_KEYS.CACHE_LIST, JSON.stringify(list));
    if (Array.isArray(visits)) {
      localStorage.setItem(STORAGE_KEYS.CACHE_VISITS, JSON.stringify(visits));
    }
    localStorage.setItem(STORAGE_KEYS.CACHE_TIME, isoTime || new Date().toISOString());
  } catch (_) {}
}

function loadCache() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.CACHE_LIST);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch (_) {
    return null;
  }
}

function loadVisitsCache() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.CACHE_VISITS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function formatSyncTime(iso) {
  if (!iso) return '尚未同步';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '剛剛';
  const pad = n => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function updateSyncSubtitle(text) {
  const el = document.getElementById('syncSubtitle');
  if (el) el.textContent = text;
}

function showNotice(title, desc) {
  document.getElementById('noticeTitle').textContent = title;
  document.getElementById('noticeDesc').textContent = desc;
  document.getElementById('noticeBanner').style.display = 'flex';
}

function hideNotice() {
  document.getElementById('noticeBanner').style.display = 'none';
}

function showToast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
}

// ===== Apps Script API 呼叫 =====
async function parseGasJsonResponse(res) {
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const trimmed = text.trim();
  if (trimmed.startsWith('<') || trimmed.toLowerCase().includes('<!doctype html')) {
    const err = new Error('APPS_SCRIPT_HTML_RESPONSE');
    err.code = 'NEED_BACKEND_UPDATE';
    throw err;
  }
  const data = JSON.parse(trimmed);
  if (data && data.success === false) {
    throw new Error(data.error || '試算表回傳錯誤');
  }
  return data;
}

async function fetchRestaurantsFromApi(showFeedback = false) {
  if (isSyncing) return;
  isSyncing = true;
  updateSyncSubtitle('同步 Google 試算表中...');

  try {
    const baseUrl = getApiUrl();
    const sep = baseUrl.includes('?') ? '&' : '?';
    const url = `${baseUrl}${sep}action=list&_t=${Date.now()}`;

    const res = await fetch(url, { method: 'GET', redirect: 'follow' });
    const data = await parseGasJsonResponse(res);

    allRestaurants = Array.isArray(data.list) ? data.list : [];
    if (Array.isArray(data.visits)) {
      allVisits = data.visits;
    }
    const syncTime = data.updatedAt || new Date().toISOString();
    saveCache(allRestaurants, syncTime, allVisits);
    syncDynamicSelectOptions();
    hideNotice();
    updateSyncSubtitle(`已同步 · ${formatSyncTime(syncTime)}`);
    renderList();
    if (currentVisitsRestaurant && document.getElementById('visitsModal').classList.contains('show')) {
      renderVisitsModalContent();
    }

    if (showFeedback) {
      hapticNotify('SUCCESS');
      showToast(`已同步最新資料（共 ${allRestaurants.length} 間）`);
    }
  } catch (err) {
    if (err && err.code === 'NEED_BACKEND_UPDATE') {
      showNotice(
        '請先更新 Apps Script 程式碼',
        '請將專案中的 apps-script/Code.gs 貼回 Google 試算表的 Apps Script 並部署新版本，即可即時讀寫所有資料。'
      );
      updateSyncSubtitle('等待更新 Apps Script API');
      if (allRestaurants.length === 0) {
        document.getElementById('listContainer').innerHTML =
          '<div class="empty-state">請先更新 Apps Script 的 Code.gs 並部署新版本，再下拉畫面即可同步資料 🍜</div>';
      }
    } else {
      const cachedTime = localStorage.getItem(STORAGE_KEYS.CACHE_TIME);
      updateSyncSubtitle(cachedTime ? `離線快取 · ${formatSyncTime(cachedTime)}` : '同步失敗（下拉重試）');
      if (showFeedback) {
        hapticNotify('ERROR');
        showToast('同步失敗：' + (err.message || '請檢查網路或網址'));
      }
      if (allRestaurants.length === 0) {
        document.getElementById('listContainer').innerHTML =
          `<div class="empty-state">無法連線至試算表：${escapeHtml(err.message || '請檢查網路')}<br><br>下拉畫面可重新同步</div>`;
      }
    }
  } finally {
    isSyncing = false;
  }
}

async function postApiAction(body) {
  const res = await fetch(getApiUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(body),
    redirect: 'follow'
  });
  return parseGasJsonResponse(res);
}

// ===== 初始化與下拉重新整理 =====
window.addEventListener('DOMContentLoaded', () => {
  initNativeIOS();

  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      hapticImpact('LIGHT');
      toggleRegion(btn.dataset.region);
    });
  });

  syncRegionTabsUI();
  setupPullToRefresh();
  setupPhotoLightboxEvents();

  // 優先秒開快取資料，背景同步最新 Google 試算表
  const cached = loadCache();
  allVisits = loadVisitsCache();
  if (cached && cached.length > 0) {
    allRestaurants = cached;
    syncDynamicSelectOptions();
    const t = localStorage.getItem(STORAGE_KEYS.CACHE_TIME);
    updateSyncSubtitle(`快取 · ${formatSyncTime(t)}`);
    renderList();
  }

  fetchRestaurantsFromApi(false);
});

function toggleRegion(region) {
  if (region === 'ALL') {
    selectedRegions.clear();
  } else {
    if (selectedRegions.has(region)) {
      selectedRegions.delete(region);
    } else {
      selectedRegions.add(region);
    }
  }
  syncRegionTabsUI();
  renderList();
}

function syncRegionTabsUI() {
  const isAll = selectedRegions.size === 0;
  document.querySelectorAll('.tab-btn').forEach(btn => {
    const reg = btn.dataset.region;
    const baseLabel = btn.dataset.label || reg;
    if (reg === 'ALL') {
      btn.classList.toggle('active', isAll);
      btn.textContent = isAll ? '✓ 全部' : '全部';
    } else {
      const active = !isAll && selectedRegions.has(reg);
      btn.classList.toggle('active', active);
      btn.textContent = active ? `✓ ${baseLabel}` : baseLabel;
    }
  });
}

function matchesSelectedRegions(itemRegion) {
  if (selectedRegions.size === 0) return true;
  for (const reg of selectedRegions) {
    if (reg === '其他縣市') {
      if (!['台南', '台中', '綜合(連鎖)'].includes(itemRegion)) return true;
    } else if (itemRegion === reg) {
      return true;
    }
  }
  return false;
}

function getDefaultFormRegion() {
  const validSpecific = ['台南', '台中', '綜合(連鎖)'];
  for (const reg of selectedRegions) {
    if (validSpecific.includes(reg)) return reg;
  }
  return '台南';
}

function setupPullToRefresh() {
  let startY = 0;
  let pulling = false;
  let readyTriggered = false;
  const threshold = 72;

  const indicator = document.getElementById('ptrIndicator');
  const ptrText = document.getElementById('ptrText');
  const ptrSpinner = document.getElementById('ptrSpinner');

  window.addEventListener('touchstart', e => {
    if (window.scrollY <= 0 && !document.querySelector('.modal-backdrop.show') && !isSyncing) {
      startY = e.touches[0].clientY;
      pulling = true;
      readyTriggered = false;
    }
  }, { passive: true });

  window.addEventListener('touchmove', e => {
    if (!pulling) return;
    const dy = e.touches[0].clientY - startY;
    if (dy <= 10 || window.scrollY > 0) {
      indicator.classList.remove('visible', 'ready');
      return;
    }

    const offset = Math.min(dy * 0.45, 58);
    indicator.classList.add('visible');
    indicator.style.transform = `translateY(${offset - 20}px)`;

    if (dy >= threshold) {
      indicator.classList.add('ready');
      ptrText.textContent = '放開立即同步';
      if (!readyTriggered) {
        readyTriggered = true;
        hapticImpact('LIGHT');
      }
    } else {
      indicator.classList.remove('ready');
      ptrText.textContent = '下拉同步試算表';
    }
  }, { passive: true });

  window.addEventListener('touchend', async () => {
    if (!pulling) return;
    pulling = false;

    if (readyTriggered) {
      indicator.classList.remove('ready');
      indicator.classList.add('refreshing');
      ptrSpinner.textContent = '↻';
      ptrText.textContent = '同步中...';
      indicator.style.transform = 'translateY(14px)';

      await fetchRestaurantsFromApi(true);

      indicator.classList.remove('visible', 'refreshing');
      indicator.style.transform = 'translateY(-24px)';
      ptrSpinner.textContent = '↓';
    } else {
      indicator.classList.remove('visible', 'ready');
      indicator.style.transform = 'translateY(-24px)';
    }
  });
}

// 動態補齊試算表中新增的地區或料理類型選項
function syncDynamicSelectOptions() {
  const cuisineFilter = document.getElementById('cuisineFilter');
  const formCuisine = document.getElementById('fCuisine');
  const formRegion = document.getElementById('fRegion');

  const extraCuisines = new Set(BUILTIN_CUISINES);
  const extraRegions = new Set(BUILTIN_REGIONS);

  allRestaurants.forEach(r => {
    if (r.cuisine) extraCuisines.add(r.cuisine);
    if (r.region) extraRegions.add(r.region);
  });

  const currentCuisineVal = cuisineFilter.value;
  cuisineFilter.innerHTML =
    '<option value="ALL">全部料理類型</option>' +
    Array.from(extraCuisines).map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
  cuisineFilter.value = Array.from(extraCuisines).includes(currentCuisineVal) ? currentCuisineVal : 'ALL';

  formCuisine.innerHTML =
    Array.from(extraCuisines).map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');

  formRegion.innerHTML =
    Array.from(extraRegions).map(reg => `<option value="${escapeHtml(reg)}">${escapeHtml(reg)}</option>`).join('');
}

// ===== 搜尋與篩選 =====
function onSearchInput() {
  const val = document.getElementById('searchInput').value;
  document.getElementById('searchClear').style.display = val ? 'inline-block' : 'none';
  renderList();
}

function clearSearch() {
  hapticImpact('LIGHT');
  document.getElementById('searchInput').value = '';
  document.getElementById('searchClear').style.display = 'none';
  renderList();
}

function onFilterChange() {
  hapticSelection();
  renderList();
}

function onMinScoreChange() {
  const val = Number(document.getElementById('minScoreFilter').value);
  if (val !== lastSliderHapticVal) {
    lastSliderHapticVal = val;
    hapticSelection();
  }

  const label = document.getElementById('minScoreLabel');
  if (val === 0) {
    label.textContent = '不限分數（含未評）';
    label.classList.remove('active-filter');
  } else {
    label.textContent = `只看 ${val.toFixed(1)} 分以上`;
    label.classList.add('active-filter');
  }

  document.querySelectorAll('.quick-score-btn').forEach(btn => {
    btn.classList.toggle('active', Number(btn.dataset.score) === val);
  });

  renderList();
}

function setMinScore(val) {
  hapticImpact('LIGHT');
  document.getElementById('minScoreFilter').value = val;
  onMinScoreChange();
}

// ===== 渲染餐廳列表 =====
function renderList() {
  const q = document.getElementById('searchInput').value.trim().toLowerCase();
  const cuisine = document.getElementById('cuisineFilter').value;
  const status = document.getElementById('statusFilter').value;
  const sort = document.getElementById('sortFilter').value;
  const minScore = Number(document.getElementById('minScoreFilter').value);

  const list = allRestaurants.filter(r => {
    if (!matchesSelectedRegions(r.region)) return false;
    if (cuisine !== 'ALL' && r.cuisine !== cuisine) return false;
    if (status === 'EXCLUDE_ONCE') {
      if (r.status === '一次店') return false;
    } else if (status !== 'ALL') {
      if (r.status !== status) return false;
    }
    if (minScore > 0 && (r.avg === null || r.avg < minScore)) return false;
    if (q) {
      const hay = `${r.name} ${r.cuisine} ${r.note} ${r.region} ${r.status} ${r.address}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  list.sort((a, b) => {
    if (sort === 'anan_desc') return (b.anan ?? -1) - (a.anan ?? -1);
    if (sort === 'axian_desc') return (b.axian ?? -1) - (a.axian ?? -1);
    return (b.avg ?? -1) - (a.avg ?? -1);
  });

  filteredCache = list;
  document.getElementById('resultCount').textContent = `${list.length} 間`;

  const container = document.getElementById('listContainer');
  if (list.length === 0) {
    container.innerHTML = '<div class="empty-state">目前篩選條件下沒有符合的餐廳 🍽️</div>';
    return;
  }

  container.innerHTML = list.map(r => {
    const avgText = r.avg !== null ? Number(r.avg).toFixed(1) : '-';
    const ananText = r.anan !== null ? r.anan : '未評';
    const axianText = r.axian !== null ? r.axian : '未評';
    const isTop = r.avg !== null && r.avg >= 8.5;

    let statusBadge = '';
    if (r.status === '待訪') {
      statusBadge = '<span class="tag wish">待訪</span>';
    } else if (r.status === '一次店') {
      statusBadge = '<span class="tag once">一次店</span>';
    }

    const visitCount = getVisitsForRestaurant(r).length;
    const visitBtnLabel = visitCount > 0 ? `📸 紀錄 (${visitCount})` : '📸 造訪紀錄';
    const visitBtnClass = visitCount > 0 ? 'action-btn has-visits' : 'action-btn';

    return `
      <article class="card">
        <div class="card-main">
          <div>
            <h3 class="card-title">${escapeHtml(r.name)}</h3>
            <div class="tags">
              <span class="tag">${escapeHtml(r.region)}</span>
              <span class="tag">${escapeHtml(r.cuisine)}</span>
              ${statusBadge}
            </div>
            ${r.note ? `<div class="note-text">${escapeHtml(r.note)}</div>` : ''}
          </div>
          <div class="card-actions">
            <button type="button" class="action-btn" onclick="openMapForRow(${r.rowNumber})">📍 地圖</button>
            <button type="button" class="action-btn" onclick="openFormModal(${r.rowNumber})">✏️ 評分/編輯</button>
            <button type="button" class="${visitBtnClass}" onclick="openVisitsModal(${r.rowNumber})">${visitBtnLabel}</button>
          </div>
        </div>
        <div class="score-box ${isTop ? 'top-tier' : ''}">
          <div class="avg-score">${avgText}</div>
          <div class="sub-scores">
            安安 ${ananText}<br>
            賢賢 ${axianText}
          </div>
        </div>
      </article>
    `;
  }).join('');
}

// ===== 地圖導航（支援 Google Maps & Apple 地圖） =====
function buildMapUrl(restaurant) {
  const rawQuery = restaurant.address
    ? restaurant.address
    : `${restaurant.region === '綜合(連鎖)' ? '' : restaurant.region} ${restaurant.name}`.trim();
  const q = encodeURIComponent(rawQuery);

  if (getMapProvider() === 'apple') {
    return `https://maps.apple.com/?q=${q}`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${q}`;
}

function openExternalMap(url) {
  hapticImpact('LIGHT');
  window.open(url, '_blank', 'noopener,noreferrer');
}

function openMapForRow(rowNumber) {
  const r = allRestaurants.find(item => item.rowNumber === rowNumber);
  if (!r) return;
  openExternalMap(buildMapUrl(r));
}

function openRandomMap() {
  if (!currentRandomPick) return;
  openExternalMap(buildMapUrl(currentRandomPick));
}

// ===== 新增 / 編輯 Modal =====
function openFormModal(rowNumber) {
  hapticImpact('LIGHT');
  const isEdit = Boolean(rowNumber);
  document.getElementById('modalTitle').textContent = isEdit ? '編輯餐廳紀錄' : '新增美食紀錄';
  document.getElementById('btnDelete').style.display = isEdit ? 'block' : 'none';

  if (isEdit) {
    const r = allRestaurants.find(item => item.rowNumber === rowNumber);
    if (!r) return;
    document.getElementById('editRowNumber').value = r.rowNumber;
    document.getElementById('editRestaurantId').value = r.id || '';
    document.getElementById('fName').value = r.name;
    document.getElementById('fRegion').value = r.region;
    document.getElementById('fCuisine').value = r.cuisine;
    document.getElementById('fStatus').value = ['已吃過', '待訪', '一次店'].includes(r.status) ? r.status : '已吃過';
    document.getElementById('fAddress').value = r.address || '';
    document.getElementById('fNote').value = r.note || '';

    setScoreInput('anan', r.anan);
    setScoreInput('axian', r.axian);
  } else {
    const currentStatusFilter = document.getElementById('statusFilter').value;
    const defaultStatus = ['待訪', '一次店'].includes(currentStatusFilter) ? currentStatusFilter : '已吃過';

    document.getElementById('editRowNumber').value = '';
    document.getElementById('editRestaurantId').value = '';
    document.getElementById('fName').value = '';
    document.getElementById('fRegion').value = getDefaultFormRegion();
    document.getElementById('fCuisine').value = '小吃/麵食';
    document.getElementById('fStatus').value = defaultStatus;
    document.getElementById('fAddress').value = '';
    document.getElementById('fNote').value = '';

    if (defaultStatus === '待訪') {
      setScoreInput('anan', null);
      setScoreInput('axian', null);
    } else if (defaultStatus === '一次店') {
      setScoreInput('anan', 6);
      setScoreInput('axian', 6);
    } else {
      setScoreInput('anan', 8);
      setScoreInput('axian', 8);
    }
  }

  document.getElementById('formModal').classList.add('show');
}

function onStatusChangeInForm() {
  if (document.getElementById('editRowNumber').value) return;
  const status = document.getElementById('fStatus').value;
  if (status === '待訪') {
    setScoreInput('anan', null);
    setScoreInput('axian', null);
  } else if (status === '一次店') {
    setScoreInput('anan', 6);
    setScoreInput('axian', 6);
  } else {
    setScoreInput('anan', 8);
    setScoreInput('axian', 8);
  }
}

function setScoreInput(who, val) {
  const slider = document.getElementById(who === 'anan' ? 'fAnan' : 'fAxian');
  const chk = document.getElementById(who === 'anan' ? 'fAnanEmpty' : 'fAxianEmpty');
  if (val === null || val === undefined) {
    chk.checked = true;
    slider.disabled = true;
    document.getElementById(who + 'Display').textContent = '未評';
  } else {
    chk.checked = false;
    slider.disabled = false;
    slider.value = val;
    document.getElementById(who + 'Display').textContent = Number(val).toFixed(1);
  }
}

function syncScoreLabel(who) {
  const slider = document.getElementById(who === 'anan' ? 'fAnan' : 'fAxian');
  document.getElementById(who + 'Display').textContent = Number(slider.value).toFixed(1);
  hapticSelection();
}

function toggleScoreEmpty(who) {
  const chk = document.getElementById(who === 'anan' ? 'fAnanEmpty' : 'fAxianEmpty');
  const slider = document.getElementById(who === 'anan' ? 'fAnan' : 'fAxian');
  slider.disabled = chk.checked;
  document.getElementById(who + 'Display').textContent = chk.checked ? '未評' : Number(slider.value).toFixed(1);
  hapticImpact('LIGHT');
}

async function handleSave() {
  const name = document.getElementById('fName').value.trim();
  if (!name) {
    hapticNotify('WARNING');
    showToast('請輸入店名！');
    return;
  }

  const btn = document.getElementById('btnSave');
  btn.disabled = true;
  btn.textContent = '儲存中...';

  const payload = {
    rowNumber: document.getElementById('editRowNumber').value || null,
    id: document.getElementById('editRestaurantId').value || '',
    name: name,
    region: document.getElementById('fRegion').value,
    cuisine: document.getElementById('fCuisine').value,
    status: document.getElementById('fStatus').value,
    anan: document.getElementById('fAnanEmpty').checked ? null : Number(document.getElementById('fAnan').value),
    axian: document.getElementById('fAxianEmpty').checked ? null : Number(document.getElementById('fAxian').value),
    address: document.getElementById('fAddress').value,
    note: document.getElementById('fNote').value
  };

  try {
    const res = await postApiAction({ action: 'save', payload });
    allRestaurants = Array.isArray(res.list) ? res.list : allRestaurants;
    if (Array.isArray(res.visits)) allVisits = res.visits;
    const syncTime = res.updatedAt || new Date().toISOString();
    saveCache(allRestaurants, syncTime, allVisits);
    syncDynamicSelectOptions();
    updateSyncSubtitle(`已同步 · ${formatSyncTime(syncTime)}`);
    closeModal('formModal');
    renderList();
    hapticNotify('SUCCESS');
    showToast(payload.rowNumber ? '已更新餐廳紀錄' : '已新增至吃貨資料庫');
  } catch (err) {
    hapticNotify('ERROR');
    if (err && err.code === 'NEED_BACKEND_UPDATE') {
      alert('請先更新 Google 試算表中的 Apps Script (Code.gs) 並部署新版本，才能從 iOS App 寫入資料！');
    } else {
      alert('儲存失敗：' + (err.message || String(err)));
    }
  } finally {
    btn.disabled = false;
    btn.textContent = '儲存紀錄';
  }
}

async function handleDelete() {
  const rowNumber = document.getElementById('editRowNumber').value;
  const id = document.getElementById('editRestaurantId').value;
  if (!rowNumber || !confirm('確定要刪除這筆餐廳紀錄嗎？')) return;

  const btn = document.getElementById('btnDelete');
  btn.disabled = true;

  try {
    const res = await postApiAction({ action: 'delete', rowNumber, id });
    allRestaurants = Array.isArray(res.list) ? res.list : allRestaurants;
    if (Array.isArray(res.visits)) allVisits = res.visits;
    const syncTime = res.updatedAt || new Date().toISOString();
    saveCache(allRestaurants, syncTime, allVisits);
    updateSyncSubtitle(`已同步 · ${formatSyncTime(syncTime)}`);
    closeModal('formModal');
    renderList();
    hapticNotify('SUCCESS');
    showToast('已刪除餐廳紀錄');
  } catch (err) {
    hapticNotify('ERROR');
    alert('刪除失敗：' + (err.message || String(err)));
  } finally {
    btn.disabled = false;
  }
}

// ===== 隨機抽籤 Modal =====
function openRandomPicker() {
  if (filteredCache.length === 0) {
    hapticNotify('WARNING');
    showToast('目前篩選條件下沒有餐廳可以抽籤！');
    return;
  }
  const regionLabel = selectedRegions.size === 0 ? '全部地區' : Array.from(selectedRegions).join(' + ');
  document.getElementById('randomPoolHint').textContent = `抽籤池：${regionLabel}（共 ${filteredCache.length} 間符合）`;
  document.getElementById('randomModal').classList.add('show');
  pickRandom(true);
}

function pickRandom(animate = false) {
  if (filteredCache.length === 0) return;

  if (!animate || filteredCache.length === 1) {
    const pick = filteredCache[Math.floor(Math.random() * filteredCache.length)];
    renderRandomResult(pick);
    hapticImpact('MEDIUM');
    return;
  }

  let ticks = 0;
  const maxTicks = 7;
  const timer = setInterval(() => {
    const temp = filteredCache[Math.floor(Math.random() * filteredCache.length)];
    renderRandomResult(temp);
    hapticSelection();
    ticks++;
    if (ticks >= maxTicks) {
      clearInterval(timer);
      hapticImpact('MEDIUM');
    }
  }, 65);
}

function renderRandomResult(pick) {
  currentRandomPick = pick;
  document.getElementById('randomContent').innerHTML = `
    <div class="random-name">${escapeHtml(pick.name)}</div>
    <div style="margin-bottom:10px;">
      <span class="tag">${escapeHtml(pick.region)}</span>
      <span class="tag">${escapeHtml(pick.cuisine)}</span>
      <span class="tag">${escapeHtml(pick.status)}</span>
    </div>
    <div style="font-size:17px; font-weight:800; color:var(--primary);">
      綜合評分：${pick.avg !== null ? pick.avg + ' 分' : '尚未評分'}
    </div>
    <div style="font-size:13px; color:var(--muted); margin-top:4px;">
      阿安安：${pick.anan ?? '未評'} ｜ 阿賢賢：${pick.axian ?? '未評'}
    </div>
    ${pick.note ? `<div class="note-text" style="margin-top:10px; display:inline-block;">${escapeHtml(pick.note)}</div>` : ''}
  `;
}

// ===== 造訪紀錄（日期 / 照片 / 消費金額 / 單次備註） =====
function getRestaurantKey(r) {
  return (r && r.id) ? String(r.id) : (r ? String(r.name || '') : '');
}

function getVisitsForRestaurant(r) {
  if (!r) return [];
  const key = getRestaurantKey(r);
  return allVisits.filter(v => {
    if (v.restaurantId && r.id) return String(v.restaurantId) === String(r.id);
    return String(v.restaurantName || '') === String(r.name || '') || String(v.restaurantId || '') === key;
  });
}

function getTodayDateString() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDisplayDate(dateStr) {
  if (!dateStr) return '未填日期';
  return String(dateStr).replace(/-/g, '/');
}

function openVisitsModal(rowNumber) {
  const r = allRestaurants.find(item => item.rowNumber === rowNumber);
  if (!r) return;
  hapticImpact('LIGHT');
  currentVisitsRestaurant = r;
  renderVisitsModalContent();
  document.getElementById('visitsModal').classList.add('show');
}

function renderVisitsModalContent() {
  if (!currentVisitsRestaurant) return;
  const r = currentVisitsRestaurant;
  const visits = getVisitsForRestaurant(r);

  document.getElementById('visitsModalTitle').textContent = `📸 ${r.name}`;

  if (visits.length === 0) {
    document.getElementById('visitsSummary').textContent = '尚無造訪紀錄';
  } else {
    const amounts = visits.map(v => v.amount).filter(a => a !== null && a !== undefined && !isNaN(Number(a)));
    if (amounts.length > 0) {
      const avgAmt = Math.round(amounts.reduce((sum, n) => sum + Number(n), 0) / amounts.length);
      document.getElementById('visitsSummary').textContent = `共 ${visits.length} 次造訪 · 平均消費 NT$ ${avgAmt.toLocaleString()}`;
    } else {
      document.getElementById('visitsSummary').textContent = `共 ${visits.length} 次造訪`;
    }
  }

  const container = document.getElementById('visitsList');
  if (visits.length === 0) {
    container.innerHTML =
      '<div class="visits-empty">還沒有記錄過這家店的造訪日記 🍽️<br>點上方按鈕即可新增當天日期、照片、消費金額與備註！</div>';
    return;
  }

  container.innerHTML = visits.map(v => {
    const photos = Array.isArray(v.photos) ? v.photos : [];
    const amountBadge = (v.amount !== null && v.amount !== undefined && v.amount !== '')
      ? `<span class="visit-amount-pill">💰 NT$ ${Number(v.amount).toLocaleString()}</span>`
      : '';
    const photosHtml = photos.length > 0
      ? `<div class="visit-photos-grid ${photos.length === 1 ? 'single-photo' : ''}">
          ${photos.map((p, idx) => {
            const safeUrl = escapeHtml(p.url || '');
            const fallbackUrl = p.id ? escapeHtml(`https://drive.google.com/thumbnail?id=${p.id}&sz=w1200`) : '';
            return `<img class="visit-photo-thumb" src="${safeUrl}" data-fallback="${fallbackUrl}" alt="造訪照片" loading="lazy" onerror="handleVisitPhotoError(this)" onclick="openVisitPhotoGallery('${escapeHtml(v.visitId)}', ${idx})">`;
          }).join('')}
        </div>`
      : '';

    return `
      <div class="visit-card">
        <div class="visit-card-top">
          <div class="visit-meta">
            <span class="visit-date-pill">📅 ${escapeHtml(formatDisplayDate(v.visitDate))}</span>
            ${amountBadge}
          </div>
          <div class="visit-card-ops">
            <button type="button" class="visit-op-btn" onclick="openVisitFormModal('${escapeHtml(v.visitId)}')">✏️ 編輯</button>
          </div>
        </div>
        ${v.note ? `<div class="visit-note">${escapeHtml(v.note)}</div>` : ''}
        ${photosHtml}
      </div>
    `;
  }).join('');
}

function handleVisitPhotoError(imgEl) {
  const fb = imgEl.dataset.fallback;
  if (fb && imgEl.src !== fb) {
    imgEl.src = fb;
  }
}

function openVisitFormModal(visitId) {
  if (!currentVisitsRestaurant) return;
  hapticImpact('LIGHT');

  const isEdit = Boolean(visitId);
  document.getElementById('visitFormTitle').textContent = isEdit ? '編輯造訪紀錄' : '新增造訪紀錄';
  document.getElementById('btnDeleteVisit').style.display = isEdit ? 'block' : 'none';
  document.getElementById('vPhotoInput').value = '';

  if (isEdit) {
    const v = allVisits.find(item => item.visitId === visitId);
    if (!v) return;
    document.getElementById('editVisitId').value = v.visitId;
    document.getElementById('vDate').value = v.visitDate || getTodayDateString();
    document.getElementById('vAmount').value = (v.amount !== null && v.amount !== undefined) ? v.amount : '';
    document.getElementById('vNote').value = v.note || '';
    formExistingPhotos = Array.isArray(v.photos) ? v.photos.map(p => ({ ...p })) : [];
    formNewPhotos = [];
  } else {
    document.getElementById('editVisitId').value = '';
    document.getElementById('vDate').value = getTodayDateString();
    document.getElementById('vAmount').value = '';
    document.getElementById('vNote').value = '';
    formExistingPhotos = [];
    formNewPhotos = [];
  }

  renderVisitPhotoPreviews();
  document.getElementById('visitFormModal').classList.add('show');
}

function triggerPhotoPicker() {
  const total = formExistingPhotos.length + formNewPhotos.length;
  if (total >= MAX_VISIT_PHOTOS) {
    hapticNotify('WARNING');
    showToast(`單次造訪最多可上傳 ${MAX_VISIT_PHOTOS} 張照片`);
    return;
  }
  hapticImpact('LIGHT');
  document.getElementById('vPhotoInput').click();
}

async function onVisitPhotosSelected(event) {
  const files = Array.from(event.target.files || []);
  event.target.value = '';
  if (files.length === 0) return;

  const remaining = MAX_VISIT_PHOTOS - (formExistingPhotos.length + formNewPhotos.length);
  if (remaining <= 0) {
    showToast(`最多只能上傳 ${MAX_VISIT_PHOTOS} 張照片`);
    return;
  }

  const toProcess = files.slice(0, remaining);
  const pickBtn = document.getElementById('btnPickPhoto');
  pickBtn.disabled = true;
  pickBtn.textContent = '壓縮處理照片中...';

  try {
    for (const file of toProcess) {
      const dataUrl = await compressImageFile(file, 1280, 0.78);
      formNewPhotos.push({ name: file.name || 'photo.jpg', dataUrl });
    }
    hapticImpact('LIGHT');
    renderVisitPhotoPreviews();
    if (files.length > remaining) {
      showToast(`已加入 ${remaining} 張（單次上限 ${MAX_VISIT_PHOTOS} 張）`);
    }
  } catch (err) {
    hapticNotify('ERROR');
    showToast('部分照片讀取失敗，請重試');
  } finally {
    pickBtn.disabled = false;
    pickBtn.textContent = '📷 拍照或從相簿選擇照片';
  }
}

function compressImageFile(file, maxEdge = 1280, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('FileReader failed'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Image decode failed'));
      img.onload = () => {
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (w > maxEdge || h > maxEdge) {
          if (w >= h) {
            h = Math.round((h * maxEdge) / w);
            w = maxEdge;
          } else {
            w = Math.round((w * maxEdge) / h);
            h = maxEdge;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function renderVisitPhotoPreviews() {
  const grid = document.getElementById('vPhotoPreviewGrid');
  const total = formExistingPhotos.length + formNewPhotos.length;
  document.getElementById('vPhotoCountHint').textContent = `${total} / ${MAX_VISIT_PHOTOS}`;

  const existingHtml = formExistingPhotos.map((p, idx) => `
    <div class="photo-preview-item">
      <img src="${escapeHtml(p.url)}" data-fallback="${p.id ? escapeHtml(`https://drive.google.com/thumbnail?id=${p.id}&sz=w800`) : ''}" onerror="handleVisitPhotoError(this)" alt="已上傳照片">
      <button type="button" class="photo-remove-btn" aria-label="移除照片" onclick="removeExistingPhoto(${idx})">✕</button>
    </div>
  `).join('');

  const newHtml = formNewPhotos.map((p, idx) => `
    <div class="photo-preview-item">
      <img src="${p.dataUrl}" alt="待上傳照片">
      <button type="button" class="photo-remove-btn" aria-label="移除照片" onclick="removeNewPhoto(${idx})">✕</button>
    </div>
  `).join('');

  grid.innerHTML = existingHtml + newHtml;
}

function removeExistingPhoto(idx) {
  hapticImpact('LIGHT');
  formExistingPhotos.splice(idx, 1);
  renderVisitPhotoPreviews();
}

function removeNewPhoto(idx) {
  hapticImpact('LIGHT');
  formNewPhotos.splice(idx, 1);
  renderVisitPhotoPreviews();
}

async function handleSaveVisit() {
  if (!currentVisitsRestaurant) return;
  const visitDate = document.getElementById('vDate').value || getTodayDateString();
  const amountRaw = document.getElementById('vAmount').value.trim();
  const note = document.getElementById('vNote').value.trim();

  if (amountRaw !== '' && (isNaN(Number(amountRaw)) || Number(amountRaw) < 0)) {
    hapticNotify('WARNING');
    showToast('請輸入正確的消費金額');
    return;
  }

  const btn = document.getElementById('btnSaveVisit');
  btn.disabled = true;
  btn.textContent = formNewPhotos.length > 0
    ? `上傳照片並儲存中 (${formNewPhotos.length} 張)...`
    : '儲存中...';

  const payload = {
    visitId: document.getElementById('editVisitId').value || '',
    restaurantId: getRestaurantKey(currentVisitsRestaurant),
    restaurantName: currentVisitsRestaurant.name,
    visitDate: visitDate,
    amount: amountRaw === '' ? null : Number(amountRaw),
    note: note,
    existingPhotos: formExistingPhotos,
    newPhotos: formNewPhotos
  };

  try {
    const res = await postApiAction({ action: 'saveVisit', payload });
    if (Array.isArray(res.visits)) {
      allVisits = res.visits;
    }
    const syncTime = res.updatedAt || new Date().toISOString();
    saveCache(allRestaurants, syncTime, allVisits);
    updateSyncSubtitle(`已同步 · ${formatSyncTime(syncTime)}`);
    closeModal('visitFormModal');
    renderVisitsModalContent();
    renderList();
    hapticNotify('SUCCESS');
    showToast(payload.visitId ? '已更新造訪紀錄' : '已儲存本次造訪紀錄');
  } catch (err) {
    hapticNotify('ERROR');
    alert('儲存造訪紀錄失敗：' + (err.message || String(err)) + '\n\n請確認已將最新版 Code.gs 貼回 Apps Script、完成 Google Drive 授權並部署新版本！');
  } finally {
    btn.disabled = false;
    btn.textContent = '儲存造訪紀錄';
  }
}

async function handleDeleteVisit() {
  const visitId = document.getElementById('editVisitId').value;
  if (!visitId || !confirm('確定要刪除這筆造訪紀錄（含該次照片）嗎？')) return;

  const btn = document.getElementById('btnDeleteVisit');
  btn.disabled = true;

  try {
    const res = await postApiAction({ action: 'deleteVisit', visitId });
    if (Array.isArray(res.visits)) {
      allVisits = res.visits;
    }
    const syncTime = res.updatedAt || new Date().toISOString();
    saveCache(allRestaurants, syncTime, allVisits);
    updateSyncSubtitle(`已同步 · ${formatSyncTime(syncTime)}`);
    closeModal('visitFormModal');
    renderVisitsModalContent();
    renderList();
    hapticNotify('SUCCESS');
    showToast('已刪除造訪紀錄');
  } catch (err) {
    hapticNotify('ERROR');
    alert('刪除失敗：' + (err.message || String(err)));
  } finally {
    btn.disabled = false;
  }
}

function setupPhotoLightboxEvents() {
  const track = document.getElementById('lightboxTrack');
  if (track) {
    track.addEventListener('scroll', () => {
      if (!lightboxPhotos.length || !track.clientWidth) return;
      const idx = Math.round(track.scrollLeft / track.clientWidth);
      const clamped = Math.max(0, Math.min(idx, lightboxPhotos.length - 1));
      if (clamped !== lightboxIndex) {
        lightboxIndex = clamped;
        updateLightboxUI();
        hapticSelection();
      }
    }, { passive: true });
  }

  window.addEventListener('keydown', e => {
    const lb = document.getElementById('photoLightbox');
    if (!lb || !lb.classList.contains('show')) return;
    if (e.key === 'Escape') closePhotoLightbox();
    else if (e.key === 'ArrowLeft') stepLightbox(-1);
    else if (e.key === 'ArrowRight') stepLightbox(1);
  });
}

function openVisitPhotoGallery(visitId, startIndex = 0) {
  const v = allVisits.find(item => item.visitId === visitId);
  const photos = (v && Array.isArray(v.photos)) ? v.photos : [];
  if (photos.length === 0) return;

  hapticImpact('LIGHT');
  lightboxPhotos = photos;
  lightboxIndex = Math.max(0, Math.min(Number(startIndex) || 0, photos.length - 1));

  const track = document.getElementById('lightboxTrack');
  track.innerHTML = photos.map(p => {
    const safeUrl = escapeHtml(p.url || '');
    const fallbackUrl = p.id ? escapeHtml(`https://drive.google.com/thumbnail?id=${p.id}&sz=w1200`) : '';
    return `
      <div class="lightbox-slide">
        <img src="${safeUrl}" data-fallback="${fallbackUrl}" alt="造訪照片預覽" onerror="handleVisitPhotoError(this)" onclick="event.stopPropagation()">
      </div>
    `;
  }).join('');

  const dots = document.getElementById('lightboxDots');
  dots.innerHTML = photos.length > 1
    ? photos.map((_, i) => `<button type="button" class="lightbox-dot ${i === lightboxIndex ? 'active' : ''}" aria-label="第 ${i + 1} 張" onclick="goToLightboxIndex(${i})"></button>`).join('')
    : '';

  document.body.style.overflow = 'hidden';
  document.getElementById('photoLightbox').classList.add('show');
  updateLightboxUI();

  requestAnimationFrame(() => {
    track.scrollTo({ left: lightboxIndex * track.clientWidth, behavior: 'auto' });
  });
}

function updateLightboxUI() {
  const total = lightboxPhotos.length;
  const counter = document.getElementById('lightboxCounter');
  counter.textContent = total > 1 ? `${lightboxIndex + 1} / ${total}` : '';

  const prevBtn = document.getElementById('lightboxPrev');
  const nextBtn = document.getElementById('lightboxNext');
  prevBtn.classList.toggle('hidden', total <= 1 || lightboxIndex <= 0);
  nextBtn.classList.toggle('hidden', total <= 1 || lightboxIndex >= total - 1);

  document.querySelectorAll('#lightboxDots .lightbox-dot').forEach((dot, i) => {
    dot.classList.toggle('active', i === lightboxIndex);
  });
}

function goToLightboxIndex(idx) {
  const track = document.getElementById('lightboxTrack');
  if (!track || !lightboxPhotos.length) return;
  const clamped = Math.max(0, Math.min(idx, lightboxPhotos.length - 1));
  lightboxIndex = clamped;
  updateLightboxUI();
  track.scrollTo({ left: clamped * track.clientWidth, behavior: 'smooth' });
}

function stepLightbox(delta) {
  goToLightboxIndex(lightboxIndex + delta);
}

function onLightboxBackdropClick(event) {
  if (event.target.id === 'photoLightbox' || event.target.classList.contains('lightbox-slide')) {
    closePhotoLightbox();
  }
}

function closePhotoLightbox() {
  document.getElementById('photoLightbox').classList.remove('show');
  document.getElementById('lightboxTrack').innerHTML = '';
  document.getElementById('lightboxDots').innerHTML = '';
  document.body.style.overflow = '';
  lightboxPhotos = [];
  lightboxIndex = 0;
}

// ===== 設定 Modal =====
function openSettingsModal() {
  hapticImpact('LIGHT');
  document.getElementById('sApiUrl').value = getApiUrl();
  document.getElementById('sMapProvider').value = getMapProvider();
  document.getElementById('sCountText').textContent = `${allRestaurants.length} 間`;
  document.getElementById('sLastSyncText').textContent = formatSyncTime(localStorage.getItem(STORAGE_KEYS.CACHE_TIME));
  document.getElementById('settingsModal').classList.add('show');
}

function saveSettings() {
  const url = document.getElementById('sApiUrl').value.trim();
  const provider = document.getElementById('sMapProvider').value;

  if (!url || !url.startsWith('https://')) {
    hapticNotify('WARNING');
    showToast('請輸入有效的 https:// 網址');
    return;
  }

  localStorage.setItem(STORAGE_KEYS.API_URL, url);
  localStorage.setItem(STORAGE_KEYS.MAP_PROVIDER, provider);
  closeModal('settingsModal');
  hapticNotify('SUCCESS');
  showToast('設定已儲存，正在同步...');
  fetchRestaurantsFromApi(true);
}

async function manualSyncFromSettings() {
  closeModal('settingsModal');
  await fetchRestaurantsFromApi(true);
}

// ===== 共用工具 =====
function onBackdropClick(event, id) {
  if (event.target.id === id) {
    closeModal(id);
  }
}

function closeModal(id) {
  document.getElementById(id).classList.remove('show');
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
