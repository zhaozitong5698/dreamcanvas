/**
 * 灵境画布 · 教师编排端（与学生端同款无限画布）
 * 放素材 → 连到结果节点 → 上传结果并保存 = 一条规则
 */
(async function () {
  const $ = (id) => document.getElementById(id);
  const toastEl = $("toast");
  let toastTimer = null;
  function toast(msg, ms) {
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), ms || 2400);
  }
  const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const E = window.DCEngine;

  let project = null;
  let canvas = null;
  let compiled = { rules: [], warnings: [], chips: [] };
  let tab = "props";
  let selNodes = [];
  let selEdge = null;
  let dirty = false;
  let uploadTargetResult = null;

  await DCStore.ensureSample();
  project = await DCStore.getProject(DCStore.getActiveId() || "sample-dreamcanvas");
  if (!project) project = await DCStore.ensureSample();
  if (!project) {
    project = blankProject();
    await DCStore.saveProject(project);
  }
  DCStore.setActiveId(project.id);
  normalize(project);

  window.__dc = { canvas: () => canvas, project: () => project };
  bindTop();
  bindRail();
  bindPanelTabs();
  openCanvas();

  // ---------- 基础 ----------
  function blankProject() {
    return {
      id: DCStore.uid("proj"),
      name: "新比赛项目",
      description: "",
      cover: "",
      version: 2,
      media: [],
      promptPresets: [],
      rules: [],
      graphRules: [],
      authorGraph: { nodes: [], edges: [] },
      settings: { demoFallback: true },
      guideSteps: [],
      initialNodes: [],
      initialEdges: [],
      agentWelcome: "你好，我是灵境 Agent。",
    };
  }

  function normalize(p) {
    p.media = p.media || [];
    p.rules = p.rules || [];
    p.promptPresets = p.promptPresets || [];
    p.guideSteps = p.guideSteps || [];
    p.settings = Object.assign({ demoFallback: true }, p.settings || {});
    if (!p.authorGraph) {
      p.authorGraph = { nodes: [], edges: [] };
      if (p.rules.length) {
        p.authorGraph.nodes.push({ id: "n_tip", type: "text_note", x: 0, y: 0, w: 300,
          text: "这个项目来自旧版教师端。\n旧规则仍然有效（见「规则总览」），\n也可以在那里一键「转成连线」。" });
      }
    }
  }

  function mediaById(id) { return (project.media || []).find((m) => m.id === id) || null; }
  function mediaName(id) { const m = mediaById(id); return m ? (m.name || m.id) : id; }
  function mediaSrc(id) { const m = mediaById(id); return m ? m.src : ""; }
  function mediaType(id) { const m = mediaById(id); return m ? m.type : null; }

  function setDirty(v) {
    dirty = v;
    $("dirtyFlag").textContent = v ? "● 未保存" : "已保存";
    $("dirtyFlag").style.color = v ? "#fbbf24" : "var(--muted)";
  }

  window.addEventListener("beforeunload", (e) => {
    if (dirty) { e.preventDefault(); e.returnValue = ""; }
  });

  // ---------- 画布 ----------
  function openCanvas() {
    $("canvasHost").innerHTML = "";
    canvas = new DreamCanvas($("canvasHost"), {
      mode: "teacher",
      getMediaSrc: mediaSrc,
      getMediaType: mediaType,
      toolbarActions: () => [],
      onSelect: (nodes) => {
        selNodes = nodes;
        if (nodes.length) selEdge = null;
        if (tab !== "props" && nodes.length) switchTab("props");
        else renderPanel();
      },
      onEdgeSelect: (edge) => {
        selEdge = edge;
        if (edge) { selNodes = []; switchTab("props"); }
        else renderPanel();
      },
      onChange: (ev) => {
        if (ev && ev.type === "zoom") return;
        setDirty(true);
        recompile();
        if (ev && (ev.type === "edge" || ev.type === "delete" || ev.type === "delete-edge" || ev.type === "add")) {
          if (ev.type === "edge") hintAfterEdge(ev.edge);
          renderPanel();
        }
      },
      onNodeButton: (btn, id) => {
        if (btn === "upload") startResultUpload(id);
      },
      onDrop: (e, pt) => handleDrop(e, pt),
    });
    canvas.setGraph(project.authorGraph.nodes || [], project.authorGraph.edges || []);
    recompile();
    renderSwitcher();
    renderAssets();
    renderFallbackBtn();
    setDirty(false);
    renderPanel();
    setTimeout(() => canvas.fitToContent(80), 60);
  }

  function recompile() {
    if (!canvas) return;
    const g = canvas.getGraph();
    compiled = E.compileGraph(g, project.media);
    const byNode = Object.fromEntries(compiled.rules.map((r) => [r.nodeId, r]));
    const warnBy = {};
    for (const w of compiled.warnings) if (!warnBy[w.nodeId]) warnBy[w.nodeId] = w.msg;
    let changed = false;
    for (const n of canvas.nodes) {
      if (n.type !== "result_node") continue;
      const r = byNode[n.id];
      const lbl = r ? r.genType + (n.genType === "auto" || !n.genType ? "（自动）" : "") : null;
      const w = warnBy[n.id] || null;
      if (n._typeLabel !== lbl || n._warn !== w) { n._typeLabel = lbl; n._warn = w; changed = true; }
    }
    if (changed) { canvas.renderNodes(); canvas.renderEdges(); }
  }

  function hintAfterEdge(edge) {
    if (!edge) return;
    const a = canvas.nodes.find((n) => n.id === edge.from);
    const b = canvas.nodes.find((n) => n.id === edge.to);
    if (b && b.type !== "result_node") toast("提示：规则只认「连到结果节点」的线；连到其它节点只是装饰");
    else if (a && b) toast("已连接：" + (a.label || a.text || "节点").slice(0, 10) + " → " + (b.label || "结果"));
  }

  function viewCenter() {
    const r = canvas.root.getBoundingClientRect();
    const w = canvas.screenToWorld(r.width / 2, r.height / 2);
    return { x: w.x - 120 + Math.random() * 40, y: w.y - 80 + Math.random() * 40 };
  }

  function rightOf(nodes) {
    let maxX = -Infinity, sumY = 0;
    for (const n of nodes) { maxX = Math.max(maxX, n.x + (n.w || 240)); sumY += n.y; }
    return { x: maxX + 110, y: sumY / nodes.length };
  }

  function addMediaNode(m, pt) {
    pt = pt || viewCenter();
    return canvas.addNode({ type: m.type === "video" ? "video_node" : "image_node", x: pt.x, y: pt.y, w: 240, mediaId: m.id, label: (m.name || m.id).replace(/\.[a-z0-9]+$/i, "") });
  }

  function addPromptNode(pt) {
    pt = pt || viewCenter();
    return canvas.addNode({ type: "prompt_node", x: pt.x, y: pt.y, w: 240, text: "在右侧填写提示词", matchMode: "contains", keywords: [], label: "提示词" });
  }

  function addResultNode(pt, from) {
    pt = pt || viewCenter();
    const n = canvas.addNode({ type: "result_node", x: pt.x, y: pt.y, w: 250, label: "新结果", genType: "auto", outputs: [], delayMs: 2200 });
    for (const f of from || []) canvas.addEdge(f.id, n.id, "");
    canvas.renderNodes();
    canvas.selectOnly(n.id);
    return n;
  }

  // ---------- 素材上传 ----------
  async function fileToMedia(file) {
    const isVid = file.type.startsWith("video/");
    const limit = isVid ? 15 : 4.5;
    if (file.size > limit * 1024 * 1024) {
      toast("跳过过大文件：" + file.name + "（" + (isVid ? "视频" : "图片") + "请小于 " + limit + "MB）", 3500);
      return null;
    }
    const src = await DCStore.fileToDataURL(file);
    const type = isVid ? "video" : "image";
    const m = { id: DCStore.uid(type === "video" ? "vid" : "img"), name: file.name, type, src, thumb: type === "image" ? src : null };
    project.media.push(m);
    return m;
  }

  async function uploadAsNodes(files, pt) {
    const base = pt || viewCenter();
    let i = 0;
    for (const f of files) {
      const m = await fileToMedia(f);
      if (!m) continue;
      addMediaNode(m, { x: base.x + i * 30, y: base.y + i * 190 });
      i++;
    }
    if (i) {
      renderAssets();
      toast("已放入 " + i + " 个素材。下一步：从素材右侧圆点连线到结果节点");
    }
  }

  function startResultUpload(nodeId) {
    uploadTargetResult = nodeId;
    $("resultUpload").click();
  }

  $("resultUpload").addEventListener("change", async (e) => {
    const files = [...e.target.files];
    e.target.value = "";
    const n = canvas.nodes.find((x) => x.id === uploadTargetResult);
    if (!n) return;
    const outs = (n.outputs || []).slice();
    for (const f of files) {
      const m = await fileToMedia(f);
      if (m) outs.push(m.id);
    }
    canvas.updateNode(n.id, { outputs: outs });
    renderAssets();
    renderPanel();
    toast("结果已上传。别忘了点顶部「保存」");
  });

  $("uploadInput").addEventListener("change", async (e) => {
    const files = [...e.target.files];
    e.target.value = "";
    await uploadAsNodes(files);
  });

  async function handleDrop(e, pt) {
    const dt = e.dataTransfer;
    const mid = dt.getData("text/dc-media");
    if (mid) {
      const m = mediaById(mid);
      if (m) addMediaNode(m, pt);
      return;
    }
    const files = [...(dt.files || [])].filter((f) => /^(image|video)\//.test(f.type));
    if (!files.length) return;
    // 拖到结果节点上 = 上传为结果
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const nodeEl = el && el.closest(".dc-node.type-result_node");
    if (nodeEl) {
      const n = canvas.nodes.find((x) => x.id === nodeEl.dataset.id);
      const outs = (n.outputs || []).slice();
      for (const f of files) { const m = await fileToMedia(f); if (m) outs.push(m.id); }
      canvas.updateNode(n.id, { outputs: outs });
      renderAssets();
      renderPanel();
      toast("已作为结果上传到「" + (n.label || "结果") + "」");
      return;
    }
    await uploadAsNodes(files, pt);
  }

  // ---------- 顶栏 ----------
  function renderSwitcher() {
    const list = DCStore.listIndex();
    $("projectSwitcher").innerHTML = list.map((p) => `<option value="${esc(p.id)}" ${p.id === project.id ? "selected" : ""}>${esc(p.name)}</option>`).join("");
  }

  function renderFallbackBtn() {
    const on = !!(project.settings && project.settings.demoFallback);
    const b = $("btnFallback");
    b.textContent = "演示保底：" + (on ? "开" : "关");
    b.classList.toggle("on", on);
  }

  function confirmLeave() {
    return !dirty || confirm("当前画布有未保存的修改，确定放弃吗？");
  }

  async function saveAll(silent) {
    const g = canvas.getGraph();
    for (const n of g.nodes) { delete n._typeLabel; delete n._warn; }
    project.authorGraph = g;
    compiled = E.compileGraph(g, project.media);
    project.graphRules = compiled.rules;
    const manual = (project.promptPresets || []).filter((p) => !p.fromNode);
    project.promptPresets = [...compiled.chips, ...manual];
    project.version = 2;
    try {
      await DCStore.saveProject(project);
    } catch (err) {
      toast("保存失败：" + err.message + "（素材太大？可删减后再试）", 4000);
      return false;
    }
    DCStore.setActiveId(project.id);
    setDirty(false);
    renderSwitcher();
    if (!silent) {
      const w = compiled.warnings.length;
      toast("已保存：" + compiled.rules.length + " 条连线规则" + (w ? "，" + w + " 个结果节点还没配好（见规则总览）" : ""), 3200);
    }
    renderPanel();
    return true;
  }

  function bindTop() {
    $("btnSave").onclick = () => saveAll(false);
    $("btnPreview").onclick = async () => {
      if (!(await saveAll(true))) return;
      window.open("student.html?project=" + encodeURIComponent(project.id) + "&autostart=1", "_blank");
    };
    $("btnExport").onclick = async () => {
      if (!(await saveAll(true))) return;
      const fresh = await DCStore.getProject(project.id);
      DCStore.exportProjectJSON(fresh || project);
      toast("已导出 JSON（含素材），可拷到比赛电脑导入");
    };
    $("btnImport").onclick = () => $("importFile").click();
    $("importFile").onchange = async (e) => {
      const file = e.target.files[0];
      e.target.value = "";
      if (!file || !confirmLeave()) return;
      try {
        const obj = JSON.parse(await file.text());
        normalize(obj);
        project = await DCStore.importProjectJSON(obj);
        normalize(project);
        openCanvas();
        toast("导入成功：" + project.name);
      } catch (err) {
        toast("导入失败：" + err.message);
      }
    };
    $("btnNewProject").onclick = async () => {
      if (!confirmLeave()) return;
      project = blankProject();
      await DCStore.saveProject(project);
      DCStore.setActiveId(project.id);
      openCanvas();
      switchTab("project");
      toast("已新建空白项目：先点左侧「放素材」");
    };
    $("btnLoadSample").onclick = async () => {
      if (!confirm("重置样例会覆盖「山海奇旅」样例上的修改，继续吗？")) return;
      localStorage.removeItem("dc_project_sample-dreamcanvas");
      project = await DCStore.ensureSample();
      normalize(project);
      DCStore.setActiveId(project.id);
      openCanvas();
      toast("已重置为样例项目");
    };
    $("btnFallback").onclick = () => {
      project.settings.demoFallback = !project.settings.demoFallback;
      renderFallbackBtn();
      setDirty(true);
      toast(project.settings.demoFallback ? "演示保底已开：学生连错时用最接近的规则出结果" : "演示保底已关：学生连错时只给提示");
    };
    $("projectSwitcher").onchange = async (e) => {
      if (!confirmLeave()) { renderSwitcher(); return; }
      const p = await DCStore.getProject(e.target.value);
      if (p) {
        project = p;
        normalize(project);
        DCStore.setActiveId(p.id);
        openCanvas();
      }
    };
    $("btnZoomIn").onclick = () => canvas.zoomBy(1.12);
    $("btnZoomOut").onclick = () => canvas.zoomBy(1 / 1.12);
    $("zoomLabel").onclick = () => canvas.setScale(1);
    $("btnHideHelp").onclick = () => $("teacherHelp").classList.add("hidden");
    $("btnCloseAssets").onclick = () => $("assetsDrawer").classList.remove("open");
    $("btnDrawerUpload").onclick = () => $("uploadInput").click();
    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); saveAll(false); }
    });
  }

  function bindRail() {
    document.querySelectorAll(".tool-rail .tool-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const t = btn.dataset.tool;
        if (t === "upload") $("uploadInput").click();
        else if (t === "prompt") addPromptNode();
        else if (t === "result") { addResultNode(); toast("已添加结果节点：把素材/提示词连过来，再上传结果"); }
        else if (t === "note") canvas.addNode({ type: "text_note", x: viewCenter().x, y: viewCenter().y, w: 240, text: "备注（右侧可编辑）" });
        else if (t === "link") toast("连线：按住节点右侧圆点，拖到「结果节点」上松开。点击连线可选中后删除", 3500);
        else if (t === "assets") { $("assetsDrawer").classList.toggle("open"); renderAssets(); }
        else if (t === "fit") canvas.fitToContent(80);
        else if (t === "help") { $("teacherHelp").classList.remove("hidden"); canvas.clearSelection(); switchTab("props"); }
      });
    });
  }

  // ---------- 素材抽屉 ----------
  function renderAssets() {
    const list = $("assetList");
    const media = project.media || [];
    if (!media.length) { list.innerHTML = `<div class="empty">还没有素材<br/>点上方按钮上传，或直接把文件拖进画布</div>`; return; }
    list.innerHTML = "";
    for (const m of media) {
      const el = document.createElement("div");
      el.className = "asset-item";
      el.draggable = true;
      const thumb = m.thumb || (m.type === "image" ? m.src : "");
      el.innerHTML = `${m.type === "video" ? `<video class="thumb" src="${esc(m.src)}" muted></video>` : thumb ? `<img src="${esc(thumb)}" alt=""/>` : `<div class="thumb"></div>`}
        <div class="meta"><div class="n">${esc(m.name || m.id)}</div><div class="t">${m.type === "video" ? "视频" : "图片"} · 点击放到画布</div></div>
        <button class="del-asset" title="从素材库删除">✕</button>`;
      el.addEventListener("dragstart", (e) => e.dataTransfer.setData("text/dc-media", m.id));
      el.addEventListener("click", (e) => {
        if (e.target.closest(".del-asset")) {
          const used = canvas.nodes.some((n) => n.mediaId === m.id || (n.outputs || []).includes(m.id));
          if (!confirm(used ? "画布上还在使用这个素材，删除后相关节点会变空。确定删除？" : "确定删除这个素材？")) return;
          project.media = project.media.filter((x) => x.id !== m.id);
          renderAssets();
          canvas.render();
          recompile();
          setDirty(true);
          return;
        }
        addMediaNode(m);
      });
      list.appendChild(el);
    }
  }

  // ---------- 右侧面板 ----------
  function bindPanelTabs() {
    document.querySelectorAll(".tpanel-tabs button").forEach((b) => (b.onclick = () => switchTab(b.dataset.tab)));
  }
  function switchTab(t) {
    tab = t;
    document.querySelectorAll(".tpanel-tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === t));
    renderPanel();
  }

  function renderPanel() {
    const body = $("panelBody");
    if (!body || !canvas) return;
    if (tab === "rules") body.innerHTML = viewRules();
    else if (tab === "project") body.innerHTML = viewProject();
    else body.innerHTML = viewProps();
    wirePanel(body);
  }

  function mediaOptions(selected, filter) {
    return (project.media || []).filter((m) => !filter || filter(m))
      .map((m) => `<option value="${esc(m.id)}" ${m.id === selected ? "selected" : ""}>${esc(m.name || m.id)}（${m.type === "video" ? "视频" : "图片"}）</option>`).join("");
  }

  function ruleForNode(id) { return compiled.rules.find((r) => r.nodeId === id) || null; }

  function viewProps() {
    if (selEdge) {
      const a = canvas.nodes.find((n) => n.id === selEdge.from), b = canvas.nodes.find((n) => n.id === selEdge.to);
      return `<div class="tp-title">连线</div>
        <div class="tp-sub">${esc((a && (a.label || a.text)) || "?").slice(0, 20)} → ${esc((b && (b.label || b.text)) || "?").slice(0, 20)}</div>
        <div class="tp-actions"><button class="btn danger" data-act="del-edge">删除这条连线</button></div>
        <div class="tp-sub">也可以直接按 Delete 键删除。</div>`;
    }
    if (selNodes.length > 1) {
      const media = selNodes.filter((n) => n.type === "image_node" || n.type === "video_node" || n.type === "prompt_node" || n.type === "result_node");
      return `<div class="tp-title">已选 ${selNodes.length} 个节点</div>
        <div class="tp-sub">多图生视频 / 图+视频生视频：选中所有输入后，一键创建结果节点并自动连线。</div>
        <div class="tp-actions">
          <button class="btn primary" data-act="multi-result" ${media.length ? "" : "disabled"}>✦ 一键连到新结果节点</button>
          <button class="btn" data-act="set-initial">设为学生端初始画布</button>
          <button class="btn danger" data-act="del-nodes">删除所选</button>
        </div>`;
    }
    const n = selNodes[0] && canvas.nodes.find((x) => x.id === selNodes[0].id);
    if (!n) return viewEmpty();
    if (n.type === "image_node" || n.type === "video_node") {
      const outOf = canvas.edges.filter((e) => e.from === n.id).length;
      return `<div class="tp-title">${n.type === "video_node" ? "视频素材" : "图片素材"} <span class="tp-sub" style="margin:0">输入节点</span></div>
        <div class="form-row"><label>名称（学生端也显示这个名字）</label><input data-f="label" value="${esc(n.label)}"/></div>
        <div class="form-row"><label>素材</label><select data-f="mediaId">${mediaOptions(n.mediaId)}</select></div>
        <div class="tp-actions">
          <button class="btn" data-act="replace-media">替换为新上传…</button>
          <button class="btn primary" data-act="single-result">✦ 连到新结果节点</button>
        </div>
        <div class="tp-sub">已连出 ${outOf} 条线。学生把同一个素材连到生成节点（或选中后点「生成」）就会命中规则。</div>`;
    }
    if (n.type === "prompt_node") {
      const kw = Array.isArray(n.keywords) ? n.keywords.join("，") : (n.keywords || "");
      return `<div class="tp-title">提示词节点</div>
        <div class="form-row"><label>提示词全文（学生点芯片时会自动填入）</label><textarea data-f="text">${esc(n.text)}</textarea></div>
        <div class="form-row"><label>学生输入怎样算对</label>
          <select data-f="matchMode">
            <option value="contains" ${n.matchMode !== "exact" && n.matchMode !== "none" ? "selected" : ""}>包含任一关键词（推荐）</option>
            <option value="exact" ${n.matchMode === "exact" ? "selected" : ""}>必须与全文完全一致</option>
            <option value="none" ${n.matchMode === "none" ? "selected" : ""}>不校验提示词</option>
          </select></div>
        <div class="form-row"><label>关键词（逗号分隔；留空 = 整句都要包含）</label><input data-f="keywords" value="${esc(kw)}" placeholder="雪山，云海"/></div>
        <div class="form-row"><label><input type="checkbox" data-f="asChip" ${n.asChip ? "checked" : ""}/> 在学生端显示为快捷芯片</label></div>
        <div class="form-row"><label>芯片文字</label><input data-f="chipLabel" value="${esc(n.chipLabel || "")}" placeholder="不填则截取提示词"/></div>
        <div class="tp-actions"><button class="btn primary" data-act="single-result">✦ 连到新结果节点</button></div>`;
    }
    if (n.type === "result_node") {
      const rule = ruleForNode(n.id);
      const warn = compiled.warnings.find((w) => w.nodeId === n.id);
      const outs = (n.outputs || []).map((id, i) => {
        const m = mediaById(id);
        const prev = !m ? `<div style="color:#fca5a5;font-size:10px;padding:4px">素材已删除</div>` : m.type === "video" ? `<video src="${esc(m.src)}" muted></video><span class="vt">视频</span>` : `<img src="${esc(m.src)}"/>`;
        return `<div class="out-item" title="${esc(m ? m.name : id)}">${prev}<button data-rm-out="${i}" title="移除">✕</button></div>`;
      }).join("");
      const types = E.GEN_TYPES.map((t) => `<option value="${t.id}" ${(n.genType || "auto") === t.id ? "selected" : ""}>${t.label}</option>`).join("");
      const inputs = canvas.edges.filter((e) => e.to === n.id).map((e) => canvas.nodes.find((x) => x.id === e.from)).filter(Boolean);
      return `<div class="tp-title">结果节点 <span class="tp-sub" style="margin:0">一条规则</span></div>
        ${rule ? `<div class="rule-summary"><div class="rs-name">${esc(rule.name)}</div>${esc(E.summarizeRule(rule, mediaName))}</div>` : ""}
        ${warn ? `<div class="rule-summary warn">⚠ ${esc(warn.msg)}</div>` : ""}
        <div class="form-row"><label>规则名称</label><input data-f="label" value="${esc(n.label)}"/></div>
        <div class="form-row"><label>生成类型${rule && (n.genType || "auto") === "auto" ? `（当前识别为：${esc(rule.genType)}）` : ""}</label><select data-f="genType">${types}</select></div>
        ${n.genType === "custom" ? `<div class="form-row"><label>自定义类型名</label><input data-f="customType" value="${esc(n.customType || "")}" placeholder="如：风格迁移"/></div>` : ""}
        <div class="tp-section">输出结果（学生生成后出现）</div>
        <div class="out-list">${outs || `<div class="tp-sub" style="grid-column:1/-1">还没有结果，点下方上传</div>`}</div>
        <div class="tp-actions">
          <button class="btn primary" data-act="upload-result">＋ 上传结果图片 / 视频</button>
        </div>
        <div class="form-row"><label>或从素材库添加</label><select data-act-select="add-output"><option value="">选择素材…</option>${mediaOptions(null)}</select></div>
        <div class="tp-section">输入（${inputs.length} 条连线，顺序无关）</div>
        <div class="tp-sub">${inputs.map((x) => "· " + esc(nodeDesc(x))).join("<br/>") || "还没有连线：从素材 / 提示词右侧圆点拖线到本节点"}</div>
        <div class="form-row"><label>额外关键词（可选，学生提示词需包含其一）</label><input data-f="keywords" value="${esc(Array.isArray(n.keywords) ? n.keywords.join("，") : (n.keywords || ""))}"/></div>
        <div class="form-row"><label>假生成等待时长（毫秒）</label><input type="number" data-f="delayMs" value="${esc(n.delayMs || 2200)}"/></div>
        <div class="tp-actions"><button class="btn" data-act="chain">↳ 用这个结果继续生成（链式）</button></div>`;
    }
    return `<div class="tp-title">备注</div>
      <div class="form-row"><label>内容（仅教师可见，不影响规则）</label><textarea data-f="text" style="min-height:120px">${esc(n.text)}</textarea></div>`;
  }

  function nodeDesc(x) {
    if (x.type === "prompt_node") return "提示词：" + (x.text || "").slice(0, 24);
    if (x.type === "result_node") return "上一步结果：" + (x.label || "结果");
    if (x.type === "video_node") return "视频：" + (x.label || mediaName(x.mediaId));
    if (x.type === "image_node") return "图片：" + (x.label || mediaName(x.mediaId));
    return "备注（不参与规则）";
  }

  function viewEmpty() {
    return `<div class="tp-title">怎么编排一条「生成」？</div>
      <div class="rule-summary legacy">
        <b>① 放素材</b>：左侧「放素材」上传图片/视频，或「提示词」添加文字。<br/>
        <b>② 连线</b>：添加「结果」节点，从素材右侧圆点拖线到结果节点（可连多条）。<br/>
        <b>③ 上传结果并保存</b>：选中结果节点，上传它应该“生成”出的图/视频，点顶部「保存」。
      </div>
      <div class="tp-actions">
        <button class="btn primary" data-act="rail-upload">放素材</button>
        <button class="btn" data-act="rail-prompt">加提示词</button>
        <button class="btn" data-act="rail-result">加结果节点</button>
      </div>
      <div class="tp-section">四种常见逻辑</div>
      <div class="tp-sub">
        <b>文生图</b>：提示词 → 结果(图)<br/>
        <b>单图生视频</b>：1 张图 → 结果(视频)<br/>
        <b>多图生视频</b>：多张图都连到同一个结果(视频)<br/>
        <b>图+视频生视频</b>：图 + 视频 → 结果(视频)<br/>
        <b>链式</b>：结果节点再连到下一个结果节点
      </div>
      <div class="tp-section">操作小贴士</div>
      <div class="tp-sub">滚轮缩放 · 空格/右键拖拽平移 · 框选多选 · 选中节点或连线按 Delete 删除 · Ctrl+S 保存 · 文件可直接拖进画布</div>
      <div class="tp-sub">当前：${compiled.rules.length} 条规则生效${compiled.warnings.length ? "，" + compiled.warnings.length + " 个待完善" : ""}。</div>`;
  }

  function viewRules() {
    const rules = compiled.rules.map((r) => `<div class="rule-summary" data-focus="${esc(r.nodeId)}"><div class="rs-name">${esc(r.name)}</div>${esc(E.summarizeRule(r, mediaName))}</div>`).join("");
    const warns = compiled.warnings.map((w) => {
      const n = canvas.nodes.find((x) => x.id === w.nodeId);
      return `<div class="rule-summary warn" data-focus="${esc(w.nodeId)}"><div class="rs-name">${esc((n && n.label) || "结果节点")}</div>⚠ ${esc(w.msg)}</div>`;
    }).join("");
    const legacy = (project.rules || []).map((r) => {
      const desc = r.matchType === "action"
        ? "工具栏「" + actionName(r.action) + "」" + ((r.sourceMediaIds || []).length ? "，选中 " + r.sourceMediaIds.map(mediaName).join(" + ") : "，任意图片")
        : r.matchType === "exact" ? "提示词精确为“" + r.exactText + "”" : "提示词含：" + (r.keywords || []).join(" / ");
      return `<div class="rule-summary legacy"><div class="rs-name">${esc(r.name)} <button class="btn sm danger" style="float:right" data-del-legacy="${esc(r.id)}">删除</button></div>
        ${esc(desc)} → ${esc((r.outputs || []).map((o) => mediaName(o.mediaId)).join("、"))}</div>`;
    }).join("");
    return `<div class="tp-sub">每个结果节点 = 一条规则。点击可在画布上定位。</div>
      ${rules || `<div class="empty">还没有生效的连线规则</div>`}
      ${warns ? `<div class="tp-section">待完善</div>${warns}` : ""}
      <div class="tp-section">通用规则（旧版兼容，仍然有效）</div>
      <div class="tp-sub">快捷芯片的文生图、工具栏「超清/重绘/扩图」等通用效果。连线规则优先，其次才用这里。</div>
      ${legacy ? `<div class="tp-actions"><button class="btn sm" data-act="convert-legacy">把这些转成连线（可视化编辑）</button></div>${legacy}` : `<div class="tp-sub">无</div>`}`;
  }

  function actionName(a) {
    return ({ generate_video: "生成视频", upscale: "超清", inpaint: "局部重绘", outpaint: "扩图", matting: "抠图", erase: "消除" })[a] || a;
  }

  function viewProject() {
    const manual = (project.promptPresets || []).filter((p) => !p.fromNode);
    const chips = manual.map((p, i) => `<div class="rule-summary legacy">
        <div class="form-row"><label>芯片文字</label><input data-chip="${i}" data-k="label" value="${esc(p.label)}"/></div>
        <div class="form-row"><label>完整提示词</label><textarea data-chip="${i}" data-k="text">${esc(p.text)}</textarea></div>
        <button class="btn sm danger" data-del-chip="${i}">删除</button></div>`).join("");
    const guides = (project.guideSteps || []).map((g, i) => `<div class="rule-summary legacy">
        <div class="form-row"><label>步骤标题</label><input data-guide="${i}" data-k="title" value="${esc(g.title)}"/></div>
        <div class="form-row"><label>提示文案</label><textarea data-guide="${i}" data-k="hint">${esc(g.hint)}</textarea></div>
        <button class="btn sm danger" data-del-guide="${i}">删除</button></div>`).join("");
    return `<div class="form-row"><label>项目名称</label><input data-p="name" value="${esc(project.name)}"/></div>
      <div class="form-row"><label>项目描述</label><textarea data-p="description">${esc(project.description)}</textarea></div>
      <div class="form-row"><label>学生端 Agent 欢迎语</label><textarea data-p="agentWelcome">${esc(project.agentWelcome)}</textarea></div>
      <div class="form-row"><label>封面图</label><select data-p="coverMedia"><option value="">（保持不变）</option>${mediaOptions(null, (m) => m.type === "image")}</select></div>
      <div class="form-row"><label><input type="checkbox" data-p="demoFallback" ${project.settings.demoFallback ? "checked" : ""}/> 演示保底：学生连错/没写对提示词时，用最接近的规则出结果</label></div>
      <div class="tp-section">学生端初始画布</div>
      <div class="tp-sub">学生打开项目时画布上预先摆好的节点（当前 ${(project.initialNodes || []).length} 个）。在画布上框选节点后点「设为学生端初始画布」。</div>
      <div class="tp-actions"><button class="btn sm" data-act="set-initial">用当前所选节点替换</button><button class="btn sm" data-act="clear-initial">清空</button></div>
      <div class="tp-section">手动快捷芯片</div>
      <div class="tp-sub">提示词节点勾选「快捷芯片」会自动出现在学生端；这里是额外的芯片（对应通用规则）。</div>
      ${chips}<div class="tp-actions"><button class="btn sm" data-act="add-chip">＋ 添加芯片</button></div>
      <div class="tp-section">演示引导步骤</div>
      ${guides}<div class="tp-actions"><button class="btn sm" data-act="add-guide">＋ 添加步骤</button></div>`;
  }

  function wirePanel(body) {
    const n = selNodes.length === 1 ? canvas.nodes.find((x) => x.id === selNodes[0].id) : null;
    body.querySelectorAll("[data-f]").forEach((inp) => {
      const f = inp.dataset.f;
      const ev = inp.tagName === "SELECT" || inp.type === "checkbox" ? "change" : "input";
      inp.addEventListener(ev, () => {
        if (!n) return;
        let v = inp.type === "checkbox" ? inp.checked : inp.value;
        if (f === "keywords") v = E.splitKeywords(v);
        if (f === "delayMs") v = Math.max(300, +v || 2200);
        n[f] = v;
        if (f === "mediaId") {
          const m = mediaById(v);
          if (m) n.type = m.type === "video" ? "video_node" : "image_node";
        }
        canvas.renderNodes();
        canvas.renderEdges();
        setDirty(true);
        recompile();
        if (inp.tagName === "SELECT" || inp.type === "checkbox") renderPanel();
        else refreshSummary(body, n);
      });
    });
    body.querySelectorAll("[data-rm-out]").forEach((b) => (b.onclick = () => {
      const outs = (n.outputs || []).slice();
      outs.splice(+b.dataset.rmOut, 1);
      canvas.updateNode(n.id, { outputs: outs });
      renderPanel();
    }));
    const addOut = body.querySelector('[data-act-select="add-output"]');
    if (addOut) addOut.onchange = () => {
      if (!addOut.value) return;
      canvas.updateNode(n.id, { outputs: [...(n.outputs || []), addOut.value] });
      renderPanel();
    };
    body.querySelectorAll("[data-focus]").forEach((el) => (el.onclick = () => {
      const t = canvas.nodes.find((x) => x.id === el.dataset.focus);
      if (!t) return;
      canvas.focusWorld(t.x + 120, t.y + 100);
      canvas.selectOnly(t.id);
    }));
    body.querySelectorAll("[data-del-legacy]").forEach((b) => (b.onclick = () => {
      project.rules = project.rules.filter((r) => r.id !== b.dataset.delLegacy);
      setDirty(true);
      renderPanel();
    }));
    // project tab
    body.querySelectorAll("[data-p]").forEach((inp) => {
      const k = inp.dataset.p;
      inp.addEventListener(inp.tagName === "SELECT" || inp.type === "checkbox" ? "change" : "input", () => {
        if (k === "demoFallback") { project.settings.demoFallback = inp.checked; renderFallbackBtn(); }
        else if (k === "coverMedia") { const m = mediaById(inp.value); if (m) project.cover = m.src; }
        else project[k] = inp.value;
        setDirty(true);
      });
    });
    const manual = (project.promptPresets || []).filter((p) => !p.fromNode);
    body.querySelectorAll("[data-chip]").forEach((inp) => inp.addEventListener("input", () => {
      manual[+inp.dataset.chip][inp.dataset.k] = inp.value;
      setDirty(true);
    }));
    body.querySelectorAll("[data-del-chip]").forEach((b) => (b.onclick = () => {
      const target = manual[+b.dataset.delChip];
      project.promptPresets = project.promptPresets.filter((p) => p !== target);
      setDirty(true);
      renderPanel();
    }));
    body.querySelectorAll("[data-guide]").forEach((inp) => inp.addEventListener("input", () => {
      project.guideSteps[+inp.dataset.guide][inp.dataset.k] = inp.value;
      setDirty(true);
    }));
    body.querySelectorAll("[data-del-guide]").forEach((b) => (b.onclick = () => {
      project.guideSteps.splice(+b.dataset.delGuide, 1);
      setDirty(true);
      renderPanel();
    }));
    body.querySelectorAll("[data-act]").forEach((b) => (b.onclick = () => doAct(b.dataset.act, n)));
  }

  function refreshSummary(body, n) {
    if (!n || n.type !== "result_node") return;
    const rule = ruleForNode(n.id);
    const box = body.querySelector(".rule-summary:not(.warn)");
    if (box && rule) box.innerHTML = `<div class="rs-name">${esc(rule.name)}</div>${esc(E.summarizeRule(rule, mediaName))}`;
  }

  function doAct(act, n) {
    if (act === "del-edge" && selEdge) canvas.deleteEdge(selEdge.id);
    else if (act === "del-nodes") canvas.deleteSelected();
    else if (act === "multi-result") {
      const ins = canvas.getSelectedNodes().filter((x) => x.type !== "text_note");
      const pt = rightOf(ins);
      addResultNode({ x: pt.x, y: pt.y }, ins);
      toast("已创建结果节点并连好线，下一步：上传结果");
    } else if (act === "single-result" && n) {
      addResultNode({ x: n.x + (n.w || 240) + 110, y: n.y }, [n]);
      toast("已创建结果节点，下一步：上传结果");
    } else if (act === "chain" && n) {
      const r = addResultNode({ x: n.x + (n.w || 250) + 120, y: n.y + 20 }, [n]);
      r.label = "链式结果";
      canvas.renderNodes();
      toast("已接出下一步：可再连一个提示词或素材进来，然后上传结果");
    } else if (act === "upload-result" && n) startResultUpload(n.id);
    else if (act === "replace-media" && n) {
      const inp = document.createElement("input");
      inp.type = "file";
      inp.accept = "image/*,video/*";
      inp.onchange = async () => {
        const f = inp.files[0];
        if (!f) return;
        const m = await fileToMedia(f);
        if (!m) return;
        canvas.updateNode(n.id, { mediaId: m.id, type: m.type === "video" ? "video_node" : "image_node" });
        renderAssets();
        renderPanel();
      };
      inp.click();
    } else if (act === "rail-upload") $("uploadInput").click();
    else if (act === "rail-prompt") addPromptNode();
    else if (act === "rail-result") addResultNode();
    else if (act === "set-initial") {
      const sel = canvas.getSelectedNodes().filter((x) => x.type === "image_node" || x.type === "video_node" || x.type === "prompt_node" || x.type === "text_note");
      if (!sel.length) { toast("请先在画布上选中（可框选）要给学生预先摆好的素材节点"); return; }
      const ids = new Set(sel.map((x) => x.id));
      const minX = Math.min(...sel.map((x) => x.x)), minY = Math.min(...sel.map((x) => x.y));
      project.initialNodes = sel.map((x) => {
        const c = { id: "init_" + x.id, type: x.type, x: x.x - minX + 80, y: x.y - minY + 240, w: x.w, label: x.label, text: x.text, mediaId: x.mediaId };
        return c;
      });
      project.initialNodes.unshift({ id: "init_note", type: "text_note", x: 80, y: 60, w: 280, text: "欢迎来到灵境画布\n点右侧快捷芯片，或从左侧「素材」放出图片/视频后点「生成」" });
      project.initialEdges = canvas.edges.filter((e) => ids.has(e.from) && ids.has(e.to)).map((e) => ({ id: "init_" + e.id, from: "init_" + e.from, to: "init_" + e.to, label: e.label || "" }));
      setDirty(true);
      toast("已设置学生端初始画布（" + sel.length + " 个节点），保存后生效");
      renderPanel();
    } else if (act === "clear-initial") {
      project.initialNodes = [];
      project.initialEdges = [];
      setDirty(true);
      renderPanel();
    } else if (act === "add-chip") {
      project.promptPresets.push({ id: DCStore.uid("p"), label: "新芯片", text: "请输入提示词" });
      setDirty(true);
      renderPanel();
    } else if (act === "add-guide") {
      project.guideSteps.push({ id: DCStore.uid("g"), title: "新步骤", hint: "提示学生下一步做什么", action: "generate" });
      setDirty(true);
      renderPanel();
    } else if (act === "convert-legacy") convertLegacy();
  }

  // 旧版规则 → 连线
  function convertLegacy() {
    const legacy = project.rules || [];
    if (!legacy.length) return;
    if (!confirm("将把 " + legacy.length + " 条通用规则转成画布上的节点和连线（没有指定素材的工具栏规则会保留为通用规则）。继续？")) return;
    const bounds = canvas.nodes.length ? Math.max(...canvas.nodes.map((x) => x.y + (x.h || 160))) + 120 : 0;
    let y = bounds;
    const keep = [];
    const typeOf = (r) => r.matchType === "action" ? ({ generate_video: "auto", upscale: "超清", inpaint: "局部重绘", outpaint: "扩图", matting: "抠图", erase: "消除" })[r.action] || "auto" : "文生图";
    for (const r of legacy) {
      const outs = (r.outputs || []).map((o) => o.mediaId).filter((id) => mediaById(id));
      if (!outs.length) continue;
      if (r.matchType === "action" && !(r.sourceMediaIds || []).length) { keep.push(r); continue; }
      const ins = [];
      if (r.matchType === "action") {
        r.sourceMediaIds.forEach((id, i) => {
          const m = mediaById(id);
          if (m) ins.push(canvas.addNode({ type: m.type === "video" ? "video_node" : "image_node", x: 0, y: y + i * 180, w: 240, mediaId: id, label: m.name }));
        });
      } else {
        ins.push(canvas.addNode({ type: "prompt_node", x: 0, y, w: 240, text: r.exactText || (r.keywords || []).join("，"), matchMode: r.matchType === "exact" ? "exact" : "contains", keywords: r.keywords || [], label: "提示词" }));
      }
      const res = canvas.addNode({ type: "result_node", x: 360, y, w: 250, label: r.name, genType: typeOf(r), outputs: outs, delayMs: r.delayMs || 2200 });
      ins.forEach((x) => canvas.addEdge(x.id, res.id, ""));
      y += Math.max(1, ins.length) * 180 + 80;
    }
    project.rules = keep;
    canvas.clearSelection();
    recompile();
    setDirty(true);
    canvas.fitToContent(80);
    renderPanel();
    toast("已转换。检查无误后点「保存」");
  }
})();
