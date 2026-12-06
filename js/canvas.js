/**
 * DreamCanvas infinite canvas engine
 * Nodes, bezier edges, pan/zoom, box select, ports for linking
 */
(function (global) {
  const NODE_W = 240;
  const NODE_H_IMG = 160;
  const NODE_H_PROMPT = 100;
  const NODE_H_NOTE = 110;
  const NODE_H_VIDEO = 160;

  function clamp(v, a, b) {
    return Math.max(a, Math.min(b, v));
  }

  class DreamCanvas {
    constructor(rootEl, opts) {
      this.root = rootEl;
      this.opts = Object.assign(
        {
          onSelect: () => {},
          onChange: () => {},
          onAction: () => {},
          readonly: false,
          getMediaSrc: (id) => "",
          getMediaType: (id) => null,
          onNodeButton: () => {},
          onDrop: null,
          onEdgeSelect: () => {},
          toolbarActions: null,
          mode: "student",
        },
        opts || {}
      );

      this.nodes = [];
      this.edges = [];
      this.selected = new Set();
      this.scale = 1;
      this.panX = 80;
      this.panY = 60;
      this._space = false;
      this._panning = false;
      this._dragging = false;
      this._linking = null;
      this._boxSel = null;
      this._dragStart = null;
      this._nodeDrag = null;
      this.selectedEdge = null;

      this._buildDOM();
      this._bind();
      this.render();
    }

    _buildDOM() {
      this.root.innerHTML = "";
      this.root.classList.add("dc-canvas-root");
      this.root.tabIndex = 0;

      this.viewport = document.createElement("div");
      this.viewport.className = "dc-viewport";
      this.world = document.createElement("div");
      this.world.className = "dc-world";
      this.svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      this.svg.classList.add("dc-edges");
      this.svg.setAttribute("width", "10000");
      this.svg.setAttribute("height", "10000");
      this.nodesLayer = document.createElement("div");
      this.nodesLayer.className = "dc-nodes";
      this.overlay = document.createElement("div");
      this.overlay.className = "dc-overlay";

      this.world.appendChild(this.svg);
      this.world.appendChild(this.nodesLayer);
      this.viewport.appendChild(this.world);
      this.root.appendChild(this.viewport);
      this.root.appendChild(this.overlay);

      this.toolbar = document.createElement("div");
      this.toolbar.className = "dc-node-toolbar hidden";
      this.root.appendChild(this.toolbar);
    }

    _bind() {
      this.root.addEventListener("wheel", (e) => {
        e.preventDefault();
        const rect = this.root.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const before = this.screenToWorld(mx, my);
        const factor = e.deltaY > 0 ? 0.92 : 1.08;
        this.scale = clamp(this.scale * factor, 0.08, 2.5);
        const after = this.screenToWorld(mx, my);
        this.panX += (after.x - before.x) * this.scale;
        this.panY += (after.y - before.y) * this.scale;
        this._applyTransform();
        this.opts.onChange({ type: "zoom", scale: this.scale });
      }, { passive: false });

      window.addEventListener("keydown", (e) => {
        if (e.code === "Space" && !e.repeat && !this._isTyping(e)) {
          this._space = true;
          this.root.classList.add("panning-cursor");
          e.preventDefault();
        }
        if ((e.key === "Delete" || e.key === "Backspace") && !this._isTyping(e)) {
          if (this.selectedEdge) this.deleteEdge(this.selectedEdge);
          else if (this.selected.size) this.deleteSelected();
        }
        if (e.key === "Escape") {
          this._linking = null;
          this.clearSelection();
          this.renderEdges();
        }
      });
      window.addEventListener("keyup", (e) => {
        if (e.code === "Space") {
          this._space = false;
          this.root.classList.remove("panning-cursor");
        }
      });

      this.viewport.addEventListener("pointerdown", (e) => this._onPointerDown(e));
      this.root.addEventListener("dragover", (e) => {
        if (!this.opts.onDrop) return;
        e.preventDefault();
        this.root.classList.add("drop-hover");
      });
      this.root.addEventListener("dragleave", () => this.root.classList.remove("drop-hover"));
      this.root.addEventListener("drop", (e) => {
        this.root.classList.remove("drop-hover");
        if (!this.opts.onDrop) return;
        e.preventDefault();
        const rect = this.root.getBoundingClientRect();
        this.opts.onDrop(e, this.screenToWorld(e.clientX - rect.left, e.clientY - rect.top));
      });
      window.addEventListener("pointermove", (e) => this._onPointerMove(e));
      window.addEventListener("pointerup", (e) => this._onPointerUp(e));
    }

    _isTyping(e) {
      const t = e.target;
      return t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
    }

    screenToWorld(sx, sy) {
      return {
        x: (sx - this.panX) / this.scale,
        y: (sy - this.panY) / this.scale,
      };
    }

    worldToScreen(wx, wy) {
      return { x: wx * this.scale + this.panX, y: wy * this.scale + this.panY };
    }

    _applyTransform() {
      this.world.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.scale})`;
      const zoomEl = document.getElementById("zoomLabel");
      if (zoomEl) zoomEl.textContent = Math.round(this.scale * 100) + "%";
      this._positionToolbar();
    }

    setGraph(nodes, edges) {
      this.nodes = (nodes || []).map((n) => Object.assign({}, n));
      this.edges = (edges || []).map((e) => Object.assign({}, e));
      this.selected.clear();
      this.render();
    }

    getGraph() {
      return {
        nodes: this.nodes.map((n) => Object.assign({}, n)),
        edges: this.edges.map((e) => Object.assign({}, e)),
      };
    }

    addNode(node) {
      const n = Object.assign(
        {
          id: "n_" + Math.random().toString(36).slice(2, 9),
          x: 100,
          y: 100,
          w: NODE_W,
          h: NODE_H_IMG,
          type: "image_node",
          label: "",
          text: "",
          mediaId: null,
        },
        node
      );
      if (!n.h) {
        if (n.type === "prompt_node") n.h = NODE_H_PROMPT;
        else if (n.type === "text_note") n.h = NODE_H_NOTE;
        else if (n.type === "video_node") n.h = NODE_H_VIDEO;
        else n.h = NODE_H_IMG;
      }
      if (!n.w) n.w = n.type === "text_note" ? 260 : NODE_W;
      this.nodes.push(n);
      this.renderNodes();
      this.selectOnly(n.id);
      this.opts.onChange({ type: "add", node: n });
      return n;
    }

    addEdge(from, to, label) {
      if (from === to) return null;
      if (this.edges.some((e) => e.from === from && e.to === to)) return null;
      const edge = {
        id: "e_" + Math.random().toString(36).slice(2, 9),
        from,
        to,
        label: label || "",
      };
      this.edges.push(edge);
      this.renderEdges();
      this.opts.onChange({ type: "edge", edge });
      return edge;
    }

    deleteEdge(id) {
      this.edges = this.edges.filter((e) => e.id !== id);
      this.selectedEdge = null;
      this.renderEdges();
      this.opts.onEdgeSelect(null);
      this.opts.onChange({ type: "delete-edge" });
    }

    selectEdge(id) {
      this.selectedEdge = id;
      this.selected.clear();
      this.toolbar.classList.add("hidden");
      this.renderNodes();
      this.renderEdges();
      this.opts.onSelect([]);
      this.opts.onEdgeSelect(this.edges.find((e) => e.id === id) || null);
    }

    updateNode(id, patch) {
      const n = this.nodes.find((x) => x.id === id);
      if (!n) return null;
      Object.assign(n, patch);
      this.renderNodes();
      this.renderEdges();
      this.opts.onChange({ type: "update", node: n });
      return n;
    }

    fitToContent(pad) {
      if (!this.nodes.length) return;
      pad = pad == null ? 60 : pad;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const n of this.nodes) {
        minX = Math.min(minX, n.x); minY = Math.min(minY, n.y);
        maxX = Math.max(maxX, n.x + (n.w || NODE_W)); maxY = Math.max(maxY, n.y + (n.h || NODE_H_IMG));
      }
      const rect = this.root.getBoundingClientRect();
      const sw = Math.max(200, rect.width - pad * 2), sh = Math.max(200, rect.height - pad * 2);
      this.scale = clamp(Math.min(sw / (maxX - minX || 1), sh / (maxY - minY || 1), 1.1), 0.15, 1.5);
      this.panX = (rect.width - (maxX - minX) * this.scale) / 2 - minX * this.scale;
      this.panY = (rect.height - (maxY - minY) * this.scale) / 2 - minY * this.scale;
      this._applyTransform();
      this.opts.onChange({ type: "zoom", scale: this.scale });
    }

    deleteSelected() {
      if (this.opts.readonly) return;
      const ids = new Set(this.selected);
      this.nodes = this.nodes.filter((n) => !ids.has(n.id));
      this.edges = this.edges.filter((e) => !ids.has(e.from) && !ids.has(e.to));
      this.selected.clear();
      this.toolbar.classList.add("hidden");
      this.render();
      this.opts.onSelect([]);
      this.opts.onChange({ type: "delete" });
    }

    clearSelection() {
      this.selected.clear();
      if (this.selectedEdge) {
        this.selectedEdge = null;
        this.renderEdges();
        this.opts.onEdgeSelect(null);
      }
      this.renderNodes();
      this.toolbar.classList.add("hidden");
      this.opts.onSelect([]);
    }

    selectOnly(id) {
      this.selected.clear();
      if (this.selectedEdge) { this.selectedEdge = null; this.renderEdges(); this.opts.onEdgeSelect(null); }
      this.selected.add(id);
      this.renderNodes();
      this._showToolbar();
      this.opts.onSelect(this.getSelectedNodes());
    }

    getSelectedNodes() {
      return this.nodes.filter((n) => this.selected.has(n.id));
    }

    render() {
      this._applyTransform();
      this.renderNodes();
      this.renderEdges();
    }

    renderNodes() {
      this.nodesLayer.innerHTML = "";
      for (const n of this.nodes) {
        const el = document.createElement("div");
        el.className = "dc-node type-" + n.type + (this.selected.has(n.id) ? " selected" : "");
        el.dataset.id = n.id;
        el.style.left = n.x + "px";
        el.style.top = n.y + "px";
        el.style.width = (n.w || NODE_W) + "px";

        const portL = document.createElement("div");
        portL.className = "dc-port left";
        portL.dataset.port = "in";
        const portR = document.createElement("div");
        portR.className = "dc-port right";
        portR.dataset.port = "out";

        let body = "";
        if (n.type === "image_node" || n.type === "video_node") {
          const src = n.mediaId ? this.opts.getMediaSrc(n.mediaId) : n.src || "";
          const isVid = n.type === "video_node" || (src && /\.(mp4|webm)(\?|$)/i.test(src) && !src.startsWith("data:image"));
          const label = n.label || (n.type === "video_node" ? "视频" : "图片");
          if (isVid || n.type === "video_node") {
            body = `<div class="dc-node-media video">
              ${src ? `<video src="${src}" muted loop playsinline></video>` : `<div class="ph">视频</div>`}
              <div class="dc-badge video">VIDEO</div>
              <div class="dc-node-caption">${escapeHtml(label)}</div>
            </div>`;
          } else {
            body = `<div class="dc-node-media">
              ${src ? `<img src="${src}" alt="" draggable="false"/>` : `<div class="ph">图片</div>`}
              <div class="dc-badge">IMAGE</div>
              <div class="dc-node-caption">${escapeHtml(label)}</div>
            </div>`;
          }
        } else if (n.type === "prompt_node") {
          const kw = this.opts.mode === "teacher" && n.matchMode !== "none"
            ? (n.matchMode === "exact" ? `<div class="dc-prompt-kw">匹配：精确全文</div>`
              : `<div class="dc-prompt-kw">关键词：${escapeHtml((Array.isArray(n.keywords) ? n.keywords.join("、") : (n.keywords || "")) || "（整句）")}</div>`)
            : "";
          const chip = this.opts.mode === "teacher" && n.asChip ? `<span class="dc-chip-flag">快捷芯片</span>` : "";
          body = `<div class="dc-node-prompt">
            <div class="dc-badge prompt">PROMPT</div>${chip}
            <div class="dc-prompt-text">${escapeHtml(n.text || n.label || "")}</div>${kw}
          </div>`;
        } else if (n.type === "result_node") {
          body = this._renderResultNode(n);
        } else if (n.type === "gen_node") {
          body = `<div class="dc-node-gen">
            <div class="dc-gen-head"><span class="dc-badge gen">生成</span><span>${escapeHtml(n.label || "生成节点")}</span></div>
            <div class="dc-gen-tip">把图片 / 视频 / 提示词连到左侧圆点，再点生成</div>
            <div class="dc-gen-inputs">已连接 ${this.edges.filter((e) => e.to === n.id).length} 个输入</div>
            <button type="button" class="dc-gen-btn" data-node-btn="generate">✦ 生成</button>
          </div>`;
        } else {
          body = `<div class="dc-node-note">
            <div class="dc-badge note">NOTE</div>
            <div class="dc-note-text">${escapeHtml(n.text || "").replace(/\n/g, "<br/>")}</div>
          </div>`;
        }

        el.innerHTML = body;
        el.appendChild(portL);
        el.appendChild(portR);

        el.addEventListener("pointerdown", (e) => {
          if (e.target.classList.contains("dc-port")) {
            e.stopPropagation();
            e.preventDefault();
            this._startLink(n.id, e, e.target.dataset.port);
            return;
          }
          const nb = e.target.closest("[data-node-btn]");
          if (nb) {
            e.stopPropagation();
            return;
          }
          e.stopPropagation();
          if (this._space || e.button === 1) return;
          if (!e.shiftKey && !this.selected.has(n.id)) this.selectOnly(n.id);
          else if (e.shiftKey) {
            if (this.selected.has(n.id)) this.selected.delete(n.id);
            else this.selected.add(n.id);
            this.renderNodes();
            this._showToolbar();
            this.opts.onSelect(this.getSelectedNodes());
          }
          this._nodeDrag = {
            ids: [...this.selected],
            startX: e.clientX,
            startY: e.clientY,
            origins: Object.fromEntries(
              this.nodes.filter((x) => this.selected.has(x.id)).map((x) => [x.id, { x: x.x, y: x.y }])
            ),
          };
          el.setPointerCapture(e.pointerId);
        });

        // hover play video
        const vid = el.querySelector("video");
        if (vid) {
          el.addEventListener("mouseenter", () => vid.play().catch(() => {}));
          el.addEventListener("mouseleave", () => { vid.pause(); vid.currentTime = 0; });
        }

        el.querySelectorAll("[data-node-btn]").forEach((b) => {
          b.addEventListener("click", (ev) => {
            ev.stopPropagation();
            this.opts.onNodeButton(b.dataset.nodeBtn, n.id, ev);
          });
        });

        this.nodesLayer.appendChild(el);
        if (el.offsetHeight > 0) n.h = el.offsetHeight;
      }
      this._positionToolbar();
    }

    renderEdges() {
      const ns = Object.fromEntries(this.nodes.map((n) => [n.id, n]));
      let html = "";
      for (const e of this.edges) {
        const a = ns[e.from], b = ns[e.to];
        if (!a || !b) continue;
        const x1 = a.x + (a.w || NODE_W);
        const y1 = a.y + (a.h || NODE_H_IMG) / 2;
        const x2 = b.x;
        const y2 = b.y + (b.h || NODE_H_IMG) / 2;
        const dx = Math.max(60, Math.abs(x2 - x1) * 0.45);
        const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
        const sel = this.selectedEdge === e.id ? " selected" : "";
        html += `<path class="dc-edge${sel}" d="${d}" />`;
        html += `<path class="dc-edge-hit" data-edge="${e.id}" d="${d}" />`;
        if (e.label) {
          const mx = (x1 + x2) / 2;
          const my = (y1 + y2) / 2 - 8;
          html += `<text class="dc-edge-label" x="${mx}" y="${my}">${escapeHtml(e.label)}</text>`;
        }
      }
      if (this._linking && this._linking.curr) {
        const a = ns[this._linking.from];
        if (a) {
          const x1 = a.x + (a.w || NODE_W);
          const y1 = a.y + (a.h || NODE_H_IMG) / 2;
          const x2 = this._linking.curr.x;
          const y2 = this._linking.curr.y;
          const dx = Math.max(60, Math.abs(x2 - x1) * 0.45);
          const d = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
          html += `<path class="dc-edge draft" d="${d}" />`;
        }
      }
      this.svg.innerHTML = html;
    }

    _renderResultNode(n) {
      const outs = (n.outputs || []).filter(Boolean);
      const first = outs[0];
      const src = first ? this.opts.getMediaSrc(first) : "";
      const isVid = first && this.opts.getMediaType(first) === "video";
      const preview = !first
        ? `<div class="ph upload" data-node-btn="upload">＋ 上传结果图片 / 视频</div>`
        : isVid
          ? `<video src="${src}" muted loop playsinline></video>`
          : `<img src="${src}" alt="" draggable="false"/>`;
      const inCount = this.edges.filter((e) => e.to === n.id).length;
      const typeLabel = n._typeLabel || (n.genType && n.genType !== "auto" ? (n.genType === "custom" ? (n.customType || "自定义") : n.genType) : "自动识别");
      const warn = n._warn ? `<div class="dc-result-warn">⚠ ${escapeHtml(n._warn)}</div>` : "";
      return `<div class="dc-node-result">
        <div class="dc-result-head">
          <span class="dc-badge result">结果</span>
          <span class="dc-result-type">${escapeHtml(typeLabel)}</span>
        </div>
        <div class="dc-node-media">${preview}
          ${outs.length > 1 ? `<div class="dc-badge more">+${outs.length - 1}</div>` : ""}
          ${first ? `<div class="dc-node-caption">${escapeHtml(n.label || "结果")}</div>` : ""}
        </div>
        <div class="dc-result-foot">输入 ${inCount} 条连线 · 输出 ${outs.length} 个</div>${warn}
      </div>`;
    }

    _startLink(fromId, e, port) {
      const rect = this.root.getBoundingClientRect();
      const w = this.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
      this._linking = { from: fromId, curr: w, reverse: port === "in" };
      this.renderEdges();
    }

    _onPointerDown(e) {
      if (e.target.closest(".dc-node") || e.target.closest(".dc-node-toolbar")) return;
      const hit = e.target.closest && e.target.closest("[data-edge]");
      if (hit && e.button === 0 && !this._space) {
        e.preventDefault();
        this.selectEdge(hit.getAttribute("data-edge"));
        return;
      }
      const rect = this.root.getBoundingClientRect();
      if (this._space || e.button === 1 || e.button === 2) {
        this._panning = true;
        this._dragStart = { x: e.clientX, y: e.clientY, panX: this.panX, panY: this.panY };
        e.preventDefault();
        return;
      }
      if (e.button === 0) {
        // box select
        this.clearSelection();
        const w = this.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
        this._boxSel = { x0: w.x, y0: w.y, x1: w.x, y1: w.y };
        this._drawBox();
      }
    }

    _onPointerMove(e) {
      if (this._panning && this._dragStart) {
        this.panX = this._dragStart.panX + (e.clientX - this._dragStart.x);
        this.panY = this._dragStart.panY + (e.clientY - this._dragStart.y);
        this._applyTransform();
        return;
      }
      if (this._nodeDrag) {
        const dx = (e.clientX - this._nodeDrag.startX) / this.scale;
        const dy = (e.clientY - this._nodeDrag.startY) / this.scale;
        for (const id of this._nodeDrag.ids) {
          const n = this.nodes.find((x) => x.id === id);
          const o = this._nodeDrag.origins[id];
          if (n && o) {
            n.x = o.x + dx;
            n.y = o.y + dy;
          }
        }
        this.renderNodes();
        this.renderEdges();
        return;
      }
      if (this._linking) {
        const rect = this.root.getBoundingClientRect();
        this._linking.curr = this.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
        this.renderEdges();
        return;
      }
      if (this._boxSel) {
        const rect = this.root.getBoundingClientRect();
        const w = this.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
        this._boxSel.x1 = w.x;
        this._boxSel.y1 = w.y;
        this._drawBox();
      }
    }

    _onPointerUp(e) {
      if (this._panning) {
        this._panning = false;
        this._dragStart = null;
        return;
      }
      if (this._nodeDrag) {
        this._nodeDrag = null;
        this.opts.onChange({ type: "move" });
        return;
      }
      if (this._linking) {
        const el = document.elementFromPoint(e.clientX, e.clientY);
        const nodeEl = el && el.closest(".dc-node");
        if (nodeEl) {
          const toId = nodeEl.dataset.id;
          if (this._linking.reverse) this.addEdge(toId, this._linking.from, "");
          else this.addEdge(this._linking.from, toId, "");
          this.renderNodes();
        }
        this._linking = null;
        this.renderEdges();
        return;
      }
      if (this._boxSel) {
        const b = this._boxSel;
        const minX = Math.min(b.x0, b.x1), maxX = Math.max(b.x0, b.x1);
        const minY = Math.min(b.y0, b.y1), maxY = Math.max(b.y0, b.y1);
        this.selected.clear();
        for (const n of this.nodes) {
          const nx2 = n.x + (n.w || NODE_W);
          const ny2 = n.y + (n.h || NODE_H_IMG);
          if (n.x < maxX && nx2 > minX && n.y < maxY && ny2 > minY) {
            this.selected.add(n.id);
          }
        }
        this._boxSel = null;
        this.overlay.innerHTML = "";
        this.renderNodes();
        this._showToolbar();
        this.opts.onSelect(this.getSelectedNodes());
      }
    }

    _drawBox() {
      if (!this._boxSel) return;
      const b = this._boxSel;
      const x = Math.min(b.x0, b.x1) * this.scale + this.panX;
      const y = Math.min(b.y0, b.y1) * this.scale + this.panY;
      const w = Math.abs(b.x1 - b.x0) * this.scale;
      const h = Math.abs(b.y1 - b.y0) * this.scale;
      this.overlay.innerHTML = `<div class="dc-boxsel" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"></div>`;
    }

    _showToolbar() {
      const nodes = this.getSelectedNodes();
      const mediaNodes = nodes.filter((n) => n.type === "image_node" || n.type === "video_node");
      if (!mediaNodes.length) {
        this.toolbar.classList.add("hidden");
        return;
      }
      const custom = this.opts.toolbarActions ? this.opts.toolbarActions(nodes) : null;
      if (custom && !custom.length) {
        this.toolbar.classList.add("hidden");
        return;
      }
      const actions = custom || [
        { id: "generate", label: "✦ 生成" },
        { id: "inpaint", label: "局部重绘" },
        { id: "erase", label: "消除" },
        { id: "matting", label: "抠图" },
        { id: "outpaint", label: "扩图" },
        { id: "upscale", label: "超清" },
        { id: "generate_video", label: "生成视频" },
      ];
      this.toolbar.innerHTML = actions
        .map((a) => `<button type="button" data-action="${a.id}">${a.label}</button>`)
        .join("");
      this.toolbar.classList.remove("hidden");
      this.toolbar.querySelectorAll("button").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          this.opts.onAction(btn.dataset.action, this.getSelectedNodes());
        });
      });
      this._positionToolbar();
    }

    _positionToolbar() {
      const nodes = this.getSelectedNodes().filter((n) => n.type === "image_node" || n.type === "video_node");
      if (!nodes.length || this.toolbar.classList.contains("hidden")) return;
      let minX = Infinity, minY = Infinity, maxX = -Infinity;
      for (const n of nodes) {
        minX = Math.min(minX, n.x);
        minY = Math.min(minY, n.y);
        maxX = Math.max(maxX, n.x + (n.w || NODE_W));
      }
      const mid = this.worldToScreen((minX + maxX) / 2, minY);
      this.toolbar.style.left = mid.x + "px";
      this.toolbar.style.top = mid.y - 48 + "px";
      this.toolbar.style.transform = "translateX(-50%)";
    }

    zoomBy(factor, cx, cy) {
      const rect = this.root.getBoundingClientRect();
      const mx = cx != null ? cx : rect.width / 2;
      const my = cy != null ? cy : rect.height / 2;
      const before = this.screenToWorld(mx, my);
      this.scale = clamp(this.scale * factor, 0.08, 2.5);
      const after = this.screenToWorld(mx, my);
      this.panX += (after.x - before.x) * this.scale;
      this.panY += (after.y - before.y) * this.scale;
      this._applyTransform();
      this.opts.onChange({ type: "zoom", scale: this.scale });
    }

    setScale(scale) {
      const rect = this.root.getBoundingClientRect();
      const before = this.screenToWorld(rect.width / 2, rect.height / 2);
      this.scale = clamp(scale, 0.08, 2.5);
      const after = this.screenToWorld(rect.width / 2, rect.height / 2);
      this.panX += (after.x - before.x) * this.scale;
      this.panY += (after.y - before.y) * this.scale;
      this._applyTransform();
      this.opts.onChange({ type: "zoom", scale: this.scale });
    }

    focusWorld(x, y) {
      const rect = this.root.getBoundingClientRect();
      this.panX = rect.width / 2 - x * this.scale;
      this.panY = rect.height / 2 - y * this.scale;
      this._applyTransform();
    }

    showGenerating(atX, atY, ms) {
      const el = document.createElement("div");
      el.className = "dc-generating";
      el.style.left = atX + "px";
      el.style.top = atY + "px";
      el.innerHTML = `<div class="dc-spinner"></div><div>灵境生成中…</div>`;
      this.nodesLayer.appendChild(el);
      return new Promise((resolve) => {
        setTimeout(() => {
          el.remove();
          resolve();
        }, ms || 1800);
      });
    }
  }

  function escapeHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  global.DreamCanvas = DreamCanvas;
  global.DCEscape = escapeHtml;
})(window);
