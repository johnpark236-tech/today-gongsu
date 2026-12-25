// ── 노임명세서 겸 출역확인서 (PDF · 서명) ──
let docState = { worker: null, ym: null };
const ymLabel = (ym) => `${ym.slice(0, 4)}년 ${Number(ym.slice(5, 7))}월`;
const lastDayOf = (ym) => new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0).getDate();
const signKey = (wid, ym, role) => {
  const period = payrollPeriod(ym);
  const normal = period.start === ym + "-01" && period.end === monthEnd(ym);
  return normal ? `${wid}|${ym}|${role}` : `${wid}|${ym}|${period.start}|${period.end}|${role}`;
};
const weekdayShort = (dateStr) => new Intl.DateTimeFormat("ko-KR", { weekday: "short" }).format(new Date(`${dateStr}T00:00:00`));

function statementData(wid, ym) {
  const w = workerById(wid);
  const list = getPayrollRecords(ym, wid).slice().sort((a, b) => a.date.localeCompare(b.date));
  const work = list.reduce((s, r) => s + r.work, 0);
  const ot = list.reduce((s, r) => s + (r.ot || 0), 0);
  const gross = list.reduce((s, r) => s + payOf(r), 0);
  return { w, list, work, ot, gross, ...withholding(gross), days: new Set(list.map((r) => r.date)).size, sites: [...new Set(list.map((r) => r.site).filter(Boolean))] };
}

function statementHtml(wid, ym) {
  const d = statementData(wid, ym);
  const sign = (role) => signs[signKey(wid, ym, role)]?.img;
  const issued = new Intl.DateTimeFormat("ko-KR", { year: "numeric", month: "long", day: "numeric" }).format(new Date());
  const rows = d.list.map((r) => `<tr>
      <td>${Number(r.date.slice(5, 7))}/${Number(r.date.slice(8))}</td><td>${weekdayShort(r.date)}</td><td class="l">${escapeHtml(r.site)}</td>
      <td>${r.in ? `${r.in}~${r.out || ""}` : ""}</td><td>${r.work.toFixed(1)}</td><td>${r.ot ? r.ot : ""}</td><td class="r">${formatNum(payOf(r))}</td></tr>`).join("")
    || `<tr><td colspan="7">이 정산 기간에 입력된 기록이 없습니다.</td></tr>`;
  return `<div class="stmt">
    <h1>노임명세서 겸 출역확인서</h1>
    <table class="meta">
      <tr><th>성명</th><td>${escapeHtml(d.w.name)}</td><th>기간</th><td>${payrollRangeText(payrollPeriod(ym))}</td></tr>
      <tr><th>소속</th><td>${escapeHtml(profile.company || "")}</td><th>현장</th><td>${escapeHtml(d.sites.join(", "))}</td></tr>
      <tr><th>노임 단가</th><td>1공수 ${formatWon(d.w.rate)}</td><th>잔업 단가</th><td>1시간 ${formatWon(d.w.otRate)}</td></tr>
    </table>
    <table class="days">
      <thead><tr><th>일자</th><th>요일</th><th>현장</th><th>출퇴근</th><th>공수</th><th>잔업(h)</th><th>금액(원)</th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><th colspan="4">합계 · 출역 ${d.days}일</th><th>${d.work.toFixed(1)}</th><th>${d.ot || ""}</th><th class="r">${formatNum(d.gross)}</th></tr></tfoot>
    </table>
    <table class="pay">
      <tr><th>총액</th><td class="r">${formatWon(d.gross)}</td></tr>
      <tr><th>3.3% 공제 <small>(${formatNum(d.gross)} × 3.3%)</small></th><td class="r neg">−${formatWon(d.tax)}</td></tr>
      <tr class="net"><th>실지급액 <small>(${formatNum(d.gross)} − ${formatNum(d.tax)})</small></th><td class="r">${formatWon(d.net)}</td></tr>
    </table>
    <p class="confirm">위와 같이 출역하였음을 확인하며, 위 금액을 노임으로 정히 수령합니다.</p>
    <p class="date">${issued}</p>
    <div class="signs">
      <div><span>근로자(수령인)</span><b>${escapeHtml(d.w.name)}</b><i>${sign("worker") ? `<img src="${sign("worker")}" alt="근로자 서명" />` : "(서명)"}</i></div>
      <div><span>확인자(반장)</span><b>${escapeHtml(profile.boss || "")}</b><i>${sign("boss") ? `<img src="${sign("boss")}" alt="확인자 서명" />` : "(서명)"}</i></div>
    </div>
    <p class="foot">매일공수대장으로 작성 · ${escapeHtml(APP_URL)}</p>
  </div>`;
}

