/* DNSC e-Clearance Hub client logic (strictly consumes Hub REST API, zero inline handlers, XSS-safe DOM helpers). */

const state = {
  token: localStorage.getItem("hub_token") || "",
  user: null,
  deferredPrompt: null,
};

const el = (id) => document.getElementById(id);

function showBanner(message, isError = false) {
  const box = el("global-status");
  box.textContent = message;
  box.classList.remove("hidden", "error");
  if (isError) box.classList.add("error");
}

function hideBanner() {
  el("global-status").classList.add("hidden");
}

function makeCell(text, label) {
  const td = document.createElement("td");
  td.textContent = text ?? "";
  if (label) td.setAttribute("data-label", label);
  return td;
}

function makeBadge(statusText) {
  const span = document.createElement("span");
  span.className = statusText === "CLEARED" ? "badge badge-cleared" : "badge badge-hold";
  span.textContent = statusText;
  return span;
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

async function loadDeadlinePill() {
  try {
    const dl = await apiFetch("/api/clearance/deadline");
    el("deadline-pill").textContent = `Deadline: ${dl.deadline_date} (${dl.working_days} working days)`;
  } catch {
    el("deadline-pill").textContent = "Deadline: offline";
  }
}

function setActiveTab(tabId) {
  const tabs = [
    ["tab-student", "panel-student"],
    ["tab-staff", "panel-staff"],
    ["tab-public", "panel-public"],
    ["tab-admin", "panel-admin"],
  ];
  for (const [tId, pId] of tabs) {
    const active = tId === tabId;
    el(tId).setAttribute("aria-selected", active ? "true" : "false");
    el(pId).classList.toggle("hidden", !active);
  }
}

async function loadStudentView() {
  const role = state.user?.role;
  if (role !== "student") {
    el("student-name-heading").textContent = "Student View (Sign in as a student to view personal slip)";
    el("student-meta").textContent = "Staff and Admins can manage students in the Staff Sign-Off tab.";
    el("student-overall-badge").textContent = "STAFF MODE";
    el("student-overall-badge").className = "badge badge-info";
    el("student-offices-body").replaceChildren();
    return;
  }

  const data = await apiFetch("/api/clearance/me");
  el("student-name-heading").textContent = `${data.full_name} (${data.student_id})`;
  el("student-meta").textContent = `${data.program_name} · Year ${data.year_level} · Registrar: ${data.registrar_status}`;
  el("student-overall-badge").textContent = data.overall_status;
  el("student-overall-badge").className = data.overall_status === "CLEARED" ? "badge badge-cleared" : "badge badge-hold";
  el("student-deadline-info").textContent = `Clearance deadline: ${data.deadline.deadline_date} (PH holidays & weekends excluded)`;

  const tbody = el("student-offices-body");
  tbody.replaceChildren();
  for (const office of data.offices) {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.textContent = office.office.replace("_", " ").toUpperCase();
    tr.appendChild(th);

    const statusTd = document.createElement("td");
    statusTd.setAttribute("data-label", "Status");
    statusTd.appendChild(makeBadge(office.status));
    tr.appendChild(statusTd);

    tr.appendChild(makeCell(office.reason, "Reason"));
    tr.appendChild(makeCell((office.updated_at || "").slice(0, 19).replace("T", " "), "Updated"));
    tbody.appendChild(tr);
  }

  await refreshStudentSlip();
}

async function refreshStudentSlip() {
  if (state.user?.role !== "student") return;
  const slip = await apiFetch("/api/clearance/slip");
  el("slip-qr-img").src = slip.qr_image_data_url;
  el("slip-short-code").textContent = slip.short_code;
  el("slip-token-preview").textContent = slip.token;
}

async function loadStaffStudents() {
  const params = new URLSearchParams();
  if (el("filter-office").value) params.set("office", el("filter-office").value);
  if (el("filter-status").value) params.set("status", el("filter-status").value);
  if (el("filter-program").value) params.set("program", el("filter-program").value);
  const qs = params.toString() ? `?${params.toString()}` : "";
  const data = await apiFetch(`/api/staff/students${qs}`);

  const tbody = el("staff-students-body");
  tbody.replaceChildren();

  const staffOffice = state.user?.office || "";
  const isAdmin = state.user?.role === "admin";

  for (const st of data.students) {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.textContent = st.student_id;
    tr.appendChild(th);

    tr.appendChild(makeCell(st.full_name, "Name"));
    tr.appendChild(makeCell(`${st.program_code} Y${st.year_level}`, "Program"));

    const overallTd = document.createElement("td");
    overallTd.setAttribute("data-label", "Overall");
    overallTd.appendChild(makeBadge(st.overall_status));
    tr.appendChild(overallTd);

    const summaryText = st.offices.map((o) => `${o.office}:${o.status}`).join(" | ");
    tr.appendChild(makeCell(summaryText, "Office Statuses"));

    const actionTd = document.createElement("td");
    actionTd.setAttribute("data-label", "Action");
    const targetOffice = isAdmin ? (el("filter-office").value || "registrar") : staffOffice;

    if (targetOffice && targetOffice !== "all") {
      const clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.className = "small";
      clearBtn.textContent = `Sign Off (${targetOffice})`;
      clearBtn.addEventListener("click", async () => {
        try {
          await apiFetch(`/api/staff/clearances/${st.student_id}`, {
            method: "POST",
            body: JSON.stringify({ office: targetOffice, status: "CLEARED", reason: "Verified and cleared" }),
          });
          showBanner(`Signed off ${st.student_id} for ${targetOffice}.`);
          await loadStaffStudents();
        } catch (err) {
          showBanner(err.message, true);
        }
      });

      const holdBtn = document.createElement("button");
      holdBtn.type = "button";
      holdBtn.className = "danger small";
      holdBtn.textContent = "Hold";
      holdBtn.addEventListener("click", async () => {
        const reason = window.prompt(`Enter HOLD reason for ${st.student_id} (${targetOffice}):`, "Pending verification");
        if (!reason) return;
        try {
          await apiFetch(`/api/staff/clearances/${st.student_id}`, {
            method: "POST",
            body: JSON.stringify({ office: targetOffice, status: "HOLD", reason }),
          });
          showBanner(`Placed HOLD on ${st.student_id} for ${targetOffice}.`);
          await loadStaffStudents();
        } catch (err) {
          showBanner(err.message, true);
        }
      });

      const wrap = document.createElement("div");
      wrap.className = "inline-actions";
      wrap.append(clearBtn, holdBtn);
      actionTd.appendChild(wrap);
    } else {
      actionTd.textContent = "Filter by office to act";
    }

    tr.appendChild(actionTd);
    tbody.appendChild(tr);
  }
}

async function loadPublicSummary() {
  const data = await apiFetch("/api/reports/public");
  el("public-summary-stats").textContent =
    `Total: ${data.total_students} · Cleared: ${data.cleared_count} · On Hold: ${data.hold_count} (Student IDs masked)`;

  const tbody = el("public-summary-body");
  tbody.replaceChildren();
  for (const r of data.records) {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.textContent = r.student_id;
    tr.appendChild(th);
    tr.appendChild(makeCell(r.name, "Name"));
    tr.appendChild(makeCell(`${r.program_code} Y${r.year_level}`, "Program"));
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

async function loadAdminLogs() {
  const [audit, rejects] = await Promise.all([
    apiFetch("/api/admin/audit-log"),
    apiFetch("/api/admin/reject-log"),
  ]);

  const chain = audit.chain_integrity;
  el("audit-chain-banner").textContent = chain.valid
    ? `Audit Hash-Chain Integrity: VALID (${chain.checked} entries verified)`
    : `Audit Hash-Chain Integrity: BROKEN (${chain.error})`;

  const auditBody = el("audit-log-body");
  auditBody.replaceChildren();
  for (const entry of audit.entries) {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.textContent = String(entry.seq_no);
    tr.appendChild(th);
    tr.appendChild(makeCell(`${entry.actor_username} (${entry.actor_role})`, "Actor"));
    tr.appendChild(makeCell(entry.action, "Action"));
    tr.appendChild(makeCell(entry.target_student_id || "—", "Student"));
    tr.appendChild(makeCell(entry.office || "—", "Office"));
    tr.appendChild(makeCell(entry.details, "Details"));
    tr.appendChild(makeCell(entry.entry_hash.slice(0, 16) + "…", "Entry Hash"));
    auditBody.appendChild(tr);
  }

  const rejectBody = el("reject-log-body");
  rejectBody.replaceChildren();
  for (const rj of rejects.rejects) {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.textContent = rj.source;
    tr.appendChild(th);
    tr.appendChild(makeCell(rj.file_name, "File"));
    tr.appendChild(makeCell(rj.row_ref, "Row Ref"));
    tr.appendChild(makeCell(rj.reason, "Reason"));
    rejectBody.appendChild(tr);
  }
}

async function downloadReport(fmt) {
  const masked = el("export-masked-chk").checked;
  const resp = await fetch(`/api/reports/export?format=${fmt}&masked=${masked}`, {
    headers: { Authorization: `Bearer ${state.token}` },
  });
  if (!resp.ok) {
    showBanner(`Export failed (${resp.status})`, true);
    return;
  }
  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `dnsc_clearance_report.${fmt}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function enterWorkspace() {
  const user = await apiFetch("/api/auth/me");
  state.user = user;
  el("login-section").classList.add("hidden");
  el("workspace-section").classList.remove("hidden");
  el("logout-btn").classList.remove("hidden");
  el("user-badge").classList.remove("hidden");
  el("user-badge").textContent = `${user.username} (${user.role}${user.office ? `:${user.office}` : ""})`;

  const isStaff = user.role === "staff" || user.role === "admin";
  const isAdmin = user.role === "admin";
  const isOsa = isAdmin || (user.role === "staff" && user.office === "student_affairs");

  el("tab-staff").classList.toggle("hidden", !isStaff);
  el("tab-admin").classList.toggle("hidden", !isAdmin);
  el("osa-form").classList.toggle("hidden", !isOsa);

  if (user.role === "student") {
    setActiveTab("tab-student");
    await loadStudentView();
  } else if (isAdmin) {
    setActiveTab("tab-staff");
    await loadStaffStudents();
  } else {
    setActiveTab("tab-staff");
    await loadStaffStudents();
  }
}

function signOut() {
  state.token = "";
  state.user = null;
  localStorage.removeItem("hub_token");
  el("workspace-section").classList.add("hidden");
  el("logout-btn").classList.add("hidden");
  el("user-badge").classList.add("hidden");
  el("login-section").classList.remove("hidden");
  hideBanner();
}

document.addEventListener("DOMContentLoaded", async () => {
  await loadDeadlinePill();

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }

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
      await enterWorkspace();
    } catch (err) {
      showBanner(err.message, true);
    } finally {
      submitBtn.disabled = false;
    }
  });

  el("logout-btn").addEventListener("click", signOut);

  el("tab-student").addEventListener("click", async () => {
    setActiveTab("tab-student");
    await loadStudentView();
  });
  el("tab-staff").addEventListener("click", async () => {
    setActiveTab("tab-staff");
    await loadStaffStudents();
  });
  el("tab-public").addEventListener("click", async () => {
    setActiveTab("tab-public");
    await loadPublicSummary();
  });
  el("tab-admin").addEventListener("click", async () => {
    setActiveTab("tab-admin");
    await loadAdminLogs();
  });

  el("refresh-slip-btn").addEventListener("click", refreshStudentSlip);
  el("copy-slip-btn").addEventListener("click", async () => {
    const tok = el("slip-token-preview").textContent;
    if (tok && navigator.clipboard) {
      await navigator.clipboard.writeText(tok);
      showBanner("Signed slip token copied to clipboard.");
    }
  });

  el("staff-filter-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    await loadStaffStudents();
  });

  el("verify-slip-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const box = el("verify-slip-result");
    try {
      const res = await apiFetch("/api/clearance/verify", {
        method: "POST",
        body: JSON.stringify({ token: el("verify-token-input").value.trim() }),
      });
      box.classList.remove("hidden", "error");
      box.textContent = `VERIFIED: ${res.student.full_name} (${res.student.student_id}) — Current Status: ${res.current_status} (Deadline: ${res.deadline_date})`;
    } catch (err) {
      box.classList.remove("hidden");
      box.classList.add("error");
      box.textContent = err.message;
    }
  });

  el("osa-form").addEventListener("submit", async (e) => {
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
      showBanner(`Updated Student Affairs record for ${sid}.`);
      await loadStaffStudents();
    } catch (err) {
      showBanner(err.message, true);
    }
  });

  el("export-csv-btn").addEventListener("click", () => downloadReport("csv"));
  el("export-json-btn").addEventListener("click", () => downloadReport("json"));
  el("export-xml-btn").addEventListener("click", () => downloadReport("xml"));

  el("sync-registrar-btn").addEventListener("click", async () => {
    try {
      const res = await apiFetch("/api/admin/sync-registrar", { method: "POST" });
      showBanner(`Registrar sync complete: ${res.sync.synced} students synced.`);
      await loadDeadlinePill();
      await loadAdminLogs();
    } catch (err) {
      showBanner(err.message, true);
    }
  });

  el("run-imports-btn").addEventListener("click", async () => {
    try {
      const res = await apiFetch("/api/admin/run-imports", { method: "POST" });
      showBanner(`Drop-folder import batch ${res.batch_id}: ${res.processed.length} accepted, ${res.rejected_files.length} rejected.`);
      await loadAdminLogs();
    } catch (err) {
      showBanner(err.message, true);
    }
  });

  el("refresh-audit-btn").addEventListener("click", loadAdminLogs);

  if (state.token) {
    try {
      await enterWorkspace();
    } catch {
      signOut();
    }
  }
});
