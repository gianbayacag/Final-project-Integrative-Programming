/* DNSC e-Clearance Hub — Role-Strict Portal Client */

const state = {
  token: localStorage.getItem("hub_token") || "",
  user: null,
  studentData: null,
  rosterCache: [],
  publicCache: [],
  selectedIds: new Set(),
  activeFacet: "all",
  cameraStream: null,
  scanTimer: null,
};

const OFFICE_SHORT = {
  registrar: "REG",
  library: "LIB",
  accounting: "ACC",
  student_affairs: "OSA",
};

const OFFICE_NAMES = {
  registrar: "Registrar",
  library: "Main Library",
  accounting: "Accounting & Cashier",
  student_affairs: "Student Affairs (OSA)",
};

const STUDENT_VIEWS = new Set([
  "view-student-dashboard",
  "view-student-clearance",
  "view-student-documents",
  "view-student-announcements",
  "view-student-help",
]);

const STAFF_VIEWS = new Set([
  "view-analytics",
  "view-roster",
  "view-verify",
  "view-public",
  "view-admin",
]);

const el = (id) => document.getElementById(id);

function showBanner(message, isError = false) {
  const box = el("global-status");
  el("global-status-text").textContent = message;
  box.classList.remove("hidden", "error");
  if (isError) box.classList.add("error");
}

function hideBanner() {
  el("global-status").classList.add("hidden");
}

function makeBadge(statusText) {
  const span = document.createElement("span");
  if (statusText === "CLEARED" || statusText === "ACCEPTED" || statusText === "VALID" || statusText === "ACTIVE") {
    span.className = "badge badge-cleared";
  } else if (statusText === "HOLD" || statusText === "REJECTED" || statusText === "REVOKED" || statusText === "LOCKED") {
    span.className = "badge badge-hold";
  } else {
    span.className = "badge badge-info";
  }
  span.textContent = statusText;
  return span;
}

function makeCell(text, label) {
  const td = document.createElement("td");
  td.textContent = text ?? "";
  if (label) td.setAttribute("data-label", label);
  return td;
}

