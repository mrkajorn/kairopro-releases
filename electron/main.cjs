const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  nativeImage,
  nativeTheme,
  screen,
  ipcMain,
  shell,
  session,
  dialog,
} = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');

const DEFAULT_MANIFEST_URL =
  'https://raw.githubusercontent.com/mrkajorn/kairopro-releases/main/public/version.json';
const DEFAULT_RELEASE_DOWNLOAD_BASE =
  'https://github.com/mrkajorn/kairopro-releases/releases/download';
const DEFAULT_GITHUB_API_RELEASES =
  'https://api.github.com/repos/mrkajorn/kairopro-releases/releases';

const TRUSTED_UPDATE_HOST_SUFFIXES = [
  'github.com',
  'githubusercontent.com',
  'blob.core.windows.net',
];

let mainWindow = null;
let tray = null;
let isQuitting = false;
let staticServer = null;
let appOrigin = null;
let configuredFeedUrl = DEFAULT_MANIFEST_URL;
let latestManifest = null;
let verifiedDownloadUrl = null;
let downloadedInstallerPath = null;
let desktopPrefs = {
  themeMode: 'light',
  closeToTray: true,
  openAtLogin: false,
};

const gotInstanceLock = app.requestSingleInstanceLock();
if (!gotInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
}

function getDesktopPrefsPath() {
  return path.join(app.getPath('userData'), 'kairopro-desktop-prefs.json');
}

function getWindowStatePath() {
  return path.join(app.getPath('userData'), 'kairopro-window-state.json');
}

function loadDesktopPrefs() {
  try {
    const raw = fs.readFileSync(getDesktopPrefsPath(), 'utf8');
    const p = JSON.parse(raw);
    desktopPrefs = {
      themeMode: p?.themeMode === 'dark' ? 'dark' : 'light',
      closeToTray: p?.closeToTray !== false,
      openAtLogin: Boolean(p?.openAtLogin),
    };
  } catch {
    desktopPrefs = { themeMode: 'light', closeToTray: true, openAtLogin: false };
  }
  try {
    const login = app.getLoginItemSettings();
    if (typeof login?.openAtLogin === 'boolean') {
      desktopPrefs.openAtLogin = login.openAtLogin;
    }
  } catch {
    // ignore
  }
  nativeTheme.themeSource = desktopPrefs.themeMode;
}

function saveDesktopPrefs(patch) {
  desktopPrefs = { ...desktopPrefs, ...patch };
  try {
    fs.writeFileSync(getDesktopPrefsPath(), JSON.stringify(desktopPrefs, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
  } catch {
    // ignore
  }
}

function loadWindowState() {
  const defaults = { width: 1380, height: 880, isMaximized: false };
  try {
    const raw = fs.readFileSync(getWindowStatePath(), 'utf8');
    const st = JSON.parse(raw);
    if (!st || typeof st.width !== 'number' || typeof st.height !== 'number') return defaults;
    const width = Math.max(960, Math.min(3840, Math.round(st.width)));
    const height = Math.max(680, Math.min(2160, Math.round(st.height)));
    if (typeof st.x === 'number' && typeof st.y === 'number') {
      const display = screen.getDisplayMatching({
        x: Math.round(st.x),
        y: Math.round(st.y),
        width,
        height,
      });
      const area = display?.workArea;
      if (
        area &&
        st.x >= area.x - width + 100 &&
        st.x <= area.x + area.width - 100 &&
        st.y >= area.y - 40 &&
        st.y <= area.y + area.height - 80
      ) {
        return {
          x: Math.round(st.x),
          y: Math.round(st.y),
          width,
          height,
          isMaximized: Boolean(st.isMaximized),
        };
      }
    }
    return { width, height, isMaximized: Boolean(st.isMaximized) };
  } catch {
    return defaults;
  }
}

function saveWindowState(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const isMaximized = win.isMaximized();
    const bounds = isMaximized ? win.getNormalBounds() : win.getBounds();
    fs.writeFileSync(
      getWindowStatePath(),
      JSON.stringify({ ...bounds, isMaximized }, null, 2),
      { encoding: 'utf8', mode: 0o600 }
    );
  } catch {
    // ignore
  }
}

function isSafeExternalUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isTrustedUpdateHost(hostname) {
  const host = String(hostname || '').toLowerCase();
  return TRUSTED_UPDATE_HOST_SUFFIXES.some((s) => host === s || host.endsWith('.' + s));
}

function assertSecureUpdateUrl(rawUrl, requireTrustedGitHubHost = true) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || ''));
  } catch {
    throw new Error('URL อัปเดตไม่ถูกต้อง');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('ปฏิเสธการเชื่อมต่ออัปเดตที่ไม่ใช่ HTTPS เพื่อความปลอดภัย');
  }
  if (requireTrustedGitHubHost && !isTrustedUpdateHost(parsed.hostname)) {
    throw new Error(`ปฏิเสธโดเมนดาวน์โหลดที่ไม่ได้รับอนุญาต (${parsed.hostname})`);
  }
  return parsed.toString();
}

