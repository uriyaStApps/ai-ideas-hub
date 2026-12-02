import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm";
import { SUPABASE_URL, SUPABASE_KEY, TEAM } from "./config.js";

const sb = createClient(SUPABASE_URL, SUPABASE_KEY);

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString("he-IL") : "");

const STATUS = { todo: "לביצוע", doing: "בעבודה", done: "הושלם" };
const PROJECT_STATUS = { idea: "רעיון", active: "פעיל", paused: "מושהה", done: "הושלם" };
const USERS = Object.entries(TEAM).map(([email, u]) => ({ email, ...u }));

const state = { me: null, projects: [], currentId: null, channel: null };

function show(view) {
  for (const v of ["login-view", "denied-view", "app-view"]) $(v).classList.toggle("hidden", v !== view);
}

function fail(err) {
  console.error(err);
  alert("שגיאה: " + (err?.message || err));
}

// ---------- Auth ----------
$("login-btn").onclick = () =>
  sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin + location.pathname } });
document.querySelectorAll(".logout-btn").forEach((b) => (b.onclick = () => sb.auth.signOut()));

let started = false;
sb.auth.onAuthStateChange((_event, session) => {
  const user = session?.user;
  if (!user) { started = false; show("login-view"); return; }
  const email = (user.email || "").toLowerCase();
  if (!TEAM[email]) {
    $("denied-email").textContent = email;
    show("denied-view");
    return;
  }
  state.me = { email, ...TEAM[email] };
  $("user-name").textContent = state.me.name;
  show("app-view");
  if (!started) { started = true; setTimeout(start, 0); }
});

async function start() {
  await loadProjects();
  state.channel = sb.channel("ideas")
    .on("postgres_changes", { event: "*", schema: "public", table: "ideas_projects" }, () => loadProjects())
    .on("postgres_changes", { event: "*", schema: "public", table: "ideas_tasks" }, (p) => {
      if ((p.new?.project_id || p.old?.project_id) === state.currentId) loadTasks();
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "ideas_updates" }, (p) => {
      if ((p.new?.project_id || p.old?.project_id) === state.currentId) loadUpdates();
    })
    .subscribe();
}

const userName = (email) => TEAM[email]?.name || email || "-";
const userOptions = (selected) =>
  `<option value="">- ללא -</option>` +
  USERS.map((u) => `<option value="${esc(u.email)}" ${u.email === selected ? "selected" : ""}>${esc(u.name)}</option>`).join("");
const statusOptions = (map, selected) =>
  Object.entries(map).map(([k, v]) => `<option value="${k}" ${k === selected ? "selected" : ""}>${v}</option>`).join("");

// ---------- Projects ----------
async function loadProjects() {
  const { data, error } = await sb.from("ideas_projects").select("*").order("updated_at", { ascending: false });
  if (error) return fail(error);
  state.projects = data;
  renderProjectList();
  if (state.currentId) {
    const p = state.projects.find((x) => x.id === state.currentId);
    if (p) renderProjectHeader(p); else closeProject();
  }
}

$("project-search").oninput = renderProjectList;

function renderProjectList() {
  const q = $("project-search").value.trim().toLowerCase();
  const list = state.projects.filter((p) => !q || (p.name || "").toLowerCase().includes(q) || (p.idea || "").toLowerCase().includes(q));
  $("project-list").innerHTML = list.map((p) => `
    <li data-id="${p.id}" class="${p.id === state.currentId ? "active" : ""}">
      <div>${esc(p.name)}</div>
      <div class="sub">${esc(PROJECT_STATUS[p.status] || "")} · ${esc(userName(p.owner))}</div>
    </li>`).join("") || `<li class="muted">אין פרויקטים עדיין</li>`;
  $("project-list").querySelectorAll("li[data-id]").forEach((li) => (li.onclick = () => openProject(li.dataset.id)));
}

