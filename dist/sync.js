// ── 클라우드 동기화 · 근로자 공유 ──
// 기록을 GitHub(비공개 Gist) 또는 구글 드라이브에 저장해 여러 휴대폰에서 같은 기록을 씁니다.
// 근로자에게는 그 사람 기록만 담긴 "보기 전용" 링크를 보냅니다.

// 구글 드라이브 연결에 필요한 값 (Google Cloud Console 에서 발급, 비워 두면 드라이브 버튼은 '준비 중')
const GOOGLE_CLIENT_ID = "";
const GOOGLE_API_KEY = "";

const SYNC_KEY = "maeil-sync";
const PROFILE_KEY = "maeil-profile";
const SIGNS_KEY = "maeil-signs";
const VIEW_KEY = "maeil-view";
const GIST_FILE = "maeil-gongsu.json";
const SHARE_FILE = "maeil-gongsu-share.json";
const DRIVE_FILE = "maeil-gongsu-data.json";
const DRIVE_FOLDER = "매일공수대장";

let syncCfg = loadJson(SYNC_KEY, {}) || {};
let profile = loadJson(PROFILE_KEY, {}) || {};
let signs = loadJson(SIGNS_KEY, {}) || {};
let shares = syncCfg.shares || {}; // { workerId: { id, provider, u } }
let viewInfo = null; // 보기 전용일 때 { name, at, boss, company }
let activeViewParam = null;
const saveSyncCfg = () => { syncCfg.shares = shares; localStorage.setItem(SYNC_KEY, JSON.stringify(syncCfg)); };
const saveProfile = () => { if (viewMode) return; profile.u = Date.now(); localStorage.setItem(PROFILE_KEY, JSON.stringify(profile)); dataSaved(); };
// 보기 전용 폰에서 한 서명은 그 폰 화면에만 (반장 기록에는 저장 안 됨)
const saveSigns = () => { if (viewMode) return; localStorage.setItem(SIGNS_KEY, JSON.stringify(signs)); dataSaved(); };
const isSyncConnected = () => (syncCfg.provider === "gist" && syncCfg.token && syncCfg.gistId) || (syncCfg.provider === "drive" && syncCfg.driveFileId);
const driveReady = () => Boolean(GOOGLE_CLIENT_ID && GOOGLE_API_KEY);

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) { resolve(); return; }
    const el = Object.assign(document.createElement("script"), { src, async: true });
    el.onload = () => resolve();
    el.onerror = () => reject(new Error("인터넷 연결을 확인해 주세요"));
    document.head.appendChild(el);
  });
}