function openStatement(wid, ym) {
  docState = { worker: wid, ym };
  $("#docWorker").innerHTML = workers.map((w) => `<option value="${w.id}">${escapeHtml(w.name)}</option>`).join("");
  $("#docWorker").value = wid;
  renderStatement();
  if (!$("#docDialog").open) $("#docDialog").showModal();
}
function renderStatement() {
  const { worker, ym } = docState;
  $("#docMonth").textContent = ymLabel(ym);
  $("#docPreview").innerHTML = statementHtml(worker, ym);
  const has = (role) => Boolean(signs[signKey(worker, ym, role)]);
  $("#signWorkerBtn").textContent = has("worker") ? "근로자 서명 다시" : "근로자 서명";
  $("#signBossBtn").textContent = has("boss") ? "확인자 서명 다시" : "확인자 서명";
  fitPreview();
}
function fitPreview() {
  const box = $("#docPreview");
  const page = box.querySelector(".stmt, .annual");
  if (!page) return;
  const scale = Math.min(1, box.clientWidth / 794);
  page.style.transform = `scale(${scale})`;
  box.style.height = `${page.offsetHeight * scale}px`;
}
function moveDocMonth(delta) {
  const d = new Date(Number(docState.ym.slice(0, 4)), Number(docState.ym.slice(5, 7)) - 1 + delta, 1);
  docState.ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  renderStatement();
}

// ── PDF 만들기 ──
async function htmlToPdf(html, fileName) {
  showToast("PDF를 만드는 중…", 4000);
  await loadScript("./vendor/html2canvas.min.js");
  await loadScript("./vendor/jspdf.umd.min.js");
  const holder = document.createElement("div");
  holder.className = "pdf-holder";
  holder.innerHTML = html;
  document.body.appendChild(holder);
  try {
    const page = holder.firstElementChild;
    const canvas = await window.html2canvas(page, { scale: 2, backgroundColor: "#ffffff", useCORS: true, logging: false });
    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF({ orientation: "p", unit: "mm", format: "a4" });
    const pageW = 210; const pageH = 297;
    const imgH = (canvas.height * pageW) / canvas.width;
    const img = canvas.toDataURL("image/jpeg", 0.92);
    let y = 0;
    if (imgH <= pageH * 1.3) {
      // 조금 넘치면 한 장에 맞게 줄임
      const h = Math.min(imgH, pageH);
      const w = (pageW * h) / imgH;
      pdf.addImage(img, "JPEG", (pageW - w) / 2, 0, w, h);
      y = Infinity;
    } else pdf.addImage(img, "JPEG", 0, 0, pageW, imgH);
    while (Number.isFinite(y) && imgH - y > pageH + 1) {
      y += pageH;
      pdf.addPage();
      pdf.addImage(img, "JPEG", 0, -y, pageW, imgH);
    }
    const blob = pdf.output("blob");
    const file = new File([blob], fileName, { type: "application/pdf" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: fileName }); return; } catch (e) { if (e.name === "AbortError") return; }
    }
    saveFile(file);
  } finally {
    holder.remove();
  }
}
function statementPdf() {
  const { worker, ym } = docState;
  htmlToPdf(statementHtml(worker, ym), `노임명세서_${workerName(worker)}_${ym}.pdf`).catch((e) => showToast(e.message || "PDF를 만들지 못했어요", 3000));
}

