// ── 원터치 출퇴근 · 미입력 알림 ──
const CLOCK_CFG_KEY = "maeil-clock-cfg";
const CLOCK_OPEN_KEY = "maeil-clock-open";
const REMIND_DISMISS_KEY = "maeil-remind-dismissed";
let clockCfg = { regular: 8, breakMin: 60, remindAt: "19:00", remind: true, notify: false, ...(loadJson(CLOCK_CFG_KEY, {}) || {}) };
let clockOpen = loadJson(CLOCK_OPEN_KEY, {}) || {}; // { workerId: { date, in } }
const saveClockCfg = () => { localStorage.setItem(CLOCK_CFG_KEY, JSON.stringify(clockCfg)); writeReminderState(); };
const saveClockOpen = () => localStorage.setItem(CLOCK_OPEN_KEY, JSON.stringify(clockOpen));
const hhmm = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const toMin = (t) => { const [h, m] = String(t).split(":").map(Number); return h * 60 + m; };
const nowKey = () => dateKey(new Date());

// 출근~퇴근 시간으로 잔업 계산: (근무시간 − 휴게) − 정규시간, 30분 단위 버림
function overtimeFrom(tin, tout) {
  if (!tin || !tout) return null;
  let span = toMin(tout) - toMin(tin);
  if (span <= 0) span += 1440;
  const worked = span - (span > 240 ? clockCfg.breakMin : 0);
  const extra = worked - clockCfg.regular * 60;
  return Math.min(12, Math.max(0, Math.floor(extra / 30) * 0.5));
}
const durationText = (min) => `${Math.floor(min / 60)}시간 ${min % 60}분`;

function clockTarget() {
  if (currentWorker !== "all") return currentWorker;
  if (workers.length === 1) return workers[0].id;
  const sel = $("#clockWorker");
  return sel && workerById(sel.value) ? sel.value : (Object.keys(clockOpen).find((id) => workerById(id)) || workers[0].id);
}

function renderClock() {
  const card = $("#clockCard");
  if (!card || viewMode) { if (card) card.hidden = true; return; }
  card.hidden = false;
  const wid = clockTarget();
  const sel = $("#clockWorker");
  const multi = currentWorker === "all" && workers.length > 1;
  sel.hidden = !multi;
  if (multi) { sel.innerHTML = workers.map((w) => `<option value="${w.id}">${escapeHtml(w.name)}${clockOpen[w.id] ? " · 근무 중" : ""}</option>`).join(""); sel.value = wid; }
  const open = clockOpen[wid];
  const rec = findRecord(nowKey(), wid);
  const btn = $("#clockButton");
  const status = $("#clockStatus");
  const label = `${multi ? "" : `${escapeHtml(workerName(wid))} · `}`;
  if (open) {
    const startedDate = new Date(`${open.date}T${open.in}:00`);
    const min = Math.max(0, Math.round((Date.now() - startedDate.getTime()) / 60000));
    status.innerHTML = `<strong>${label}출근 ${open.in}</strong><span>${durationText(min)}째 근무 중</span>`;
    btn.textContent = "퇴근";
    btn.className = "clock-button out";
  } else if (rec?.in && rec?.out) {
    status.innerHTML = `<strong>${label}오늘 ${rec.in} ~ ${rec.out}</strong><span>${rec.work.toFixed(1)}공수${rec.ot ? ` · 잔업 ${fmtHours(rec.ot)}` : ""} 저장됨</span>`;
    btn.textContent = "수정";
    btn.className = "clock-button done";
  } else {
    status.innerHTML = `<strong>${label}${rec ? "오늘 기록 있음" : "아직 출근 전"}</strong><span>${rec ? `${rec.work.toFixed(1)}공수${rec.ot ? ` · 잔업 ${fmtHours(rec.ot)}` : ""}` : "현장에 도착하면 눌러 주세요"}</span>`;
    btn.textContent = "출근";
    btn.className = "clock-button in";
  }
}

