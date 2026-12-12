import fs from 'node:fs';
import path from 'node:path';

const plistPath = path.resolve('ios', 'App', 'App', 'Info.plist');

if (!fs.existsSync(plistPath)) {
  console.error(`Info.plist not found at: ${plistPath}`);
  process.exit(1);
}

let plist = fs.readFileSync(plistPath, 'utf8');

function setPlistString(xml, key, value) {
  const regex = new RegExp(`(<key>${key}<\\/key>\\s*<string>)([^<]*)(<\\/string>)`);
  if (regex.test(xml)) {
    return xml.replace(regex, `$1${value}$3`);
  }
  return xml.replace(
    /<\/dict>\s*<\/plist>\s*$/,
    `\t<key>${key}</key>\n\t<string>${value}</string>\n</dict>\n</plist>\n`
  );
}

function ensurePlistKeyBlock(xml, key, blockXml) {
  if (xml.includes(`<key>${key}</key>`)) {
    return xml;
  }
  return xml.replace(
    /<\/dict>\s*<\/plist>\s*$/,
    `\t<key>${key}</key>\n${blockXml}\n</dict>\n</plist>\n`
  );
}

// 確保 iOS 主畫面顯示中文 App 名稱
plist = setPlistString(plist, 'CFBundleDisplayName', '安安吃貨大全');
plist = setPlistString(plist, 'CFBundleName', '安安吃貨大全');

// 聲明未使用非豁免加密，避免上傳/側載提醒
plist = ensurePlistKeyBlock(plist, 'ITSAppUsesNonExemptEncryption', '\t<false/>');

// 允許 App 順利呼叫 Google Maps / Apple Maps
plist = ensurePlistKeyBlock(
  plist,
  'LSApplicationQueriesSchemes',
  [
    '\t<array>',
    '\t\t<string>comgooglemaps</string>',
    '\t\t<string>comgooglemapsurl</string>',
    '\t\t<string>maps</string>',
    '\t</array>'
  ].join('\n')
);

// 確保狀態列樣式交由 Capacitor StatusBar 控制
plist = ensurePlistKeyBlock(plist, 'UIViewControllerBasedStatusBarAppearance', '\t<true/>');

// 造訪紀錄拍照與相簿權限說明
plist = ensurePlistKeyBlock(
  plist,
  'NSCameraUsageDescription',
  '\t<string>用於拍攝餐廳與美食照片並儲存至造訪紀錄</string>'
);
plist = ensurePlistKeyBlock(
  plist,
  'NSPhotoLibraryUsageDescription',
  '\t<string>用於從相簿挑選美食照片並儲存至造訪紀錄</string>'
);

fs.writeFileSync(plistPath, plist, 'utf8');
console.log('Successfully configured ios/App/App/Info.plist for 安安吃貨大全.');