function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function verifyInstallerMagicBytes(filePath) {
  const stat = fs.statSync(filePath);
  if (stat.size < 5 * 1024 * 1024) {
    throw new Error('ขนาดไฟล์ติดตั้งผิดปกติ (เล็กเกินไป) ยกเลิกการติดตั้งเพื่อความปลอดภัย');
  }
  if (process.platform === 'win32') {
    const fd = fs.openSync(filePath, 'r');
    try {
      const header = Buffer.alloc(2);
      fs.readSync(fd, header, 0, 2, 0);
      // Windows PE / NSIS executable must begin with 'MZ' (0x4D 0x5A)
      if (header[0] !== 0x4d || header[1] !== 0x5a) {
        throw new Error('ไฟล์ติดตั้ง Windows ไม่ถูกต้อง (ไม่ใช่ไฟล์ PE/EXE ที่สมบูรณ์)');
      }
    } finally {
      fs.closeSync(fd);
    }
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.wasm': 'application/wasm',
};

function compareSemver(a, b) {
  const pa = String(a || '0.0.0')
    .replace(/^v/i, '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0')
    .replace(/^v/i, '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

function getUpdaterConfigPath() {
  return path.join(app.getPath('userData'), 'kairopro-updater.json');
}

function normalizeManifestUrl(url) {
  const clean = String(url || '').trim().replace(/\/+$/, '');
  if (!clean) return DEFAULT_MANIFEST_URL;
  if (clean.endsWith('.json')) return clean;
  // Backwards compatibility if user saved GitHub releases/latest/download
  if (clean.includes('/releases/latest/download') && clean.includes('github.com/')) {
    const m = clean.match(/github\.com\/([^/]+)\/([^/]+)/i);
    if (m) {
      return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/main/public/version.json`;
    }
  }
  return `${clean}/version.json`;
}

function loadSavedFeedUrl() {
  try {
    const raw = fs.readFileSync(getUpdaterConfigPath(), 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed?.feedUrl && /^https:\/\//i.test(parsed.feedUrl)) {
      const migrated = String(parsed.feedUrl).replace(
        /khachonsakkajorn-rgb\/kairopro-releases/gi,
        'mrkajorn/kairopro-releases'
      );
      configuredFeedUrl = normalizeManifestUrl(migrated);
    }
  } catch {
    configuredFeedUrl = DEFAULT_MANIFEST_URL;
  }
}

function saveFeedUrl(url) {
  try {
    fs.writeFileSync(
      getUpdaterConfigPath(),
      JSON.stringify({ feedUrl: url, updatedAt: new Date().toISOString() }, null, 2),
      { encoding: 'utf8', mode: 0o600 }
    );
  } catch {
    // ignore
  }
}

function sendUpdateStatus(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('kairo:updateStatus', payload);
  }
}

function fetchJsonFollowRedirects(targetUrl, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    const client = targetUrl.startsWith('https://') ? https : http;
    const req = client.get(
      targetUrl,
      {
        headers: {
          'User-Agent': 'KairoPro-Updater/1.0',
          'Cache-Control': 'no-cache',
        },
        timeout: 15000,
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirectsLeft > 0) {
          res.resume();
          const nextUrl = new URL(res.headers.location, targetUrl).toString();
          resolve(fetchJsonFollowRedirects(nextUrl, redirectsLeft - 1));
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`HTTP ${res.statusCode}`));
          return;
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(body));
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('Request timeout'));
    });
  });
}

function downloadFileWithProgress(
  targetUrl,
  destPath,
  onProgress,
  redirectsLeft = 6,
  requireTrustedHost = true
) {
  return new Promise((resolve, reject) => {
    let safeUrl;
    try {
      safeUrl = assertSecureUpdateUrl(targetUrl, requireTrustedHost);
    } catch (err) {
      reject(err);
      return;
    }

    const req = https.get(
      safeUrl,
      {
        headers: { 'User-Agent': 'KairoPro-Updater/1.0' },
        timeout: 60000,
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirectsLeft > 0) {
          res.resume();
          const nextUrl = new URL(res.headers.location, safeUrl).toString();
          resolve(
            downloadFileWithProgress(
              nextUrl,
              destPath,
              onProgress,
              redirectsLeft - 1,
              requireTrustedHost
            )
          );
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          const errMsg =
            res.statusCode === 404
              ? 'ไฟล์ติดตั้งยังสร้างบนเซิร์ฟเวอร์ไม่เสร็จ กรุณารอสักครู่แล้วกดลองใหม่ (HTTP 404)'
              : `ดาวน์โหลดอัปเดตไม่สำเร็จ (HTTP ${res.statusCode})`;
          reject(new Error(errMsg));
          return;
        }

        const total = parseInt(res.headers['content-length'] || '0', 10) || 0;
        let transferred = 0;
        let lastTick = Date.now();
        let lastBytes = 0;
        const out = fs.createWriteStream(destPath, { mode: 0o600 });

        res.on('data', (chunk) => {
          transferred += chunk.length;
          const now = Date.now();
          if (now - lastTick >= 220 || (total > 0 && transferred >= total)) {
            const elapsedSec = Math.max(0.1, (now - lastTick) / 1000);
            const bps = Math.round((transferred - lastBytes) / elapsedSec);
            const percent = total > 0 ? Math.min(100, Math.round((transferred / total) * 100)) : 0;
            onProgress({ percent, transferred, total, bytesPerSecond: bps });
            lastTick = now;
            lastBytes = transferred;
          }
        });

        res.pipe(out);
        out.on('finish', () => {
          out.close(() => resolve(destPath));
        });
        out.on('error', (err) => {
          try {
            fs.unlinkSync(destPath);
          } catch {
            // ignore
          }
          reject(err);
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('Download timeout'));
    });
  });
}

function headUrlExists(targetUrl, redirectsLeft = 6, requireTrustedHost = true) {
  return new Promise((resolve) => {
    let safeUrl;
    try {
      safeUrl = assertSecureUpdateUrl(targetUrl, requireTrustedHost);
    } catch {
      resolve(false);
      return;
    }

    const req = https.request(
      safeUrl,
      {
        method: 'HEAD',
        headers: { 'User-Agent': 'KairoPro-Updater/1.0' },
        timeout: 12000,
      },
      (res) => {
        res.resume();
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirectsLeft > 0) {
          const nextUrl = new URL(res.headers.location, safeUrl).toString();
          resolve(headUrlExists(nextUrl, redirectsLeft - 1, requireTrustedHost));
          return;
        }
        resolve(res.statusCode === 200 || res.statusCode === 206);
      }
    );
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.end();
  });
}

async function findGitHubReleaseAssetForPlatform(versionOrLatest) {
  const apiUrl =
    versionOrLatest === 'latest'
      ? `${DEFAULT_GITHUB_API_RELEASES}/latest`
      : `${DEFAULT_GITHUB_API_RELEASES}/tags/v${String(versionOrLatest).replace(/^v/i, '')}`;
  try {
    const rel = await fetchJsonFollowRedirects(apiUrl);
    const assets = Array.isArray(rel?.assets) ? rel.assets : [];
    const ext = process.platform === 'win32' ? '.exe' : process.platform === 'darwin' ? '.dmg' : '';
    if (!ext) return null;
    const match = assets.find(
      (a) =>
        typeof a?.name === 'string' &&
        a.name.toLowerCase().endsWith(ext) &&
        typeof a?.browser_download_url === 'string' &&
        (Number(a.size) || 0) >= 5 * 1024 * 1024
    );
    if (!match) return null;
    return {
      version: String(rel?.tag_name || '').replace(/^v/i, ''),
      url: match.browser_download_url,
    };
  } catch {
    return null;
  }
}

function getPlatformFriendlyName() {
  if (process.platform === 'darwin') return 'macOS (.dmg)';
  if (process.platform === 'win32') return 'Windows (.exe)';
  return 'Desktop';
}

function resolvePlatformAssetUrl(manifest) {
  const ver = String(manifest?.version || app.getVersion()).replace(/^v/i, '');
  if (process.platform === 'win32') {
    if (manifest?.winAssetUrl) return manifest.winAssetUrl;
    return `${DEFAULT_RELEASE_DOWNLOAD_BASE}/v${ver}/KairoPro-${ver}-Windows.exe`;
  }
  if (process.platform === 'darwin') {
    if (manifest?.macAssetUrl) return manifest.macAssetUrl;
    return `${DEFAULT_RELEASE_DOWNLOAD_BASE}/v${ver}/KairoPro-${ver}-macOS.dmg`;
  }
  return manifest?.downloadUrl || `${DEFAULT_RELEASE_DOWNLOAD_BASE}/v${ver}`;
}

async function verifyReadyPlatformInstaller(manifest, usingDefaultFeed) {
  const expectedUrl = resolvePlatformAssetUrl(manifest);
  const directOk = await headUrlExists(expectedUrl, 6, usingDefaultFeed);
  if (directOk) {
    return {
      ready: true,
      version: String(manifest?.version || '').replace(/^v/i, ''),
      url: expectedUrl,
    };
  }
  if (usingDefaultFeed) {
    const tagAsset = await findGitHubReleaseAssetForPlatform(manifest?.version || 'latest');
    if (tagAsset?.url) {
      return {
        ready: true,
        version: tagAsset.version || String(manifest?.version || '').replace(/^v/i, ''),
        url: tagAsset.url,
      };
    }
  }
  return { ready: false, version: String(manifest?.version || '').replace(/^v/i, ''), url: null };
}

async function performCheckForUpdates(customFeedUrl) {
  sendUpdateStatus({ state: 'checking', message: 'กำลังตรวจสอบเวอร์ชันล่าสุด...' });
  const target = assertSecureUpdateUrl(normalizeManifestUrl(customFeedUrl || configuredFeedUrl), false);
  const sep = target.includes('?') ? '&' : '?';
  const manifest = await fetchJsonFollowRedirects(`${target}${sep}t=${Date.now()}`);
  latestManifest = manifest;
  verifiedDownloadUrl = null;

  const remoteVer = String(manifest?.version || '').replace(/^v/i, '');
  const currentVer = app.getVersion();
  const notes = Array.isArray(manifest?.notesThai) ? manifest.notesThai : [];
  const usingDefaultFeed = configuredFeedUrl === DEFAULT_MANIFEST_URL;

  if (remoteVer && compareSemver(remoteVer, currentVer) > 0) {
    // Verify the installer binary for THIS OS is actually uploaded & downloadable (never trigger HTTP 404!)
    const check = await verifyReadyPlatformInstaller(manifest, usingDefaultFeed);
    if (check.ready && check.url) {
      verifiedDownloadUrl = check.url;
      sendUpdateStatus({
        state: 'available',
        version: check.version || remoteVer,
        releaseNotes: notes,
        message: `พบ KairoPro เวอร์ชันใหม่ v${check.version || remoteVer} พร้อมอัปเดตแล้ว`,
      });
      return;
    }

    // Fallback: check if the latest published GitHub Release already has a newer ready binary for this OS
    if (usingDefaultFeed) {
      const latestPublished = await findGitHubReleaseAssetForPlatform('latest');
      if (
        latestPublished?.url &&
        latestPublished.version &&
        compareSemver(latestPublished.version, currentVer) > 0
      ) {
        verifiedDownloadUrl = latestPublished.url;
        latestManifest = { ...manifest, version: latestPublished.version };
        sendUpdateStatus({
          state: 'available',
          version: latestPublished.version,
          releaseNotes: notes,
          message: `พบ KairoPro เวอร์ชันใหม่ v${latestPublished.version} พร้อมอัปเดตแล้ว`,
        });
        return;
      }
    }

    sendUpdateStatus({
      state: 'not-available',
      version: currentVer,
      releaseNotes: notes,
      message: `พบเวอร์ชัน v${remoteVer} แล้ว แต่ไฟล์ติดตั้ง ${getPlatformFriendlyName()} กำลังบิลด์บนเซิร์ฟเวอร์ (รอสักครู่แล้วกดตรวจสอบใหม่)`,
    });
  } else {
    sendUpdateStatus({
      state: 'not-available',
      version: currentVer,
      releaseNotes: notes,
      message: `คุณกำลังใช้งาน KairoPro เวอร์ชันล่าสุด (v${currentVer}) แล้ว`,
    });
  }
}

async function performDownloadUpdate() {
  if (!latestManifest?.version) {
    await performCheckForUpdates();
  }
  const ver = String(latestManifest?.version || app.getVersion())
    .replace(/^v/i, '')
    .replace(/[^0-9A-Za-z._-]/g, '');
  const usingDefaultFeed = configuredFeedUrl === DEFAULT_MANIFEST_URL;

  let assetUrl = verifiedDownloadUrl || resolvePlatformAssetUrl(latestManifest);
  const existsNow = await headUrlExists(assetUrl, 6, usingDefaultFeed);
  if (!existsNow && usingDefaultFeed) {
    const fallbackAsset = await findGitHubReleaseAssetForPlatform(ver);
    if (fallbackAsset?.url) {
      assetUrl = fallbackAsset.url;
    } else {
      throw new Error(
        `ไฟล์ติดตั้ง ${getPlatformFriendlyName()} สำหรับ v${ver} ยังสร้างบนเซิร์ฟเวอร์ไม่เสร็จ กรุณารอสักครู่แล้วลองใหม่`
      );
    }
  } else if (!existsNow) {
    throw new Error(
      `ยังไม่พบไฟล์ติดตั้ง ${getPlatformFriendlyName()} สำหรับ v${ver} บนเซิร์ฟเวอร์อัปเดต`
    );
  }

  assertSecureUpdateUrl(assetUrl, usingDefaultFeed);

  const ext = process.platform === 'win32' ? 'Windows.exe' : 'macOS.dmg';
  const destPath = path.join(os.tmpdir(), `KairoPro-${ver}-${ext}`);

  sendUpdateStatus({
    state: 'downloading',
    version: ver,
    percent: 0,
    message: `กำลังดาวน์โหลด KairoPro v${ver} ผ่านช่องทางเข้ารหัส HTTPS...`,
  });

  await downloadFileWithProgress(
    assetUrl,
    destPath,
    (prog) => {
      sendUpdateStatus({
        state: 'downloading',
        version: ver,
        percent: prog.percent,
        transferred: prog.transferred,
        total: prog.total,
        bytesPerSecond: prog.bytesPerSecond,
        message: `กำลังดาวน์โหลดอัปเดต v${ver} (${prog.percent}%)`,
      });
    },
    6,
    usingDefaultFeed
  );

  // Security verification: validate executable structure and SHA-256 checksum (if provided)
  try {
    verifyInstallerMagicBytes(destPath);
    const expectedSha =
      process.platform === 'win32'
        ? latestManifest?.sha256Win
        : process.platform === 'darwin'
          ? latestManifest?.sha256Mac
          : null;
    if (expectedSha && /^[a-f0-9]{64}$/i.test(String(expectedSha).trim())) {
      const actualSha = await computeFileSha256(destPath);
      if (actualSha.toLowerCase() !== String(expectedSha).trim().toLowerCase()) {
        throw new Error(
          'ตรวจพบความผิดปกติของไฟล์อัปเดต (รหัสตรวจสอบ SHA-256 ไม่ตรงกัน) ยกเลิกการติดตั้งเพื่อความปลอดภัย'
        );
      }
    }
  } catch (verifyErr) {
    try {
      fs.unlinkSync(destPath);
    } catch {
      // ignore
    }
    downloadedInstallerPath = null;
    throw verifyErr;
  }

  downloadedInstallerPath = destPath;
  sendUpdateStatus({
    state: 'downloaded',
    version: ver,
    percent: 100,
    message: `ดาวน์โหลดและตรวจสอบความถูกต้องของ KairoPro v${ver} เสร็จสิ้น พร้อมติดตั้งและรีสตาร์ต`,
  });
}

function installMacDmgAndRelaunch(dmgPath) {
  const mountPoint = path.join(os.tmpdir(), `kairopro-mount-${Date.now()}`);
  fs.mkdirSync(mountPoint, { recursive: true });

  execFile('hdiutil', ['attach', dmgPath, '-nobrowse', '-readonly', '-mountpoint', mountPoint], (err) => {
    if (err) {
      shell.openPath(dmgPath);
      return;
    }
    const sourceApp = path.join(mountPoint, 'KairoPro.app');
    const targetApp = '/Applications/KairoPro.app';

    if (!fs.existsSync(sourceApp)) {
      execFile('hdiutil', ['detach', mountPoint, '-quiet'], () => {});
      shell.openPath(dmgPath);
      return;
    }

    execFile('ditto', [sourceApp, targetApp], (copyErr) => {
      execFile('hdiutil', ['detach', mountPoint, '-quiet'], () => {});
      if (copyErr) {
        // Fallback if /Applications requires elevation: open DMG cleanly for drag-replace
        shell.openPath(dmgPath);
        return;
      }
      isQuitting = true;
      const relaunchExec = path.join(targetApp, 'Contents', 'MacOS', 'KairoPro');
      app.relaunch({ execPath: relaunchExec });
      app.exit(0);
    });
  });
}

/**
 * Serves the built Vite `dist/` bundle over localhost so IndexedDB, localStorage,
 * Tesseract WASM OCR, and SPA routing work identically to web without `file://` issues.
 */
function startStaticDistServer(distDir) {
  const resolvedDistDir = path.resolve(distDir);
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Method Not Allowed');
        return;
      }

      const reqUrl = (req.url || '/').split('?')[0];
      let relPath = '/index.html';
      try {
        relPath = decodeURIComponent(reqUrl);
      } catch {
        relPath = '/index.html';
      }
      if (relPath === '/' || relPath === '') relPath = '/index.html';

      // Strict path-traversal protection: guarantee resolved file stays inside distDir
      let filePath = path.resolve(resolvedDistDir, '.' + relPath);
      const insideDist =
        filePath === resolvedDistDir || filePath.startsWith(resolvedDistDir + path.sep);
      if (!insideDist || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(resolvedDistDir, 'index.html');
      }

      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control':
          ext === '.html' || ext === '.json' ? 'no-cache' : 'public, max-age=31536000',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), usb=(), midi=()',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(filePath).pipe(res);
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

/**
 * Lock down Chromium permissions & block untrusted <webview> attachment.
 * Only Desktop Notifications (for TP1 / SL price alerts) are permitted.
 */
function configureSessionSecurity() {
  const allowedPermissions = new Set(['notifications']);

  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(allowedPermissions.has(permission));
  });

  if (typeof session.defaultSession.setPermissionCheckHandler === 'function') {
    session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
      return allowedPermissions.has(permission);
    });
  }

  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (event) => {
      event.preventDefault();
    });
  });
}