function formatPhp(val) {
  return "PHP " + Number(val || 0).toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function getInitials(name, fallback = "U") {
  const parts = (name || "").split(/[\s,]+/).filter(Boolean);
  return parts.length ? parts[0][0].toUpperCase() : fallback;
}

async function apiFetch(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (state.token) {
    headers.set("Authorization", `Bearer ${state.token}`);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const resp = await fetch(path, { ...options, headers });
  const contentType = resp.headers.get("Content-Type") || "";
  if (contentType.includes("application/json")) {
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.detail || `HTTP ${resp.status}`);
    return data;
  }
  const text = await resp.text();
  if (!resp.ok) throw new Error(text || `HTTP ${resp.status}`);
  return text;
}

/* -------------------------------------------------------------------------- */
/* Theme & Native Dialog Fallback                                             */
/* -------------------------------------------------------------------------- */
function getSystemScheme() {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function getRenderedScheme() {
  const current = document.querySelector('meta[name="color-scheme"]')?.content || "light dark";
  if (current === "dark" || current === "light") return current;
  return getSystemScheme();
}

function updateThemeButtonLabel() {
  const stored = localStorage.getItem("color-scheme");
  const rendered = getRenderedScheme();
  el("theme-toggle-btn").textContent = stored
    ? `Theme: ${stored === "dark" ? "Dark" : "Light"}`
    : `Theme: Auto (${rendered})`;
}

function toggleTheme() {
  const meta = document.querySelector('meta[name="color-scheme"]');
  const target = getRenderedScheme() === "dark" ? "light" : "dark";
  if (target === getSystemScheme()) {
    localStorage.removeItem("color-scheme");
    meta.content = "light dark";
  } else {
    localStorage.setItem("color-scheme", target);
    meta.content = target;
  }
  updateThemeButtonLabel();
}

function initDialogs() {
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      dialog.addEventListener("click", (event) => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        const inside =
          rect.top <= event.clientY &&
          event.clientY <= rect.top + rect.height &&
          rect.left <= event.clientX &&
          event.clientX <= rect.left + rect.width;
        if (!inside) dialog.close();
      });
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Charts (Staff & Admin Only)                                                */
/* -------------------------------------------------------------------------- */
function setDonutArc(circleId, textId, pct, radius) {
  const circ = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  const filled = (clamped / 100) * circ;
  const arc = el(circleId);
  if (arc) arc.setAttribute("stroke-dasharray", `${filled.toFixed(1)} ${circ.toFixed(1)}`);
  const txt = el(textId);
  if (txt) txt.textContent = `${clamped.toFixed(0)}%`;
}

function renderBarList(containerId, items) {
  const wrap = el(containerId);
  wrap.replaceChildren();
  for (const item of items) {
    const row = document.createElement("div");
    row.className = "bar-row";

    const meta = document.createElement("div");
    meta.className = "bar-meta";
    const title = document.createElement("strong");
    title.textContent = item.label;
    const stats = document.createElement("span");
    stats.className = "field-hint";
    stats.textContent = `${item.cleared} cleared · ${item.hold} hold (${item.rate_pct}%)`;
    meta.append(title, stats);

    const track = document.createElement("div");
    track.className = "bar-track";
    const fill = document.createElement("div");
    fill.className = "bar-fill-ok";
    fill.style.width = `${Math.max(0, Math.min(100, item.rate_pct))}%`;
    track.appendChild(fill);

    row.append(meta, track);
    wrap.appendChild(row);
  }
}

/* -------------------------------------------------------------------------- */
/* Strict Role View Router                                                    */
/* -------------------------------------------------------------------------- */
async function switchView(viewId) {
  stopCameraScanner();
  const role = state.user?.role;

  if (role === "student") {
    if (!STUDENT_VIEWS.has(viewId)) viewId = "view-student-dashboard";
  } else {
    if (!STAFF_VIEWS.has(viewId)) viewId = "view-analytics";
    if (role !== "admin" && viewId === "view-admin") viewId = "view-analytics";
  }

  for (const id of [...STUDENT_VIEWS, ...STAFF_VIEWS]) {
    el(id).classList.toggle("hidden", id !== viewId);
  }
  for (const btn of document.querySelectorAll("[data-view]")) {
    if (btn.dataset.view === viewId) {
      btn.setAttribute("aria-current", "page");
    } else {
      btn.removeAttribute("aria-current");
    }
  }

  if (role === "student") {
    if (!state.studentData) await loadStudentData();
    if (viewId === "view-student-documents") {
      await renderStudentDocuments();
    }
  } else {
    if (viewId === "view-analytics") await loadAnalyticsView();
    else if (viewId === "view-roster") await loadStaffRoster();
    else if (viewId === "view-public") await loadPublicBulletin();
    else if (viewId === "view-admin") await loadAdminCenter();
  }
}

/* -------------------------------------------------------------------------- */
/* 1. Student Portal Views (Zero Analytics)                                   */
/* -------------------------------------------------------------------------- */
async function loadStudentData() {
  const data = await apiFetch("/api/clearance/me");
  state.studentData = data;
  renderStudentDashboard(data);
  renderStudentClearance(data);
  renderStudentAnnouncements(data);
  await renderStudentDocuments();
}

function renderStudentDashboard(data) {
  el("st-dash-subtitle").textContent =
    `${data.full_name} (${data.student_id}) · ${data.program_name} · Year ${data.year_level}`;

  const clearedCount = data.offices.filter((o) => o.status === "CLEARED").length;
  el("st-progress-pill").textContent = `${clearedCount} of ${data.offices.length} Offices Cleared`;
  const ov = el("st-overall-badge");
  ov.textContent = data.overall_status;
  ov.className = data.overall_status === "CLEARED" ? "badge badge-cleared" : "badge badge-hold";

  const stepper = el("st-stepper");
  stepper.replaceChildren();
  data.offices.forEach((off, idx) => {
    const done = off.status === "CLEARED";
    const node = document.createElement("div");
    node.className = `step-node ${done ? "done" : "blocked"}`;
    const circle = document.createElement("div");
    circle.className = "step-circle";
    circle.textContent = done ? "✓" : String(idx + 1);
    const txt = document.createElement("div");
    const nm = document.createElement("div");
    nm.style.fontWeight = "700";
    nm.style.fontSize = "0.85rem";
    nm.textContent = OFFICE_NAMES[off.office] || off.office;
    const st = document.createElement("div");
    st.className = "field-hint";
    st.textContent = done ? "Cleared" : "On Hold";
    txt.append(nm, st);
    node.append(circle, txt);
    stepper.appendChild(node);
  });

  const blockerBox = el("st-blocker-box");
  blockerBox.replaceChildren();
  const held = data.offices.filter((o) => o.status !== "CLEARED");
  if (held.length === 0) {
    blockerBox.className = "blocker-banner all-clear";
    const h = document.createElement("strong");
    h.textContent = "All four offices are cleared — your QR clearance slip is active under Documents.";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "small";
    btn.style.marginTop = "0.65rem";
    btn.textContent = "Open Clearance Slip";
    btn.addEventListener("click", () => switchView("view-student-documents"));
    blockerBox.append(h, document.createElement("br"), btn);
  } else {
    blockerBox.className = "blocker-banner";
    const h = document.createElement("strong");
    h.textContent = `Hold Reasons (${held.length} office${held.length > 1 ? "s" : ""} remaining):`;
    const ul = document.createElement("ul");
    ul.className = "blocker-list";
    for (const ho of held) {
      const li = document.createElement("li");
      li.textContent = `${OFFICE_NAMES[ho.office] || ho.office}: ${ho.reason}`;
      ul.appendChild(li);
    }
    blockerBox.append(h, ul);
  }

  const dl = data.deadline;
  el("st-deadline-date-pill").textContent = dl.deadline_date;
  el("st-dash-deadline-text").textContent =
    `The clearance deadline is ${dl.deadline_date} (${dl.working_days} working days from ${dl.start_date}, excluding weekends and Philippine public holidays).`;
}

function renderStudentClearance(data) {
  const badge = el("st-clr-badge");
  badge.textContent = data.overall_status;
  badge.className = data.overall_status === "CLEARED" ? "badge badge-cleared" : "badge badge-hold";

  const cardsWrap = el("st-offices-cards");
  cardsWrap.replaceChildren();
  for (const off of data.offices) {
    const card = document.createElement("article");
    card.className = `office-card ${off.status === "CLEARED" ? "is-cleared" : "is-hold"}`;
    const top = document.createElement("div");
    top.style.display = "flex";
    top.style.justifyContent = "space-between";
    top.style.alignItems = "center";
    const name = document.createElement("strong");
    name.textContent = OFFICE_NAMES[off.office] || off.office;
    top.append(name, makeBadge(off.status));
    const reason = document.createElement("p");
    reason.className = "field-hint";
    reason.style.margin = "0";
    reason.textContent = off.reason || "No remarks";
    const meta = document.createElement("span");
    meta.className = "field-hint";
    meta.style.fontSize = "0.74rem";
    meta.textContent = `Updated ${(off.updated_at || "").slice(0, 10)}`;
    card.append(top, reason, meta);
    cardsWrap.appendChild(card);
  }
}

async function renderStudentDocuments() {
  const data = state.studentData;
  if (!data) return;

  el("slip-student-name").textContent = `${data.full_name} (${data.student_id})`;
  el("slip-avatar").textContent = getInitials(data.full_name, "S");
  const sb = el("slip-status-badge");

  if (data.overall_status !== "CLEARED") {
    const heldCount = data.offices.filter((o) => o.status !== "CLEARED").length;
    sb.textContent = "LOCKED";
    sb.className = "badge badge-hold";
    el("slip-locked-state").classList.remove("hidden");
    el("slip-active-state").classList.add("hidden");
    el("slip-locked-reason").textContent =
      `A signed QR slip turns on only when all four offices are cleared (${heldCount} hold remaining).`;
  } else {
    await refreshStudentSlip();
  }
}

async function refreshStudentSlip() {
  const slip = await apiFetch("/api/clearance/slip");
  const sb = el("slip-status-badge");
  sb.textContent = "ACTIVE";
  sb.className = "badge badge-cleared";
  el("slip-locked-state").classList.add("hidden");
  el("slip-active-state").classList.remove("hidden");
  el("slip-qr-img").src = slip.qr_image_data_url;
  el("slip-short-code").textContent = slip.short_code;
  el("slip-pass-meta").textContent = `${slip.program_code} · Valid through ${slip.deadline_date}`;
  el("slip-token-preview").textContent = slip.token;
}

function renderStudentAnnouncements(data) {
  const list = el("st-announcements-list");
  list.replaceChildren();
  const dl = data.deadline;

  const mainCard = document.createElement("article");
  mainCard.className = "notice-card";
  const head = document.createElement("div");
  head.className = "notice-card-head";
  const title = document.createElement("span");
  title.className = "notice-card-title";
  title.textContent = "Clearance period";
  const dt = document.createElement("span");
  dt.className = "field-hint";
  dt.textContent = dl.deadline_date;
  head.append(title, dt);

  const body = document.createElement("p");
  body.className = "field-hint";
  body.style.margin = "0";
  body.textContent =
    `The clearance deadline is ${dl.deadline_date}. Complete every office requirement before that date.`;
  mainCard.append(head, body);
  list.appendChild(mainCard);

  if (dl.holidays_in_window?.length) {
    for (const h of dl.holidays_in_window) {
      const holCard = document.createElement("article");
      holCard.className = "notice-card";
      const hh = document.createElement("div");
      hh.className = "notice-card-head";
      const ht = document.createElement("span");
      ht.className = "notice-card-title";
      ht.textContent = `Holiday Closure: ${h.name}`;
      const hd = document.createElement("span");
      hd.className = "field-hint";
      hd.textContent = h.date;
      hh.append(ht, hd);
      const hp = document.createElement("p");
      hp.className = "field-hint";
      hp.style.margin = "0";
      hp.textContent =
        "Campus offices are closed on this Philippine public holiday; it is automatically excluded from your clearance deadline count.";
      holCard.append(hh, hp);
      list.appendChild(holCard);
    }
  }
}

/* -------------------------------------------------------------------------- */
/* 2. Staff & Admin Analytics Dashboard                                       */
/* -------------------------------------------------------------------------- */
async function loadAnalyticsView() {
  const data = await apiFetch("/api/analytics/overview");

  el("kpi-rate").textContent = `${data.clearance_rate_pct}%`;
  el("kpi-rate-foot").textContent = `${data.overall_cleared} of ${data.total_students} students cleared`;
  el("kpi-hold").textContent = String(data.overall_hold);
  el("kpi-hold-foot").textContent = `${data.loa_count} LOA · ${data.slips_issued} active slip(s)`;

  const ob = data.obligation_metrics;
  el("kpi-third-label").textContent = "Outstanding Balances";
  el("kpi-third-val").textContent = formatPhp(ob.unpaid_tuition_php);
  el("kpi-third-foot").textContent =
    `Library: ${ob.unreturned_books_count} book(s), ${formatPhp(ob.unpaid_library_fines_php)}`;

  el("kpi-audit-val").textContent = data.audit_chain_valid ? "VALID" : "ALERT";
  el("kpi-audit-val").style.color = data.audit_chain_valid ? "var(--ok)" : "var(--hold)";
  el("kpi-audit-foot").textContent = `${data.audit_entries_count} verified audit events`;

  setDonutArc("dash-donut-arc", "dash-donut-pct", data.clearance_rate_pct, 45);
  const legend = el("dash-donut-legend");
  legend.replaceChildren();
  [
    { color: "var(--ok)", text: `Cleared: ${data.overall_cleared} (${data.clearance_rate_pct}%)` },
    { color: "var(--hold)", text: `On Hold: ${data.overall_hold} (${(100 - data.clearance_rate_pct).toFixed(1)}%)` },
    { color: "var(--info)", text: `Due Date: ${data.deadline.deadline_date}` },
  ].forEach((it) => {
    const row = document.createElement("div");
    row.className = "legend-item";
    const sw = document.createElement("span");
    sw.className = "legend-swatch";
    sw.style.backgroundColor = it.color;
    const lbl = document.createElement("span");
    lbl.textContent = it.text;
    row.append(sw, lbl);
    legend.appendChild(row);
  });

  renderBarList("dash-office-bars", data.office_summary);
  renderBarList(
    "dash-program-bars",
    data.by_program.map((p) => ({
      label: `${p.program_code} — ${p.program_name}`,
      cleared: p.cleared,
      hold: p.hold,
      rate_pct: p.rate_pct,
    }))
  );
  renderBarList("dash-year-bars", data.by_year_level);

  const pipe = el("dash-pipeline-summary");
  pipe.replaceChildren();
  const dp = data.data_pipeline;
  const b1 = makeBadge("CLEARED");
  b1.textContent = `Verified Imports: ${dp.manifests_accepted}`;
  const b2 = document.createElement("span");
  b2.className = "badge badge-warn";
  b2.textContent = `Blocked Invalid Rows: ${dp.rejected_rows_total}`;
  pipe.append(b1, b2);

  const actList = el("dash-activity-list");
  actList.replaceChildren();
  for (const act of data.recent_activity) {
    const li = document.createElement("li");
    li.className = "activity-item";
    const left = document.createElement("div");
    const strong = document.createElement("strong");
    strong.textContent = act.action;
    const detail = document.createElement("span");
    detail.textContent = ` · ${act.actor_username}${act.target_student_id ? ` → ${act.target_student_id}` : ""} — ${act.details}`;
    left.append(strong, detail);
    const ts = document.createElement("span");
    ts.className = "field-hint";
    ts.textContent = (act.created_at || "").replace("T", " ").slice(0, 19);
    li.append(left, ts);
    actList.appendChild(li);
  }
}

/* -------------------------------------------------------------------------- */
/* 3. Staff Roster, Role-Scoped Drawer & Bulk Actions                         */
/* -------------------------------------------------------------------------- */
function updateBulkToolbar() {
  const count = state.selectedIds.size;
  el("bulk-toolbar").classList.toggle("hidden", count === 0);
  el("bulk-count-label").textContent = `${count} student(s) selected`;
}

function getFilteredRoster() {
  const q = el("roster-search").value.trim().toLowerCase();
  const officeFilter = el("filter-office").value;
  const progFilter = el("filter-program").value;

  return state.rosterCache.filter((st) => {
    if (progFilter && st.program_code !== progFilter) return false;
    if (state.activeFacet === "HOLD") {
      if (officeFilter) {
        const match = st.offices.find((o) => o.office === officeFilter);
        if (!match || match.status !== "HOLD") return false;
      } else if (st.overall_status !== "HOLD") {
        return false;
      }
    } else if (state.activeFacet === "CLEARED") {
      if (officeFilter) {
        const match = st.offices.find((o) => o.office === officeFilter);
        if (!match || match.status !== "CLEARED") return false;
      } else if (st.overall_status !== "CLEARED") {
        return false;
      }
    } else if (state.activeFacet === "LOA") {
      if (st.registrar_status === "ENROLLED") return false;
    }

    if (!q) return true;
    return (
      st.student_id.toLowerCase().includes(q) ||
      st.full_name.toLowerCase().includes(q) ||
      st.program_code.toLowerCase().includes(q)
    );
  });
}

function renderRosterRows() {
  const filtered = getFilteredRoster();
  el("roster-count-label").textContent = `Showing ${filtered.length} of ${state.rosterCache.length} students`;

  const tbody = el("staff-students-body");
  tbody.replaceChildren();
  const isOsa = state.user?.role === "admin" || state.user?.office === "student_affairs";

  for (const st of filtered) {
    const tr = document.createElement("tr");
    tr.className = "clickable-row";

    const chkTd = document.createElement("td");
    const chk = document.createElement("input");
    chk.type = "checkbox";
    chk.checked = state.selectedIds.has(st.student_id);
    chk.setAttribute("aria-label", `Select ${st.student_id}`);
    chk.addEventListener("click", (e) => e.stopPropagation());
    chk.addEventListener("change", () => {
      if (chk.checked) state.selectedIds.add(st.student_id);
      else state.selectedIds.delete(st.student_id);
      updateBulkToolbar();
    });
    chkTd.appendChild(chk);
    tr.appendChild(chkTd);

    const nameTd = document.createElement("td");
    nameTd.setAttribute("data-label", "Student");
    const nm = document.createElement("div");
    nm.style.fontWeight = "700";
    nm.textContent = st.full_name;
    const idLine = document.createElement("div");
    idLine.className = "field-hint";
    idLine.textContent = `${st.student_id}${st.registrar_status !== "ENROLLED" ? ` · ${st.registrar_status}` : ""}`;
    nameTd.append(nm, idLine);
    tr.appendChild(nameTd);

    tr.appendChild(makeCell(`${st.program_code} · Y${st.year_level}`, "Program"));

    const ovTd = document.createElement("td");
    ovTd.setAttribute("data-label", "Overall");
    ovTd.appendChild(makeBadge(st.overall_status));
    tr.appendChild(ovTd);

    const pillsTd = document.createElement("td");
    pillsTd.setAttribute("data-label", "Offices");
    const pillRow = document.createElement("div");
    pillRow.className = "mini-pills";
    for (const o of st.offices) {
      const mp = document.createElement("span");
      mp.className = `mini-pill ${o.status === "CLEARED" ? "ok" : "hold"}`;
      mp.title = `${OFFICE_NAMES[o.office]}: ${o.status} — ${o.reason}`;
      mp.textContent = `${OFFICE_SHORT[o.office]} ${o.status === "CLEARED" ? "✓" : "!"}`;
      pillRow.appendChild(mp);
    }
    pillsTd.appendChild(pillRow);
    tr.appendChild(pillsTd);

    const actTd = document.createElement("td");
    actTd.setAttribute("data-label", "Action");
    const wrap = document.createElement("div");
    wrap.className = "inline-actions";
    const inspectBtn = document.createElement("button");
    inspectBtn.type = "button";
    inspectBtn.className = "secondary small";
    inspectBtn.textContent = "Inspect";
    inspectBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      openStudentDrawer(st);
    });
    wrap.appendChild(inspectBtn);

    if (isOsa) {
      const osaBtn = document.createElement("button");
      osaBtn.type = "button";
      osaBtn.className = "ghost small";
      osaBtn.textContent = "OSA";
      osaBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openOsaDialog(st);
      });
      wrap.appendChild(osaBtn);
    }

    actTd.appendChild(wrap);
    tr.appendChild(actTd);

    tr.addEventListener("click", () => openStudentDrawer(st));
    tbody.appendChild(tr);
  }
}

