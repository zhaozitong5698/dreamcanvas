/**
 * DreamCanvas / 灵境画布 — project store
 * localStorage index + IndexedDB media blobs + JSON export/import
 */
(function (global) {
  const DB_NAME = "dreamcanvas_db";
  const DB_VER = 1;
  const LS_PROJECTS = "dc_projects_index";
  const LS_ACTIVE = "dc_active_project";
  const LS_DATA_PREFIX = "dc_project_";

  function uid(prefix) {
    return (prefix || "id") + "_" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  }

  function openDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("media")) {
          db.createObjectStore("media", { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbPut(key, value) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("media", "readwrite");
      tx.objectStore("media").put({ key, value });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbGet(key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("media", "readonly");
      const req = tx.objectStore("media").get(key);
      req.onsuccess = () => resolve(req.result ? req.result.value : null);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbDel(key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("media", "readwrite");
      tx.objectStore("media").delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  function listIndex() {
    try {
      return JSON.parse(localStorage.getItem(LS_PROJECTS) || "[]");
    } catch {
      return [];
    }
  }

  function saveIndex(list) {
    localStorage.setItem(LS_PROJECTS, JSON.stringify(list));
  }

  function getActiveId() {
    return localStorage.getItem(LS_ACTIVE) || null;
  }

  function setActiveId(id) {
    if (id) localStorage.setItem(LS_ACTIVE, id);
    else localStorage.removeItem(LS_ACTIVE);
  }

  function loadProjectRaw(id) {
    try {
      const raw = localStorage.getItem(LS_DATA_PREFIX + id);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function saveProjectRaw(project) {
    const meta = {
      id: project.id,
      name: project.name,
      description: project.description || "",
      cover: typeof project.cover === "string" && project.cover.startsWith("data:")
        ? project.cover.slice(0, 200) + "…"
        : (project.cover || ""),
      updatedAt: project.updatedAt || new Date().toISOString(),
      mediaCount: (project.media || []).length,
      ruleCount: (project.rules || []).length,
    };
    // Store cover thumbnail separately if huge — keep full in project for demo simplicity
    // Cap: if JSON too large for LS, still try (quota ~5MB)
    const json = JSON.stringify(project);
    try {
      localStorage.setItem(LS_DATA_PREFIX + project.id, json);
    } catch (e) {
      console.warn("localStorage quota, stripping large src to IndexedDB refs", e);
      // Move large data URLs to IDB
      return relocateLargeMedia(project).then((p) => {
        localStorage.setItem(LS_DATA_PREFIX + p.id, JSON.stringify(p));
        upsertIndex(p);
        return p;
      });
    }
    upsertIndex(project);
    return Promise.resolve(project);
  }

  function upsertIndex(project) {
    const list = listIndex().filter((x) => x.id !== project.id);
    list.unshift({
      id: project.id,
      name: project.name,
      description: project.description || "",
      cover: (project.cover || "").startsWith("data:") ? "" : project.cover,
      updatedAt: project.updatedAt || new Date().toISOString(),
      mediaCount: (project.media || []).length,
      ruleCount: (project.rules || []).length,
    });
    saveIndex(list);
  }

  async function relocateLargeMedia(project) {
    const p = JSON.parse(JSON.stringify(project));
    for (const m of p.media || []) {
      if (m.src && m.src.length > 80000) {
        const key = p.id + "::" + m.id;
        await idbPut(key, m.src);
        m.src = "idb:" + key;
        if (m.thumb && m.thumb.length > 80000) {
          await idbPut(key + "::thumb", m.thumb);
          m.thumb = "idb:" + key + "::thumb";
        }
      }
    }
    if (p.cover && p.cover.length > 80000) {
      const key = p.id + "::cover";
      await idbPut(key, p.cover);
      p.cover = "idb:" + key;
    }
    return p;
  }

  async function resolveSrc(src) {
    if (!src) return "";
    if (src.startsWith("idb:")) {
      return (await idbGet(src.slice(4))) || "";
    }
    return src;
  }

  async function hydrateProject(project) {
    if (!project) return null;
    const p = JSON.parse(JSON.stringify(project));
    if (p.cover) p.cover = await resolveSrc(p.cover);
    for (const m of p.media || []) {
      m.src = await resolveSrc(m.src);
      if (m.thumb) m.thumb = await resolveSrc(m.thumb);
    }
    return p;
  }

  async function getProject(id) {
    const raw = loadProjectRaw(id);
    return hydrateProject(raw);
  }

  async function saveProject(project) {
    project.updatedAt = new Date().toISOString();
    if (!project.createdAt) project.createdAt = project.updatedAt;
    return saveProjectRaw(project);
  }

  async function deleteProject(id) {
    localStorage.removeItem(LS_DATA_PREFIX + id);
    saveIndex(listIndex().filter((x) => x.id !== id));
    if (getActiveId() === id) setActiveId(null);
  }

  function fileToDataURL(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  async function importProjectJSON(obj) {
    if (!obj || !obj.name) throw new Error("无效的项目文件");
    if (!obj.id) obj.id = uid("proj");
    obj.version = obj.version || 1;
    await saveProject(obj);
    setActiveId(obj.id);
    return obj;
  }

  function exportProjectJSON(project) {
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = (project.name || "dreamcanvas") + ".json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  async function ensureSample() {
    const existing = loadProjectRaw("sample-dreamcanvas");
    const embeddedVer = (global.DREAMCANVAS_SAMPLE && global.DREAMCANVAS_SAMPLE.sampleVersion) || 1;
    // 样例升级：旧版样例（无连线编排）自动替换为新版
    if (existing && (existing.sampleVersion || 1) >= embeddedVer) return hydrateProject(existing);
    let data = null;
    // Prefer embedded sample (works on file:// without fetch)
    if (typeof global.DREAMCANVAS_SAMPLE === "object" && global.DREAMCANVAS_SAMPLE) {
      try {
        data = JSON.parse(JSON.stringify(global.DREAMCANVAS_SAMPLE));
      } catch (e) {
        console.warn("Embedded sample clone failed", e);
      }
    }
    if (!data) {
      try {
        const res = await fetch("data/sample-project.json");
        if (!res.ok) throw new Error("sample missing");
        data = await res.json();
      } catch (e) {
        console.warn("Failed to load sample project", e);
        return null;
      }
    }
    await saveProject(data);
    if (!getActiveId()) setActiveId(data.id);
    return data;
  }

  function mediaById(project, id) {
    return (project.media || []).find((m) => m.id === id) || null;
  }

  function matchRule(project, promptText) {
    const text = (promptText || "").trim();
    const rules = (project.rules || []).filter((r) => r.matchType === "exact" || r.matchType === "contains");
    // exact first
    for (const r of rules) {
      if (r.matchType === "exact" && r.exactText && r.exactText.trim() === text) return r;
    }
    for (const r of rules) {
      if (r.matchType === "contains") {
        const kws = r.keywords || [];
        if (kws.length && kws.some((k) => k && text.includes(k))) return r;
      }
    }
    return null;
  }

  function matchActionRule(project, action, selectedMediaIds) {
    const rules = (project.rules || []).filter((r) => r.matchType === "action" && r.action === action);
    const sel = new Set(selectedMediaIds || []);
    // Prefer rules that require specific source media
    const scored = rules.map((r) => {
      const srcs = r.sourceMediaIds || [];
      let score = 0;
      if (r.requireAllSelected && srcs.length) {
        const ok = srcs.every((id) => sel.has(id));
        score = ok ? 100 + srcs.length : -1;
      } else if (srcs.length) {
        const hit = srcs.filter((id) => sel.has(id)).length;
        score = hit ? 50 + hit : -1;
      } else {
        score = 1; // generic action
      }
      return { r, score };
    }).filter((x) => x.score >= 0);
    scored.sort((a, b) => b.score - a.score);
    return scored.length ? scored[0].r : null;
  }

  global.DCStore = {
    uid,
    listIndex,
    getActiveId,
    setActiveId,
    getProject,
    saveProject,
    deleteProject,
    fileToDataURL,
    importProjectJSON,
    exportProjectJSON,
    ensureSample,
    mediaById,
    matchRule,
    matchActionRule,
    resolveSrc,
  };
})(window);