// ── 합치기 ──
function buildCloudDoc() {
  const byKey = (fn) => (a, b) => fn(a).localeCompare(fn(b));
  return {
    app: "maeil-gongsu", v: 2, rate: dailyRate,
    profile, payrollCutoffs,
    workers: workers.slice().sort(byKey(workerKey)),
    sites: sites.slice().sort(byKey(siteKey)),
    records: records.slice().sort(byKey(recKey)),
    signs, deleted, shares
  };
}
// 키 순서와 상관없이 같은 내용이면 같은 문자열 (바뀐 게 없으면 업로드 안 함)
const stable = (v) => (Array.isArray(v) ? `[${v.map(stable).join(",")}]` : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}` : JSON.stringify(v));
const docJson = (doc) => { const { at, ...rest } = doc; return stable(rest); };

function mergeKeyed(local, remote, keyFn, del) {
  const map = new Map();
  [...local, ...(remote || [])].forEach((item) => {
    const key = keyFn(item);
    const cur = map.get(key);
    if (!cur || (item.u || 0) > (cur.u || 0)) map.set(key, item);
  });
  return [...map.values()].filter((item) => !(del[keyFn(item)] && del[keyFn(item)] >= (item.u || 0)));
}

// 처음 연결할 때: 이 휴대폰 근무자 id 를 클라우드의 같은 이름 근무자 id 로 맞춤
function alignWorkerIds(remote) {
  if (syncCfg.lastSync || !remote?.workers?.length) return;
  const map = {};
  workers.forEach((w) => { const same = remote.workers.find((x) => x.name === w.name); if (same && same.id !== w.id) map[w.id] = same.id; });
  workers = workers.filter((w) => !map[w.id]);
  records.forEach((r) => { if (map[r.worker]) { r.worker = map[r.worker]; r.u = Date.now(); } });
  // 비어 있는 기본 "근무자 1" 은 정리
  workers = workers.filter((w) => !(w.name === "근무자 1" && !records.some((r) => r.worker === w.id) && remote.workers.length));
}

function mergeInto(remote) {
  if (!remote || remote.app !== "maeil-gongsu") return;
  alignWorkerIds(remote);
  const del = { ...(remote.deleted || {}) };
  Object.entries(deleted).forEach(([k, t]) => { if (!del[k] || t > del[k]) del[k] = t; });
  const cutoff = Date.now() - 400 * 86400000;
  Object.keys(del).forEach((k) => { if (del[k] < cutoff) delete del[k]; });
  deleted = del;
  workers = mergeKeyed(workers, remote.workers, workerKey, del);
  if (!workers.length) workers = [{ id: "w1", name: "근무자 1", rate: dailyRate, otRate: defaultOtRate(dailyRate), u: 1 }];
  sites = mergeKeyed(sites, remote.sites, siteKey, del);
  records = mergeKeyed(records, remote.records, recKey, del);
  const signList = mergeKeyed(Object.entries(signs).map(([k, v]) => ({ k, ...v })), Object.entries(remote.signs || {}).map(([k, v]) => ({ k, ...v })), (x) => `g:${x.k}`, del);
  signs = Object.fromEntries(signList.map(({ k, ...v }) => [k, v]));
  const shareList = mergeKeyed(Object.entries(shares).map(([k, v]) => ({ k, ...v })), Object.entries(remote.shares || {}).map(([k, v]) => ({ k, ...v })), (x) => `h:${x.k}`, del);
  shares = Object.fromEntries(shareList.map(({ k, ...v }) => [k, v]));
  if (remote.profile && (remote.profile.u || 0) > (profile.u || 0)) profile = remote.profile;
  mergePayrollCutoffs(remote.payrollCutoffs);
  records.forEach((r) => { r.work = Number(r.work); r.ot = Number(r.ot) || 0; if (!workers.some((w) => w.id === r.worker)) r.worker = workers[0].id; });
  workers.forEach((w) => { if (w.otRate == null) w.otRate = defaultOtRate(w.rate); });
  // 합친 결과를 그대로 저장 (변경 시각은 건드리지 않음)
  localStorage.setItem(RECORDS_KEY, JSON.stringify(records));
  localStorage.setItem(WORKERS_KEY, JSON.stringify(workers));
  localStorage.setItem(SITES_KEY, JSON.stringify(sites));
  localStorage.setItem(DELETED_KEY, JSON.stringify(deleted));
  localStorage.setItem(SIGNS_KEY, JSON.stringify(signs));
  localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  markSaved();
  resetSeen();
  if (currentWorker !== "all" && !workers.some((w) => w.id === currentWorker)) currentWorker = "all";
}

// ── GitHub (비공개 Gist) ──
async function gh(path, { method = "GET", body, auth = true } = {}) {
  const headers = { Accept: "application/vnd.github+json" };
  if (auth) headers.Authorization = `Bearer ${syncCfg.token}`;
  if (body) headers["Content-Type"] = "application/json";
  let res;
  try {
    res = await fetch(`https://api.github.com${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  } catch {
    throw Object.assign(new Error("인터넷 연결을 확인해 주세요"), { offline: true });
  }
  if (!res.ok) {
    const msg = res.status === 401 ? "GitHub 토큰이 맞지 않거나 만료됐어요" : res.status === 404 ? "GitHub 저장 파일을 찾지 못했어요" : res.status === 403 ? "GitHub 요청이 잠시 막혔어요. 조금 뒤 다시 시도해 주세요" : `GitHub 오류 (${res.status})`;
    throw Object.assign(new Error(msg), { status: res.status });
  }
  return res.status === 204 ? null : res.json();
}
async function gistText(gist, file) {
  const f = gist?.files?.[file];
  if (!f) return null;
  if (f.truncated) return (await fetch(f.raw_url, { cache: "no-store" })).text();
  return f.content;
}
const gistBackend = {
  name: "GitHub",
  async connect(token) {
    syncCfg.token = token;
    const user = await gh("/user");
    let found = null;
    for (let page = 1; page <= 5 && !found; page += 1) {
      const list = await gh(`/gists?per_page=100&page=${page}`);
      found = list.find((g) => g.files?.[GIST_FILE]);
      if (list.length < 100) break;
    }
    if (!found) {
      found = await gh("/gists", { method: "POST", body: { description: "매일공수대장 데이터 (자동 동기화 · 지우지 마세요)", public: false, files: { [GIST_FILE]: { content: JSON.stringify(buildCloudDoc()) } } } });
    }
    syncCfg.provider = "gist";
    syncCfg.gistId = found.id;
    syncCfg.account = user.login;
  },
  async pull() { const text = await gistText(await gh(`/gists/${syncCfg.gistId}`), GIST_FILE); return text ? JSON.parse(text) : null; },
  async push(json) { await gh(`/gists/${syncCfg.gistId}`, { method: "PATCH", body: { files: { [GIST_FILE]: { content: json } } } }); },
  async createShare(json, name) {
    const g = await gh("/gists", { method: "POST", body: { description: `매일공수대장 공유 · ${name}`, public: false, files: { [SHARE_FILE]: { content: json } } } });
    return g.id;
  },
  async pushShare(id, json) { await gh(`/gists/${id}`, { method: "PATCH", body: { files: { [SHARE_FILE]: { content: json } } } }); },
  async deleteShare(id) { try { await gh(`/gists/${id}`, { method: "DELETE" }); } catch (e) { if (e.status !== 404) throw e; } }
};

