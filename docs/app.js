import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm";
import { SUPABASE_URL, SUPABASE_KEY, TEAM } from "./config.js";

const sb = createClient(SUPABASE_URL, SUPABASE_KEY);
const BUCKET = "ideas-files";
const MAX_MB = 50;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" }) : "");
const fmtSize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB");
const userName = (email) => TEAM[email]?.name || email || "";

const state = { me: null, projects: [], currentId: null, pending: [] };

function show(view) {
  for (const v of ["login-view", "denied-view", "app-view"]) $(v).classList.toggle("hidden", v !== view);
}
function fail(err) { console.error(err); alert("שגיאה: " + (err?.message || err)); }

// ---------- Auth ----------
$("login-btn").onclick = () =>
  sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin + location.pathname } });
document.querySelectorAll(".logout-btn").forEach((b) => (b.onclick = () => sb.auth.signOut()));

let started = false;
sb.auth.onAuthStateChange((_e, session) => {
  const user = session?.user;
  if (!user) { started = false; show("login-view"); return; }
  const email = (user.email || "").toLowerCase();
  if (!TEAM[email]) { $("denied-email").textContent = email; show("denied-view"); return; }
  state.me = { email, ...TEAM[email] };
  $("user-name").textContent = state.me.name;
  show("app-view");
  if (!started) { started = true; setTimeout(start, 0); }
});

async function start() {
  await loadProjects();
  sb.channel("ideas")
    .on("postgres_changes", { event: "*", schema: "public", table: "ideas_projects" }, () => loadProjects())
    .on("postgres_changes", { event: "*", schema: "public", table: "ideas_updates" }, (p) => {
      if ((p.new?.project_id || p.old?.project_id) === state.currentId) loadFeed();
    })
    .subscribe();
}

// ---------- Projects ----------
async function loadProjects() {
  const { data, error } = await sb.from("ideas_projects").select("id,name,idea,updated_at").order("updated_at", { ascending: false });
  if (error) return fail(error);
  state.projects = data;
  renderProjectList();
  if (state.currentId) {
    const p = state.projects.find((x) => x.id === state.currentId);
    if (p) renderHeader(p); else closeProject();
  }
}

$("project-search").oninput = renderProjectList;

function renderProjectList() {
  const q = $("project-search").value.trim().toLowerCase();
  const list = state.projects.filter((p) => !q || (p.name || "").toLowerCase().includes(q));
  $("project-list").innerHTML = list.map((p) =>
    `<li data-id="${p.id}" class="${p.id === state.currentId ? "active" : ""}">${esc(p.name)}</li>`).join("")
    || `<li class="muted">אין פרויקטים עדיין</li>`;
  $("project-list").querySelectorAll("li[data-id]").forEach((li) => (li.onclick = () => openProject(li.dataset.id)));
}

function closeProject() {
  state.currentId = null;
  $("main").innerHTML = `<div class="empty muted">בחר פרויקט מהרשימה או צור פרויקט חדש.</div>`;
  renderProjectList();
}

function openProject(id) {
  state.currentId = id;
  state.pending = [];
  renderProjectList();
  $("main").innerHTML = `
    <div class="card" id="p-header"></div>
    <div class="card">
      <h3>רעיונות</h3>
      <div id="dropzone" class="composer">
        <textarea id="post-text" placeholder="כתוב רעיון, או גרור לכאן קבצים..."></textarea>
        <div id="pending" class="pending"></div>
        <div class="row spread">
          <label class="btn small attach">📎 צרף קבצים<input id="file-input" type="file" multiple hidden></label>
          <button class="btn primary" id="post-btn">שלח</button>
        </div>
      </div>
      <div class="feed" id="feed"></div>
    </div>`;
  const p = state.projects.find((x) => x.id === id);
  if (p) renderHeader(p);

  $("file-input").onchange = (e) => { addPending(e.target.files); e.target.value = ""; };
  const dz = $("dropzone");
  dz.ondragover = (e) => { e.preventDefault(); dz.classList.add("drag"); };
  dz.ondragleave = () => dz.classList.remove("drag");
  dz.ondrop = (e) => { e.preventDefault(); dz.classList.remove("drag"); addPending(e.dataTransfer.files); };
  $("post-text").onpaste = (e) => { if (e.clipboardData?.files?.length) addPending(e.clipboardData.files); };
  $("post-btn").onclick = post;
  loadFeed();
}

function renderHeader(p) {
  const el = $("p-header");
  if (!el) return;
  el.innerHTML = `
    <div class="row spread">
      <h2>${esc(p.name)}</h2>
      <div class="row">
        <button class="btn small" id="edit-project">עריכה</button>
        <button class="btn small danger" id="del-project">מחק</button>
      </div>
    </div>
    <div class="idea">${esc(p.idea) || '<span class="muted">עדיין לא נכתב הרעיון של הפרויקט. לחץ "עריכה".</span>'}</div>`;
  $("edit-project").onclick = () => projectModal(p);
  $("del-project").onclick = async () => {
    if (!confirm(`למחוק את "${p.name}" כולל כל הרעיונות והקבצים?`)) return;
    const { data: ups } = await sb.from("ideas_updates").select("files").eq("project_id", p.id);
    const paths = (ups || []).flatMap((u) => (u.files || []).map((f) => f.path));
    if (paths.length) await sb.storage.from(BUCKET).remove(paths);
    const { error } = await sb.from("ideas_projects").delete().eq("id", p.id);
    if (error) return fail(error);
    closeProject();
    loadProjects();
  };
}