// ── 손가락 서명 ──
let signRole = "worker";
let signDirty = false;
function openSign(role) {
  signRole = role;
  const name = role === "worker" ? workerName(docState.worker) : (profile.boss || "확인자");
  $("#signTitle").textContent = `${role === "worker" ? "근로자" : "확인자"} 서명 · ${name}`;
  $("#signDialog").showModal();
  const canvas = $("#signCanvas");
  const ratio = window.devicePixelRatio || 1;
  canvas.width = canvas.clientWidth * ratio;
  canvas.height = canvas.clientHeight * ratio;
  const ctx = canvas.getContext("2d");
  ctx.scale(ratio, ratio);
  ctx.lineWidth = 2.6; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#111";
  signDirty = false;
}
(function bindSignPad() {
  const canvas = $("#signCanvas");
  let drawing = false; let last = null;
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  canvas.addEventListener("pointerdown", (e) => { drawing = true; last = pos(e); canvas.setPointerCapture(e.pointerId); e.preventDefault(); });
  canvas.addEventListener("pointermove", (e) => {
    if (!drawing) return;
    const p = pos(e); const ctx = canvas.getContext("2d");
    ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
    last = p; signDirty = true; e.preventDefault();
  });
  ["pointerup", "pointercancel", "pointerleave"].forEach((t) => canvas.addEventListener(t, () => { drawing = false; }));
})();
function clearSignPad() { const c = $("#signCanvas"); c.getContext("2d").clearRect(0, 0, c.width, c.height); signDirty = false; }
function saveSign() {
  const key = signKey(docState.worker, docState.ym, signRole);
  if (!signDirty) {
    if (signs[key]) { delete signs[key]; deleted[`g:${key}`] = Date.now(); localStorage.setItem(DELETED_KEY, JSON.stringify(deleted)); }
  } else {
    // 서명 부분만 잘라 작게 저장
    const c = $("#signCanvas");
    const out = document.createElement("canvas");
    const w = 360; const h = Math.round((c.height / c.width) * w);
    out.width = w; out.height = h;
    out.getContext("2d").drawImage(c, 0, 0, w, h);
    signs[key] = { img: out.toDataURL("image/png"), u: Date.now() };
    delete deleted[`g:${key}`];
  }
  saveSigns();
  $("#signDialog").close();
  renderStatement();
  showToast(signDirty ? "서명을 넣었어요" : "서명을 지웠어요");
}

// ── 연간 소득 · 5월 종합소득세 ──
const TAX_CFG_KEY = "maeil-tax-cfg";
let taxCfg = { expenseRate: 60, people: 1, ...(loadJson(TAX_CFG_KEY, {}) || {}) };
let taxYear = today.getMonth() < 5 ? today.getFullYear() - 1 : today.getFullYear();
let taxWorker = null;

// 종합소득세 기본세율 (2023년 귀속부터)
const TAX_BRACKETS = [
  [14000000, 0.06, 0], [50000000, 0.15, 1260000], [88000000, 0.24, 5760000], [150000000, 0.35, 15440000],
  [300000000, 0.38, 19940000], [500000000, 0.40, 25940000], [1000000000, 0.42, 35940000], [Infinity, 0.45, 65940000]
];
const incomeTaxOf = (base) => { const [, rate, minus] = TAX_BRACKETS.find(([limit]) => base <= limit); return Math.max(0, Math.floor(base * rate - minus)); };