function clockIn(wid) {
  const now = new Date();
  clockOpen[wid] = { date: dateKey(now), in: hhmm(now) };
  saveClockOpen();
  renderClock();
  showToast(`${workerName(wid)} 출근 ${clockOpen[wid].in} 기록`);
}

function clockOut(wid) {
  const open = clockOpen[wid];
  const now = new Date();
  const tout = hhmm(now);
  const date = open.date;
  const ot = overtimeFrom(open.in, tout);
  const existing = findRecord(date, wid);
  const prevWork = records.filter((r) => r.date < date && r.worker === wid).sort((a, b) => b.date.localeCompare(a.date))[0]?.work;
  const next = {
    ...(existing || {}),
    date, worker: wid,
    work: existing?.work || prevWork || 1,
    ot,
    site: existing?.site || previousSite(date, wid) || sites[0]?.name || "",
    memo: existing?.memo || "",
    in: open.in, out: tout
  };
  delete next.u;
  if (existing) records[records.indexOf(existing)] = next; else records.push(next);
  delete clockOpen[wid];
  saveClockOpen();
  saveRecords();
  renderCalendar();
  showToast(`퇴근 ${tout} · ${next.work.toFixed(1)}공수${ot ? ` + 잔업 ${fmtHours(ot)}` : ""} 저장했어요`, 3200);
}

function onClockButton() {
  const wid = clockTarget();
  if (clockOpen[wid]) { clockOut(wid); return; }
  const rec = findRecord(nowKey(), wid);
  if (rec?.in && rec?.out) { openWorkDialog(new Date(), wid); return; }
  clockIn(wid);
}

// 입력창의 출퇴근 시간 → 잔업 자동 계산
function onTimeInput() {
  const ot = overtimeFrom($("#inInput").value, $("#outInput").value);
  if (ot == null) { $("#timeHint").textContent = ""; return; }
  $("#otInput").value = String(ot);
  $("#timeHint").textContent = `잔업 ${fmtHours(ot)} 자동 계산`;
  updateDayPay();
}

// ── 미입력 알림 ──
function todayMissing() {
  const key = nowKey();
  if (Object.keys(clockOpen).length) return false;
  const targets = currentWorker !== "all" ? [currentWorker] : workers.map((w) => w.id);
  return !records.some((r) => r.date === key && targets.includes(r.worker));
}
async function checkReminder() {
  if (viewMode || !clockCfg.remind || document.body.classList.contains("locked")) return;
  if (hhmm(new Date()) < clockCfg.remindAt) return;
  if (localStorage.getItem(REMIND_DISMISS_KEY) === nowKey() || sessionStorage.getItem(REMIND_DISMISS_KEY)) return;
  if (!todayMissing() || document.querySelector("dialog[open]")) return;
  sessionStorage.setItem(REMIND_DISMISS_KEY, "1");
  const d = new Date();
  const answer = await askPasscode({ title: "오늘 공수 입력하셨나요?", message: `${d.getMonth() + 1}월 ${d.getDate()}일(${weekdayShort(nowKey())}) 기록이 아직 없어요.`, confirm: "지금 입력", cancel: "오늘은 쉬어요", requirePin: false });
  if (answer === true) openWorkDialog(new Date());
  if (answer === false) localStorage.setItem(REMIND_DISMISS_KEY, nowKey());
}