// ---------- Composer ----------
function addPending(fileList) {
  for (const f of fileList) {
    if (f.size > MAX_MB * 1048576) { alert(`הקובץ "${f.name}" גדול מ-${MAX_MB}MB`); continue; }
    state.pending.push(f);
  }
  renderPending();
}
function renderPending() {
  $("pending").innerHTML = state.pending.map((f, i) =>
    `<span class="chip">${esc(f.name)} <span class="muted">${fmtSize(f.size)}</span> <button data-i="${i}" title="הסר">✕</button></span>`).join("");
  $("pending").querySelectorAll("button[data-i]").forEach((b) => (b.onclick = () => { state.pending.splice(+b.dataset.i, 1); renderPending(); }));
}

async function post() {
  const id = state.currentId;
  const text = $("post-text").value.trim();
  if (!text && !state.pending.length) return;
  const btn = $("post-btn");
  btn.disabled = true; btn.textContent = "שולח...";
  try {
    const files = [];
    for (const f of state.pending) {
      const ext = (f.name.match(/\.[A-Za-z0-9]{1,10}$/) || [""])[0].toLowerCase();
      const path = `${id}/${crypto.randomUUID()}${ext}`;
      const { error } = await sb.storage.from(BUCKET).upload(path, f, { contentType: f.type || "application/octet-stream" });
      if (error) throw error;
      files.push({ path, name: f.name, type: f.type || "", size: f.size });
    }
    const { error } = await sb.from("ideas_updates").insert({ project_id: id, text, files, author: state.me.email });
    if (error) throw error;
    $("post-text").value = "";
    state.pending = [];
    renderPending();
    loadFeed();
  } catch (e) { fail(e); }
  finally { btn.disabled = false; btn.textContent = "שלח"; }
}

// ---------- Feed ----------
async function loadFeed() {
  const id = state.currentId;
  if (!id) return;
  const { data, error } = await sb.from("ideas_updates").select("*").eq("project_id", id)
    .order("created_at", { ascending: false }).order("seq");
  if (error) return fail(error);
  const paths = data.flatMap((u) => (u.files || []).map((f) => f.path));
  const urls = {};
  if (paths.length) {
    const { data: signed } = await sb.storage.from(BUCKET).createSignedUrls(paths, 3600);
    (signed || []).forEach((s) => { if (s.signedUrl) urls[s.path] = s.signedUrl; });
  }
  if (id !== state.currentId || !$("feed")) return;
  $("feed").innerHTML = data.map((u) => `
    <div class="feed-item">
      ${u.text ? `<div class="idea">${esc(u.text)}</div>` : ""}
      ${(u.files || []).map((f) => fileView(f, urls[f.path])).join("")}
      <div class="feed-meta row spread">
        <span>${esc(userName(u.author))} · ${fmtDate(u.created_at)}</span>
        <button class="link danger" data-del="${u.id}">מחק</button>
      </div>
    </div>`).join("") || `<div class="muted">אין רעיונות עדיין</div>`;
  $("feed").querySelectorAll("[data-del]").forEach((b) => (b.onclick = async () => {
    if (!confirm("למחוק?")) return;
    const u = data.find((x) => x.id === b.dataset.del);
    const fp = (u.files || []).map((f) => f.path);
    if (fp.length) await sb.storage.from(BUCKET).remove(fp);
    const { error } = await sb.from("ideas_updates").delete().eq("id", u.id);
    if (error) fail(error); else loadFeed();
  }));
}

function fileView(f, url) {
  if (!url) return `<div class="file muted">${esc(f.name)} (לא זמין)</div>`;
  const dl = `${url}&download=${encodeURIComponent(f.name)}`;
  const link = `<a class="file" href="${esc(dl)}">📄 ${esc(f.name)} <span class="muted">${fmtSize(f.size)}</span></a>`;
  if (f.type.startsWith("image/")) return `<a href="${esc(url)}" target="_blank" rel="noopener"><img class="thumb" src="${esc(url)}" alt="${esc(f.name)}"></a>`;
  if (f.type.startsWith("audio/")) return `<div class="file-block"><audio controls preload="none" src="${esc(url)}"></audio>${link}</div>`;
  if (f.type.startsWith("video/")) return `<div class="file-block"><video controls preload="metadata" src="${esc(url)}" class="thumb"></video>${link}</div>`;
  return link;
}

// ---------- Project modal ----------
$("new-project-btn").onclick = () => projectModal(null);

function projectModal(p) {
  $("modal-title").textContent = p ? "עריכת פרויקט" : "פרויקט חדש";
  $("modal-form").innerHTML = `
    <label>שם הפרויקט</label><input class="input" name="name" required value="${esc(p?.name)}">
    <label>הרעיון של הפרויקט</label><textarea name="idea" rows="8">${esc(p?.idea)}</textarea>
    <div class="modal-actions">
      <button type="button" class="btn" id="m-cancel">ביטול</button>
      <button type="submit" class="btn primary">שמור</button>
    </div>`;
  $("modal").classList.remove("hidden");
  const close = () => $("modal").classList.add("hidden");
  $("m-cancel").onclick = close;
  $("modal-form").onsubmit = async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData($("modal-form")).entries());
    try {
      if (p) {
        const { error } = await sb.from("ideas_projects").update({ ...d, updated_at: new Date().toISOString() }).eq("id", p.id);
        if (error) throw error;
        close(); await loadProjects();
      } else {
        const { data, error } = await sb.from("ideas_projects").insert({ ...d, created_by: state.me.email }).select("id").single();
        if (error) throw error;
        close(); await loadProjects(); openProject(data.id);
      }
    } catch (err) { fail(err); }
  };
}