async function loadStaffRoster() {
  const isStaff = state.user?.role === "staff";
  const staffOffice = state.user?.office || "";
  if (isStaff && staffOffice) {
    el("filter-office").value = staffOffice;
    el("roster-scope-note").textContent =
      `Assigned Office: ${OFFICE_NAMES[staffOffice] || staffOffice} — you can hold or sign off only for your own office.`;
  } else {
    el("roster-scope-note").textContent =
      "Administrator view — click any student row to inspect or update clearance.";
  }

  const data = await apiFetch("/api/staff/students");
  state.rosterCache = data.students;
  state.selectedIds.clear();
  el("select-all-chk").checked = false;
  updateBulkToolbar();
  renderRosterRows();
}

function openStudentDrawer(st) {
  el("drawer-student-id").value = st.student_id;
  el("drawer-student-name").textContent = st.full_name;
  el("drawer-student-meta").textContent =
    `${st.student_id} · ${st.program_name} · Year ${st.year_level} · ${st.registrar_status}`;

  const list = el("drawer-office-list");
  list.replaceChildren();
  for (const off of st.offices) {
    const card = document.createElement("div");
    card.className = `office-card ${off.status === "CLEARED" ? "is-cleared" : "is-hold"}`;
    const top = document.createElement("div");
    top.style.display = "flex";
    top.style.justifyContent = "space-between";
    top.style.alignItems = "center";
    const title = document.createElement("strong");
    title.textContent = OFFICE_NAMES[off.office] || off.office;
    top.append(title, makeBadge(off.status));
    const rsn = document.createElement("div");
    rsn.className = "field-hint";
    rsn.textContent = off.reason;
    card.append(top, rsn);
    list.appendChild(card);
  }

  const isAdmin = state.user?.role === "admin";
  const staffOffice = state.user?.office || "registrar";
  const offSel = el("drawer-office");
  if (!isAdmin) {
    offSel.value = staffOffice;
    offSel.disabled = true;
  } else {
    offSel.disabled = false;
    offSel.value = el("filter-office").value || "registrar";
  }

  const cur = st.offices.find((o) => o.office === offSel.value);
  el("drawer-status").value = cur?.status === "HOLD" ? "CLEARED" : "HOLD";
  el("drawer-reason").value = "";
  el("student-drawer").showModal();
}