// 앱이 닫혀 있을 때 알림 (설치한 앱 · 지원하는 휴대폰만): 서비스워커가 읽을 상태를 저장
async function writeReminderState() {
  if (!("caches" in window)) return;
  const last = records.map((r) => r.date).sort().pop() || "";
  try {
    const cache = await caches.open("maeil-state");
    const prev = await cache.match("./__reminder-state").then((r) => (r ? r.json() : {})).catch(() => ({}));
    await cache.put("./__reminder-state", new Response(JSON.stringify({ ...prev, enabled: clockCfg.notify, remindAt: clockCfg.remindAt, lastDate: last }), { headers: { "Content-Type": "application/json" } }));
  } catch { /* 저장 못 해도 앱 사용에는 지장 없음 */ }
}
async function enableNotify(on) {
  if (!on) { clockCfg.notify = false; saveClockCfg(); refreshOpenPanel(); return; }
  if (!("Notification" in window)) { showToast("이 브라우저는 알림을 지원하지 않아요. 캘린더 알림을 써 주세요", 3200); refreshOpenPanel(); return; }
  const perm = await Notification.requestPermission();
  if (perm !== "granted") { showToast("알림이 허용되지 않았어요", 2600); refreshOpenPanel(); return; }
  let periodic = false;
  try {
    const reg = await navigator.serviceWorker.ready;
    if ("periodicSync" in reg) {
      const status = await navigator.permissions.query({ name: "periodic-background-sync" }).catch(() => ({ state: "denied" }));
      if (status.state === "granted") { await reg.periodicSync.register("gongsu-reminder", { minInterval: 3 * 60 * 60 * 1000 }); periodic = true; }
    }
  } catch { periodic = false; }
  clockCfg.notify = true;
  saveClockCfg();
  showToast(periodic ? "저녁 알림을 켰어요" : "이 휴대폰은 앱이 꺼져 있을 때 알림이 안 될 수 있어요. 캘린더 알림도 함께 등록해 두세요", 3600);
  refreshOpenPanel();
}

// 구글 캘린더에 매일 반복 알림 일정 만들기 (가장 확실한 방법)
function calendarReminderUrl() {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  const [h, m] = clockCfg.remindAt.split(":");
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate(), Number(h), Number(m) + 10);
  const t = (hh, mm) => `${String(hh).padStart(2, "0")}${String(mm).padStart(2, "0")}00`;
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: "매일공수 입력하기",
    details: `오늘 공수·잔업을 입력하세요.\n${APP_URL}?action=add`,
    dates: `${ymd}T${t(h, m)}/${ymd}T${t(end.getHours(), end.getMinutes())}`,
    ctz: "Asia/Seoul",
    recur: "RRULE:FREQ=DAILY"
  });
  return `https://calendar.google.com/calendar/render?${params}`;
}
function downloadIcs() {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  const [h, m] = clockCfg.remindAt.split(":");
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//maeil-gongsu//KO", "BEGIN:VEVENT", `UID:maeil-gongsu-remind-${ymd}@johnpark236-tech.github.io`,
    `DTSTAMP:${ymd}T000000Z`, `DTSTART;TZID=Asia/Seoul:${ymd}T${h}${m}00`, "DURATION:PT10M", "RRULE:FREQ=DAILY", "SUMMARY:매일공수 입력하기",
    `DESCRIPTION:오늘 공수·잔업을 입력하세요. ${APP_URL}?action=add`, "BEGIN:VALARM", "TRIGGER:PT0M", "ACTION:DISPLAY", "DESCRIPTION:매일공수 입력하기", "END:VALARM", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  saveFile(new File([ics], "매일공수_입력알림.ics", { type: "text/calendar" }));
}

