const STORAGE_KEY = "educrm_data_v1";

const DEFAULT_DATA = {
  groups: [
    { id: 1, name: "Frontend #12", teacher: "Azizbek Karimov", schedule: "Dush-Chor-Jum 14:00", price: 600000 },
    { id: 2, name: "Ingliz tili (IELTS)", teacher: "Madina Rustamova", schedule: "Sesh-Pay-Shan 10:00", price: 500000 }
  ],
  leads: [
    { id: 1, fullName: "Jasur Alimov", phone: "+998 90 555 11 22", course: "Frontend", status: "trial" },
    { id: 2, fullName: "Nilufar Sobirova", phone: "+998 93 777 88 99", course: "Ingliz tili", status: "new" }
  ],
  students: [
    { id: 1, fullName: "Sardorbek Yo'ldoshev", phone: "+998 90 111 22 33", groupId: 1, balance: 600000 },
    { id: 2, fullName: "Malika Tursunova", phone: "+998 91 444 55 66", groupId: 2, balance: -200000 }
  ],
  attendance: {}, // { "2026-12-12_1": { "1": "present" } }
  payments: [
    { id: 1, studentId: 1, amount: 600000, method: "Karta / Click", date: "2026-12-10" }
  ]
};

let state = loadState();
let currentTab = "dashboard";
let searchQuery = "";

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : structuredClone(DEFAULT_DATA);
  } catch {
    return structuredClone(DEFAULT_DATA);
  }
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function formatMoney(num) {
  return Number(num || 0).toLocaleString("uz-UZ") + " so'm";
}

function getGroupName(groupId) {
  const g = state.groups.find((item) => item.id === Number(groupId));
  return g ? g.name : "—";
}

function getStudent(studentId) {
  return state.students.find((item) => item.id === Number(studentId));
}

// Tab navigatsiyasi
const tabTitles = {
  dashboard: "Boshqaruv paneli",
  leads: "Lidlar (CRM)",
  students: "O'quvchilar",
  groups: "Guruhlar",
  attendance: "Davomat",
  payments: "To'lovlar"
};

document.querySelectorAll(".nav-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    currentTab = btn.dataset.tab;
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");

    document.querySelectorAll(".tab-content").forEach((sec) => sec.classList.remove("active"));
    document.getElementById(currentTab).classList.add("active");
    document.getElementById("pageTitle").textContent = tabTitles[currentTab];

    renderAll();
  });
});

document.getElementById("searchInput").addEventListener("input", (e) => {
  searchQuery = e.target.value.trim().toLowerCase();
  renderAll();
});

document.getElementById("resetDemoBtn").addEventListener("click", () => {
  state = structuredClone(DEFAULT_DATA);
  saveState();
  renderAll();
});

// 1. Dashboard
function renderDashboard() {
  const totalIncome = state.payments.reduce((sum, p) => sum + Number(p.amount), 0);
  const debtorsCount = state.students.filter((s) => Number(s.balance) < 0).length;

  document.getElementById("statsGrid").innerHTML = `
    <div class="stat-card"><span>Faol o'quvchilar</span><strong>${state.students.length}</strong></div>
    <div class="stat-card"><span>Guruhlar soni</span><strong>${state.groups.length}</strong></div>
    <div class="stat-card"><span>Yangi / Jarayondagi lidlar</span><strong>${state.leads.length}</strong></div>
    <div class="stat-card"><span>Jami tushum</span><strong>${formatMoney(totalIncome)}</strong></div>
    <div class="stat-card"><span>Qarzdor o'quvchilar</span><strong>${debtorsCount}</strong></div>
  `;

  const recentBody = document.getElementById("recentPaymentsBody");
  const rows = [...state.payments].reverse().slice(0, 5).map((p) => {
    const st = getStudent(p.studentId);
    return `
      <tr>
        <td>${st ? st.fullName : "O'chirilgan"}</td>
        <td>${st ? getGroupName(st.groupId) : "—"}</td>
        <td><strong>${formatMoney(p.amount)}</strong></td>
        <td>${p.method}</td>
        <td>${p.date}</td>
      </tr>
    `;
  });
  recentBody.innerHTML = rows.length ? rows.join("") : `<tr><td colspan="5">To'lovlar hali yo'q</td></tr>`;
}