function closeProject() {
  state.currentId = null;
  $("main").innerHTML = `<div class="empty muted">בחר פרויקט מהרשימה או צור פרויקט חדש.</div>`;
  renderProjectList();
}

function openProject(id) {
  state.currentId = id;
  renderProjectList();
  $("main").innerHTML = `
    <div class="card" id="p-header"></div>
    <div class="card">
      <div class="row spread"><h3>משימות - מי עושה מה</h3><button class="btn small primary" id="add-task">+ משימה</button></div>
      <div class="table-wrap"><table>
        <thead><tr><th>משימה</th><th>אחראי</th><th>סטטוס</th><th></th></tr></thead>
        <tbody id="tasks"></tbody>
      </table></div>
    </div>
    <div class="card">
      <h3>עדכונים ורעיונות</h3>
      <textarea id="update-text" placeholder="רעיון חדש, החלטה, לינק, תובנה..."></textarea>
      <div class="row" style="margin-top:8px"><button class="btn primary small" id="add-update">פרסם עדכון</button></div>
      <div class="feed" id="feed" style="margin-top:12px"></div>
    </div>`;
  const p = state.projects.find((x) => x.id === id);
  if (p) renderProjectHeader(p);

  $("add-task").onclick = () => taskModal(id);
  $("add-update").onclick = async () => {
    const text = $("update-text").value.trim();
    if (!text) return;
    const { error } = await sb.from("ideas_updates").insert({ project_id: id, text, author: state.me.email });
    if (error) return fail(error);
    $("update-text").value = "";
    loadUpdates();
  };
  loadTasks();
  loadUpdates();
}

function renderProjectHeader(p) {
  const el = $("p-header");
  if (!el) return;
  el.innerHTML = `
    <div class="row spread">
      <h2>${esc(p.name)}</h2>
      <div class="row">
        <button class="btn small" id="edit-project">עריכה</button>
        <button class="btn small danger" id="del-project">מחק פרויקט</button>
      </div>
    </div>
    <div class="row muted" style="font-size:13px;margin-bottom:10px">
      סטטוס: ${esc(PROJECT_STATUS[p.status] || "")} · אחראי: ${esc(userName(p.owner))} · עודכן: ${fmtDate(p.updated_at)}
    </div>
    <label>הרעיון</label>
    <div class="idea">${esc(p.idea) || '<span class="muted">לא הוגדר</span>'}</div>`;
  $("edit-project").onclick = () => projectModal(p);
  $("del-project").onclick = async () => {
    if (!confirm(`למחוק את "${p.name}" כולל כל המשימות והעדכונים?`)) return;
    const { error } = await sb.from("ideas_projects").delete().eq("id", p.id);
    if (error) return fail(error);
    closeProject();
    loadProjects();
  };
}

// ---------- Tasks ----------
async function loadTasks() {
  const id = state.currentId;
  if (!id) return;
  const { data, error } = await sb.from("ideas_tasks").select("*").eq("project_id", id)
    .order("created_at").order("seq");
  if (error) return fail(error);
  if (id !== state.currentId || !$("tasks")) return;
  $("tasks").innerHTML = data.map((t) => `
    <tr data-id="${t.id}">
      <td><div>${esc(t.title)}</div>${t.notes ? `<div class="muted" style="font-size:12px">${esc(t.notes)}</div>` : ""}</td>
      <td><select class="input t-assignee">${userOptions(t.assignee)}</select></td>
      <td><select class="input t-status">${statusOptions(STATUS, t.status)}</select>
          <span class="badge ${esc(t.status)}">${esc(STATUS[t.status] || "")}</span></td>
      <td><button class="btn small t-edit">עריכה</button> <button class="btn small danger t-del">מחק</button></td>
    </tr>`).join("") || `<tr><td colspan="4" class="muted">אין משימות עדיין</td></tr>`;
  $("tasks").querySelectorAll("tr[data-id]").forEach((tr) => {
    const t = data.find((x) => x.id === tr.dataset.id);
    const upd = async (patch) => {
      const { error } = await sb.from("ideas_tasks").update(patch).eq("id", t.id);
      if (error) fail(error); else loadTasks();
    };
    tr.querySelector(".t-assignee").onchange = (e) => upd({ assignee: e.target.value });
    tr.querySelector(".t-status").onchange = (e) => upd({ status: e.target.value });
    tr.querySelector(".t-edit").onclick = () => taskModal(id, t);
    tr.querySelector(".t-del").onclick = async () => {
      if (!confirm("למחוק את המשימה?")) return;
      const { error } = await sb.from("ideas_tasks").delete().eq("id", t.id);
      if (error) fail(error); else loadTasks();
    };
  });
}