// ── 설정 화면 (회사·확인자 이름, 출퇴근 계산, 알림) ──
function settingsExtraHtml() {
  return `${syncSectionHtml()}
    <h3 class="settings-heading">명세서 정보</h3>
    <div class="form-grid">
      <label class="field-label" for="profileCompany">소속 (회사·팀 이름)</label>
      <input id="profileCompany" type="text" maxlength="40" value="${escapeHtml(profile.company || "")}" placeholder="예: LK테크 설비팀" />
      <label class="field-label" for="profileBoss">확인자 (반장) 이름</label>
      <input id="profileBoss" type="text" maxlength="20" value="${escapeHtml(profile.boss || "")}" placeholder="예: 박상열" />
    </div>

    <h3 class="settings-heading">출퇴근 · 잔업 자동 계산</h3>
    <div class="tax-inputs">
      <label>정규 근무 <input id="clockRegular" inputmode="decimal" value="${clockCfg.regular}" />시간</label>
      <label>휴게 <input id="clockBreak" inputmode="numeric" value="${clockCfg.breakMin}" />분</label>
    </div>
    <p class="storage-note">퇴근을 누르면 (퇴근 − 출근 − 휴게) 중 정규 근무를 넘은 시간이 30분 단위로 잔업에 들어가요.</p>

    <h3 class="settings-heading">미입력 알림</h3>
    <label class="panel-card toggle-row"><div><strong>앱을 열면 확인</strong><span>정한 시각 이후 오늘 기록이 없으면 물어봐요</span></div><input type="checkbox" id="remindToggle" ${clockCfg.remind ? "checked" : ""} /></label>
    <label class="panel-card toggle-row"><div><strong>휴대폰 알림 받기</strong><span>홈 화면에 설치한 앱 · 휴대폰에 따라 안 될 수 있어요</span></div><input type="checkbox" id="notifyToggle" ${clockCfg.notify ? "checked" : ""} /></label>
    <div class="tax-inputs"><label>알림 시각 <input id="remindAt" type="time" value="${clockCfg.remindAt}" /></label></div>
    <div class="storage-actions"><a class="add-row link-row" id="calReminder" href="${calendarReminderUrl()}" target="_blank" rel="noopener">구글 캘린더에 매일 알림</a><button type="button" class="add-row" id="icsReminder">캘린더 파일(.ics)</button></div>
    <p class="storage-note">가장 확실한 방법은 캘린더 알림이에요. 한 번 등록하면 매일 정한 시각에 "매일공수 입력하기" 알림이 와요.</p>`;
}
function bindSettingsExtra(panel) {
  bindSyncSection(panel);
  const saveProf = () => { profile.company = $("#profileCompany").value.trim(); profile.boss = $("#profileBoss").value.trim(); saveProfile(); showToast("명세서 정보를 저장했어요"); };
  $("#profileCompany").addEventListener("change", saveProf);
  $("#profileBoss").addEventListener("change", saveProf);
  const saveClock = () => {
    clockCfg.regular = Math.min(16, Math.max(1, Number($("#clockRegular").value) || 8));
    clockCfg.breakMin = Math.min(240, Math.max(0, Math.round(Number($("#clockBreak").value) || 0)));
    clockCfg.remindAt = $("#remindAt").value || "19:00";
    saveClockCfg();
    $("#calReminder").href = calendarReminderUrl();
    showToast("저장했어요");
  };
  ["#clockRegular", "#clockBreak", "#remindAt"].forEach((id) => $(id).addEventListener("change", saveClock));
  $("#remindToggle").addEventListener("change", (e) => { clockCfg.remind = e.target.checked; saveClockCfg(); });
  $("#notifyToggle").addEventListener("change", (e) => enableNotify(e.target.checked));
  $("#icsReminder").addEventListener("click", downloadIcs);
}

// ── 연결 ──
$("#clockButton").addEventListener("click", onClockButton);
$("#clockWorker").addEventListener("change", renderClock);
$("#inInput").addEventListener("change", onTimeInput);
$("#outInput").addEventListener("change", onTimeInput);
$("#menuStatement").addEventListener("click", () => { $("#menuDialog").close(); openStatement(currentWorker !== "all" ? currentWorker : workers[0].id, monthPrefix()); });
$("#menuTax").addEventListener("click", () => { $("#menuDialog").close(); openPanel("tax"); });

// 달력이 다시 그려질 때 출퇴근 카드도 함께
const renderCalendarBase = renderCalendar;
renderCalendar = function renderCalendarWithClock() { renderCalendarBase(); renderClock(); renderSyncChip(); writeReminderState(); };
renderClock();
writeReminderState();
setInterval(() => { if (document.visibilityState === "visible") renderClock(); }, 30000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { renderClock(); setTimeout(checkReminder, 800); } });
setTimeout(checkReminder, 1500);
document.querySelector(".auth-button")?.addEventListener("click", () => setTimeout(checkReminder, 1200));