/**
 * Enable direct real-time market data, news, dividends, and company profile fetches
 * inside the standalone Desktop App without needing any external proxy server.
 */
function configureMarketCorsBypass() {
  const allowedHosts = [
    'scanner.tradingview.com',
    's3-symbol-logo.tradingview.com',
    'news-headlines.tradingview.com',
    'query1.finance.yahoo.com',
    'query2.finance.yahoo.com',
    'api.nasdaq.com',
    'www.bing.com',
    'bing.com',
    'news.google.com',
    'translate.googleapis.com',
    'clients5.google.com',
    'en.wikipedia.org',
    'th.wikipedia.org',
    'assets.parqet.com',
    'assets.coincap.io',
    'cdn.jsdelivr.net',
    'bin.bnbstatic.com',
    'api.binance.com',
    'data-api.binance.vision',
    'forex-data-feed.swissquote.com',
    'nfs.faireconomy.media',
    'cdn-nfs.faireconomy.media',
    'api.frankfurter.app',
    'api.frankfurter.dev',
    'ts-api.cnbc.com',
    'open.er-api.com',
    'github.com',
    'objects.githubusercontent.com',
    'raw.githubusercontent.com',
    'release-assets.githubusercontent.com',
    'huggingface.co',
    'hf.co',
    'xethub.hf.co',
  ];

  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    try {
      const host = new URL(details.url).hostname;
      if (allowedHosts.some((h) => host === h || host.endsWith('.' + h))) {
        details.requestHeaders['User-Agent'] =
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
        delete details.requestHeaders['Origin'];
        delete details.requestHeaders['Referer'];
      }
    } catch {
      // ignore invalid url
    }
    callback({ requestHeaders: details.requestHeaders });
  });

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    try {
      const host = new URL(details.url).hostname;
      if (allowedHosts.some((h) => host === h || host.endsWith('.' + h))) {
        const headers = Object.assign({}, details.responseHeaders);
        delete headers['access-control-allow-origin'];
        delete headers['Access-Control-Allow-Origin'];
        delete headers['access-control-allow-headers'];
        delete headers['Access-Control-Allow-Headers'];
        headers['Access-Control-Allow-Origin'] = [appOrigin || '*'];
        headers['Access-Control-Allow-Headers'] = ['Content-Type, Authorization, X-Requested-With'];
        headers['Access-Control-Allow-Methods'] = ['GET, POST, OPTIONS'];
        callback({ responseHeaders: headers });
        return;
      }
    } catch {
      // ignore
    }
    callback({ responseHeaders: details.responseHeaders });
  });
}

function buildNativeMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac
      ? [
          {
            label: 'KairoPro',
            submenu: [
              {
                label: 'เกี่ยวกับ KairoPro',
                click: () => {
                  dialog.showMessageBox(mainWindow, {
                    type: 'info',
                    title: 'เกี่ยวกับ KairoPro',
                    message: `KairoPro v${app.getVersion()}`,
                    detail:
                      'Real-Time Multi-Market & AI Wealth Terminal\nลิขสิทธิ์โดย Mr.KAJORN (© Mr.KAJORN)\nรองรับหุ้นสหรัฐฯ หุ้นไทย ทองคำ แร่ธาตุ โภคภัณฑ์ คริปโต 24/7 และฟอเร็กซ์แบบเรียลไทม์',
                  });
                },
              },
              {
                label: 'ตรวจสอบอัปเดตซอฟต์แวร์...',
                click: () => {
                  performCheckForUpdates().catch(() => {});
                },
              },
              { type: 'separator' },
              { role: 'services' },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit', label: 'ออกจาก KairoPro' },
            ],
          },
        ]
      : []),
    {
      label: 'แก้ไข',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'มุมมอง',
      submenu: [
        { role: 'reload', label: 'รีเฟรชหน้าจอ' },
        { role: 'forceReload' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'หน้าต่าง',
      submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'close' }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function createWindow() {
  const winState = loadWindowState();
  const bgHex = desktopPrefs.themeMode === 'dark' ? '#0B111C' : '#EEF2F7';

  mainWindow = new BrowserWindow({
    x: winState.x,
    y: winState.y,
    width: winState.width,
    height: winState.height,
    minWidth: 960,
    minHeight: 680,
    show: false,
    title: 'KairoPro — Real-Time Market & AI Wealth Terminal © Mr.KAJORN',
    backgroundColor: bgHex,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      navigateOnDragDrop: false,
    },
  });

  if (winState.isMaximized) {
    mainWindow.maximize();
  }

  let saveBoundsTimer = null;
  const scheduleBoundsSave = () => {
    if (saveBoundsTimer) clearTimeout(saveBoundsTimer);
    saveBoundsTimer = setTimeout(() => saveWindowState(mainWindow), 320);
  };
  mainWindow.on('resize', scheduleBoundsSave);
  mainWindow.on('move', scheduleBoundsSave);
  mainWindow.on('maximize', scheduleBoundsSave);
  mainWindow.on('unmaximize', scheduleBoundsSave);

  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
    }
  });

  // Hide to Menu Bar / System Tray when closing window if closeToTray is enabled
  mainWindow.on('close', (event) => {
    saveWindowState(mainWindow);
    if (!isQuitting && tray && desktopPrefs.closeToTray) {
      event.preventDefault();
      mainWindow.hide();
    } else if (!isQuitting) {
      isQuitting = true;
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  // Native Desktop Right-Click Context Menu (Cut / Copy / Paste / Select All)
  mainWindow.webContents.on('context-menu', (_event, params) => {
    const menuItems = [];
    if (params.isEditable) {
      menuItems.push(
        { role: 'undo', label: 'เลิกทำ' },
        { role: 'redo', label: 'ทำซ้ำ' },
        { type: 'separator' },
        { role: 'cut', label: 'ตัด', enabled: params.editFlags.canCut },
        { role: 'copy', label: 'คัดลอก', enabled: params.editFlags.canCopy },
        { role: 'paste', label: 'วาง', enabled: params.editFlags.canPaste },
        { type: 'separator' },
        { role: 'selectAll', label: 'เลือกทั้งหมด' }
      );
    } else if (params.selectionText && params.selectionText.trim().length > 0) {
      menuItems.push(
        { role: 'copy', label: 'คัดลอกข้อความ' },
        { role: 'selectAll', label: 'เลือกทั้งหมด' }
      );
    } else {
      menuItems.push(
        { role: 'reload', label: 'รีเฟรชหน้าจอ' },
        { role: 'selectAll', label: 'เลือกทั้งหมด' }
      );
    }
    if (menuItems.length > 0 && mainWindow && !mainWindow.isDestroyed()) {
      Menu.buildFromTemplate(menuItems).popup({ window: mainWindow });
    }
  });

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    try {
      const parsed = new URL(targetUrl);
      if (appOrigin && parsed.origin === appOrigin) {
        return;
      }
      event.preventDefault();
      if (isSafeExternalUrl(targetUrl)) {
        shell.openExternal(targetUrl);
      }
    } catch {
      event.preventDefault();
    }
  });

  const devUrl = process.env.KAIRO_DEV_URL;
  if (devUrl) {
    appOrigin = new URL(devUrl).origin;
    await mainWindow.loadURL(devUrl);
  } else {
    const distDir = path.join(__dirname, '..', 'dist');
    const started = await startStaticDistServer(distDir);
    staticServer = started.server;
    appOrigin = new URL(started.url).origin;
    await mainWindow.loadURL(started.url);
  }
}