function openOsaDialog(st = null) {
  el("osa-student-id").value = st ? st.student_id : "";
  el("osa-orgs").value = st?.student_affairs_detail?.org_memberships || "";
  el("osa-equipment").value = st?.student_affairs_detail?.unreturned_equipment ?? 0;
  el("osa-notes").value = st?.student_affairs_detail?.notes || "";
  el("osa-dialog").showModal();
}

/* -------------------------------------------------------------------------- */
/* 4. Verifier & Camera Scanner                                               */
/* -------------------------------------------------------------------------- */
function renderVerifiedSlipCard(res) {
  const card = el("verify-result-card");
  card.classList.remove("hidden");
  card.replaceChildren();

  const header = document.createElement("div");
  header.className = "card-header";
  const left = document.createElement("div");
  const h3 = document.createElement("h3");
  h3.className = "card-title";
  h3.textContent = `${res.student.full_name} (${res.student.student_id})`;
  const sub = document.createElement("p");
  sub.className = "card-subtitle";
  sub.textContent = res.revoked
    ? `REVOKED BY LATER HOLD: ${res.revoke_reason}`
    : `${res.student.program_code} · Year ${res.student.year_level} · Valid through ${res.deadline_date}`;
  if (res.revoked) sub.style.color = "var(--hold)";
  left.append(h3, sub);
  header.append(left, makeBadge(res.revoked ? "REVOKED" : "VALID"));
  card.appendChild(header);

  const grid = document.createElement("div");
  grid.className = "office-cards-grid";
  for (const off of res.student.offices) {
    const oc = document.createElement("div");
    oc.className = `office-card ${off.status === "CLEARED" ? "is-cleared" : "is-hold"}`;
    const top = document.createElement("div");
    top.style.display = "flex";
    top.style.justifyContent = "space-between";
    const nm = document.createElement("strong");
    nm.textContent = OFFICE_NAMES[off.office] || off.office;
    top.append(nm, makeBadge(off.status));
    const rs = document.createElement("p");
    rs.className = "field-hint";
    rs.style.margin = "0";
    rs.textContent = off.reason;
    oc.append(top, rs);
    grid.appendChild(oc);
  }
  card.appendChild(grid);
}