// 2. Lidlar
const statusMap = {
  new: { label: "Yangi", cls: "badge-warn" },
  contacted: { label: "Bog'lanildi", cls: "badge-warn" },
  trial: { label: "Sinov darsida", cls: "badge-success" },
  converted: { label: "O'quvchiga aylandi", cls: "badge-success" },
  rejected: { label: "Rad etildi", cls: "badge-danger" }
};

document.getElementById("leadForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  state.leads.push({
    id: Date.now(),
    fullName: fd.get("fullName").trim(),
    phone: fd.get("phone").trim(),
    course: fd.get("course").trim(),
    status: fd.get("status")
  });
  saveState();
  e.target.reset();
  renderAll();
});

function changeLeadStatus(id, status) {
  const lead = state.leads.find((l) => l.id === id);
  if (!lead) return;
  lead.status = status;
  saveState();
  renderAll();
}

function deleteLead(id) {
  state.leads = state.leads.filter((l) => l.id !== id);
  saveState();
  renderAll();
}

function renderLeads() {
  const filtered = state.leads.filter(
    (l) => !searchQuery || l.fullName.toLowerCase().includes(searchQuery) || l.phone.toLowerCase().includes(searchQuery)
  );
  const body = document.getElementById("leadsBody");
  body.innerHTML = filtered.length
    ? filtered
        .map((l) => {
          const st = statusMap[l.status] || { label: l.status, cls: "badge-warn" };
          return `
            <tr>
              <td>${l.fullName}</td>
              <td>${l.phone}</td>
              <td>${l.course}</td>
              <td><span class="badge ${st.cls}">${st.label}</span></td>
              <td>
                <select onchange="changeLeadStatus(${l.id}, this.value)">
                  ${Object.entries(statusMap)
                    .map(([val, obj]) => `<option value="${val}" ${l.status === val ? "selected" : ""}>${obj.label}</option>`)
                    .join("")}
                </select>
                <button class="btn btn-sm btn-danger" onclick="deleteLead(${l.id})">O'chirish</button>
              </td>
            </tr>
          `;
        })
        .join("")
    : `<tr><td colspan="5">Lidlar topilmadi</td></tr>`;
}

// 3. O'quvchilar
document.getElementById("studentForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  state.students.push({
    id: Date.now(),
    fullName: fd.get("fullName").trim(),
    phone: fd.get("phone").trim(),
    groupId: Number(fd.get("groupId")),
    balance: Number(fd.get("balance") || 0)
  });
  saveState();
  e.target.reset();
  renderAll();
});

function deleteStudent(id) {
  state.students = state.students.filter((s) => s.id !== id);
  saveState();
  renderAll();
}

function renderStudents() {
  const groupSelect = document.getElementById("studentGroupSelect");
  groupSelect.innerHTML = state.groups.map((g) => `<option value="${g.id}">${g.name}</option>`).join("");

  const filtered = state.students.filter(
    (s) => !searchQuery || s.fullName.toLowerCase().includes(searchQuery) || s.phone.toLowerCase().includes(searchQuery)
  );

  const body = document.getElementById("studentsBody");
  body.innerHTML = filtered.length
    ? filtered
        .map((s) => {
          const balCls = Number(s.balance) < 0 ? "badge-danger" : "badge-success";
          return `
            <tr>
              <td>${s.fullName}</td>
              <td>${s.phone}</td>
              <td>${getGroupName(s.groupId)}</td>
              <td><span class="badge ${balCls}">${formatMoney(s.balance)}</span></td>
              <td><button class="btn btn-sm btn-danger" onclick="deleteStudent(${s.id})">O'chirish</button></td>
            </tr>
          `;
        })
        .join("")
    : `<tr><td colspan="5">O'quvchilar topilmadi</td></tr>`;
}

// 4. Guruhlar
document.getElementById("groupForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  state.groups.push({
    id: Date.now(),
    name: fd.get("name").trim(),
    teacher: fd.get("teacher").trim(),
    schedule: fd.get("schedule").trim(),
    price: Number(fd.get("price"))
  });
  saveState();
  e.target.reset();
  renderAll();
});