function annualData(wid, year) {
  const mine = records.filter((r) => r.worker === wid && r.date.startsWith(`${year}-`));
  const months = Array.from({ length: 12 }, (_, i) => {
    const ym = `${year}-${String(i + 1).padStart(2, "0")}`;
    const list = mine.filter((r) => r.date.startsWith(ym));
    const gross = list.reduce((s, r) => s + payOf(r), 0);
    return { m: i + 1, days: new Set(list.map((r) => r.date)).size, work: list.reduce((s, r) => s + r.work, 0), ot: list.reduce((s, r) => s + (r.ot || 0), 0), gross, ...withholding(gross) };
  });
  const siteMap = {};
  mine.forEach((r) => { const k = r.site || "(현장 없음)"; siteMap[k] = siteMap[k] || { gross: 0, days: new Set() }; siteMap[k].gross += payOf(r); siteMap[k].days.add(r.date); });
  const gross = months.reduce((s, m) => s + m.gross, 0);
  const tax = months.reduce((s, m) => s + m.tax, 0);
  // 3.3% = 소득세 3% + 지방소득세 0.3%
  const paidIncome = Math.round((tax * 30) / 33);
  const paidLocal = tax - paidIncome;
  // 간이 계산: 경비율 · 인적공제(1인 150만 원) · 표준세액공제 7만 원
  const income = Math.floor(gross * (1 - taxCfg.expenseRate / 100));
  const base = Math.max(0, income - taxCfg.people * 1500000);
  const calc = incomeTaxOf(base);
  const decided = Math.max(0, calc - 70000);
  const decidedLocal = Math.floor(decided * 0.1);
  const refund = paidIncome - decided + (paidLocal - decidedLocal);
  return { months, sites: Object.entries(siteMap).map(([name, v]) => ({ name, gross: v.gross, days: v.days.size })).sort((a, b) => b.gross - a.gross), gross, tax, net: gross - tax, paidIncome, paidLocal, income, base, calc, decided, decidedLocal, refund, workDays: months.reduce((s, m) => s + m.days, 0) };
}