ipcMain.handle('kairo:getVersion', () => ({
  version: app.getVersion(),
  platform: process.platform,
  isPackaged: app.isPackaged,
  feedUrl: configuredFeedUrl,
}));

ipcMain.handle('kairo:setFeedUrl', (_event, url) => {
  const normalized = normalizeManifestUrl(url);
  try {
    assertSecureUpdateUrl(normalized, false);
  } catch (err) {
    return { ok: false, message: err?.message || 'ต้องใช้ลิงก์ HTTPS เท่านั้น' };
  }
  configuredFeedUrl = normalized;
  saveFeedUrl(configuredFeedUrl);
  return { ok: true, message: 'บันทึกช่องทางอัปเดต (HTTPS) เรียบร้อยแล้ว' };
});

ipcMain.handle('kairo:checkUpdate', async (_event, customFeedUrl) => {
  try {
    if (customFeedUrl) {
      const normalized = normalizeManifestUrl(customFeedUrl);
      assertSecureUpdateUrl(normalized, false);
      configuredFeedUrl = normalized;
      saveFeedUrl(configuredFeedUrl);
    }
    await performCheckForUpdates(configuredFeedUrl);
    return { ok: true };
  } catch (err) {
    const msg = err?.message || 'ตรวจสอบอัปเดตไม่สำเร็จ';
    sendUpdateStatus({ state: 'error', message: msg });
    return { ok: false, message: msg };
  }
});

ipcMain.handle('kairo:downloadUpdate', async () => {
  try {
    await performDownloadUpdate();
    return { ok: true };
  } catch (err) {
    const msg = err?.message || 'ดาวน์โหลดอัปเดตไม่สำเร็จ';
    sendUpdateStatus({ state: 'error', message: msg });
    return { ok: false, message: msg };
  }
});

ipcMain.handle('kairo:installUpdate', () => {
  if (!downloadedInstallerPath || !fs.existsSync(downloadedInstallerPath)) return;
  const resolved = path.resolve(downloadedInstallerPath);
  const tmpDir = path.resolve(os.tmpdir());
  const baseName = path.basename(resolved);
  if (
    !resolved.startsWith(tmpDir + path.sep) ||
    !/^KairoPro-[0-9A-Za-z._-]+-(Windows\.exe|macOS\.dmg)$/.test(baseName)
  ) {
    return;
  }
  if (process.platform === 'win32') {
    isQuitting = true;
    const child = spawn(resolved, [], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    app.quit();
    return;
  }
  if (process.platform === 'darwin') {
    installMacDmgAndRelaunch(resolved);
  } else {
    shell.openPath(resolved);
  }
});

ipcMain.handle('kairo:openExternal', (_event, url) => {
  if (isSafeExternalUrl(url)) {
    return shell.openExternal(url);
  }
});

ipcMain.handle('kairo:setTheme', (_event, mode) => {
  const clean = mode === 'dark' ? 'dark' : 'light';
  saveDesktopPrefs({ themeMode: clean });
  nativeTheme.themeSource = clean;
  if (mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.setBackgroundColor(clean === 'dark' ? '#0B111C' : '#EEF2F7');
    } catch {}
  }
  return { ok: true };
});

ipcMain.handle('kairo:getDesktopPrefs', () => ({
  themeMode: desktopPrefs.themeMode,
  closeToTray: desktopPrefs.closeToTray,
  openAtLogin: desktopPrefs.openAtLogin,
}));