// ── 구글 드라이브 ──
let driveToken = sessionStorage.getItem("maeil-drive-token") || "";
let driveTokenExp = Number(sessionStorage.getItem("maeil-drive-exp")) || 0;
const needDriveLogin = () => Object.assign(new Error("구글 드라이브에 다시 연결해 주세요"), { needLogin: true });
async function driveLogin() {
  await loadScript("https://accounts.google.com/gsi/client");
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: "https://www.googleapis.com/auth/drive.file",
      callback: (r) => {
        if (r.error) { reject(new Error("구글 로그인이 완료되지 않았어요")); return; }
        driveToken = r.access_token;
        driveTokenExp = Date.now() + (Number(r.expires_in) || 3600) * 1000;
        sessionStorage.setItem("maeil-drive-token", driveToken);
        sessionStorage.setItem("maeil-drive-exp", String(driveTokenExp));
        resolve(driveToken);
      },
      error_callback: () => reject(new Error("구글 로그인이 취소됐어요"))
    });
    client.requestAccessToken({ prompt: syncCfg.driveFileId ? "" : "consent" });
  });
}
async function gd(url, { method = "GET", body, type, text = false } = {}) {
  if (!driveToken || Date.now() > driveTokenExp - 60000) throw needDriveLogin();
  const headers = { Authorization: `Bearer ${driveToken}` };
  if (type) headers["Content-Type"] = type;
  let res;
  try { res = await fetch(url, { method, headers, body, cache: "no-store" }); }
  catch { throw Object.assign(new Error("인터넷 연결을 확인해 주세요"), { offline: true }); }
  if (res.status === 401) { driveToken = ""; throw needDriveLogin(); }
  if (!res.ok) throw Object.assign(new Error(res.status === 404 ? "드라이브 파일을 찾지 못했어요" : `구글 드라이브 오류 (${res.status})`), { status: res.status });
  if (res.status === 204) return null;
  return text ? res.text() : res.json();
}
const DRIVE = "https://www.googleapis.com/drive/v3/files";
const DRIVE_UP = "https://www.googleapis.com/upload/drive/v3/files";
async function driveFind(q) { return (await gd(`${DRIVE}?q=${encodeURIComponent(`${q} and trashed=false`)}&fields=files(id,name)&spaces=drive`)).files || []; }
async function driveCreate(name, json, parent) {
  const boundary = `maeil${Date.now()}`;
  const meta = { name, mimeType: "application/json", ...(parent ? { parents: [parent] } : {}) };
  const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${json}\r\n--${boundary}--`;
  return (await gd(`${DRIVE_UP}?uploadType=multipart&fields=id`, { method: "POST", body, type: `multipart/related; boundary=${boundary}` })).id;
}
const driveBackend = {
  name: "구글 드라이브",
  async connect() {
    if (!driveToken || Date.now() > driveTokenExp - 60000) await driveLogin();
    let folder = (await driveFind(`name='${DRIVE_FOLDER}' and mimeType='application/vnd.google-apps.folder'`))[0]?.id;
    if (!folder) folder = (await gd(DRIVE, { method: "POST", body: JSON.stringify({ name: DRIVE_FOLDER, mimeType: "application/vnd.google-apps.folder" }), type: "application/json" })).id;
    let file = (await driveFind(`name='${DRIVE_FILE}'`))[0]?.id;
    if (!file) file = await driveCreate(DRIVE_FILE, JSON.stringify(buildCloudDoc()), folder);
    syncCfg.provider = "drive";
    syncCfg.driveFolderId = folder;
    syncCfg.driveFileId = file;
    syncCfg.account = "구글 드라이브";
  },
  async pull() { const text = await gd(`${DRIVE}/${syncCfg.driveFileId}?alt=media`, { text: true }); return text ? JSON.parse(text) : null; },
  async push(json) { await gd(`${DRIVE_UP}/${syncCfg.driveFileId}?uploadType=media`, { method: "PATCH", body: json, type: "application/json; charset=UTF-8" }); },
  async createShare(json, name) {
    const id = await driveCreate(`매일공수대장_공유_${name}.json`, json, syncCfg.driveFolderId);
    await gd(`${DRIVE}/${id}/permissions`, { method: "POST", body: JSON.stringify({ role: "reader", type: "anyone" }), type: "application/json" });
    return id;
  },
  async pushShare(id, json) { await gd(`${DRIVE_UP}/${id}?uploadType=media`, { method: "PATCH", body: json, type: "application/json; charset=UTF-8" }); },
  async deleteShare(id) { try { await gd(`${DRIVE}/${id}`, { method: "DELETE" }); } catch (e) { if (e.status !== 404) throw e; } }
};
const backend = () => (syncCfg.provider === "drive" ? driveBackend : gistBackend);

// ── 동기화 실행 ──
let syncing = false;
let syncAgain = false;
let syncTimer = null;
let syncState = { status: "off", message: "" };
function setSyncState(status, message = "") { syncState = { status, message }; renderSyncChip(); }

async function syncNow({ quiet = true } = {}) {
  if (viewMode || !isSyncConnected()) return false;
  if (syncing) { syncAgain = true; return false; }
  syncing = true;
  setSyncState("busy");
  try {
    const be = backend();
    const remote = await be.pull();
    const before = docJson(buildCloudDoc());
    if (remote) mergeInto(remote);
    const doc = buildCloudDoc();
    const json = JSON.stringify({ ...doc, at: new Date().toISOString() });
    if (!remote || docJson(remote) !== docJson(doc)) await be.push(json);
    await publishShares(be);
    syncCfg.lastSync = new Date().toISOString();
    saveSyncCfg();
    if (docJson(doc) !== before) { renderCalendar(); refreshOpenPanel(); }
    setSyncState("ok");
    if (!quiet) showToast("클라우드와 동기화했어요");
    return true;
  } catch (error) {
    setSyncState(error.needLogin ? "login" : error.offline ? "offline" : "error", error.message);
    if (!quiet) showToast(error.message, 3000);
    return false;
  } finally {
    syncing = false;
    if (syncAgain) { syncAgain = false; setTimeout(() => syncNow(), 300); }
  }
}

// 저장할 때마다 2초 뒤 자동 동기화
function onDataSaved() {
  if (viewMode || !isSyncConnected()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncNow(), 2000);
}
window.addEventListener("online", () => syncNow());
let lastVisibleSync = 0;
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && Date.now() - lastVisibleSync > 60000) { lastVisibleSync = Date.now(); viewMode ? refreshView() : syncNow(); }
});

function renderSyncChip() {
  const chip = $("#syncChip");
  if (!chip) return;
  if (viewMode) { chip.hidden = true; return; }
  if (!isSyncConnected()) { chip.hidden = false; chip.className = "sync-chip off"; chip.textContent = "☁ 저장 켜기"; return; }
  chip.hidden = false;
  const when = syncCfg.lastSync ? new Intl.DateTimeFormat("ko-KR", { hour: "2-digit", minute: "2-digit" }).format(new Date(syncCfg.lastSync)) : "";
  const label = {
    busy: "☁ 동기화 중…",
    ok: `☁ 저장됨 ${when}`,
    login: "☁ 다시 연결",
    offline: "☁ 연결 대기",
    error: "☁ 저장 실패 · 재시도",
    off: `☁ 연결됨 ${when}`
  }[syncState.status];
  chip.className = `sync-chip ${syncState.status}`;
  chip.textContent = label;
}

async function onSyncChip() {
  if (!isSyncConnected()) { openPanel("settings"); setTimeout(() => $("#syncSection")?.scrollIntoView({ block: "start" }), 120); return; }
  if (syncState.status === "login") {
    try { await driveLogin(); } catch (e) { showToast(e.message); return; }
  }
  syncNow({ quiet: false });
}

// ── 연결 / 해제 ──
function openGistConnect() {
  $("#syncTokenInput").value = "";
  $("#syncError").textContent = "";
  $("#syncDialog").showModal();
}
async function connectGist(event) {
  event.preventDefault();
  const token = $("#syncTokenInput").value.trim();
  if (!token) { $("#syncError").textContent = "토큰을 붙여넣어 주세요."; return; }
  $("#syncConnectBtn").disabled = true;
  $("#syncError").textContent = "연결하는 중…";
  const prev = { ...syncCfg };
  try {
    await gistBackend.connect(token);
    saveSyncCfg();
    $("#syncDialog").close();
    await syncNow();
    showToast(`GitHub(${syncCfg.account})에 연결했어요. 이제 자동으로 저장돼요`, 3200);
    refreshOpenPanel();
  } catch (error) {
    syncCfg = prev;
    $("#syncError").textContent = error.message;
  } finally {
    $("#syncConnectBtn").disabled = false;
  }
}
async function connectDrive() {
  if (!driveReady()) { showToast("구글 드라이브 연결은 준비 중이에요 (관리자 설정 필요)", 3000); return; }
  try {
    await driveBackend.connect();
    saveSyncCfg();
    await syncNow();
    showToast("구글 드라이브에 연결했어요. '매일공수대장' 폴더에 저장돼요", 3200);
    refreshOpenPanel();
  } catch (error) { showToast(error.message, 3000); }
}
async function disconnectSync() {
  const ok = await askPasscode({ title: "클라우드 연결 끊기", message: "이 휴대폰의 자동 저장을 끕니다. 클라우드에 저장된 기록과 이 휴대폰의 기록은 그대로 남아요.", confirm: "연결 끊기", requirePin: false });
  if (!ok) return;
  syncCfg = { shares };
  saveSyncCfg();
  setSyncState("off");
  refreshOpenPanel();
}

// ── 근로자 공유 링크 ──
function shareDoc(workerId) {
  const w = workerById(workerId);
  const mine = records.filter((r) => r.worker === workerId).sort((a, b) => a.date.localeCompare(b.date));
  const mySigns = Object.fromEntries(Object.entries(signs).filter(([k]) => k.startsWith(`${workerId}|`)));
  return { app: "maeil-gongsu-share", v: 1, company: profile.company || "", boss: profile.boss || "", worker: { id: w.id, name: w.name, rate: w.rate, otRate: w.otRate }, records: mine, signs: mySigns, payrollCutoffs };
}
const shareLink = (s) => `${APP_URL}?share=${s.provider === "drive" ? "d" : "g"}.${s.id}`;
async function publishShares(be) {
  syncCfg.shareHash = syncCfg.shareHash || {};
  for (const [wid, s] of Object.entries(shares)) {
    if (s.provider !== syncCfg.provider || !workerById(wid)) continue;
    const json = stable(shareDoc(wid));
    if (syncCfg.shareHash[wid] === json) continue;
    await be.pushShare(s.id, JSON.stringify({ ...shareDoc(wid), at: new Date().toISOString() }));
    syncCfg.shareHash[wid] = json;
  }
}
async function createShare(workerId) {
  if (!isSyncConnected()) { showToast("먼저 클라우드 저장을 연결해 주세요"); return; }
  try {
    showToast("공유 링크를 만드는 중…");
    const json = JSON.stringify({ ...shareDoc(workerId), at: new Date().toISOString() });
    const id = await backend().createShare(json, workerName(workerId));
    shares[workerId] = { id, provider: syncCfg.provider, u: Date.now() };
    delete deleted[`h:${workerId}`];
    syncCfg.shareHash = { ...(syncCfg.shareHash || {}), [workerId]: stable(shareDoc(workerId)) };
    saveSyncCfg();
    onDataSaved();
    refreshOpenPanel();
    sendShareLink(workerId);
  } catch (error) { showToast(error.message, 3000); }
}
async function sendShareLink(workerId) {
  const s = shares[workerId];
  if (!s) return;
  const url = shareLink(s);
  const text = `[매일공수대장] ${workerName(workerId)}님 공수 기록 보기\n반장이 입력한 공수·잔업·급여를 휴대폰에서 바로 확인할 수 있어요.`;
  if (navigator.share) {
    try { await navigator.share({ title: "매일공수대장 공수 확인", text, url }); return; } catch (e) { if (e.name === "AbortError") return; }
  }
  try { await navigator.clipboard.writeText(`${text}\n${url}`); showToast("공유 링크를 복사했어요. 카톡에 붙여넣기 하세요", 3000); }
  catch { await askPasscode({ title: "공유 링크", message: `아래 링크를 길게 눌러 복사해 보내 주세요.\n${url}`, confirm: "확인", cancel: "닫기", requirePin: false }); }
}
async function stopShare(workerId) {
  const ok = await askPasscode({ title: "공유 중지", message: `${workerName(workerId)}님에게 보낸 링크로는 더 이상 기록을 볼 수 없게 됩니다.`, confirm: "공유 중지", danger: true, requirePin: false });
  if (!ok) return;
  const s = shares[workerId];
  try { if (s && s.provider === syncCfg.provider) await backend().deleteShare(s.id); } catch (error) { showToast(error.message, 3000); return; }
  delete shares[workerId];
  deleted[`h:${workerId}`] = Date.now();
  localStorage.setItem(DELETED_KEY, JSON.stringify(deleted));
  saveSyncCfg();
  onDataSaved();
  refreshOpenPanel();
  showToast("공유를 중지했어요");
}

// ── 보기 전용 (근로자가 링크로 열었을 때) ──
async function fetchShare(param) {
  const [kind, id] = [param.slice(0, 1), param.slice(2)];
  if (kind === "g") {
    let gist;
    try { gist = await gh(`/gists/${id}`, { auth: false }); }
    catch (e) { if (e.status === 404) throw new Error("반장이 공유를 중지했거나 없는 링크예요"); throw e; }
    return JSON.parse(await gistText(gist, SHARE_FILE));
  }
  if (!GOOGLE_API_KEY) throw new Error("구글 드라이브 공유를 읽을 수 없어요 (설정 필요)");
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media&key=${GOOGLE_API_KEY}`, { cache: "no-store" });
  if (!res.ok) throw new Error(res.status === 404 ? "반장이 공유를 중지했거나 없는 링크예요" : `불러오기 실패 (${res.status})`);
  return res.json();
}
function applyShareDoc(doc) {
  if (!doc || doc.app !== "maeil-gongsu-share") throw new Error("공유 기록이 아니에요");
  workers = [{ ...doc.worker }];
  records = (doc.records || []).map((r) => ({ ...r, worker: doc.worker.id, work: Number(r.work), ot: Number(r.ot) || 0 }));
  sites = [...new Set(records.map((r) => r.site).filter(Boolean))].map((name) => ({ name, area: "" }));
  signs = doc.signs || {};
  profile = { company: doc.company, boss: doc.boss };
  payrollCutoffs = normalizePayrollCutoffs(doc.payrollCutoffs);
  currentWorker = doc.worker.id;
  viewInfo = { name: doc.worker.name, at: doc.at, boss: doc.boss, company: doc.company };
}
async function enterViewMode(param) {
  viewMode = true;
  activeViewParam = param;
  document.body.classList.add("view-mode");
  unlockApp();
  $("#viewBanner").hidden = false;
  $("#viewBannerText").innerHTML = "<strong>공유받은 공수 기록을 불러오는 중…</strong>";
  renderSyncChip();
  try {
    applyShareDoc(await fetchShare(param));
    localStorage.setItem(`${VIEW_KEY}-cache`, JSON.stringify({ param, doc: shareDoc(workers[0].id), at: viewInfo.at }));
  } catch (error) {
    const cache = loadJson(`${VIEW_KEY}-cache`, null);
    if (cache?.param === param) { applyShareDoc({ ...cache.doc, at: cache.at }); showToast(`${error.message} · 저장해 둔 기록을 보여드려요`, 3200); }
    else { $("#viewBannerText").innerHTML = `<strong>기록을 불러오지 못했어요</strong><span>${escapeHtml(error.message)}</span>`; return; }
  }
  renderViewBanner();
  renderCalendar();
}
async function refreshView() {
  const param = activeViewParam;
  if (!param) return;
  try { applyShareDoc(await fetchShare(param)); renderViewBanner(); renderCalendar(); showToast("최신 기록으로 바꿨어요"); }
  catch (error) { showToast(error.message, 3000); }
}
function renderViewBanner() {
  const when = viewInfo?.at ? new Intl.DateTimeFormat("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(viewInfo.at)) : "";
  $("#viewBannerText").innerHTML = `<strong>${escapeHtml(viewInfo.name)}님 공수 기록 <em>보기 전용</em></strong><span>${viewInfo.boss ? `${escapeHtml(viewInfo.boss)} 반장 입력 · ` : ""}${when ? `${when} 업데이트` : ""}</span>`;
}
function viewParam() {
  const p = new URLSearchParams(location.search).get("share");
  if (p && /^[gd]\.[A-Za-z0-9_-]+$/.test(p)) return p;
  return null;
}
function leaveViewMode() {
  localStorage.removeItem(VIEW_KEY);
  location.href = APP_URL;
}
// 날짜를 누르면 그날 기록 요약
function showDayDetail(date) {
  const key = dateKey(date);
  const list = records.filter((r) => r.date === key);
  if (!list.length) { showToast(`${koreanDate(date)} · 기록 없음`); return; }
  const r = list[0];
  showToast(`${koreanDate(date)} · ${r.site} · ${r.work.toFixed(1)}공수${r.ot ? ` + 잔업 ${fmtHours(r.ot)}` : ""}${r.in ? ` (${r.in}~${r.out || ""})` : ""} · ${formatWon(payOf(r))}`, 3600);
}

// ── 설정 화면에 들어가는 부분 ──
function syncSectionHtml() {
  const connected = isSyncConnected();
  const when = syncCfg.lastSync ? new Intl.DateTimeFormat("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(syncCfg.lastSync)) : "아직 없음";
  const shareRows = workers.map((w) => {
    const s = shares[w.id];
    const active = s && s.provider === syncCfg.provider;
    return `<div class="panel-card share-row"><div><strong>${escapeHtml(w.name)}</strong><span>${active ? "공유 중 · 반장이 입력하면 자동으로 바뀌어요" : "공유 안 함"}</span></div>
      <div class="share-actions">${active
        ? `<button type="button" class="mini-btn" data-share-send="${w.id}">링크 보내기</button><button type="button" class="mini-btn danger" data-share-stop="${w.id}">중지</button>`
        : `<button type="button" class="mini-btn" data-share-make="${w.id}" ${connected ? "" : "disabled"}>링크 만들기</button>`}</div></div>`;
  }).join("");
  return `<h3 class="settings-heading" id="syncSection">클라우드 저장 · 공유</h3>
    ${connected
      ? `<div class="panel-card sync-card on"><div><strong>☁ ${backend().name}에 자동 저장 중</strong><span>${escapeHtml(syncCfg.account || "")} · 마지막 동기화 ${when}</span></div></div>
         <div class="storage-actions"><button type="button" class="add-row" id="syncNowBtn">지금 동기화</button><button type="button" class="add-row" id="syncOffBtn">연결 끊기</button></div>`
      : `<div class="panel-card sync-card"><div><strong>클라우드 저장이 꺼져 있어요</strong><span>켜 두면 폰을 바꾸거나 초기화돼도 기록이 그대로 있고, 다른 휴대폰에서도 같은 기록을 쓸 수 있어요.</span></div></div>
         <div class="storage-actions"><button type="button" class="add-row" id="syncGistBtn">GitHub로 연결</button><button type="button" class="add-row" id="syncDriveBtn">${driveReady() ? "구글 드라이브로 연결" : "구글 드라이브 (준비 중)"}</button></div>`}
    <h3 class="settings-heading">근로자에게 공유 <small>보기 전용 링크</small></h3>
    ${shareRows}
    <p class="storage-note">링크를 받은 근로자는 비밀번호 없이 자기 기록만 볼 수 있고, 고칠 수는 없어요.${connected ? "" : " 클라우드 저장을 먼저 켜 주세요."}</p>`;
}
function bindSyncSection(panel) {
  panel.querySelector("#syncGistBtn")?.addEventListener("click", openGistConnect);
  panel.querySelector("#syncDriveBtn")?.addEventListener("click", connectDrive);
  panel.querySelector("#syncNowBtn")?.addEventListener("click", () => syncNow({ quiet: false }).then(() => refreshOpenPanel()));
  panel.querySelector("#syncOffBtn")?.addEventListener("click", disconnectSync);
  panel.querySelectorAll("[data-share-make]").forEach((b) => b.addEventListener("click", () => createShare(b.dataset.shareMake)));
  panel.querySelectorAll("[data-share-send]").forEach((b) => b.addEventListener("click", () => sendShareLink(b.dataset.shareSend)));
  panel.querySelectorAll("[data-share-stop]").forEach((b) => b.addEventListener("click", () => stopShare(b.dataset.shareStop)));
}

// ── 시작 ──
$("#syncForm").addEventListener("submit", connectGist);
$("#syncClose").addEventListener("click", () => $("#syncDialog").close());
$("#syncChip").addEventListener("click", onSyncChip);
$("#viewRefresh").addEventListener("click", refreshView);
$("#viewLeave").addEventListener("click", leaveViewMode);

(function startSync() {
  let param = viewParam();
  // 근로자 폰: 링크로 한 번 연 뒤에는 앱을 그냥 열어도 같은 기록을 보여줌 (자기 기록이 없는 폰만)
  if (param) {
    if (!records.length && !isSyncConnected()) localStorage.setItem(VIEW_KEY, param);
  } else if (localStorage.getItem(VIEW_KEY) && !records.length && !isSyncConnected()) {
    param = localStorage.getItem(VIEW_KEY);
  }
  if (param) { enterViewMode(param); return; }
  renderSyncChip();
  if (isSyncConnected()) setTimeout(() => syncNow(), 600);
})();