function renderTaxPanel() {
  if (!taxWorker || !workerById(taxWorker)) taxWorker = currentWorker !== "all" ? currentWorker : (workers.find((w) => records.some((r) => r.worker === w.id && r.date.startsWith(`${taxYear}-`))) || workers[0]).id;
  const d = annualData(taxWorker, taxYear);
  $("#panelEyebrow").textContent = `${taxYear}년 귀속 · ${taxYear + 1}년 5월 신고`;
  $("#panelTitle").textContent = "연간 소득 · 종합소득세";
  const refundText = d.refund >= 0 ? `<b class="refund">${formatWon(d.refund)} 돌려받을 것으로 예상</b>` : `<b class="owe">${formatWon(-d.refund)} 더 낼 것으로 예상</b>`;
  $("#panelContent").innerHTML = `<div class="panel-stack tax-panel">
    <div class="year-nav"><button type="button" class="mini-btn" id="taxPrev">◀ ${taxYear - 1}</button><strong>${taxYear}년</strong><button type="button" class="mini-btn" id="taxNext" ${taxYear >= today.getFullYear() ? "disabled" : ""}>${taxYear + 1} ▶</button></div>
    ${workers.length > 1 ? `<div class="worker-tabs in-panel">${workers.map((w) => `<button type="button" class="worker-tab${w.id === taxWorker ? " active" : ""}" data-tax-worker="${w.id}">${escapeHtml(w.name)}</button>`).join("")}</div>` : ""}
    <div class="panel-card tax-hero"><div><span>${escapeHtml(workerName(taxWorker))} · ${taxYear}년 총수입 (출역 ${d.workDays}일)</span><strong>${formatWon(d.gross)}</strong>
      <span>올해 이미 낸 세금 (3.3%) <b>${formatWon(d.tax)}</b></span><small>소득세 ${formatWon(d.paidIncome)} + 지방소득세 ${formatWon(d.paidLocal)}</small></div></div>

    <h3 class="settings-heading">월별</h3>
    <div class="tax-table"><table><thead><tr><th>월</th><th>출역</th><th>총액</th><th>3.3%</th><th>실수령</th></tr></thead><tbody>
      ${d.months.filter((m) => m.gross).map((m) => `<tr><td>${m.m}월</td><td>${m.days}일</td><td>${formatNum(m.gross)}</td><td>${formatNum(m.tax)}</td><td>${formatNum(m.net)}</td></tr>`).join("") || `<tr><td colspan="5">기록 없음</td></tr>`}
    </tbody><tfoot><tr><th>합계</th><th>${d.workDays}일</th><th>${formatNum(d.gross)}</th><th>${formatNum(d.tax)}</th><th>${formatNum(d.net)}</th></tr></tfoot></table></div>

    <h3 class="settings-heading">현장(지급처)별</h3>
    <div class="tax-table"><table><thead><tr><th>현장</th><th>출역</th><th>총액</th></tr></thead><tbody>
      ${d.sites.map((x) => `<tr><td class="l">${escapeHtml(x.name)}</td><td>${x.days}일</td><td>${formatNum(x.gross)}</td></tr>`).join("") || `<tr><td colspan="3">기록 없음</td></tr>`}
    </tbody></table></div>

    <h3 class="settings-heading">5월 종합소득세 간이 예상</h3>
    <div class="tax-inputs">
      <label>경비율 <input id="taxRate" inputmode="decimal" value="${taxCfg.expenseRate}" />%</label>
      <label>공제 인원 <input id="taxPeople" inputmode="numeric" value="${taxCfg.people}" />명</label>
    </div>
    <div class="tax-rows estimate">
      <span>소득금액 <small>${formatNum(d.gross)} × (100 − ${taxCfg.expenseRate})%</small></span><b>${formatWon(d.income)}</b>
      <span>과세표준 <small>− 인적공제 ${taxCfg.people}명 × 150만</small></span><b>${formatWon(d.base)}</b>
      <span>낼 세금 <small>세율 적용 − 표준세액공제 7만 + 지방세 10%</small></span><b>${formatWon(d.decided + d.decidedLocal)}</b>
      <span>이미 낸 세금</span><b>${formatWon(d.tax)}</b>
    </div>
    <div class="panel-card tax-result">${refundText}</div>
    <p class="storage-note">간이 계산이라 실제와 다를 수 있어요. 경비율은 업종코드·수입금액에 따라 달라지니 홈택스 '경비율 조회'에서 확인해 넣으세요. 다른 소득이 있거나 부양가족·보험료 등 공제가 있으면 결과가 바뀝니다. 정확한 신고는 홈택스나 세무서에서 하세요.</p>
    <div class="storage-actions"><button type="button" class="add-row" id="taxPdf">연간 자료 PDF</button><button type="button" class="add-row" id="taxCsv">엑셀(CSV) 저장</button></div>
  </div>`;
  $("#taxPrev").addEventListener("click", () => { taxYear -= 1; renderTaxPanel(); });
  $("#taxNext").addEventListener("click", () => { taxYear += 1; renderTaxPanel(); });
  document.querySelectorAll("[data-tax-worker]").forEach((b) => b.addEventListener("click", () => { taxWorker = b.dataset.taxWorker; renderTaxPanel(); }));
  const onCfg = () => {
    taxCfg.expenseRate = Math.min(100, Math.max(0, Number($("#taxRate").value) || 0));
    taxCfg.people = Math.max(1, Math.round(Number($("#taxPeople").value) || 1));
    localStorage.setItem(TAX_CFG_KEY, JSON.stringify(taxCfg));
    setTimeout(renderTaxPanel, 0);
  };
  $("#taxRate").addEventListener("change", onCfg);
  $("#taxPeople").addEventListener("change", onCfg);
  $("#taxPdf").addEventListener("click", () => htmlToPdf(annualHtml(taxWorker, taxYear), `연간소득_${workerName(taxWorker)}_${taxYear}.pdf`).catch((e) => showToast(e.message || "PDF를 만들지 못했어요", 3000)));
  $("#taxCsv").addEventListener("click", () => annualCsv(taxWorker, taxYear));
}