ipcMain.handle('kairo:setDesktopPrefs', (_event, patch) => {
  const next = {};
  if (typeof patch?.closeToTray === 'boolean') next.closeToTray = patch.closeToTray;
  if (typeof patch?.openAtLogin === 'boolean') {
    next.openAtLogin = patch.openAtLogin;
    try {
      app.setLoginItemSettings({
        openAtLogin: patch.openAtLogin,
        openAsHidden: true,
      });
    } catch {
      // ignore on unsupported platforms or dev mode
    }
  }
  saveDesktopPrefs(next);
  return {
    themeMode: desktopPrefs.themeMode,
    closeToTray: desktopPrefs.closeToTray,
    openAtLogin: desktopPrefs.openAtLogin,
  };
});

ipcMain.handle('kairo:setBadgeCount', (_event, count) => {
  const n = Math.max(0, Math.min(999, Math.floor(Number(count) || 0)));
  try {
    if (typeof app.setBadgeCount === 'function') {
      app.setBadgeCount(n);
    }
  } catch {
    // ignore
  }
});

function createAppTray() {
  if (tray) return;
  try {
    const iconCandidates = [
      path.join(__dirname, '..', 'build', 'icon.png'),
      path.join(process.resourcesPath || '', 'icon.png'),
    ];
    let icon = nativeImage.createEmpty();
    for (const p of iconCandidates) {
      if (p && fs.existsSync(p)) {
        const img = nativeImage.createFromPath(p);
        if (!img.isEmpty()) {
          icon = img.resize({ width: 18, height: 18 });
          break;
        }
      }
    }
    tray = new Tray(icon);
    tray.setToolTip('KairoPro — ราคาสด & แจ้งเตือน AI');
    if (process.platform === 'darwin') {
      tray.setTitle(' KairoPro');
    }

    const showMainWindow = () => {
      if (!mainWindow || mainWindow.isDestroyed()) {
        createWindow();
        return;
      }
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    };

    const trayMenu = Menu.buildFromTemplate([
      {
        label: 'เปิดหน้าต่าง KairoPro',
        click: showMainWindow,
      },
      {
        label: 'ซ่อนไปทำงานพื้นหลัง (รับแจ้งเตือนต่อ)',
        click: () => {
          if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
        },
      },
      { type: 'separator' },
      {
        label: 'ตรวจสอบอัปเดตซอฟต์แวร์...',
        click: () => {
          showMainWindow();
          performCheckForUpdates().catch(() => {});
        },
      },
      { type: 'separator' },
      {
        label: 'ออกจาก KairoPro',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);

    tray.setContextMenu(trayMenu);
    tray.on('double-click', showMainWindow);
  } catch {
    tray = null;
  }
}

ipcMain.handle('kairo:updateTrayTicker', (_event, rawText) => {
  if (!tray) return;
  const clean = String(rawText || '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 48);
  if (!clean) return;
  try {
    if (process.platform === 'darwin') {
      tray.setTitle(` ${clean}`);
    }
    tray.setToolTip(`KairoPro • ${clean}`);
  } catch {
    // ignore tray update errors
  }
});

async function translateSingleNode(text) {
  const clean = String(text || '').trim().slice(0, 1400);
  if (!clean || /[\u0E00-\u0E7F]/.test(clean.slice(0, 80))) return clean;

  // Primary: Google Translate GTX via Node https (zero CORS / Electron restrictions)
  try {
    const u1 = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=th&dt=t&q=${encodeURIComponent(clean)}`;
    const j1 = await fetchJsonFollowRedirects(u1);
    if (Array.isArray(j1?.[0])) {
      const out = j1[0].map((seg) => seg?.[0] || '').join('').trim();
      if (out && /[\u0E00-\u0E7F]/.test(out)) return out;
    }
  } catch {
    // try backup endpoint
  }

  // Backup: clients5.google.com
  try {
    const u2 = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=th&q=${encodeURIComponent(clean)}`;
    const j2 = await fetchJsonFollowRedirects(u2);
    const out2 = Array.isArray(j2?.[0]) ? j2[0].map((s) => (Array.isArray(s) ? s[0] : s)).join('') : Array.isArray(j2) ? String(j2[0] || '') : '';
    if (out2 && /[\u0E00-\u0E7F]/.test(out2)) return out2.trim();
  } catch {
    // fallback to original
  }
  return clean;
}

ipcMain.handle('kairo:translateTexts', async (_event, texts) => {
  const list = Array.isArray(texts) ? texts.slice(0, 24).map((t) => String(t || '').trim()) : [];
  if (list.length === 0) return [];

  // Batch up to ~1,100 chars per request so Google Translate doesn't throttle 20 parallel calls
  const out = [...list];
  let idx = 0;
  while (idx < list.length) {
    const chunkIndices = [];
    const chunkTexts = [];
    let charBudget = 0;
    while (idx < list.length) {
      const t = list[idx];
      if (!t || /[\u0E00-\u0E7F]/.test(t.slice(0, 80))) {
        idx++;
        continue;
      }
      if (chunkTexts.length > 0 && charBudget + t.length > 1050) break;
      chunkIndices.push(idx);
      chunkTexts.push(t);
      charBudget += t.length + 6;
      idx++;
      if (chunkTexts.length >= 6) break;
    }

    if (chunkTexts.length === 0) continue;

    let batchWorked = false;
    if (chunkTexts.length > 1) {
      try {
        const joined = chunkTexts.join('\n|||\n');
        const translated = await translateSingleNode(joined);
        const parts = translated.split(/\s*\|\|\|\s*/);
        if (parts.length === chunkTexts.length && parts.every((p) => p.trim().length > 0)) {
          chunkIndices.forEach((origIdx, k) => {
            out[origIdx] = parts[k].trim();
          });
          batchWorked = true;
        }
      } catch {
        batchWorked = false;
      }
    }

    if (!batchWorked) {
      for (let k = 0; k < chunkIndices.length; k++) {
        out[chunkIndices[k]] = await translateSingleNode(chunkTexts[k]);
      }
    }
  }
  return out;
});

function validateAiEndpointUrlNode(rawUrl, kind) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return { ok: false, reason: 'URL ว่างเปล่า' };
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'รูปแบบ URL ไม่ถูกต้อง' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'ไม่อนุญาตให้ฝัง credentials ใน URL' };
  }
  const proto = parsed.protocol.toLowerCase();
  const host = parsed.hostname.toLowerCase();
  const bareHost = host.replace(/^\[|\]$/g, '');
  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || bareHost === '::1';
  if (kind === 'LOCAL') {
    if ((proto !== 'http:' && proto !== 'https:') || !isLoopback) {
      return { ok: false, reason: 'Local LLM อนุญาตเฉพาะ http(s)://127.0.0.1 หรือ localhost เท่านั้น' };
    }
    return { ok: true, normalizedUrl: parsed.toString().replace(/\/+$/, '') };
  }
  const isPrivateOrReserved =
    isLoopback ||
    bareHost === '::' ||
    /^0\./.test(bareHost) ||
    /^127\./.test(bareHost) ||
    /^10\./.test(bareHost) ||
    /^192\.168\./.test(bareHost) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(bareHost) ||
    /^169\.254\./.test(bareHost) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(bareHost) ||
    /^(?:fc|fd)[0-9a-f]{2}:/i.test(bareHost) ||
    /^fe[89ab][0-9a-f]:/i.test(bareHost) ||
    /^::ffff:/i.test(bareHost);
  if (proto !== 'https:' || isPrivateOrReserved) {
    return { ok: false, reason: 'Cloud AI API ต้องใช้ https:// สาธารณะเท่านั้น' };
  }
  return { ok: true, normalizedUrl: parsed.toString().replace(/\/+$/, '') };
}

