(async function () {
  const toastEl = document.getElementById("toast");
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    setTimeout(() => toastEl.classList.remove("show"), 2200);
  }

  let project = null;
  let guideIndex = 0;
  let canvas = null;
  let activeTool = "select";

  const homeView = document.getElementById("homeView");
  const workspace = document.getElementById("workspace");
  const canvasHost = document.getElementById("canvasHost");
  const agentMsgs = document.getElementById("agentMsgs");
  const chipsEl = document.getElementById("chips");
  const promptInput = document.getElementById("promptInput");
  const guideBar = document.getElementById("guideBar");
  const assetList = document.getElementById("assetList");
  const layerList = document.getElementById("layerList");
  const projTitle = document.getElementById("projTitle");
  const assetsDrawer = document.getElementById("assetsDrawer");
  const sideRight = document.querySelector(".side-right");

  window.__dc = { canvas: () => canvas, project: () => project };
  await DCStore.ensureSample();
  renderHome();

  const params = new URLSearchParams(location.search);
  const pid = params.get("project") || DCStore.getActiveId();
  if (params.get("autostart") === "1" && pid) {
    openProject(pid);
  }

  document.getElementById("btnHome").addEventListener("click", () => {
    homeView.classList.remove("hidden");
    renderHome();
  });
  document.getElementById("btnSend").addEventListener("click", () => sendPrompt());
  promptInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendPrompt();
    }
  });
  document.getElementById("btnGuideNext").addEventListener("click", () => {
    if (!project) return;
    guideIndex = Math.min(guideIndex + 1, (project.guideSteps || []).length - 1);
    renderGuide();
  });
  document.getElementById("btnFit").addEventListener("click", () => {
    if (!canvas || !canvas.nodes.length) return;
    const n = canvas.nodes[0];
    canvas.focusWorld(n.x + 120, n.y + 80);
  });
  document.getElementById("btnExportFake").addEventListener("click", () => toast("演示模式：导出为占位操作"));

  document.getElementById("btnZoomIn").addEventListener("click", () => {
    if (canvas) canvas.zoomBy(1.12);
  });
  document.getElementById("btnZoomOut").addEventListener("click", () => {
    if (canvas) canvas.zoomBy(1 / 1.12);
  });
  document.getElementById("zoomLabel").addEventListener("click", () => {
    if (canvas) canvas.setScale(1);
  });

  document.getElementById("btnCloseAssets").addEventListener("click", () => {
    assetsDrawer.classList.remove("open");
    setTool("select");
  });

  document.getElementById("btnCollapseAgent").addEventListener("click", () => {
    sideRight.classList.toggle("collapsed");
    workspace.classList.toggle("agent-collapsed");
  });

  document.getElementById("btnHomeSend").addEventListener("click", () => {
    const text = (document.getElementById("homePrompt").value || "").trim();
    const list = DCStore.listIndex();
    if (list[0]) {
      openProject(list[0].id).then(() => {
        if (text) {
          promptInput.value = text;
          sendPrompt(text);
        }
      });
    } else {
      openBlank();
    }
  });

  document.querySelectorAll(".tool-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tool = btn.dataset.tool;
      if (tool === "assets") {
        assetsDrawer.classList.toggle("open");
        setTool("assets", false);
        return;
      }
      assetsDrawer.classList.remove("open");
      setTool(tool);
      if (tool === "text" && canvas) {
        canvas.addNode({
          type: "text_note",
          x: 280 + Math.random() * 40,
          y: 160 + Math.random() * 40,
          w: 220,
          h: 100,
          text: "双击编辑备注（演示）",
        });
        setTool("select");
      } else if (tool === "frame" && canvas) {
        toast("画框工具：框选画布空白处即可多选");
        setTool("select");
      } else if (tool === "link") {
        toast("连线工具：拖拽节点端口即可连线");
      } else if (tool === "layout" && canvas && canvas.nodes.length) {
        autoLayout();
        setTool("select");
      } else if (tool === "gen" && canvas) {
        const sel = canvas.getSelectedNodes().filter((n) => n.type !== "text_note" && n.type !== "gen_node");
        let x = 420 + Math.random() * 60, y = 220 + Math.random() * 60;
        if (sel.length) {
          x = Math.max(...sel.map((n) => n.x + (n.w || 240))) + 110;
          y = sel.reduce((a, n) => a + n.y, 0) / sel.length;
        }
        const g = canvas.addNode({ type: "gen_node", x, y, w: 220, label: "生成节点" });
        sel.forEach((n) => canvas.addEdge(n.id, g.id, ""));
        canvas.renderNodes();
        toast(sel.length ? "已把选中的素材连到生成节点，点「生成」试试" : "把图片/视频/提示词右侧圆点拖到生成节点，再点「生成」");
        setTool("select");
      }
    });
  });

  function setTool(tool, updateActive = true) {
    activeTool = tool;
    if (!updateActive && tool === "assets") {
      document.querySelectorAll(".tool-btn").forEach((b) => {
        b.classList.toggle("active", b.dataset.tool === "assets" && assetsDrawer.classList.contains("open"));
      });
      return;
    }
    document.querySelectorAll(".tool-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.tool === tool);
    });
  }

  function autoLayout() {
    if (!canvas) return;
    const gapX = 280, gapY = 200;
    canvas.nodes.forEach((n, i) => {
      n.x = 120 + (i % 3) * gapX;
      n.y = 100 + Math.floor(i / 3) * gapY;
    });
    canvas.render();
    toast("已重新排布节点");
  }

  async function renderHome() {
    await DCStore.ensureSample();
    const list = DCStore.listIndex();
    const grid = document.getElementById("homeGrid");
    const quick = document.getElementById("quickStart");
    grid.innerHTML = "";
    quick.innerHTML = "";

    const quickItems = [
      { title: "中式茶饮品牌 VI 设计", cover: "assets/sample/style_ink.png" },
      { title: "IP 潮玩人物设定", cover: "assets/sample/char_girl.png" },
      { title: "宇宙迷航短片分镜", cover: "assets/sample/storyboard_1.png" },
      { title: "赛博都市海报", cover: "assets/sample/scene_city.png" },
      { title: "山海奇旅样例", cover: "assets/sample/cover.png" },
    ];
    quickItems.forEach((q, idx) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "quick-card";
      card.innerHTML = `<div class="qc-cover" style="background-image:url('${q.cover}')"></div>
        <div class="qc-body"><span>${escape(q.title)}</span><span class="arrow">→</span></div>`;
      card.onclick = () => {
        if (list[0]) openProject(list[0].id);
        else openBlank();
      };
      quick.appendChild(card);
    });

    const newBtn = document.createElement("button");
    newBtn.type = "button";
    newBtn.className = "home-card";
    newBtn.innerHTML = `<div class="cover new">＋</div><div class="body"><h3>新建项目</h3><p>打开空白演示画布</p></div>`;
    newBtn.onclick = () => openBlank();
    grid.appendChild(newBtn);

    for (const item of list) {
      const p = await DCStore.getProject(item.id);
      const cover = (p && p.cover) || "";
      const card = document.createElement("button");
      card.type = "button";
      card.className = "home-card";
      card.innerHTML = `<div class="cover" style="${cover ? `background-image:url('${cover.replace(/'/g, "%27")}')` : ""}"></div>
        <div class="body"><h3>${escape(item.name)}</h3>
        <p>${escape(item.description || "点击打开画布演示")}</p></div>`;
      card.onclick = () => openProject(item.id);
      grid.appendChild(card);
    }
  }

  function escape(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  async function openBlank() {
    project = {
      id: "blank",
      name: "未命名画布",
      media: [],
      rules: [],
      promptPresets: [{ id: "x", label: "示例（需教师配置）", text: "请先在教师端配置规则" }],
      guideSteps: [],
      initialNodes: [{ id: "n1", type: "text_note", x: 120, y: 120, w: 280, h: 120, text: "空白画布\n请从教师端导入或激活项目" }],
      initialEdges: [],
      agentWelcome: "当前为空白画布。请让教师在教师端配置素材与规则后重新打开。",
    };
    startWorkspace();
  }

  async function openProject(id) {
    project = await DCStore.getProject(id);
    if (!project) {
      toast("项目不存在");
      return;
    }
    DCStore.setActiveId(id);
    guideIndex = 0;
    startWorkspace();
  }

  function mediaSrc(mediaId) {
    const m = DCStore.mediaById(project, mediaId);
    return m ? m.src : "";
  }

  function startWorkspace() {
    homeView.classList.add("hidden");
    assetsDrawer.classList.remove("open");
    sideRight.classList.remove("collapsed");
    workspace.classList.remove("agent-collapsed");
    setTool("select");
    projTitle.textContent = project.name || "画布";
    if (canvas) {
      canvasHost.innerHTML = "";
    }
    canvas = new DreamCanvas(canvasHost, {
      getMediaSrc: mediaSrc,
      onSelect: (nodes) => renderLayers(nodes),
      onAction: (action, nodes) => runAction(action, nodes),
      getMediaType: (id) => { const m = DCStore.mediaById(project, id); return m ? m.type : null; },
      onNodeButton: (btn, id) => { if (btn === "generate") runGenNode(id); },
      onChange: () => renderLayers(canvas.getSelectedNodes()),
    });
    canvas.setGraph(project.initialNodes || [], project.initialEdges || []);
    renderAssets();
    renderLayers([]);
    renderChips();
    renderGuide();
    agentMsgs.innerHTML = "";
    addBot(project.agentWelcome || "你好，我是灵境 Agent。");
    toast("已进入画布：" + project.name);
  }

  function renderAssets() {
    assetList.innerHTML = "";
    const media = project.media || [];
    if (!media.length) {
      assetList.innerHTML = `<div class="empty">暂无素材</div>`;
      return;
    }
    // 教师在编排画布上摆出的输入素材排在前面
    const inputIds = new Set();
    for (const n of ((project.authorGraph && project.authorGraph.nodes) || [])) {
      if ((n.type === "image_node" || n.type === "video_node") && n.mediaId) inputIds.add(n.mediaId);
    }
    const labelOf = {};
    for (const n of ((project.authorGraph && project.authorGraph.nodes) || [])) if (n.mediaId && n.label) labelOf[n.mediaId] = n.label;
    const first = media.filter((m) => inputIds.has(m.id));
    const rest = media.filter((m) => !inputIds.has(m.id));
    const ordered = [];
    if (first.length) ordered.push({ group: "老师提供的素材" }, ...first);
    if (rest.length) ordered.push({ group: first.length ? "更多素材" : "素材" }, ...rest);
    for (const m of ordered) {
      if (m.group) {
        const g = document.createElement("div");
        g.className = "asset-group-label";
        g.textContent = m.group;
        assetList.appendChild(g);
        continue;
      }
      const el = document.createElement("div");
      el.className = "asset-item";
      const thumb = m.thumb || (m.type === "image" ? m.src : "");
      el.innerHTML = `${thumb ? `<img src="${thumb}" alt=""/>` : `<div class="thumb"></div>`}
        <div class="meta"><div class="n">${escape(labelOf[m.id] || m.name || m.id)}</div><div class="t">${m.type === "video" ? "视频" : "图片"}</div></div>`;
      el.title = "点击添加到画布";
      el.onclick = () => {
        const type = m.type === "video" ? "video_node" : "image_node";
        canvas.addNode({
          type,
          x: 320 + Math.random() * 80,
          y: 180 + Math.random() * 80,
          mediaId: m.id,
          label: labelOf[m.id] || m.name || m.id,
        });
      };
      assetList.appendChild(el);
    }
  }

  function renderLayers(selected) {
    const sel = new Set((selected || []).map((n) => n.id));
    layerList.innerHTML = "";
    for (const n of canvas ? canvas.nodes : []) {
      const el = document.createElement("div");
      el.className = "layer-item" + (sel.has(n.id) ? " active" : "");
      const name = n.label || n.text || n.type;
      el.innerHTML = `<span class="dot"></span><span>${escape(String(name).slice(0, 24))}</span>`;
      el.onclick = () => canvas.selectOnly(n.id);
      layerList.appendChild(el);
    }
  }

  function renderChips() {
    chipsEl.innerHTML = "";
    for (const p of project.promptPresets || []) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip";
      b.textContent = p.label || p.text.slice(0, 12);
      b.onclick = () => {
        promptInput.value = p.text;
        sendPrompt(p.text);
      };
      chipsEl.appendChild(b);
    }
  }

  function renderGuide() {
    const steps = project.guideSteps || [];
    if (!steps.length) {
      guideBar.classList.add("hidden");
      return;
    }
    guideBar.classList.remove("hidden");
    const s = steps[guideIndex] || steps[0];
    guideBar.querySelector(".g-title").textContent = s.title || "演示引导";
    guideBar.querySelector(".g-hint").textContent = s.hint || "";
    document.getElementById("guideStepLabel").textContent = `${guideIndex + 1}/${steps.length}`;
  }

  function addBot(text) {
    const d = document.createElement("div");
    d.className = "msg bot";
    d.textContent = text;
    agentMsgs.appendChild(d);
    agentMsgs.scrollTop = agentMsgs.scrollHeight;
  }
  function addUser(text) {
    const d = document.createElement("div");
    d.className = "msg user";
    d.textContent = text;
    agentMsgs.appendChild(d);
    agentMsgs.scrollTop = agentMsgs.scrollHeight;
  }
  function addSys(text) {
    const d = document.createElement("div");
    d.className = "msg sys";
    d.textContent = text;
    agentMsgs.appendChild(d);
    agentMsgs.scrollTop = agentMsgs.scrollHeight;
  }

  // ---------- 连线规则（教师编排） ----------
  function graphRules() {
    return project.graphRules || [];
  }
  function mName(id) {
    const m = DCStore.mediaById(project, id);
    if (!m) return id;
    for (const n of ((project.authorGraph && project.authorGraph.nodes) || [])) if (n.mediaId === id && n.label) return n.label;
    return m.name || id;
  }
  function fallbackOn() {
    return !!(project.settings && project.settings.demoFallback);
  }
  const isMediaNode = (n) => (n.type === "image_node" || n.type === "video_node") && n.mediaId;

  // 放置结果：inputs 为连线起点（素材节点 / 生成节点）
  async function placeGraphOutputs(rule, fromNodes, extraNote) {
    const src = fromNodes.length ? fromNodes : [];
    const baseX = src.length ? Math.max(...src.map((n) => n.x + (n.w || 240))) + 120 : 420;
    let baseY = src.length ? src.reduce((a, n) => a + n.y, 0) / src.length : 200;
    // 避开已有节点，防止结果叠在一起
    const hNeed = rule.outputs.length * 190;
    const hit = (y) => canvas.nodes.some((n) => n.x < baseX + 250 && n.x + (n.w || 240) > baseX && n.y < y + hNeed && n.y + (n.h || 160) > y);
    for (let i = 0; i < 40 && hit(baseY); i++) baseY += 60;
    addBot((extraNote ? extraNote + " " : "") + "收到，正在执行「" + rule.genType + "」…");
    await canvas.showGenerating(baseX, baseY, rule.delayMs || 2200);
    const created = [];
    rule.outputs.forEach((out, i) => {
      const m = DCStore.mediaById(project, out.mediaId);
      if (!m) return;
      const node = canvas.addNode({
        type: m.type === "video" ? "video_node" : "image_node",
        x: baseX,
        y: baseY + i * 190,
        mediaId: m.id,
        label: mName(m.id),
      });
      created.push(node);
      for (const f of src) canvas.addEdge(f.id, node.id, i === 0 ? rule.edgeLabel : "");
    });
    addBot("已完成「" + rule.name + "」，生成了 " + created.length + " 个结果。");
    return created;
  }

  // 尝试用连线规则生成；返回 true 表示已处理（成功、保底或已给提示）
  async function tryGraph(mediaIds, promptText, fromNodes, opts) {
    opts = opts || {};
    if (!graphRules().length) return false;
    const res = DCEngine.matchGraphRules(graphRules(), mediaIds, promptText, opts.match);
    if (res.status === "ok") {
      await placeGraphOutputs(res.rule, fromNodes);
      maybeAdvanceGuide(opts.kind || "graph", opts.action);
      return true;
    }
    if (opts.silentMiss) return false;
    if (res.closest && res.status === "near" && fallbackOn()) {
      await placeGraphOutputs(res.closest, fromNodes, "（演示保底）");
      maybeAdvanceGuide(opts.kind || "graph", opts.action);
      return true;
    }
    if (res.closest && res.status === "near") {
      addBot("这次没有生成成功。" + DCEngine.hintFor(res, mName));
      toast("试试按提示调整连线");
      return true;
    }
    return false;
  }

  function promptFromNodes(nodes) {
    return nodes.filter((n) => n.type === "prompt_node").map((n) => n.text || "").join(" ");
  }

  async function runGenNode(genId) {
    const g = canvas.nodes.find((n) => n.id === genId);
    if (!g) return;
    const ins = canvas.edges.filter((e) => e.to === genId).map((e) => canvas.nodes.find((n) => n.id === e.from)).filter(Boolean);
    const mediaIds = ins.filter(isMediaNode).map((n) => n.mediaId);
    let text = promptFromNodes(ins);
    const typed = promptInput.value.trim();
    if (typed) { text = (text + " " + typed).trim(); promptInput.value = ""; addUser(typed); }
    if (!ins.length && !text) {
      toast("先把图片 / 视频 / 提示词连到生成节点左侧的圆点");
      addBot("生成节点还没有输入。把素材右侧的圆点拖到生成节点上，再点「生成」。");
      return;
    }
    const handled = await tryGraph(mediaIds, text, [g], { kind: "graph", action: "generate" });
    if (handled) return;
    if (!mediaIds.length && text) {
      const rule = DCStore.matchRule(project, text);
      if (rule) { await runLegacyPrompt(rule, g); return; }
    }
    noMatch(mediaIds, text);
  }

  function noMatch(mediaIds, text) {
    const res = DCEngine.matchGraphRules(graphRules(), mediaIds, text, {});
    addBot(res.closest ? "暂时没有匹配的生成方式。" + DCEngine.hintFor(res, mName) : "未匹配到教师配置的生成规则。请使用下方快捷提示词。");
  }

  async function runLegacyPrompt(rule, anchor) {
    addBot("收到，正在为你生成…");
    const outX = anchor.x + (rule.outputs[0]?.offsetX || 280);
    const outY = anchor.y + (rule.outputs[0]?.offsetY || 0);
    await canvas.showGenerating(outX, outY, rule.delayMs || 1800);
    const created = [];
    for (const out of rule.outputs || []) {
      const m = DCStore.mediaById(project, out.mediaId);
      if (!m) continue;
      const node = canvas.addNode({
        type: out.type === "video" || m.type === "video" ? "video_node" : "image_node",
        x: anchor.x + (out.offsetX || 280),
        y: anchor.y + (out.offsetY || 0) + created.length * 30,
        mediaId: m.id,
        label: mName(m.id) || rule.edgeLabel || "生成结果",
      });
      created.push(node);
      if (rule.autoConnect !== false) {
        canvas.addEdge(anchor.id, node.id, rule.edgeLabel || "生成");
      }
    }
    addBot(`已完成「${rule.name || "生成"}」，在画布放置了 ${created.length} 个结果节点。`);
  }

  async function sendPrompt(forced) {
    const text = (forced != null ? forced : promptInput.value).trim();
    if (!text) return;
    promptInput.value = "";
    addUser(text);

    const selected = canvas.getSelectedNodes().filter(isMediaNode);
    const anchor = canvas.addNode({
      type: "prompt_node",
      x: 360 + canvas.nodes.length * 12,
      y: 140 + (canvas.nodes.length % 5) * 20,
      w: 220,
      h: 100,
      text,
      label: "提示词",
    });

    // 1) 选中了素材：素材 + 提示词 一起匹配连线规则（如链式：上一步图 + “推进”）
    if (selected.length) {
      anchor.x = Math.min(...selected.map((n) => n.x));
      anchor.y = Math.max(...selected.map((n) => n.y + (n.h || 160))) + 40;
      canvas.renderNodes();
      const ok = await tryGraph(selected.map((n) => n.mediaId), text, [...selected, anchor], { kind: "prompt", silentMiss: true });
      if (ok) return;
    }
    // 2) 旧版提示词规则（兼容）
    const rule = DCStore.matchRule(project, text);
    if (rule) {
      await runLegacyPrompt(rule, anchor);
      maybeAdvanceGuide("prompt");
      return;
    }
    // 3) 连线规则中的文生图（只有提示词输入）
    const res = DCEngine.matchGraphRules(graphRules(), [], text, {});
    if (res.status === "ok") {
      await placeGraphOutputs(res.rule, [anchor]);
      maybeAdvanceGuide("prompt");
      return;
    }
    // 4) 选中素材但提示词不完全对 → 保底或提示
    if (selected.length) {
      const near = DCEngine.matchGraphRules(graphRules(), selected.map((n) => n.mediaId), text, {});
      if (near.closest && near.status === "near" && fallbackOn()) {
        await placeGraphOutputs(near.closest, [...selected, anchor], "（演示保底）");
        maybeAdvanceGuide("prompt");
        return;
      }
      addBot("没有找到对应的生成方式。" + DCEngine.hintFor(near, mName));
      return;
    }
    const textOnly = graphRules().filter((r) => !r.slots.length);
    if (textOnly.length) {
      const kws = textOnly.map((r) => (r.prompt.keywords || [])[0] || r.prompt.exactText).filter(Boolean).slice(0, 4);
      addBot("未匹配到教师配置的生成规则。试试包含这些词：" + kws.join("、") + "，或点下方快捷提示词。若要用图片/视频生成，请先选中它们再输入。");
      return;
    }
    addBot("未匹配到教师配置的生成规则。请使用下方快捷提示词，或让教师补充关键词规则。");
  }

  async function runAction(action, nodes) {
    const mediaNodes = nodes.filter(isMediaNode);
    const mediaIds = mediaNodes.map((n) => n.mediaId);
    const typed = promptInput.value.trim();
    const text = (promptFromNodes(nodes) + " " + typed).trim();
    // 连线规则优先
    if (action === "generate" || action === "generate_video") {
      const match = action === "generate_video" ? { wantVideo: true } : {};
      if (typed) { addUser(typed); promptInput.value = ""; }
      const ok = await tryGraph(mediaIds, text, mediaNodes, { match, kind: "action", action, silentMiss: true });
      if (ok) return;
    } else {
      const ok = await tryGraph(mediaIds, text, mediaNodes, { match: { action }, kind: "action", action, silentMiss: true });
      if (ok) return;
    }
    const rule = action === "generate" ? null : DCStore.matchActionRule(project, action, mediaIds);
    if (!rule) {
      if (action === "generate" || action === "generate_video") {
        const ok = await tryGraph(mediaIds, text, mediaNodes, { match: action === "generate_video" ? { wantVideo: true } : {}, kind: "action", action });
        if (ok) return;
        noMatch(mediaIds, text);
        return;
      }
      toast("教师端未配置该操作：" + action);
      addSys("操作「" + action + "」暂无映射规则");
      return;
    }
    const src = nodes[0];
    addSys(`执行：${rule.name || action}`);
    const ox = (src?.x || 200) + (rule.outputs[0]?.offsetX || 300);
    const oy = (src?.y || 200) + (rule.outputs[0]?.offsetY || 0);
    await canvas.showGenerating(ox, oy, rule.delayMs || 1800);
    let last = null;
    for (const out of rule.outputs || []) {
      const m = DCStore.mediaById(project, out.mediaId);
      if (!m) continue;
      last = canvas.addNode({
        type: out.type === "video" || m.type === "video" ? "video_node" : "image_node",
        x: (src?.x || 200) + (out.offsetX || 300),
        y: (src?.y || 200) + (out.offsetY || 0),
        mediaId: m.id,
        label: mName(m.id) || rule.edgeLabel || action,
      });
      if (rule.autoConnect !== false && src) {
        canvas.addEdge(src.id, last.id, rule.edgeLabel || action);
      }
    }
    addBot(`「${rule.name || action}」完成。`);
    maybeAdvanceGuide("action", action);
  }

  function maybeAdvanceGuide(kind, action) {
    const steps = project.guideSteps || [];
    const cur = steps[guideIndex];
    if (!cur) return;
    const genLike = (a) => a === "generate" || a === "generate_video";
    if (kind === "prompt" && cur.presetId) {
      guideIndex = Math.min(guideIndex + 1, steps.length - 1);
      renderGuide();
    } else if ((kind === "action" || kind === "graph") && (cur.action === action || (genLike(cur.action) && genLike(action)))) {
      guideIndex = Math.min(guideIndex + 1, steps.length - 1);
      renderGuide();
    }
  }
})();
