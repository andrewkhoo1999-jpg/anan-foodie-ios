# 🍜 安安吃貨大全 iOS App

將 Google Sheets「安安吃貨大全（`AppSheet資料庫`）」升級為 **iOS 原生安裝檔（`.ipa`）**，保留原本所有功能並加入 iOS 原生手感優化：

- ✅ **完整保留原有功能**：地區分頁、料理／狀態／排序篩選、最低分數滑動門檻、隨機抽一家、新增／編輯／刪除餐廳紀錄並即時寫回 Google Sheets。
- ✅ **iOS 原生體驗優化**：專屬拉麵碗 App 圖示與啟動畫面、動態島／瀏海與底部安全區完整適配、下拉重新整理（Pull-to-Refresh）、震動回饋（Haptics）、本機快取秒開、支援切換 Google Maps / Apple 地圖導航。
- ✅ **免重編即可換網址**：App 右上角 ⚙️ 可隨時更換 Apps Script 部署網址。

---

## 第一步：更新 Google Apps Script（啟用 iOS App 同步 API）

> ⚠️ 這個步驟只需做一次，原本的網頁版連結依然會正常運作！

1. 打開你的 Google 試算表 **「安安吃貨大全」** → 上方選單點 **擴充功能 → Apps Script**。
2. 打開本專案的 [`apps-script/Code.gs`](apps-script/Code.gs)，把全部內容複製並取代 Apps Script 裡原本的 `Code.gs`（`Index.html` 保持不動即可）。
3. 點擊右上角 **部署 → 管理部署作業**。
4. 點目前這筆部署右上角的 **鉛筆（編輯）圖示** → 版本選擇 **「新版本」** → 確認「誰可以存取」為 **「任何人」** → 按 **部署**。
   - 這樣部署網址（`.../exec`）會**維持完全不變**，App 裝好直接就能同步！

---

## 第二步：用 GitHub Actions 雲端免費編譯 `.ipa` 安裝檔

因為編譯 iOS `.ipa` 需要 macOS + Xcode，本專案已寫好全自動雲端編譯腳本（`.github/workflows/build-ios-ipa.yml`），**免買 Mac、免裝開發環境**：

1. 登入 [GitHub](https://github.com/)（沒有帳號可免費註冊），點右上角 **＋ → New repository** 建立一個新倉庫（例如 `anan-foodie-ios`，設為 **Private 私人** 或 Public 皆可）。
2. 把本資料夾（`anan-foodie-ios`）裡的所有檔案上傳到這個 GitHub 倉庫：
   - **最簡單免裝 Git 方法**：在 GitHub 新倉庫頁面點 `uploading an existing file`，把本資料夾中的所有檔案與子資料夾（包含 `.github`、`apps-script`、`resources`、`scripts`、`www`、`package.json`、`capacitor.config.json`）拖曳上傳並按 **Commit changes**。
   - **或用 Git 指令**：
     ```bash
     git init
     git add .
     git commit -m "Initial iOS app"
     git branch -M main
     git remote add origin https://github.com/你的帳號/anan-foodie-ios.git
     git push -u origin main
     ```
3. 上傳完成後，點倉庫上方的 **Actions** 分頁 → 點進 **Build iOS IPA (安安吃貨大全)**（如果還沒自動跑，可點右邊 **Run workflow** 手動觸發）。
4. 等待約 **3～5 分鐘** 變成綠色勾勾 ✅ 後，捲到最下方 **Artifacts** 區塊，下載 **`AnanFoodie-iOS-IPA`**，解壓縮就會拿到 **`AnanFoodie-iOS.ipa`**！

---

## 第三步：將 `AnanFoodie-iOS.ipa` 安裝到你的 iPhone

選擇以下任一種方式安裝即可：

### 方法 A：Sideloadly（Windows 最簡單，免費 Apple ID 可用）
1. 在 Windows 電腦安裝 [Sideloadly](https://sideloadly.io/)（並確認電腦有安裝 Apple 版 iTunes / iCloud 非 Microsoft Store 版）。
2. 用充電線連接 iPhone 與電腦，打開 Sideloadly。
3. 把 **`AnanFoodie-iOS.ipa`** 拖進 Sideloadly，輸入你的 Apple ID，按 **Start**。
4. 安裝完成後，在 iPhone 上打開：**設定 → 一般 → VPN 與裝置管理** → 點你的 Apple ID → 按 **信任**。
5. （iOS 16 以上）若提示需要開發者模式，前往 **設定 → 隱私權與安全性 → 開發者模式** 開啟並重開機即可。

> 💡 免費 Apple ID 側載每 **7 天**需續簽一次；如果不想每週插線，推薦改用 **SideStore** 或 **AltStore**（可在 Wi-Fi 下自動續簽）。

### 方法 B：AltStore / SideStore / TrollStore
- 直接在手機上用 **SideStore / AltStore / TrollStore** 匯入 `AnanFoodie-iOS.ipa` 安裝即可。
- 若使用 **TrollStore**，安裝後永久有效不需續簽。

---

## 資料夾結構

```text
anan-foodie-ios/
├── .github/workflows/build-ios-ipa.yml   # GitHub Actions 自動編譯 .ipa 腳本
├── apps-script/Code.gs                   # 升級版 Apps Script（支援 JSON API）
├── resources/
│   ├── icon.png                          # 1024x1024 iOS App 圖示
│   └── splash.png                        # 2732x2732 iOS 啟動畫面
├── scripts/configure-ios.mjs             # 自動設定 iOS App 中文名稱與地圖權限
├── www/
│   ├── index.html                        # App 主畫面
│   ├── styles.css                        # iOS 原生手感樣式
│   ├── app.js                            # 完整邏輯、Google Sheets API、下拉重整、震動
│   └── icon.png
├── capacitor.config.json
└── package.json
```