// ---------- Updates ----------
async function loadUpdates() {
  const id = state.currentId;
  if (!id) return;
  const { data, error } = await sb.from("ideas_updates").select("*").eq("project_id", id)
    .order("created_at", { ascending: false }).order("seq");
  if (error) return fail(error);
  if (id !== state.currentId || !$("feed")) return;
  $("feed").innerHTML = data.map((u) => `
    <div class="feed-item"><div class="idea">${esc(u.text)}</div>
    <div class="feed-meta">${esc(userName(u.author))} · ${fmtDate(u.created_at)}</div></div>`).join("")
    || `<div class="muted">אין עדכונים עדיין</div>`;
}

// ---------- Modals ----------
function modal(title, fieldsHtml, onSubmit) {
  $("modal-title").textContent = title;
  $("modal-form").innerHTML = fieldsHtml + `
    <div class="modal-actions">
      <button type="button" class="btn" id="m-cancel">ביטול</button>
      <button type="submit" class="btn primary">שמור</button>
    </div>`;
  $("modal").classList.remove("hidden");
  const close = () => $("modal").classList.add("hidden");
  $("m-cancel").onclick = close;
  $("modal-form").onsubmit = async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData($("modal-form")).entries());
    try { await onSubmit(data); close(); } catch (err) { fail(err); }
  };
}

$("new-project-btn").onclick = () => projectModal(null);

function projectModal(p) {
  modal(p ? "עריכת פרויקט" : "פרויקט חדש", `
    <label>שם הפרויקט</label><input class="input" name="name" required value="${esc(p?.name)}">
    <label>הרעיון - מה הפרויקט עושה ולמה</label><textarea name="idea">${esc(p?.idea)}</textarea>
    <label>אחראי</label><select class="input" name="owner">${userOptions(p ? p.owner : state.me.email)}</select>
    <label>סטטוס</label><select class="input" name="status">${statusOptions(PROJECT_STATUS, p?.status || "idea")}</select>`,
    async (d) => {
      if (p) {
        const { error } = await sb.from("ideas_projects").update({ ...d, updated_at: new Date().toISOString() }).eq("id", p.id);
        if (error) throw error;
        await loadProjects();
      } else {
        const { data, error } = await sb.from("ideas_projects").insert({ ...d, created_by: state.me.email }).select().single();
        if (error) throw error;
        await loadProjects();
        openProject(data.id);
      }
    });
}

function taskModal(projectId, t) {
  modal(t ? "עריכת משימה" : "משימה חדשה", `
    <label>משימה</label><input class="input" name="title" required value="${esc(t?.title)}">
    <label>אחראי</label><select class="input" name="assignee">${userOptions(t?.assignee)}</select>
    <label>סטטוס</label><select class="input" name="status">${statusOptions(STATUS, t?.status || "todo")}</select>
    <label>הערות</label><textarea name="notes">${esc(t?.notes)}</textarea>`,
    async (d) => {
      const { error } = t
        ? await sb.from("ideas_tasks").update(d).eq("id", t.id)
        : await sb.from("ideas_tasks").insert({ ...d, project_id: projectId, created_by: state.me.email });
      if (error) throw error;
      await loadTasks();
    });
}