function annualHtml(wid, year) {
  const d = annualData(wid, year);
  const w = workerById(wid);
  return `<div class="stmt annual">
    <h1>${year}년 연간 소득 자료 <small>(종합소득세 신고 참고용)</small></h1>
    <table class="meta">
      <tr><th>성명</th><td>${escapeHtml(w.name)}</td><th>소속</th><td>${escapeHtml(profile.company || "")}</td></tr>
      <tr><th>총수입</th><td>${formatWon(d.gross)}</td><th>출역일수</th><td>${d.workDays}일</td></tr>
      <tr><th>원천징수 3.3%</th><td>${formatWon(d.tax)}</td><th>내역</th><td>소득세 ${formatWon(d.paidIncome)} · 지방소득세 ${formatWon(d.paidLocal)}</td></tr>
    </table>
    <table class="days"><thead><tr><th>월</th><th>출역</th><th>공수</th><th>잔업(h)</th><th>총액</th><th>3.3%</th><th>실수령</th></tr></thead><tbody>
      ${d.months.map((m) => `<tr><td>${m.m}월</td><td>${m.days || ""}</td><td>${m.work ? m.work.toFixed(1) : ""}</td><td>${m.ot || ""}</td><td class="r">${m.gross ? formatNum(m.gross) : ""}</td><td class="r">${m.tax ? formatNum(m.tax) : ""}</td><td class="r">${m.net ? formatNum(m.net) : ""}</td></tr>`).join("")}
    </tbody><tfoot><tr><th>합계</th><th>${d.workDays}</th><th></th><th></th><th class="r">${formatNum(d.gross)}</th><th class="r">${formatNum(d.tax)}</th><th class="r">${formatNum(d.net)}</th></tr></tfoot></table>
    <table class="days"><thead><tr><th>현장(지급처)</th><th>출역일수</th><th>총액</th></tr></thead><tbody>
      ${d.sites.map((x) => `<tr><td class="l">${escapeHtml(x.name)}</td><td>${x.days}</td><td class="r">${formatNum(x.gross)}</td></tr>`).join("")}
    </tbody></table>
    <p class="confirm">간이 예상 (경비율 ${taxCfg.expenseRate}%, 공제 ${taxCfg.people}명): 낼 세금 ${formatWon(d.decided + d.decidedLocal)} · 이미 낸 세금 ${formatWon(d.tax)} → ${d.refund >= 0 ? `환급 예상 ${formatWon(d.refund)}` : `추가 납부 예상 ${formatWon(-d.refund)}`}</p>
    <p class="foot">매일공수대장 기록 기준 · 실제 신고 금액은 지급처 원천징수 내역(홈택스)과 대조하세요.</p>
  </div>`;
}

function annualCsv(wid, year) {
  const d = annualData(wid, year);
  const lines = [["구분", "월/일자", "현장", "공수", "잔업(시간)", "총액", "3.3%", "실수령"]];
  d.months.forEach((m) => { if (m.gross) lines.push(["월별", `${m.m}월`, "", m.work, m.ot, m.gross, m.tax, m.net]); });
  lines.push(["합계", "", "", "", "", d.gross, d.tax, d.net]);
  records.filter((r) => r.worker === wid && r.date.startsWith(`${year}-`)).sort((a, b) => a.date.localeCompare(b.date))
    .forEach((r) => lines.push(["일별", r.date, r.site, r.work, r.ot || 0, payOf(r), "", ""]));
  const csv = "﻿" + lines.map((row) => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\r\n");
  saveFile(new File([csv], `연간소득_${workerName(wid)}_${year}.csv`, { type: "text/csv" }));
}

// ── 연결 ──
$("#docClose").addEventListener("click", () => $("#docDialog").close());
$("#docWorker").addEventListener("change", () => { docState.worker = $("#docWorker").value; renderStatement(); });
$("#docPrev").addEventListener("click", () => moveDocMonth(-1));
$("#docNext").addEventListener("click", () => moveDocMonth(1));
$("#docPdf").addEventListener("click", statementPdf);
$("#signWorkerBtn").addEventListener("click", () => openSign("worker"));
$("#signBossBtn").addEventListener("click", () => openSign("boss"));
$("#signClear").addEventListener("click", clearSignPad);
$("#signCancel").addEventListener("click", () => $("#signDialog").close());
$("#signSave").addEventListener("click", saveSign);
window.addEventListener("resize", () => { if ($("#docDialog").open) fitPreview(); });
