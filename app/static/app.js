/* DNSC e-Clearance Hub — Modern Portal & Analytics Client (strictly consumes Hub REST API). */

const state = {
  token: localStorage.getItem("hub_token") || "",
  user: null,
  deferredPrompt: null,
  rosterCache: [],
  publicCache: [],
  inspectedStudentId: "",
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
  if (statusText === "CLEARED" || statusText === "ACCEPTED" || statusText === "VALID") {
    span.className = "badge badge-cleared";
  } else if (statusText === "HOLD" || statusText === "REJECTED" || statusText === "BROKEN") {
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

async function apiFetch(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (state.token) {
    headers.set("Authorization", `Bearer ${state.token}`);
  }
  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const resp = await fetch(path, { ...options, headers });
  const contentType = resp.headers.get("Content-Type") || "";
  if (contentType.includes("application/json")) {
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data.detail || `HTTP ${resp.status}`);
    }
    return data;
  }
  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(text || `HTTP ${resp.status}`);
  }
  return text;
}

/* -------------------------------------------------------------------------- */
/* Theme Switcher (Modern Web Guidance: meta[name="color-scheme"] + storage)  */
/* -------------------------------------------------------------------------- */
function getSystemScheme() {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function getRenderedScheme() {
  const meta = document.querySelector('meta[name="color-scheme"]');
  const current = meta?.content || "light dark";
  if (current === "dark" || current === "light") return current;
  return getSystemScheme();
}

function updateThemeButtonLabel() {
  const stored = localStorage.getItem("color-scheme");
  const rendered = getRenderedScheme();
  const btn = el("theme-toggle-btn");
  if (!stored) {
    btn.textContent = `Theme: Auto (${rendered})`;
  } else {
    btn.textContent = `Theme: ${stored === "dark" ? "Dark" : "Light"}`;
  }
}

function toggleTheme() {
  const meta = document.querySelector('meta[name="color-scheme"]');
  const rendered = getRenderedScheme();
  const target = rendered === "dark" ? "light" : "dark";
  const sys = getSystemScheme();

  if (target === sys) {
    localStorage.removeItem("color-scheme");
    meta.content = "light dark";
  } else {
    localStorage.setItem("color-scheme", target);
    meta.content = target;
  }
  updateThemeButtonLabel();
}

/* -------------------------------------------------------------------------- */
/* Native Dialog Light-Dismiss Fallback                                       */
/* -------------------------------------------------------------------------- */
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
/* SVG Donut & Stacked Bar Chart Renderers                                    */
/* -------------------------------------------------------------------------- */
function setDonutArc(circleId, textId, pct, radius) {
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  const filled = (clamped / 100) * circumference;
  const arc = el(circleId);
  if (arc) {
    arc.setAttribute("stroke-dasharray", `${filled.toFixed(1)} ${circumference.toFixed(1)}`);
  }
  const txt = el(textId);
  if (txt) {
    txt.textContent = `${clamped.toFixed(0)}%`;
  }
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
/* Public Hero Pulse & Deadline                                               */
/* -------------------------------------------------------------------------- */
async function loadHeroPulse() {
  try {
    const stats = await apiFetch("/api/analytics/public-stats");
    el("deadline-pill").textContent =
      `Deadline: ${stats.deadline.deadline_date} (${stats.deadline.working_days} working days)`;

    setDonutArc("hero-donut-arc", "hero-donut-pct", stats.clearance_rate_pct, 46);
    renderBarList("hero-office-bars", stats.office_summary);

    el("hero-students-pill").textContent =
      `Masterlist: ${stats.total_students} Students (${stats.overall_cleared} Cleared)`;
    el("hero-audit-pill").textContent = stats.audit_chain_valid
      ? `Hash-Chain Ledger: Verified (${stats.audit_entries_count} blocks)`
      : "Hash-Chain Ledger: Check Required";
    el("hero-audit-pill").className = stats.audit_chain_valid ? "badge badge-cleared" : "badge badge-hold";
  } catch {
    el("deadline-pill").textContent = "Deadline: offline";
  }
}

/* -------------------------------------------------------------------------- */
/* Workspace Navigation                                                       */
/* -------------------------------------------------------------------------- */
function switchView(viewId) {
  stopCameraScanner();
  const views = [
    "view-analytics",
    "view-student",
    "view-roster",
    "view-verify",
    "view-public",
    "view-admin",
  ];
  for (const id of views) {
    el(id).classList.toggle("hidden", id !== viewId);
  }
  for (const btn of document.querySelectorAll(".sidebar-nav .nav-item")) {
    if (btn.dataset.view === viewId) {
      btn.setAttribute("aria-current", "page");
    } else {
      btn.removeAttribute("aria-current");
    }
  }
}

/* -------------------------------------------------------------------------- */
/* 1. Analytics Dashboard                                                     */
/* -------------------------------------------------------------------------- */
async function loadAnalyticsView() {
  const isStaffOrAdmin = state.user?.role === "staff" || state.user?.role === "admin";
  el("staff-analytics-extra").classList.toggle("hidden", !isStaffOrAdmin);
  el("staff-activity-card").classList.toggle("hidden", !isStaffOrAdmin);

  const endpoint = isStaffOrAdmin ? "/api/analytics/overview" : "/api/analytics/public-stats";
  const data = await apiFetch(endpoint);

  // KPIs
  el("kpi-rate").textContent = `${data.clearance_rate_pct}%`;
  el("kpi-rate-foot").textContent = `${data.overall_cleared} of ${data.total_students} students fully cleared`;

  el("kpi-hold").textContent = String(data.overall_hold);
  el("kpi-hold-foot").textContent = isStaffOrAdmin
    ? `Includes ${data.loa_count} LOA student(s) & ${data.slips_issued} QR slip(s) issued`
    : "Students with 1+ pending office holds";

  if (isStaffOrAdmin && data.obligation_metrics) {
    const ob = data.obligation_metrics;
    el("kpi-third-label").textContent = "Unsettled Balances";
    el("kpi-third-val").textContent = formatPhp(ob.unpaid_tuition_php);
    el("kpi-third-foot").textContent =
      `Library: ${ob.unreturned_books_count} book(s), ${formatPhp(ob.unpaid_library_fines_php)} · OSA: ${ob.unreturned_osa_equipment_count} item(s)`;
  } else {
    el("kpi-third-label").textContent = "Clearance Deadline";
    el("kpi-third-val").textContent = data.deadline.deadline_date;
    el("kpi-third-foot").textContent = `${data.deadline.working_days} working days (PH holidays skipped)`;
  }

  el("kpi-audit-val").textContent = data.audit_chain_valid ? "VALID" : "TAMPERED";
  el("kpi-audit-val").style.color = data.audit_chain_valid ? "var(--ok)" : "var(--hold)";
  el("kpi-audit-foot").textContent = isStaffOrAdmin && data.data_pipeline
    ? `${data.audit_entries_count} hash blocks · ${data.data_pipeline.rejected_rows_total} bad import rows blocked`
    : `${data.audit_entries_count} SHA-256 chained audit blocks`;

  // Donut + Legend
  setDonutArc("dash-donut-arc", "dash-donut-pct", data.clearance_rate_pct, 45);
  const legend = el("dash-donut-legend");
  legend.replaceChildren();
  const items = [
    { color: "var(--ok)", text: `Cleared: ${data.overall_cleared} students (${data.clearance_rate_pct}%)` },
    { color: "var(--hold)", text: `On Hold: ${data.overall_hold} students (${(100 - data.clearance_rate_pct).toFixed(1)}%)` },
    { color: "var(--info)", text: `Deadline: ${data.deadline.deadline_date}` },
  ];
  for (const it of items) {
    const div = document.createElement("div");
    div.className = "legend-item";
    const sw = document.createElement("span");
    sw.className = "legend-swatch";
    sw.style.backgroundColor = it.color;
    const lbl = document.createElement("span");
    lbl.textContent = it.text;
    div.append(sw, lbl);
    legend.appendChild(div);
  }

  // Office bars
  renderBarList("dash-office-bars", data.office_summary);

  if (isStaffOrAdmin) {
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
    const p1 = makeBadge(`Accepted Manifests: ${dp.manifests_accepted}`);
    const p2 = dp.manifests_rejected > 0
      ? makeBadge("HOLD")
      : makeBadge("CLEARED");
    p2.textContent = `Tampered/Replayed Blocked: ${dp.manifests_rejected}`;
    p2.className = dp.manifests_rejected > 0 ? "badge badge-warn" : "badge badge-info";

    const p3 = document.createElement("span");
    p3.className = "badge badge-warn";
    p3.textContent = `XML Rejects: ${dp.rejected_by_source.library} · CSV Rejects: ${dp.rejected_by_source.accounting}`;
    pipe.append(p1, p2, p3);

    // Recent Activity
    const actList = el("dash-activity-list");
    actList.replaceChildren();
    for (const act of data.recent_activity) {
      const li = document.createElement("li");
      li.className = "activity-item";

      const left = document.createElement("div");
      const strong = document.createElement("strong");
      strong.textContent = `[#${act.seq_no}] ${act.action}`;
      const detail = document.createElement("span");
      detail.textContent = ` · ${act.actor_username} (${act.actor_role})${act.target_student_id ? ` → ${act.target_student_id}` : ""} — ${act.details}`;
      left.append(strong, detail);

      const right = document.createElement("span");
      right.className = "mono field-hint";
      right.textContent = `${act.entry_hash.slice(0, 12)}…`;

      li.append(left, right);
      actList.appendChild(li);
    }
  }
}

/* -------------------------------------------------------------------------- */
/* 2. Student Clearance & Printable QR Slip                                   */
/* -------------------------------------------------------------------------- */
async function loadStudentView(overrideStudentId = "") {
  const isStudent = state.user?.role === "student";
  el("staff-student-lookup-bar").classList.toggle("hidden", isStudent);

  let query = "";
  if (!isStudent) {
    const target = overrideStudentId || state.inspectedStudentId || "2026-29417";
    state.inspectedStudentId = target;
    el("lookup-student-id").value = target;
    query = `?student_id=${encodeURIComponent(target)}`;
  }

  const data = await apiFetch(`/api/clearance/me${query}`);
  el("student-view-heading").textContent = `${data.full_name} (${data.student_id})`;
  el("student-meta").textContent =
    `${data.program_name} (${data.program_code}) · Year ${data.year_level} · Registrar Status: ${data.registrar_status}`;

  const ovBadge = el("student-overall-badge");
  ovBadge.textContent = `OVERALL: ${data.overall_status}`;
  ovBadge.className = data.overall_status === "CLEARED" ? "badge badge-cleared" : "badge badge-hold";

  const cardsWrap = el("student-offices-cards");
  cardsWrap.replaceChildren();
  for (const off of data.offices) {
    const card = document.createElement("article");
    card.className = `office-card ${off.status === "CLEARED" ? "is-cleared" : "is-hold"}`;

    const top = document.createElement("div");
    top.className = "office-card-top";
    const name = document.createElement("span");
    name.className = "office-card-name";
    name.textContent = OFFICE_NAMES[off.office] || off.office;
    top.append(name, makeBadge(off.status));

    const reason = document.createElement("p");
    reason.className = "office-card-reason";
    reason.textContent = off.reason || "No remarks";

    const meta = document.createElement("div");
    meta.className = "office-card-meta";
    meta.textContent = `Ref: ${off.source_ref} · ${(off.updated_at || "").slice(0, 10)}`;

    card.append(top, reason, meta);
    cardsWrap.appendChild(card);
  }

  // Deadline details
  const dl = data.deadline;
  el("student-deadline-detail").textContent =
    `Term ${dl.term}: ${dl.working_days} working days from ${dl.start_date} → Due ${dl.deadline_date} (${dl.total_holidays_loaded} PH holidays loaded via ${dl.source})`;
  const holWrap = el("student-holidays-pills");
  holWrap.replaceChildren();
  if (dl.holidays_in_window && dl.holidays_in_window.length > 0) {
    for (const h of dl.holidays_in_window) {
      const b = document.createElement("span");
      b.className = "badge badge-warn";
      b.textContent = `Skipped Holiday: ${h.date} (${h.name})`;
      holWrap.appendChild(b);
    }
  } else {
    const b = document.createElement("span");
    b.className = "badge badge-info";
    b.textContent = "Weekends automatically skipped in window";
    holWrap.appendChild(b);
  }

  await refreshStudentSlip(query);
}

async function refreshStudentSlip(queryOverride = null) {
  const isStudent = state.user?.role === "student";
  const qs = queryOverride !== null
    ? queryOverride
    : (!isStudent && state.inspectedStudentId ? `?student_id=${encodeURIComponent(state.inspectedStudentId)}` : "");

  const slip = await apiFetch(`/api/clearance/slip${qs}`);
  el("slip-student-name").textContent = `${slip.full_name} · ${slip.student_id}`;
  const sb = el("slip-status-badge");
  sb.textContent = slip.overall_status;
  sb.className = slip.overall_status === "CLEARED" ? "badge badge-cleared" : "badge badge-hold";

  el("slip-qr-img").src = slip.qr_image_data_url;
  el("slip-short-code").textContent = slip.short_code;
  el("slip-token-preview").textContent = slip.token;
}

/* -------------------------------------------------------------------------- */
/* 3. Staff Roster & Sign-Off Desk                                            */
/* -------------------------------------------------------------------------- */
function renderRosterRows() {
  const searchTerm = el("roster-search").value.trim().toLowerCase();
  const filtered = state.rosterCache.filter((st) => {
    if (!searchTerm) return true;
    return (
      st.student_id.toLowerCase().includes(searchTerm) ||
      st.full_name.toLowerCase().includes(searchTerm) ||
      st.program_code.toLowerCase().includes(searchTerm)
    );
  });

  el("roster-count-label").textContent =
    `Showing ${filtered.length} of ${state.rosterCache.length} student(s)`;

  const tbody = el("staff-students-body");
  tbody.replaceChildren();

  const isAdmin = state.user?.role === "admin";
  const staffOffice = state.user?.office || "";
  const isOsa = isAdmin || staffOffice === "student_affairs";

  for (const st of filtered) {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.textContent = st.student_id;
    tr.appendChild(th);

    tr.appendChild(makeCell(st.full_name, "Student Name"));
    tr.appendChild(makeCell(`${st.program_code} · Y${st.year_level}`, "Program"));

    const ovTd = document.createElement("td");
    ovTd.setAttribute("data-label", "Overall");
    ovTd.appendChild(makeBadge(st.overall_status));
    tr.appendChild(ovTd);

    const pillsTd = document.createElement("td");
    pillsTd.setAttribute("data-label", "Per-Office Status");
    const pillRow = document.createElement("div");
    pillRow.className = "mini-pills";
    for (const o of st.offices) {
      const mp = document.createElement("span");
      mp.className = `mini-pill ${o.status === "CLEARED" ? "ok" : "hold"}`;
      mp.title = `${OFFICE_NAMES[o.office]}: ${o.status} — ${o.reason}`;
      mp.textContent = `${OFFICE_SHORT[o.office] || o.office}: ${o.status === "CLEARED" ? "OK" : "HOLD"}`;
      pillRow.appendChild(mp);
    }
    pillsTd.appendChild(pillRow);
    tr.appendChild(pillsTd);

    const actTd = document.createElement("td");
    actTd.setAttribute("data-label", "Actions");
    const wrap = document.createElement("div");
    wrap.className = "inline-actions";

    const updateBtn = document.createElement("button");
    updateBtn.type = "button";
    updateBtn.className = "small";
    updateBtn.textContent = "Sign Off / Hold";
    updateBtn.addEventListener("click", () => openClearanceDialog(st));
    wrap.appendChild(updateBtn);

    if (isOsa) {
      const osaBtn = document.createElement("button");
      osaBtn.type = "button";
      osaBtn.className = "secondary small";
      osaBtn.textContent = "OSA";
      osaBtn.addEventListener("click", () => openOsaDialog(st));
      wrap.appendChild(osaBtn);
    }

    const slipBtn = document.createElement("button");
    slipBtn.type = "button";
    slipBtn.className = "ghost small";
    slipBtn.textContent = "Slip";
    slipBtn.addEventListener("click", async () => {
      state.inspectedStudentId = st.student_id;
      switchView("view-student");
      await loadStudentView(st.student_id);
    });
    wrap.appendChild(slipBtn);

    actTd.appendChild(wrap);
    tr.appendChild(actTd);
    tbody.appendChild(tr);
  }
}

async function loadStaffRoster() {
  const params = new URLSearchParams();
  if (el("filter-office").value) params.set("office", el("filter-office").value);
  if (el("filter-status").value) params.set("status", el("filter-status").value);
  if (el("filter-program").value) params.set("program", el("filter-program").value);
  const qs = params.toString() ? `?${params.toString()}` : "";
  const data = await apiFetch(`/api/staff/students${qs}`);
  state.rosterCache = data.students;
  renderRosterRows();
}

function openClearanceDialog(st) {
  el("modal-student-id").value = st.student_id;
  el("clearance-dialog-student").textContent = `${st.full_name} (${st.student_id}) · ${st.program_code}`;

  const officeSel = el("modal-office");
  const isAdmin = state.user?.role === "admin";
  const staffOffice = state.user?.office || "registrar";

  if (!isAdmin) {
    officeSel.value = staffOffice;
    officeSel.disabled = true;
  } else {
    officeSel.disabled = false;
    officeSel.value = el("filter-office").value || "registrar";
  }

  const currentOfficeRec = st.offices.find((o) => o.office === officeSel.value);
  el("modal-status").value = currentOfficeRec?.status === "HOLD" ? "CLEARED" : "HOLD";
  el("modal-reason").value = "";
  el("clearance-dialog").showModal();
}

function openOsaDialog(st = null) {
  el("osa-student-id").value = st ? st.student_id : "";
  el("osa-orgs").value = st?.student_affairs_detail?.org_memberships || "";
  el("osa-equipment").value = st?.student_affairs_detail?.unreturned_equipment ?? 0;
  el("osa-notes").value = st?.student_affairs_detail?.notes || "";
  el("osa-dialog").showModal();
}

/* -------------------------------------------------------------------------- */
/* 4. QR & Short-Code Verifier + Camera Scanner                               */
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
  sub.textContent = `${res.student.program_code} · Year ${res.student.year_level} · Deadline: ${res.deadline_date}`;
  left.append(h3, sub);

  header.append(left, makeBadge(res.current_status));
  card.appendChild(header);

  const grid = document.createElement("div");
  grid.className = "office-cards-grid";
  for (const off of res.student.offices) {
    const oc = document.createElement("div");
    oc.className = `office-card ${off.status === "CLEARED" ? "is-cleared" : "is-hold"}`;
    const top = document.createElement("div");
    top.className = "office-card-top";
    const nm = document.createElement("strong");
    nm.textContent = OFFICE_NAMES[off.office] || off.office;
    top.append(nm, makeBadge(off.status));
    const rs = document.createElement("p");
    rs.className = "office-card-reason";
    rs.textContent = off.reason;
    oc.append(top, rs);
    grid.appendChild(oc);
  }
  card.appendChild(grid);
}

async function startCameraScanner() {
  if (!("BarcodeDetector" in window) || !navigator.mediaDevices?.getUserMedia) {
    showBanner("Camera QR detection is not supported in this browser; enter the DNSC-XXXX-XXXX short code instead.", true);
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
    showBanner(`Unable to access camera: ${err.message}`, true);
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
  const box = el("camera-scanner-box");
  if (box) box.classList.add("hidden");
}

/* -------------------------------------------------------------------------- */
/* 5. Public Posted Bulletin (Masked IDs)                                     */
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
    `Total: ${data.total_students} · Cleared: ${data.cleared_count} · On Hold: ${data.hold_count} · Student IDs masked (R16)`;
  renderPublicBulletin();
}

/* -------------------------------------------------------------------------- */
/* 6. Integration & Cryptographic Audit Ledger                                */
/* -------------------------------------------------------------------------- */
async function loadAdminCenter() {
  const isAdmin = state.user?.role === "admin";
  el("sync-registrar-btn").classList.toggle("hidden", !isAdmin);
  el("run-imports-btn").classList.toggle("hidden", !isAdmin);

  const [audit, rejects] = await Promise.all([
    apiFetch("/api/admin/audit-log?limit=120"),
    apiFetch("/api/admin/reject-log"),
  ]);

  const chain = audit.chain_integrity;
  const banner = el("audit-chain-banner");
  banner.classList.toggle("error", !chain.valid);
  banner.replaceChildren();
  const msg = document.createElement("strong");
  msg.textContent = chain.valid
    ? `SHA-256 Hash-Chain Ledger Verified: ${chain.checked} sequential blocks intact (Head: ${chain.head_hash.slice(0, 20)}…)`
    : `ALERT — Hash-Chain Integrity Broken: ${chain.error}`;
  banner.appendChild(msg);

  const auditBody = el("audit-log-body");
  auditBody.replaceChildren();
  for (const entry of audit.entries) {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.textContent = `#${entry.seq_no}`;
    tr.appendChild(th);
    tr.appendChild(makeCell((entry.created_at || "").replace("T", " ").slice(0, 19), "Timestamp"));
    tr.appendChild(makeCell(`${entry.actor_username} (${entry.actor_role})`, "Actor"));
    tr.appendChild(makeCell(entry.action, "Action"));
    tr.appendChild(makeCell(entry.target_student_id || "—", "Student"));
    tr.appendChild(makeCell(entry.office || "—", "Office"));
    tr.appendChild(makeCell(entry.details, "Details"));

    const hashTd = makeCell(`${entry.prev_hash.slice(0, 8)}… → ${entry.entry_hash.slice(0, 10)}…`, "Chain Hash");
    hashTd.className = "mono";
    tr.appendChild(hashTd);
    auditBody.appendChild(tr);
  }

  const rejectBody = el("reject-log-body");
  rejectBody.replaceChildren();
  for (const rj of rejects.rejects) {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.textContent = rj.source.toUpperCase();
    tr.appendChild(th);
    tr.appendChild(makeCell(`${rj.file_name} (${rj.row_ref})`, "Row Ref"));
    tr.appendChild(makeCell(rj.reason, "Rejection Reason"));
    rejectBody.appendChild(tr);
  }

  const manifestBody = el("manifest-log-body");
  manifestBody.replaceChildren();
  for (const mf of rejects.manifests) {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.textContent = mf.file_name;
    tr.appendChild(th);
    const stTd = document.createElement("td");
    stTd.setAttribute("data-label", "Status");
    stTd.appendChild(makeBadge(mf.status));
    tr.appendChild(stTd);

    const nonceTd = makeCell(`${mf.nonce.slice(0, 10)}…`, "Nonce");
    nonceTd.className = "mono";
    tr.appendChild(nonceTd);
    tr.appendChild(makeCell(mf.reason, "Outcome"));
    manifestBody.appendChild(tr);
  }
}

async function downloadReport(fmt) {
  const masked = el("export-masked-chk").checked;
  const resp = await fetch(`/api/reports/export?format=${fmt}&masked=${masked}`, {
    headers: { Authorization: `Bearer ${state.token}` },
  });
  if (!resp.ok) {
    showBanner(`Report download failed (${resp.status})`, true);
    return;
  }
  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `dnsc_clearance_report.${masked ? "masked." : ""}${fmt}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/* -------------------------------------------------------------------------- */
/* Auth Lifecycle                                                             */
/* -------------------------------------------------------------------------- */
async function enterWorkspace() {
  const user = await apiFetch("/api/auth/me");
  state.user = user;

  el("auth-view").classList.add("hidden");
  el("portal-view").classList.remove("hidden");
  el("logout-btn").classList.remove("hidden");
  el("open-password-btn").classList.remove("hidden");
  el("user-badge").classList.remove("hidden");
  el("user-badge").textContent =
    `${user.username} · ${user.role.toUpperCase()}${user.office ? ` (${user.office})` : ""}`;

  const isStaffOrAdmin = user.role === "staff" || user.role === "admin";
  const isOsa = user.role === "admin" || (user.role === "staff" && user.office === "student_affairs");

  el("nav-roster").classList.toggle("hidden", !isStaffOrAdmin);
  el("nav-verify").classList.toggle("hidden", !isStaffOrAdmin);
  el("nav-admin").classList.toggle("hidden", !isStaffOrAdmin);
  el("open-osa-modal-btn").classList.toggle("hidden", !isOsa);

  if (user.role === "student") {
    switchView("view-student");
    await loadStudentView();
  } else {
    switchView("view-analytics");
    await loadAnalyticsView();
  }
}

function signOut() {
  stopCameraScanner();
  state.token = "";
  state.user = null;
  localStorage.removeItem("hub_token");
  el("portal-view").classList.add("hidden");
  el("logout-btn").classList.add("hidden");
  el("open-password-btn").classList.add("hidden");
  el("user-badge").classList.add("hidden");
  el("auth-view").classList.remove("hidden");
  hideBanner();
  loadHeroPulse();
}

/* -------------------------------------------------------------------------- */
/* Bootstrap Event Listeners                                                  */
/* -------------------------------------------------------------------------- */
document.addEventListener("DOMContentLoaded", async () => {
  initDialogs();
  updateThemeButtonLabel();
  await loadHeroPulse();

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }

  window.addEventListener("storage", (e) => {
    if (e.key === "color-scheme") {
      document.querySelector('meta[name="color-scheme"]').content = e.newValue ?? "light dark";
      updateThemeButtonLabel();
    }
  });

  el("theme-toggle-btn").addEventListener("click", toggleTheme);
  el("dismiss-status-btn").addEventListener("click", hideBanner);

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    state.deferredPrompt = e;
    el("install-pwa-btn").classList.remove("hidden");
  });

  el("install-pwa-btn").addEventListener("click", async () => {
    if (!state.deferredPrompt) return;
    state.deferredPrompt.prompt();
    await state.deferredPrompt.userChoice;
    state.deferredPrompt = null;
    el("install-pwa-btn").classList.add("hidden");
  });

  // Demo account chips
  for (const chip of document.querySelectorAll("#demo-account-chips .demo-chip")) {
    chip.addEventListener("click", () => {
      el("login-username").value = chip.dataset.username || "";
      el("login-password").focus();
    });
  }

  el("toggle-password-btn").addEventListener("click", () => {
    const pw = el("login-password");
    const btn = el("toggle-password-btn");
    const showing = pw.type === "text";
    pw.type = showing ? "password" : "text";
    btn.setAttribute("aria-pressed", String(!showing));
    btn.textContent = showing ? "Show" : "Hide";
  });

  el("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    hideBanner();
    const submitBtn = el("login-submit-btn");
    submitBtn.disabled = true;
    try {
      const data = await apiFetch("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({
          username: el("login-username").value.trim(),
          password: el("login-password").value,
        }),
      });
      state.token = data.access_token;
      localStorage.setItem("hub_token", state.token);
      el("login-password").value = "";
      await enterWorkspace();
    } catch (err) {
      showBanner(err.message, true);
    } finally {
      submitBtn.disabled = false;
    }
  });

  el("logout-btn").addEventListener("click", signOut);

  // Sidebar Navigation
  el("nav-analytics").addEventListener("click", async () => {
    switchView("view-analytics");
    await loadAnalyticsView();
  });
  el("nav-student").addEventListener("click", async () => {
    switchView("view-student");
    await loadStudentView();
  });
  el("nav-roster").addEventListener("click", async () => {
    switchView("view-roster");
    await loadStaffRoster();
  });
  el("nav-verify").addEventListener("click", () => {
    switchView("view-verify");
  });
  el("nav-public").addEventListener("click", async () => {
    switchView("view-public");
    await loadPublicBulletin();
  });
  el("nav-admin").addEventListener("click", async () => {
    switchView("view-admin");
    await loadAdminCenter();
  });

  el("refresh-analytics-btn").addEventListener("click", loadAnalyticsView);

  // Student slip actions
  el("staff-lookup-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await loadStudentView(el("lookup-student-id").value.trim());
    } catch (err) {
      showBanner(err.message, true);
    }
  });

  el("copy-code-btn").addEventListener("click", async () => {
    const code = el("slip-short-code").textContent;
    if (code && navigator.clipboard) {
      await navigator.clipboard.writeText(code);
      showBanner(`Short code ${code} copied to clipboard.`);
    }
  });

  el("copy-slip-btn").addEventListener("click", async () => {
    const tok = el("slip-token-preview").textContent;
    if (tok && navigator.clipboard) {
      await navigator.clipboard.writeText(tok);
      showBanner("Signed QR token copied to clipboard.");
    }
  });

  el("refresh-slip-btn").addEventListener("click", () => refreshStudentSlip());
  el("print-slip-btn").addEventListener("click", () => window.print());

  // Roster & Modals
  el("staff-filter-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    await loadStaffRoster();
  });
  el("roster-search").addEventListener("input", renderRosterRows);

  el("close-clearance-dialog").addEventListener("click", () => el("clearance-dialog").close());
  el("cancel-clearance-dialog").addEventListener("click", () => el("clearance-dialog").close());

  el("clearance-modal-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const sid = el("modal-student-id").value;
    const office = el("modal-office").value;
    const statusVal = el("modal-status").value;
    const reason = el("modal-reason").value.trim();

    if (statusVal === "HOLD" && !reason) {
      showBanner("Please enter a reason when placing a student on HOLD.", true);
      return;
    }

    try {
      await apiFetch(`/api/staff/clearances/${encodeURIComponent(sid)}`, {
        method: "POST",
        body: JSON.stringify({ office, status: statusVal, reason }),
      });
      el("clearance-dialog").close();
      showBanner(`Updated ${sid} (${office}) → ${statusVal}. Logged to hash-chain ledger.`);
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

  // Exports
  el("export-csv-btn").addEventListener("click", () => downloadReport("csv"));
  el("export-json-btn").addEventListener("click", () => downloadReport("json"));
  el("export-xml-btn").addEventListener("click", () => downloadReport("xml"));

  // Verifier & Camera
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
      showBanner(`Slip verified for ${res.student.full_name} (${res.current_status}).`);
    } catch (err) {
      el("verify-result-card").classList.add("hidden");
      showBanner(err.message, true);
    }
  });

  // Public bulletin search & filter
  el("public-search").addEventListener("input", renderPublicBulletin);
  el("public-program-filter").addEventListener("change", renderPublicBulletin);

  // Admin Center buttons
  el("sync-registrar-btn").addEventListener("click", async () => {
    try {
      const res = await apiFetch("/api/admin/sync-registrar", { method: "POST" });
      showBanner(`Registrar synced: ${res.sync.synced} students (${res.sync.non_enrolled_holds} LOA hold).`);
      await loadHeroPulse();
      await loadAdminCenter();
    } catch (err) {
      showBanner(err.message, true);
    }
  });

  el("run-imports-btn").addEventListener("click", async () => {
    try {
      const res = await apiFetch("/api/admin/run-imports", { method: "POST" });
      showBanner(
        `Batch ${res.batch_id}: ${res.processed.length} file(s) imported, ${res.rejected_files.length} rejected.`
      );
      await loadAdminCenter();
    } catch (err) {
      showBanner(err.message, true);
    }
  });

  el("refresh-audit-btn").addEventListener("click", loadAdminCenter);

  // Password modal
  el("open-password-btn").addEventListener("click", () => {
    el("current-pw-input").value = "";
    el("new-pw-input").value = "";
    el("password-dialog").showModal();
  });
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
      showBanner("Account password updated and recorded in audit ledger.");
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