async function startCameraScanner() {
  if (!("BarcodeDetector" in window) || !navigator.mediaDevices?.getUserMedia) {
    showBanner("Camera QR scan is unavailable in this browser; enter the DNSC-XXXX-XXXX short code instead.", true);
    return;
  }
  try {
    const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    state.cameraStream = stream;
    const video = el("qr-video");
    video.srcObject = stream;
    el("camera-scanner-box").classList.remove("hidden");

    state.scanTimer = window.setInterval(async () => {
      try {
        const codes = await detector.detect(video);
        if (codes.length > 0 && codes[0].rawValue) {
          el("verify-token-input").value = codes[0].rawValue;
          stopCameraScanner();
          el("verify-slip-form").requestSubmit();
        }
      } catch {}
    }, 450);
  } catch (err) {
    showBanner(`Camera access error: ${err.message}`, true);
  }
}

function stopCameraScanner() {
  if (state.scanTimer) {
    clearInterval(state.scanTimer);
    state.scanTimer = null;
  }
  if (state.cameraStream) {
    for (const track of state.cameraStream.getTracks()) track.stop();
    state.cameraStream = null;
  }
  el("camera-scanner-box")?.classList.add("hidden");
}

/* -------------------------------------------------------------------------- */
/* 5. Posted Bulletin                                                         */
/* -------------------------------------------------------------------------- */
function renderPublicBulletin() {
  const q = el("public-search").value.trim().toLowerCase();
  const prog = el("public-program-filter").value;
  const rows = state.publicCache.filter((r) => {
    if (prog && r.program_code !== prog) return false;
    if (!q) return true;
    return r.student_id.toLowerCase().includes(q) || r.name.toLowerCase().includes(q);
  });

  const tbody = el("public-summary-body");
  tbody.replaceChildren();
  for (const r of rows) {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.className = "mono";
    th.textContent = r.student_id;
    tr.appendChild(th);
    tr.appendChild(makeCell(r.name, "Student Name"));
    tr.appendChild(makeCell(`${r.program_code} · Y${r.year_level}`, "Program"));
    tr.appendChild(makeCell(r.registrar, "Registrar"));
    tr.appendChild(makeCell(r.library, "Library"));
    tr.appendChild(makeCell(r.accounting, "Accounting"));
    tr.appendChild(makeCell(r.student_affairs, "Student Affairs"));
    const ov = document.createElement("td");
    ov.setAttribute("data-label", "Overall");
    ov.appendChild(makeBadge(r.overall_status));
    tr.appendChild(ov);
    tbody.appendChild(tr);
  }
}

async function loadPublicBulletin() {
  const data = await apiFetch("/api/reports/public");
  state.publicCache = data.records;
  el("public-summary-stats").textContent =
    `${data.total_students} students · ${data.cleared_count} cleared · ${data.hold_count} on hold (IDs masked)`;
  renderPublicBulletin();
}