ipcMain.handle('kairo:invokeAI', async (_event, req) => {
  try {
    const rawUrl = String(req?.url || '');
    const kind = req?.kind === 'LOCAL' ? 'LOCAL' : 'CLOUD';
    const check = validateAiEndpointUrlNode(rawUrl, kind);
    if (!check.ok) {
      return { ok: false, status: 400, data: null, error: check.reason };
    }
    const method = req?.method === 'GET' ? 'GET' : 'POST';
    const rawHeaders = req?.headers && typeof req.headers === 'object' ? req.headers : {};
    const headers = { Accept: 'application/json' };
    if (method === 'POST') headers['Content-Type'] = 'application/json';
    for (const [k, v] of Object.entries(rawHeaders)) {
      const lower = k.toLowerCase();
      if (
        (lower === 'authorization' || lower === 'x-api-key' || lower === 'http-referer' || lower === 'x-title') &&
        typeof v === 'string' &&
        v.trim()
      ) {
        headers[k] = v.trim();
      }
    }

    const upstream = await fetch(check.normalizedUrl, {
      method,
      headers,
      body: method === 'POST' ? JSON.stringify(req?.body ?? {}) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(kind === 'LOCAL' ? 90_000 : 35_000),
    });
    const text = await upstream.text();
    let parsedData = null;
    try {
      parsedData = text ? JSON.parse(text) : null;
    } catch {
      parsedData = { rawText: text.slice(0, 600) };
    }
    return {
      ok: upstream.ok,
      status: upstream.status,
      data: parsedData,
      error: upstream.ok ? undefined : parsedData?.error?.message || `HTTP ${upstream.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: err?.message || 'Electron AI bridge error',
    };
  }
});

// ── Electron Native 1-Click Ollama Lifecycle IPC ─────────────────────────────
let electronOllamaPullState = { status: 'IDLE', model: '', progressPct: 0, detail: '' };

function findOllamaDesktopHost() {
  const home = os.homedir();
  const plat = process.platform;
  if (plat === 'darwin') {
    const appPaths = ['/Applications/Ollama.app', path.join(home, 'Applications', 'Ollama.app')];
    const appBundle = appPaths.find((p) => fs.existsSync(p)) || null;
    const binPaths = [
      '/usr/local/bin/ollama',
      '/opt/homebrew/bin/ollama',
      path.join(home, 'Applications', 'Ollama.app', 'Contents', 'Resources', 'ollama'),
      '/Applications/Ollama.app/Contents/Resources/ollama',
    ];
    const binaryPath = binPaths.find((p) => fs.existsSync(p)) || null;
    return { installed: Boolean(appBundle || binaryPath), binaryPath, appBundle };
  }
  if (plat === 'win32') {
    const localApp = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const winBin = path.join(localApp, 'Programs', 'Ollama', 'ollama.exe');
    const exists = fs.existsSync(winBin);
    return { installed: exists, binaryPath: exists ? winBin : null, appBundle: null };
  }
  const linBin = ['/usr/local/bin/ollama', '/usr/bin/ollama'].find((p) => fs.existsSync(p)) || null;
  return { installed: Boolean(linBin), binaryPath: linBin, appBundle: null };
}

async function probeElectronOllamaTags() {
  try {
    const r = await fetch('http://127.0.0.1:11434/api/tags', { signal: AbortSignal.timeout(1500) });
    if (!r.ok) return { running: false, models: [] };
    const j = await r.json();
    const models = Array.isArray(j?.models)
      ? j.models.map((m) => String(m?.name || '')).filter(Boolean)
      : [];
    return { running: true, models };
  } catch {
    return { running: false, models: [] };
  }
}

ipcMain.handle('kairo:ollamaStatus', async () => {
  const bin = findOllamaDesktopHost();
  const probe = await probeElectronOllamaTags();
  return {
    installed: bin.installed || probe.running,
    running: probe.running,
    endpoint: 'http://127.0.0.1:11434/v1',
    models: probe.models,
    platform: process.platform,
    binaryPath: bin.binaryPath,
    canAutoInstall: process.platform === 'darwin' || process.platform === 'win32',
  };
});

ipcMain.handle('kairo:ollamaStart', async () => {
  const already = await probeElectronOllamaTags();
  if (already.running) {
    return { ok: true, running: true, message: 'Ollama กำลังทำงานอยู่แล้ว' };
  }
  const bin = findOllamaDesktopHost();
  if (!bin.installed) {
    return { ok: false, running: false, message: 'ยังไม่ได้ติดตั้ง Ollama บนเครื่องนี้' };
  }
  try {
    if (process.platform === 'darwin' && bin.appBundle) {
      const openErr = await shell.openPath(bin.appBundle);
      if (openErr) return { ok: false, running: false, message: `เปิด Ollama.app ไม่สำเร็จ: ${openErr}` };
    } else if (bin.binaryPath) {
      const child = spawn(bin.binaryPath, ['serve'], { detached: true, stdio: 'ignore' });
      child.unref();
    }
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => setTimeout(r, 600));
      const check = await probeElectronOllamaTags();
      if (check.running) {
        return { ok: true, running: true, message: 'เปิด Ollama สำเร็จพร้อมใช้งานแล้ว' };
      }
    }
    return { ok: false, running: false, message: 'สั่งเปิด Ollama แล้ว กรุณารอสักครู่แล้วกดรีเฟรช' };
  } catch (err) {
    return { ok: false, running: false, message: err?.message || 'เปิด Ollama ไม่สำเร็จ' };
  }
});

ipcMain.handle('kairo:ollamaInstall', async () => {
  const plat = process.platform;
  if (plat !== 'darwin' && plat !== 'win32') {
    await shell.openExternal('https://ollama.com/download');
    return { ok: true, manualUrl: 'https://ollama.com/download', message: 'เปิดหน้าดาวน์โหลด Ollama ทางการแล้ว' };
  }
  try {
    const dlUrl =
      plat === 'darwin'
        ? 'https://ollama.com/download/Ollama-darwin.zip'
        : 'https://ollama.com/download/OllamaSetup.exe';
    const resp = await fetch(dlUrl, { signal: AbortSignal.timeout(180_000) });
    if (!resp.ok || !String(resp.url || '').startsWith('https://')) {
      return { ok: false, manualUrl: 'https://ollama.com/download', message: `ดาวน์โหลดไม่สำเร็จหรือไม่ปลอดภัย (HTTP ${resp.status})` };
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    const validMagic =
      plat === 'darwin'
        ? buf.length >= 2 && buf[0] === 0x50 && buf[1] === 0x4b
        : buf.length >= 2 && buf[0] === 0x4d && buf[1] === 0x5a;
    if (!validMagic) {
      return { ok: false, manualUrl: 'https://ollama.com/download', message: 'ไฟล์ที่ดาวน์โหลดไม่ผ่านการตรวจความถูกต้อง' };
    }
    const home = os.homedir();
    if (plat === 'darwin') {
      const zipPath = path.join(os.tmpdir(), `kairo-ollama-darwin-${Date.now()}.zip`);
      const userAppsDir = path.join(home, 'Applications');
      fs.mkdirSync(userAppsDir, { recursive: true });
      fs.writeFileSync(zipPath, buf);
      try {
        await new Promise((resolve, reject) => {
          const u = spawn('/usr/bin/unzip', ['-oq', zipPath, '-d', userAppsDir], { stdio: 'ignore' });
          u.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`unzip exit ${code}`))));
          u.on('error', reject);
        });
      } finally {
        fs.promises.unlink(zipPath).catch(() => {});
      }
      const appTarget = path.join(userAppsDir, 'Ollama.app');
      if (fs.existsSync(appTarget)) {
        const openErr = await shell.openPath(appTarget);
        if (openErr) {
          return { ok: false, installed: true, running: false, message: `แตกไฟล์สำเร็จแต่เปิด Ollama.app ไม่สำเร็จ: ${openErr}` };
        }
        for (let i = 0; i < 12; i++) {
          await new Promise((r) => setTimeout(r, 700));
          const check = await probeElectronOllamaTags();
          if (check.running) {
            return { ok: true, installed: true, running: true, message: 'ติดตั้งและเปิด Ollama ที่ ~/Applications/Ollama.app สำเร็จแล้ว!' };
          }
        }
        return { ok: true, installed: true, running: false, message: 'ติดตั้ง Ollama ที่ ~/Applications/Ollama.app แล้ว กรุณากดยืนยันหน้าต่างที่เปิดขึ้น' };
      }
    } else {
      const dlDir = path.join(home, 'Downloads');
      fs.mkdirSync(dlDir, { recursive: true });
      const exePath = path.join(dlDir, 'OllamaSetup.exe');
      fs.writeFileSync(exePath, buf);
      const openErr = await shell.openPath(exePath);
      if (openErr) {
        return { ok: false, manualUrl: 'https://ollama.com/download', message: `ไม่สามารถเปิด OllamaSetup.exe ได้: ${openErr}` };
      }
      return { ok: true, installed: false, running: false, message: 'เปิดหน้าต่างติดตั้ง OllamaSetup.exe แล้ว ติดตั้งเสร็จแล้วกดรีเฟรชได้เลย' };
    }
  } catch (err) {
    return { ok: false, manualUrl: 'https://ollama.com/download', message: err?.message || 'ติดตั้งไม่สำเร็จ' };
  }
});

ipcMain.handle('kairo:ollamaPullStatus', async () => electronOllamaPullState);

ipcMain.handle('kairo:ollamaPull', async (_event, rawModel) => {
  const model = String(rawModel || '').trim();
  if (!/^[a-z0-9][a-z0-9._:/-]{1,63}$/i.test(model) || model.includes('..') || model.startsWith('-') || model.startsWith('/')) {
    return { ok: false, message: 'ชื่อโมเดลไม่ถูกต้อง' };
  }
  if (electronOllamaPullState.status === 'PULLING') {
    return { ok: false, message: `กำลังดาวน์โหลดโมเดล ${electronOllamaPullState.model} อยู่ กรุณารอให้เสร็จก่อน` };
  }
  const probe = await probeElectronOllamaTags();
  if (!probe.running) {
    return { ok: false, message: 'Ollama ยังไม่ทำงาน กรุณากดเปิด Ollama ก่อนโหลดโมเดล' };
  }
  electronOllamaPullState = { status: 'PULLING', model, progressPct: 2, detail: `กำลังเชื่อมต่อเพื่อโหลด ${model}...` };
  (async () => {
    try {
      const pullResp = await fetch('http://127.0.0.1:11434/api/pull', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: model, stream: true }),
      });
      if (!pullResp.ok || !pullResp.body) {
        electronOllamaPullState = { status: 'ERROR', model, progressPct: 0, detail: 'โหลดโมเดลไม่สำเร็จ', error: `HTTP ${pullResp.status}` };
        return;
      }
      const reader = pullResp.body.getReader();
      const decoder = new TextDecoder();
      let carry = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        carry += decoder.decode(value, { stream: true });
        const lines = carry.split('\n');
        carry = lines.pop() || '';
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const evt = JSON.parse(line);
            if (evt.error) {
              electronOllamaPullState = { status: 'ERROR', model, progressPct: 0, detail: String(evt.error), error: String(evt.error) };
              await reader.cancel().catch(() => {});
              return;
            }
            const pct =
              typeof evt.total === 'number' && evt.total > 0 && typeof evt.completed === 'number'
                ? Math.min(99, Math.max(1, Math.round((evt.completed / evt.total) * 100)))
                : electronOllamaPullState.progressPct;
            electronOllamaPullState = {
              status: evt.status === 'success' ? 'DONE' : 'PULLING',
              model,
              progressPct: evt.status === 'success' ? 100 : pct,
              detail: String(evt.status || `กำลังโหลด ${model}...`),
            };
          } catch {
            // ignore
          }
        }
      }
      if (electronOllamaPullState.status === 'PULLING') {
        electronOllamaPullState = { status: 'DONE', model, progressPct: 100, detail: `โหลดโมเดล ${model} สำเร็จพร้อมใช้งาน` };
      }
    } catch (e) {
      electronOllamaPullState = { status: 'ERROR', model, progressPct: 0, detail: e?.message || 'การโหลดโมเดลขัดข้อง', error: e?.message };
    }
  })();
  return { ok: true, message: `เริ่มดาวน์โหลดโมเดล ${model} แล้ว` };
});

app.whenReady().then(async () => {
  if (!gotInstanceLock) return;
  app.setName('KairoPro');
  loadDesktopPrefs();
  loadSavedFeedUrl();
  buildNativeMenu();
  configureSessionSecurity();
  configureMarketCorsBypass();
  createAppTray();
  await createWindow();

  // Quietly check for updates 6 seconds after launch
  if (app.isPackaged) {
    setTimeout(() => {
      performCheckForUpdates().catch(() => {});
    }, 6000);
  }

  app.on('activate', () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow();
    } else {
      mainWindow.show();
      mainWindow.focus();
    }
  });
});

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('window-all-closed', () => {
  if (staticServer) {
    try {
      staticServer.close();
    } catch {
      // ignore
    }
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
