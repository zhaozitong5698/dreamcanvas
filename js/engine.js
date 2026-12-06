/**
 * 灵境画布 · 连线编排规则引擎（教师画布 → 学生匹配）
 * 纯逻辑，无 DOM 依赖：浏览器与 node 均可加载。
 */
(function (global) {
  const GEN_TYPES = [
    { id: "auto", label: "自动识别" },
    { id: "文生图", label: "文生图" },
    { id: "图生图", label: "图生图" },
    { id: "多图生图", label: "多图生图" },
    { id: "单图生视频", label: "单图生视频" },
    { id: "多图生视频", label: "多图生视频" },
    { id: "图+视频生视频", label: "图+视频生视频" },
    { id: "视频生视频", label: "视频生视频" },
    { id: "文生视频", label: "文生视频" },
    { id: "局部重绘", label: "局部重绘" },
    { id: "扩图", label: "扩图" },
    { id: "超清", label: "超清" },
    { id: "抠图", label: "抠图" },
    { id: "消除", label: "消除" },
    { id: "custom", label: "自定义…" },
  ];

  // 工具栏动作 → 可匹配的生成类型
  const ACTION_TYPES = {
    upscale: ["超清"],
    inpaint: ["局部重绘"],
    outpaint: ["扩图"],
    matting: ["抠图"],
    erase: ["消除"],
  };

  function splitKeywords(s) {
    if (Array.isArray(s)) return s.map((x) => String(x).trim()).filter(Boolean);
    return String(s || "").split(/[,，、\s]+/).map((x) => x.trim()).filter(Boolean);
  }

  function mediaTypeOf(media, id) {
    const m = (media || []).find((x) => x.id === id);
    return m ? m.type : null;
  }

  function inferGenType(slots, hasPrompt, outType) {
    let img = 0, vid = 0;
    for (const s of slots) {
      if (s.mediaType === "video") vid++;
      else img++;
    }
    const outVideo = outType === "video";
    if (!img && !vid) return outVideo ? "文生视频" : "文生图";
    if (img && vid) return outVideo ? "图+视频生视频" : "图+视频生图";
    if (vid && !img) return outVideo ? "视频生视频" : "视频生图";
    if (img === 1) return outVideo ? "单图生视频" : "图生图";
    return outVideo ? "多图生视频" : "多图生图";
  }

  /**
   * graph: { nodes, edges }, media: project.media
   * returns { rules, warnings: [{nodeId, msg}], chips: [{id,label,text,fromNode}] }
   */
  function compileGraph(graph, media) {
    const nodes = (graph && graph.nodes) || [];
    const edges = (graph && graph.edges) || [];
    const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
    const rules = [];
    const warnings = [];
    const chips = [];

    for (const n of nodes) {
      if (n.type === "prompt_node" && n.asChip && (n.text || "").trim()) {
        chips.push({ id: "chip_" + n.id, label: (n.chipLabel || n.text).slice(0, 14), text: n.text.trim(), fromNode: n.id });
      }
    }

    for (const r of nodes.filter((x) => x.type === "result_node")) {
      const incoming = edges.filter((e) => e.to === r.id).map((e) => byId[e.from]).filter(Boolean);
      const slots = [];
      const prompts = [];
      for (const src of incoming) {
        if ((src.type === "image_node" || src.type === "video_node") && src.mediaId) {
          slots.push({
            kind: "media",
            nodeId: src.id,
            label: src.label || src.mediaId,
            mediaIds: [src.mediaId],
            mediaType: mediaTypeOf(media, src.mediaId) || (src.type === "video_node" ? "video" : "image"),
          });
        } else if (src.type === "result_node") {
          const outs = (src.outputs || []).filter(Boolean);
          if (!outs.length) {
            warnings.push({ nodeId: r.id, msg: "上游结果节点「" + (src.label || "未命名") + "」还没有上传结果" });
            continue;
          }
          slots.push({
            kind: "result",
            nodeId: src.id,
            label: src.label || "上一步结果",
            mediaIds: outs.slice(),
            mediaType: mediaTypeOf(media, outs[0]) || "image",
          });
        } else if (src.type === "prompt_node") {
          prompts.push(src);
        }
      }
      // 结果节点自身也可以写关键词
      const prompt = { mode: "none", keywords: [], exactText: "", text: "" };
      const kw = [];
      for (const p of prompts) {
        const mode = p.matchMode || "contains";
        prompt.text = prompt.text ? prompt.text + " / " + (p.text || "") : (p.text || "");
        if (mode === "exact" && (p.text || "").trim()) {
          prompt.mode = "exact";
          prompt.exactText = p.text.trim();
        } else if (mode === "contains") {
          const k = splitKeywords(p.keywords);
          if (k.length) kw.push(...k);
          else if ((p.text || "").trim()) kw.push(p.text.trim());
        }
      }
      kw.push(...splitKeywords(r.keywords));
      if (prompt.mode !== "exact" && kw.length) {
        prompt.mode = "contains";
        prompt.keywords = [...new Set(kw)];
      }
      const outputs = (r.outputs || []).filter(Boolean).map((id) => ({ mediaId: id, type: mediaTypeOf(media, id) || "image" }));
      if (!outputs.length) {
        warnings.push({ nodeId: r.id, msg: "还没有上传结果素材（右侧「上传结果」）" });
        continue;
      }
      if (!slots.length && prompt.mode === "none") {
        warnings.push({ nodeId: r.id, msg: "没有任何输入：请把素材或提示词节点连到这个结果节点" });
        continue;
      }
      let genType = r.genType || "auto";
      if (genType === "custom") genType = (r.customType || "").trim() || "自定义";
      if (genType === "auto") genType = inferGenType(slots, prompt.mode !== "none", outputs[0].type);
      rules.push({
        id: "g_" + r.id,
        nodeId: r.id,
        name: r.label || genType,
        genType,
        slots,
        prompt,
        outputs,
        delayMs: +r.delayMs || 2200,
        edgeLabel: genType,
      });
    }
    // 链式：标注依赖
    for (const rule of rules) {
      rule.dependsOn = rule.slots.filter((s) => s.kind === "result").map((s) => "g_" + s.nodeId);
    }
    return { rules, warnings, chips };
  }

  function promptStatus(rule, text) {
    const t = (text || "").trim();
    const p = rule.prompt || { mode: "none" };
    if (p.mode === "none") return "neutral";
    if (p.mode === "exact") return t && t === p.exactText ? "ok" : "miss";
    if (p.mode === "contains") return t && (p.keywords || []).some((k) => k && t.includes(k)) ? "ok" : "miss";
    return "neutral";
  }

  function assignSlots(slots, mediaIds) {
    const pool = mediaIds.slice();
    let matched = 0;
    const missing = [];
    for (const s of slots) {
      const idx = pool.findIndex((id) => s.mediaIds.includes(id));
      if (idx >= 0) {
        pool.splice(idx, 1);
        matched++;
      } else missing.push(s);
    }
    return { matched, missing, extra: pool };
  }

  /**
   * rules: compiled graph rules
   * mediaIds: 学生输入的素材 id（顺序无关，可重复）
   * opts: { action, wantVideo }
   * returns { rule, status: 'ok'|'near'|'none', closest, missing, extra, promptState }
   */
  function matchGraphRules(rules, mediaIds, promptText, opts) {
    opts = opts || {};
    const ids = (mediaIds || []).filter(Boolean);
    let cands = (rules || []).slice();
    if (opts.action && ACTION_TYPES[opts.action]) {
      cands = cands.filter((r) => ACTION_TYPES[opts.action].includes(r.genType));
    }
    if (opts.wantVideo) {
      cands = cands.filter((r) => r.outputs.some((o) => o.type === "video"));
    }
    const scored = cands.map((r) => {
      const a = assignSlots(r.slots, ids);
      const k = r.slots.length;
      const full = a.matched === k && a.extra.length === 0;
      const ps = promptStatus(r, promptText);
      let score = a.matched * 10 - a.missing.length * 6 - a.extra.length * 4;
      if (full) score += 100;
      if (ps === "ok") score += 25;
      else if (ps === "miss") score -= 15;
      if (k === 0 && ids.length) score -= 50; // 文生图规则不该吃掉带图输入
      if (k > 0 && a.matched === 0) score -= 30;
      return { r, a, full, ps, score };
    });
    scored.sort((x, y) => y.score - x.score);
    const exact = scored.find((s) => s.full && s.ps !== "miss" && (s.r.slots.length > 0 || s.ps === "ok"));
    if (exact) {
      return { rule: exact.r, status: "ok", closest: exact.r, missing: [], extra: [], promptState: exact.ps };
    }
    const best = scored[0];
    if (!best || best.score < -20) return { rule: null, status: "none", closest: best ? best.r : null, missing: best ? best.a.missing : [], extra: best ? best.a.extra : [], promptState: best ? best.ps : "neutral" };
    return { rule: null, status: "near", closest: best.r, missing: best.a.missing, extra: best.a.extra, promptState: best.ps };
  }

  function describeSlot(slot, mediaName) {
    if (slot.kind === "result") return "「" + mediaName(slot.mediaIds[0]) + "」（上一步「" + slot.label + "」的结果）";
    const kind = slot.mediaType === "video" ? "视频" : "图";
    return kind + "「" + (slot.label || mediaName(slot.mediaIds[0])) + "」";
  }

  function summarizeRule(rule, mediaName) {
    mediaName = mediaName || ((x) => x);
    const parts = rule.slots.map((s) => describeSlot(s, mediaName));
    const p = rule.prompt || {};
    if (p.mode === "exact") parts.push("提示词“" + p.exactText + "”（精确）");
    else if (p.mode === "contains") parts.push("提示词（含：" + p.keywords.join(" / ") + "）");
    const outs = rule.outputs.map((o) => (o.type === "video" ? "视频" : "图") + "「" + mediaName(o.mediaId) + "」");
    return "输入：" + (parts.join(" + ") || "无") + " → 输出：" + outs.join("、") + "（" + rule.genType + "）";
  }

  function hintFor(result, mediaName) {
    mediaName = mediaName || ((x) => x);
    const r = result.closest;
    if (!r) return "教师还没有配置可用的生成规则。";
    const need = r.slots.map((s) => describeSlot(s, mediaName));
    let msg = "最接近的玩法是「" + r.name + "」：";
    if (need.length) msg += "试试连接 " + need.join(" + ");
    if (r.prompt.mode === "contains") msg += (need.length ? "，并" : "") + "输入包含「" + r.prompt.keywords.slice(0, 3).join("/") + "」的提示词";
    if (r.prompt.mode === "exact") msg += (need.length ? "，并" : "") + "输入提示词“" + r.prompt.exactText + "”";
    if (result.extra && result.extra.length) msg += "（多连了 " + result.extra.length + " 个素材）";
    return msg + "。";
  }

  const api = { GEN_TYPES, ACTION_TYPES, compileGraph, matchGraphRules, summarizeRule, hintFor, inferGenType, splitKeywords, promptStatus };
  global.DCEngine = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