/* -------------------------------------------------------------------------- */
/* 6. Admin System Integration & Audit Center                                 */
/* -------------------------------------------------------------------------- */
async function loadHoldSummaryPreview() {
  const data = await apiFetch("/api/admin/hold-summary");
  const box = el("hold-summary-box");
  box.replaceChildren();
  for (const office of ["registrar", "library", "accounting", "student_affairs"]) {
    const count = data.counts[office] || 0;
    const row = document.createElement("div");
    row.style.display = "flex";
    row.style.justifyContent = "space-between";
    row.style.alignItems = "center";
    row.style.padding = "0.45rem 0.65rem";
    row.style.borderRadius = "8px";
    row.style.backgroundColor = "var(--surface-elev)";
    const lbl = document.createElement("strong");
    lbl.textContent = OFFICE_NAMES[office];
    const badge = makeBadge(count === 0 ? "CLEARED" : "HOLD");
    badge.textContent = `${count} on HOLD`;
    row.append(lbl, badge);
    box.appendChild(row);
  }
}

async function loadAdminCenter() {
  const [audit, rejects] = await Promise.all([
    apiFetch("/api/admin/audit-log?limit=100"),
    apiFetch("/api/admin/reject-log"),
  ]);

  const chain = audit.chain_integrity;
  const banner = el("audit-chain-banner");
  banner.classList.toggle("error", !chain.valid);
  banner.replaceChildren();
  const strong = document.createElement("strong");
  strong.textContent = chain.valid
    ? `Audit Ledger Integrity Verified (${chain.checked} blocks intact)`
    : `ALERT — Audit Chain Integrity Issue: ${chain.error}`;
  banner.appendChild(strong);

  const auditBody = el("audit-log-body");
  auditBody.replaceChildren();
  for (const entry of audit.entries) {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.textContent = `#${entry.seq_no}`;
    tr.appendChild(th);
    tr.appendChild(makeCell((entry.created_at || "").replace("T", " ").slice(0, 19), "Timestamp"));
    tr.appendChild(makeCell(entry.actor_username, "Actor"));
    tr.appendChild(makeCell(entry.action, "Action"));
    tr.appendChild(makeCell(entry.target_student_id || "—", "Student"));
    tr.appendChild(makeCell(entry.details, "Details"));
    const hashTd = makeCell(`${entry.entry_hash.slice(0, 14)}…`, "Entry Hash");
    hashTd.className = "mono";
    tr.appendChild(hashTd);
    auditBody.appendChild(tr);
  }

  const rejectBody = el("reject-log-body");
  rejectBody.replaceChildren();
  for (const rj of rejects.rejects) {
    const tr = document.createElement("tr");
    tr.appendChild(makeCell(rj.source.toUpperCase(), "Source"));
    tr.appendChild(makeCell(`${rj.file_name} (${rj.row_ref})`, "Row Ref"));
    tr.appendChild(makeCell(rj.reason, "Reason"));
    rejectBody.appendChild(tr);
  }

  const manifestBody = el("manifest-log-body");
  manifestBody.replaceChildren();
  for (const mf of rejects.manifests) {
    const tr = document.createElement("tr");
    tr.appendChild(makeCell(mf.file_name, "File"));
    const stTd = document.createElement("td");
    stTd.setAttribute("data-label", "Status");
    stTd.appendChild(makeBadge(mf.status));
    tr.appendChild(stTd);
    tr.appendChild(makeCell(mf.reason, "Outcome"));
    manifestBody.appendChild(tr);
  }
}

async function downloadAuthenticatedFile(url, filename) {
  const resp = await fetch(url, { headers: { Authorization: `Bearer ${state.token}` } });
  if (!resp.ok) {
    showBanner(`Download failed (${resp.status})`, true);
    return;
  }
  const blob = await resp.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objUrl);
}

/* -------------------------------------------------------------------------- */
/* Auth Lifecycle                                                             */
/* -------------------------------------------------------------------------- */
async function enterWorkspace() {
  const user = await apiFetch("/api/auth/me");
  state.user = user;
  state.studentData = null;

  const isStudent = user.role === "student";
  const isStaffOrAdmin = user.role === "staff" || user.role === "admin";
  const isAdmin = user.role === "admin";
  const isOsa = isAdmin || (user.role === "staff" && user.office === "student_affairs");

  el("auth-view").classList.add("hidden");
  el("portal-view").classList.remove("hidden");

  const displayName = user.full_name || user.username;
  const initial = getInitials(displayName, "U");
  el("sidebar-avatar").textContent = initial;
  el("topbar-avatar-btn").textContent = initial;
  el("sidebar-user-name").textContent = displayName;
  el("sidebar-user-role").textContent =
    isStudent ? "Student" : (user.office ? `${OFFICE_NAMES[user.office] || user.office} Staff` : "Administrator");

  el("student-menu").classList.toggle("hidden", !isStudent);
  el("staff-menu").classList.toggle("hidden", !isStaffOrAdmin);
  el("mobile-student-nav").classList.toggle("hidden", !isStudent);
  el("mobile-staff-nav").classList.toggle("hidden", !isStaffOrAdmin);
  el("bell-notice-btn").classList.toggle("hidden", !isStudent);
  el("nav-admin").classList.toggle("hidden", !isAdmin);
  el("open-osa-modal-btn").classList.toggle("hidden", !isOsa);

  if (isStudent) {
    await switchView("view-student-dashboard");
  } else {
    await switchView("view-analytics");
  }
}

function signOut() {
  stopCameraScanner();
  state.token = "";
  state.user = null;
  state.studentData = null;
  localStorage.removeItem("hub_token");
  el("portal-view").classList.add("hidden");
  el("mobile-student-nav").classList.add("hidden");
  el("mobile-staff-nav").classList.add("hidden");
  el("auth-view").classList.remove("hidden");
  hideBanner();
}