function renderGroups() {
  const body = document.getElementById("groupsBody");
  body.innerHTML = state.groups
    .map((g) => {
      const count = state.students.filter((s) => s.groupId === g.id).length;
      return `
        <tr>
          <td><strong>${g.name}</strong></td>
          <td>${g.teacher}</td>
          <td>${g.schedule}</td>
          <td>${formatMoney(g.price)}</td>
          <td>${count} nafar</td>
        </tr>
      `;
    })
    .join("");
}

// 5. Davomat
const attGroupSelect = document.getElementById("attGroupSelect");
const attDateInput = document.getElementById("attDateInput");
attDateInput.value = new Date().toISOString().slice(0, 10);

attGroupSelect.addEventListener("change", renderAttendance);
attDateInput.addEventListener("change", renderAttendance);

function renderAttendance() {
  const prevGroup = attGroupSelect.value;
  attGroupSelect.innerHTML = state.groups.map((g) => `<option value="${g.id}">${g.name}</option>`).join("");
  if (prevGroup) attGroupSelect.value = prevGroup;

  const groupId = Number(attGroupSelect.value);
  const date = attDateInput.value;
  const key = `${date}_${groupId}`;
  const savedDay = state.attendance[key] || {};

  const groupStudents = state.students.filter((s) => s.groupId === groupId);
  const body = document.getElementById("attendanceBody");

  body.innerHTML = groupStudents.length
    ? groupStudents
        .map((s) => {
          const val = savedDay[s.id] || "present";
          return `
            <tr data-student-id="${s.id}">
              <td>${s.fullName}</td>
              <td>${s.phone}</td>
              <td>
                <select class="att-status">
                  <option value="present" ${val === "present" ? "selected" : ""}>Keldi</option>
                  <option value="absent" ${val === "absent" ? "selected" : ""}>Kelmadi</option>
                  <option value="late" ${val === "late" ? "selected" : ""}>Kechikdi</option>
                </select>
              </td>
            </tr>
          `;
        })
        .join("")
    : `<tr><td colspan="3">Bu guruhda o'quvchilar yo'q</td></tr>`;
}

document.getElementById("saveAttendanceBtn").addEventListener("click", () => {
  const groupId = Number(attGroupSelect.value);
  const date = attDateInput.value;
  if (!date || !groupId) return;

  const key = `${date}_${groupId}`;
  const record = {};
  document.querySelectorAll("#attendanceBody tr[data-student-id]").forEach((tr) => {
    const sid = tr.dataset.studentId;
    const status = tr.querySelector(".att-status").value;
    record[sid] = status;
  });

  state.attendance[key] = record;
  saveState();
  alert("Davomat saqlandi!");
});

// 6. To'lovlar
document.getElementById("paymentForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const studentId = Number(fd.get("studentId"));
  const amount = Number(fd.get("amount"));
  const method = fd.get("method");

  const st = getStudent(studentId);
  if (!st) return;

  st.balance = Number(st.balance) + amount;
  state.payments.push({
    id: Date.now(),
    studentId,
    amount,
    method,
    date: new Date().toISOString().slice(0, 10)
  });

  saveState();
  e.target.reset();
  renderAll();
});

function renderPayments() {
  const sel = document.getElementById("paymentStudentSelect");
  sel.innerHTML = state.students
    .map((s) => `<option value="${s.id}">${s.fullName} (${getGroupName(s.groupId)})</option>`)
    .join("");

  const body = document.getElementById("paymentsBody");
  const rows = [...state.payments].reverse().map((p) => {
    const st = getStudent(p.studentId);
    return `
      <tr>
        <td>${p.date}</td>
        <td>${st ? st.fullName : "O'chirilgan"}</td>
        <td>${st ? getGroupName(st.groupId) : "—"}</td>
        <td><strong>${formatMoney(p.amount)}</strong></td>
        <td>${p.method}</td>
      </tr>
    `;
  });

  body.innerHTML = rows.length ? rows.join("") : `<tr><td colspan="5">To'lovlar hali kiritilmagan</td></tr>`;
}

function renderAll() {
  renderDashboard();
  renderLeads();
  renderStudents();
  renderGroups();
  renderAttendance();
  renderPayments();
}

renderAll();