/* -------------------------------------------------------------------------- */
/* Event Wiring                                                               */
/* -------------------------------------------------------------------------- */
document.addEventListener("DOMContentLoaded", async () => {
  initDialogs();
  updateThemeButtonLabel();

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.getRegistrations().then((regs) => {
      for (const r of regs) r.unregister().catch(() => {});
    }).catch(() => {});
  }

  window.addEventListener("storage", (e) => {
    if (e.key === "color-scheme") {
      document.querySelector('meta[name="color-scheme"]').content = e.newValue ?? "light dark";
      updateThemeButtonLabel();
    }
  });

  el("theme-toggle-btn").addEventListener("click", toggleTheme);
  el("dismiss-status-btn").addEventListener("click", hideBanner);

  el("open-login-btn").addEventListener("click", () => {
    el("login-error-msg").classList.add("hidden");
    el("login-dialog").showModal();
  });
  el("close-login-dialog").addEventListener("click", () => el("login-dialog").close());

  el("toggle-password-btn").addEventListener("click", () => {
    const pw = el("login-password");
    const btn = el("toggle-password-btn");
    const showing = pw.type === "text";
    pw.type = showing ? "password" : "text";
    btn.setAttribute("aria-pressed", String(!showing));
    btn.textContent = showing ? "Show" : "Hide";
  });

  async function completeAuthSession(data) {
    state.token = data.access_token;
    localStorage.setItem("hub_token", state.token);
    el("login-password").value = "";
    el("login-dialog").close();
    await enterWorkspace();
  }

  function setLoginControlsDisabled(disabled) {
    el("login-submit-btn").disabled = disabled;
    for (const btn of document.querySelectorAll("[data-quick-preset]")) {
      btn.disabled = disabled;
    }
  }

  el("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errBox = el("login-error-msg");
    errBox.classList.add("hidden");
    setLoginControlsDisabled(true);
    try {
      const data = await apiFetch("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({
          username: el("login-username").value.trim(),
          password: el("login-password").value,
        }),
      });
      await completeAuthSession(data);
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove("hidden");
    } finally {
      setLoginControlsDisabled(false);
    }
  });

  for (const quickBtn of document.querySelectorAll("[data-quick-preset]")) {
    quickBtn.addEventListener("click", async () => {
      const errBox = el("login-error-msg");
      errBox.classList.add("hidden");
      setLoginControlsDisabled(true);
      try {
        const data = await apiFetch("/api/auth/quick-login", {
          method: "POST",
          body: JSON.stringify({ preset: quickBtn.dataset.quickPreset }),
        });
        await completeAuthSession(data);
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove("hidden");
      } finally {
        setLoginControlsDisabled(false);
      }
    });
  }

  el("logout-btn").addEventListener("click", signOut);
  el("bell-notice-btn").addEventListener("click", () => {
    el("bell-dot").classList.add("hidden");
    switchView("view-student-announcements");
  });

  for (const btn of document.querySelectorAll("[data-view]")) {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  }

  el("refresh-analytics-btn").addEventListener("click", loadAnalyticsView);

  // Student slip actions
  el("copy-code-btn").addEventListener("click", async () => {
    const code = el("slip-short-code").textContent;
    if (code && navigator.clipboard) {
      await navigator.clipboard.writeText(code);
      showBanner(`Verification code ${code} copied.`);
    }
  });

  el("copy-slip-btn").addEventListener("click", async () => {
    const tok = el("slip-token-preview").textContent;
    if (tok && navigator.clipboard) {
      await navigator.clipboard.writeText(tok);
      showBanner("Signed QR token copied.");
    }
  });

  el("refresh-slip-btn").addEventListener("click", () => refreshStudentSlip());
  el("print-slip-btn").addEventListener("click", () => window.print());

  // Roster facets & filters
  for (const fp of document.querySelectorAll(".facet-pill")) {
    fp.addEventListener("click", () => {
      state.activeFacet = fp.dataset.facet;
      for (const other of document.querySelectorAll(".facet-pill")) {
        other.setAttribute("aria-pressed", String(other === fp));
      }
      renderRosterRows();
    });
  }

  el("roster-search").addEventListener("input", renderRosterRows);
  el("filter-office").addEventListener("change", renderRosterRows);
  el("filter-program").addEventListener("change", renderRosterRows);

  el("select-all-chk").addEventListener("change", (e) => {
    const visible = getFilteredRoster();
    if (e.target.checked) {
      for (const s of visible) state.selectedIds.add(s.student_id);
    } else {
      state.selectedIds.clear();
    }
    updateBulkToolbar();
    renderRosterRows();
  });

  el("bulk-deselect-btn").addEventListener("click", () => {
    state.selectedIds.clear();
    el("select-all-chk").checked = false;
    updateBulkToolbar();
    renderRosterRows();
  });

  async function runBulk(targetStatus) {
    const office = state.user?.role === "admin"
      ? (el("filter-office").value || "registrar")
      : state.user?.office;
    if (!office || office === "all") {
      showBanner("Select a specific office filter before running bulk actions.", true);
      return;
    }
    const reason = targetStatus === "HOLD"
      ? (window.prompt(`Enter HOLD reason for ${state.selectedIds.size} student(s) (${office}):`, "Pending verification") || "")
      : `Cleared by ${state.user.username}`;
    if (targetStatus === "HOLD" && !reason.trim()) return;

    try {
      const res = await apiFetch("/api/staff/bulk-clearances", {
        method: "POST",
        body: JSON.stringify({
          student_ids: Array.from(state.selectedIds),
          office,
          status: targetStatus,
          reason,
        }),
      });
      showBanner(`Updated ${res.updated_count} student(s) in ${office} → ${res.status}.`);
      await loadStaffRoster();
    } catch (err) {
      showBanner(err.message, true);
    }
  }

  el("bulk-clear-btn").addEventListener("click", () => runBulk("CLEARED"));
  el("bulk-hold-btn").addEventListener("click", () => runBulk("HOLD"));

  el("close-drawer-btn").addEventListener("click", () => el("student-drawer").close());
  el("drawer-action-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const sid = el("drawer-student-id").value;
    const office = el("drawer-office").value;
    const statusVal = el("drawer-status").value;
    const reason = el("drawer-reason").value.trim();
    if (statusVal === "HOLD" && !reason) {
      showBanner("Please provide a reason when placing a HOLD.", true);
      return;
    }
    try {
      await apiFetch(`/api/staff/clearances/${encodeURIComponent(sid)}`, {
        method: "POST",
        body: JSON.stringify({ office, status: statusVal, reason }),
      });
      el("student-drawer").close();
      showBanner(`Saved ${sid} (${office}) → ${statusVal}.`);
      await loadStaffRoster();
    } catch (err) {
      showBanner(err.message, true);
    }
  });

  el("open-osa-modal-btn").addEventListener("click", () => openOsaDialog());
  el("close-osa-dialog").addEventListener("click", () => el("osa-dialog").close());
  el("cancel-osa-dialog").addEventListener("click", () => el("osa-dialog").close());

  el("osa-modal-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const sid = el("osa-student-id").value.trim();
    try {
      await apiFetch(`/api/staff/student-affairs/${encodeURIComponent(sid)}`, {
        method: "POST",
        body: JSON.stringify({
          org_memberships: el("osa-orgs").value.trim(),
          unreturned_equipment: Number(el("osa-equipment").value),
          notes: el("osa-notes").value.trim(),
        }),
      });
      el("osa-dialog").close();
      showBanner(`Saved Student Affairs record for ${sid}.`);
      await loadStaffRoster();
    } catch (err) {
      showBanner(err.message, true);
    }
  });

  el("export-csv-btn").addEventListener("click", () => {
    const masked = el("export-masked-chk").checked;
    downloadAuthenticatedFile(`/api/reports/export?format=csv&masked=${masked}`, "dnsc_clearance_report.csv");
  });
  el("export-json-btn").addEventListener("click", () => {
    const masked = el("export-masked-chk").checked;
    downloadAuthenticatedFile(`/api/reports/export?format=json&masked=${masked}`, "dnsc_clearance_report.json");
  });
  el("export-xml-btn").addEventListener("click", () => {
    const masked = el("export-masked-chk").checked;
    downloadAuthenticatedFile(`/api/reports/export?format=xml&masked=${masked}`, "dnsc_clearance_report.xml");
  });

  el("start-camera-btn").addEventListener("click", startCameraScanner);
  el("stop-camera-btn").addEventListener("click", stopCameraScanner);
  el("verify-slip-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    hideBanner();
    try {
      const res = await apiFetch("/api/clearance/verify", {
        method: "POST",
        body: JSON.stringify({ token: el("verify-token-input").value.trim() }),
      });
      renderVerifiedSlipCard(res);
      showBanner(
        res.revoked
          ? `Slip REVOKED for ${res.student.full_name}: ${res.revoke_reason}`
          : `Verified active clearance slip for ${res.student.full_name}.`,
        Boolean(res.revoked)
      );
    } catch (err) {
      el("verify-result-card").classList.add("hidden");
      showBanner(err.message, true);
    }
  });

  el("public-search").addEventListener("input", renderPublicBulletin);
  el("public-program-filter").addEventListener("change", renderPublicBulletin);

  el("sync-registrar-btn").addEventListener("click", async () => {
    try {
      const res = await apiFetch("/api/admin/sync-registrar", { method: "POST" });
      showBanner(`Registrar synced (${res.source}): ${res.sync.synced} students.`);
      await loadAdminCenter();
    } catch (err) {
      showBanner(err.message, true);
    }
  });

  el("run-imports-btn").addEventListener("click", async () => {
    try {
      const res = await apiFetch("/api/admin/run-imports", { method: "POST" });
      showBanner(`Processed ${res.processed.length} file(s), rejected ${res.rejected_files.length}.`);
      await loadAdminCenter();
    } catch (err) {
      showBanner(err.message, true);
    }
  });

  el("upload-import-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const formData = new FormData();
    formData.append("data_file", el("upload-data-file").files[0]);
    formData.append("manifest_file", el("upload-manifest-file").files[0]);
    const info = el("upload-import-result");
    try {
      const res = await apiFetch("/api/admin/upload-import", { method: "POST", body: formData });
      if (res.processed.length > 0) {
        const p = res.processed[0];
        info.textContent = `Imported ${p.file}: ${p.accepted} accepted, ${p.rejected} rejected.`;
        showBanner(`Imported ${p.file}.`);
      } else if (res.rejected_files.length > 0) {
        const r = res.rejected_files[0];
        info.textContent = `Rejected ${r.file}: ${r.reason}`;
        showBanner(`Rejected ${r.file}: ${r.reason}`, true);
      }
      await loadAdminCenter();
    } catch (err) {
      info.textContent = err.message;
      showBanner(err.message, true);
    }
  });

  el("load-hold-summary-btn").addEventListener("click", loadHoldSummaryPreview);
  el("dl-hold-txt-btn").addEventListener("click", () =>
    downloadAuthenticatedFile("/api/admin/hold-summary?download=txt", "daily_hold_summary.txt")
  );
  el("dl-hold-json-btn").addEventListener("click", () =>
    downloadAuthenticatedFile("/api/admin/hold-summary?download=json", "daily_hold_summary.json")
  );
  el("refresh-audit-btn").addEventListener("click", loadAdminCenter);

  function openPasswordDialog() {
    el("current-pw-input").value = "";
    el("new-pw-input").value = "";
    el("password-dialog").showModal();
  }
  el("sidebar-account-btn").addEventListener("click", openPasswordDialog);
  el("topbar-avatar-btn").addEventListener("click", openPasswordDialog);
  el("close-password-dialog").addEventListener("click", () => el("password-dialog").close());
  el("cancel-password-dialog").addEventListener("click", () => el("password-dialog").close());
  el("password-modal-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await apiFetch("/api/auth/change-password", {
        method: "POST",
        body: JSON.stringify({
          current_password: el("current-pw-input").value,
          new_password: el("new-pw-input").value,
        }),
      });
      el("password-dialog").close();
      showBanner("Password updated.");
    } catch (err) {
      showBanner(err.message, true);
    }
  });

  if (state.token) {
    try {
      await enterWorkspace();
    } catch {
      signOut();
    }
  }
});
