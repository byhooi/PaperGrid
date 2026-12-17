(function (grid) {
  'use strict';

  const storageKey = 'papergrid.config.v1';
  const templatesKey = 'papergrid.templates.v1';
  const landscapeLayouts = { 300: { cols: 25, rows: 12 }, 400: { cols: 25, rows: 16 } };
  const element = identifier => document.getElementById(identifier);
  const control = key => element(key === 'lineColor' ? 'lineColorPicker' : key);
  let state = { ...grid.defaults };
  let currentPage = 0;
  let valid = true;
  let busy = false;
  let fitMode = true;
  let zoom = 1;
  let renderFrame = 0;
  let resizeFrame = 0;
  let saveTimer = 0;
  let lastGeometry = '';
  let templates = [];
  let lastScene;

  function notify(message, error = false) {
    element('appStatus').textContent = message;
    element('appStatus').classList.toggle('status-error', error);
  }

  function updatePreviewAriaLabel() {
    element('svgContainer').setAttribute('aria-label', `稿纸预览${valid ? '' : '（当前参数无效，显示上次有效预览）'}：${element('tagPaper').textContent}，第 ${currentPage + 1} 页`);
  }

  function updateActions() {
    for (const identifier of ['topExportPdfBtn', 'topPrintBtn', 'topExportSvgBtn', 'topExportPngBtn', 'exportConfigBtn', 'saveTemplateBtn']) {
      element(identifier).disabled = busy || !valid;
    }
    const recommendation = landscapeLayouts[state.cols * state.rows];
    const canApplyLandscape = valid && !busy && state.paperType === 'composition' && state.paperOrientation === 'l' && state.columnsCount === 1 && Boolean(recommendation)
      && !(state.cols === recommendation.cols && state.rows === recommendation.rows && state.fillVerticalHeight && state.compositionFitMode === 'square');
    element('applyLandscapeLayout').disabled = !canApplyLandscape;
    element('previousPage').disabled = currentPage === 0 || !valid;
    element('nextPage').disabled = currentPage >= state.pageCount - 1 || !valid;
    element('pagePosition').textContent = `${currentPage + 1} / ${state.pageCount}`;
    element('pageExportHint').textContent = `PDF / 打印：全部 ${state.pageCount} 页 · SVG / PNG：当前第 ${currentPage + 1} 页`;
    document.body.setAttribute('aria-busy', String(busy));
  }

  function showValidation(message = '') {
    valid = !message;
    const stale = !valid && Boolean(lastScene);
    element('validationMessage').textContent = message ? `${message}${stale ? ' 当前参数无效，显示上次有效预览；' : ''}修正后才能导出或保存。` : '';
    element('validationMessage').hidden = !message;
    element('paperSheet').hidden = !valid && !lastScene;
    element('previewStale').hidden = !stale;
    element('validationEmpty').hidden = valid || Boolean(lastScene);
    for (const identifier of ['cellSizeDisplay', 'englishSizeDisplay', 'linedSizeDisplay']) {
      if (!valid) element(identifier).textContent = '当前参数无法排版，请按提示调整。';
    }
    if (stale) updatePreviewAriaLabel();
    if (message) element('saveStatus').textContent = '参数有误，未保存';
    updateActions();
  }

  // 数值框被清空或暂不合法时显示占位符，不让 NaN 进入界面文案。
  function formatNumber(value, digits) {
    return Number.isFinite(value) ? value.toFixed(digits) : '—';
  }

  // 场景本身不携带纸型，按布局结果判断，避免切换纸型时读取到未定义字段。
  function formatSize(scene) {
    if (scene.english) return `组高 ${formatNumber(scene.english.groupHeight, 1)} mm · 间距 ${formatNumber(scene.english.gapHeight, 1)} mm`;
    if (scene.lined) return `行距 ${formatNumber(scene.lined.spacing, 1)} mm`;
    return `${formatNumber(scene.cellWidth, 1)} × ${formatNumber(scene.cellHeight, 1)} mm`;
  }

  function saveState() {
    clearTimeout(saveTimer);
    element('saveStatus').textContent = '正在保存…';
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(storageKey, grid.serializeConfiguration(state));
        element('saveStatus').textContent = '已自动保存到此浏览器';
      } catch {
        element('saveStatus').textContent = '无法自动保存，请导出 JSON 备份';
      }
    }, 300);
  }

  function flushSave() {
    clearTimeout(saveTimer);
    if (!valid) return;
    try { localStorage.setItem(storageKey, grid.serializeConfiguration(state)); }
    catch { element('saveStatus').textContent = '无法自动保存，请导出 JSON 备份'; }
  }

  function syncForm() {
    for (const [key, value] of Object.entries(state)) {
      const input = control(key);
      if (!input) continue;
      if (input.type === 'checkbox') input.checked = value;
      else input.value = value;
      input.removeAttribute('aria-invalid');
    }
    updateOptions();
  }

  function updateOptions(config = state) {
    for (const type of ['composition', 'english', 'lined']) element(`${type}Section`).style.display = type === config.paperType ? 'block' : 'none';
    element('gapConfigInputs').hidden = !config.enableGap;
    element('gapHeightMm').disabled = !config.enableGap || config.gapMode !== 'fixed';
    element('gapRatio').disabled = !config.enableGap || config.gapMode !== 'ratio';
    element('gapRatioVal').textContent = Number.isFinite(config.gapRatio) ? `${Math.round(config.gapRatio * 100)}%` : '—';
    element('wordCountArea').hidden = !config.showWordCount;
    element('compositionFitMode').disabled = !config.fillVerticalHeight;
    element('linedSpacing').disabled = config.linedFillVertical;
    const isEnglish = config.paperType === 'english';
    element('outerLineWidth').disabled = isEnglish;
    element('outerLineWidthHint').hidden = !isEnglish;
    element('englishGroupHeightLabel').textContent = config.englishFillVertical ? '组高比例基准 (mm)' : '四线三格高度 (mm)';
    element('englishGapHeightLabel').textContent = config.englishFillVertical ? '间距比例基准 (mm)' : '组间距 (mm)';
    const wordCount = config.cols * config.rows;
    element('compositionCountHint').textContent = Number.isFinite(wordCount) ? `每栏 ${config.cols}列 × ${config.rows}行 = ${wordCount}字` : '请输入完整的列数与行数';
    const recommendation = Number.isFinite(wordCount) ? landscapeLayouts[wordCount] : undefined;
    const showRecommendation = config.paperType === 'composition' && config.paperOrientation === 'l' && config.columnsCount === 1 && Boolean(recommendation);
    element('landscapeRecommendation').hidden = !showRecommendation;
    if (recommendation) element('applyLandscapeLayout').textContent = `应用横版推荐：${recommendation.cols}列 × ${recommendation.rows}行`;
    document.querySelectorAll('.color-pill').forEach(button => {
      const active = button.dataset.color === config.lineColor;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    document.querySelectorAll('.bg-swatch').forEach(button => {
      const active = button.dataset.bg === config.bgColor;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    let matched = false;
    document.querySelectorAll('.preset-card').forEach(button => {
      const preset = grid.presets[button.dataset.preset];
      const active = Object.keys(preset).every(key => key === 'pngDpi' || preset[key] === config[key]);
      matched ||= active;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    element('presetStatus').textContent = matched ? '预设模板' : '自定义配置';
  }

  function readForm(overrides = {}) {
    const candidate = { ...state };
    for (const [key, defaultValue] of Object.entries(grid.defaults)) {
      const input = control(key);
      if (!input) continue;
      input.removeAttribute('aria-invalid');
      if (input.type === 'checkbox') candidate[key] = input.checked;
      else if (typeof defaultValue === 'number') candidate[key] = input.value === '' ? NaN : Number(input.value);
      else candidate[key] = input.value;
    }
    return { ...candidate, ...overrides };
  }

  // 非法候选值只影响提示与操作状态：state 不更新、不保存，预览保留上次有效结果。
  function acceptConfiguration(candidate, synchronize = false) {
    try {
      const normalized = grid.validateDocument(candidate);
      state = normalized;
      currentPage = Math.min(currentPage, state.pageCount - 1);
      showValidation();
      if (synchronize) syncForm();
      else updateOptions();
      saveState();
      scheduleRender();
      return true;
    } catch (error) {
      clearTimeout(saveTimer);
      updateOptions(candidate);
      showValidation(error.message);
      return false;
    }
  }

  function markInvalidInputs(candidate) {
    for (const [key, defaultValue] of Object.entries(grid.defaults)) {
      const input = control(key);
      if (!input || input.type === 'checkbox' || typeof defaultValue !== 'number') continue;
      if (!Number.isFinite(candidate[key]) || !input.validity.valid) input.setAttribute('aria-invalid', 'true');
    }
  }

  function updateTags(scene) {
    const spec = grid.paperSpecs[state.paperSize];
    element('tagPaper').textContent = `${spec.name} ${state.paperOrientation === 'p' ? '纵向' : '横向'} · ${state.columnsCount === 2 ? '双栏' : '单栏'}`;
    const size = formatSize(scene);
    if (state.paperType === 'composition') {
      element('tagGrid').textContent = `${state.cols}列 × ${state.rows}行`;
      element('tagCellSize').textContent = `方格 ${size}`;
      element('cellSizeDisplay').textContent = `${size} · 槽高 ${formatNumber(scene.gapHeight, 1)} mm`;
      const count = state.cols * state.rows * state.columnsCount;
      element('tagWords').textContent = `${count} 字/页 · 共 ${count * state.pageCount} 字`;
    } else if (state.paperType === 'english') {
      element('tagGrid').textContent = `${state.englishRows} 组四线三格`;
      element('tagCellSize').textContent = size;
      element('englishSizeDisplay').textContent = `实际打印：${size}（${state.englishFillVertical ? '按行数铺满' : '保持指定尺寸'}）`;
      element('tagWords').textContent = `${state.pageCount} 页`;
    } else {
      element('tagGrid').textContent = `${state.linedRows} 行横线`;
      element('tagCellSize').textContent = size;
      element('linedSizeDisplay').textContent = `实际打印：${size}（${state.linedFillVertical ? '按行数铺满' : '保持指定尺寸'}）`;
      element('tagWords').textContent = `${state.pageCount} 页`;
    }
    element('layoutWarning').textContent = scene.warnings.join(' ');
    element('layoutWarning').hidden = !scene.warnings.length;
    updatePreviewAriaLabel();
  }

  function renderPreview() {
    renderFrame = 0;
    if (!valid) return;
    const { pageCount, pngDpi, ...geometry } = state;
    const signature = JSON.stringify([geometry, currentPage]);
    if (!lastScene || signature !== lastGeometry) {
      lastScene = grid.buildScene(state, currentPage);
      element('svgContainer').innerHTML = grid.sceneToSvg(lastScene);
      // 场景同时标记生成时的纸型，界面文案与当前配置保持一致。
      lastScene.paperType = state.paperType;
      lastGeometry = signature;
    }
    updateTags(lastScene);
    updateActions();
    if (fitMode) fitZoom();
    else applyZoom();
  }

  function scheduleRender() {
    if (!renderFrame) renderFrame = requestAnimationFrame(renderPreview);
  }

  function updatePanCursor() {
    const viewport = element('paperViewport');
    const canPan = viewport.scrollWidth > viewport.clientWidth + 1 || viewport.scrollHeight > viewport.clientHeight + 1;
    viewport.classList.toggle('can-pan', canPan);
  }

  function applyZoom() {
    if (!lastScene) return;
    const width = lastScene.paperWidth * 96 / 25.4;
    const height = lastScene.paperHeight * 96 / 25.4;
    element('paperSheet').style.width = `${width * zoom}px`;
    element('paperSheet').style.height = `${height * zoom}px`;
    element('svgContainer').style.transform = `scale(${zoom})`;
    element('zoomVal').textContent = `${Math.round(zoom * 100)}%`;
    element('zoomFit').setAttribute('aria-pressed', String(fitMode));
    updatePanCursor();
  }

  function fitZoom() {
    if (!lastScene) return;
    const viewport = element('paperViewport');
    if (!viewport.clientWidth || !viewport.clientHeight) return;
    zoom = Math.max(0.05, Math.min((viewport.clientWidth - 32) / (lastScene.paperWidth * 96 / 25.4), (viewport.clientHeight - 32) / (lastScene.paperHeight * 96 / 25.4), 1.25));
    applyZoom();
  }

  function scheduleFitZoom() {
    if (!resizeFrame) {
      resizeFrame = requestAnimationFrame(() => {
        resizeFrame = 0;
        if (fitMode) fitZoom();
        else updatePanCursor();
      });
    }
  }

  function manualZoom(delta) {
    fitMode = false;
    zoom = Math.max(0.05, Math.min(2.5, zoom + delta));
    applyZoom();
  }

  function refreshTemplates() {
    const select = element('savedTemplates');
    select.replaceChildren(new Option('选择已保存的模板', ''));
    templates.forEach((template, index) => select.add(new Option(template.name, String(index))));
    element('applyTemplateBtn').disabled = true;
    element('deleteTemplateBtn').disabled = true;
  }

  function applySelectedTemplate(selected) {
    const template = templates[Number(selected)];
    if (!template) return;
    currentPage = 0;
    acceptConfiguration(template.config, true);
    element('templateName').value = template.name;
    notify(`已载入模板“${template.name}”。`);
  }

  function persistTemplates(nextTemplates) {
    localStorage.setItem(templatesKey, JSON.stringify(nextTemplates));
    templates = nextTemplates;
    refreshTemplates();
  }

  async function importConfiguration(event) {
    const file = event.target.files[0];
    if (!file) return;
    try {
      if (file.size > 65536) throw new Error('配置文件不能超过 64 KB。');
      const candidate = grid.validateDocument(grid.parseConfiguration(await file.text()));
      currentPage = 0;
      acceptConfiguration(candidate, true);
      notify('配置已导入并保存。');
    } catch (error) {
      notify(`导入失败：${error.message} 原配置未改变。`, true);
    } finally {
      event.target.value = '';
    }
  }

  async function runExport(kind) {
    if (!valid || busy) return;
    const config = { ...state };
    const pageIndex = currentPage;
    let printWindow;
    if (kind === 'print') {
      printWindow = window.open('', '_blank');
      if (!printWindow) { notify('打印窗口被拦截，请允许弹窗后重试，或下载 PDF 后打印。', true); return; }
      printWindow.opener = null;
      printWindow.document.title = 'PaperGrid · 正在准备打印';
      printWindow.document.body.textContent = '正在生成 PDF，请稍候。打印时请选择“实际大小 / 100%”。';
    }
    busy = true;
    updateActions();
    notify('正在准备导出…');
    try {
      if (kind === 'pdf' || kind === 'print') {
        let lastAnnounced = 0;
        const documentPdf = await grid.createPdf(config, (completed, total) => {
          const now = Date.now();
          if (completed === 1 || completed === total || now - lastAnnounced >= 400) {
            lastAnnounced = now;
            notify(`正在生成 PDF：${completed} / ${total} 页`);
          }
        });
        if (kind === 'print') {
          if (printWindow.closed) throw new Error('打印窗口已关闭，请重试。');
          grid.openPrintPdf(documentPdf, printWindow);
        } else grid.downloadBlob(documentPdf.output('blob'), grid.filename(config, 'pdf'));
      } else if (kind === 'svg') await grid.exportSvg(config, pageIndex);
      else await grid.exportPng(config, pageIndex);
      notify(kind === 'print' ? '已打开打印 PDF；如未自动弹出，请在 PDF 窗口中打印，比例选择 100%。' : '已生成文件并发起下载。');
    } catch (error) {
      if (printWindow && !printWindow.closed) printWindow.close();
      notify(`导出失败：${error.message}`, true);
    } finally {
      busy = false;
      updateActions();
    }
  }

  function bindEvents() {
    for (const key of Object.keys(grid.defaults)) {
      const input = control(key);
      if (!input) continue;
      const eventName = input.tagName === 'SELECT' || input.type === 'checkbox' ? 'change' : 'input';
      input.addEventListener(eventName, () => {
        const candidate = readForm();
        if (!acceptConfiguration(candidate)) markInvalidInputs(candidate);
      });
    }
    document.querySelectorAll('.preset-card').forEach(button => button.addEventListener('click', () => {
      currentPage = 0;
      acceptConfiguration(grid.presets[button.dataset.preset], true);
    }));
    element('applyLandscapeLayout').addEventListener('click', () => {
      const recommendation = landscapeLayouts[state.cols * state.rows];
      if (!valid || busy || state.paperType !== 'composition' || state.paperOrientation !== 'l' || state.columnsCount !== 1 || !recommendation) return;
      if (acceptConfiguration(readForm({ ...recommendation, fillVerticalHeight: true, compositionFitMode: 'square' }), true)) {
        notify(`已应用横版 ${recommendation.cols}列 × ${recommendation.rows}行，字数与其他设置保持不变。`);
      }
    });
    document.querySelectorAll('.color-pill').forEach(button => button.addEventListener('click', () => {
      element('lineColorPicker').value = button.dataset.color;
      acceptConfiguration(readForm());
    }));
    document.querySelectorAll('.bg-swatch').forEach(button => button.addEventListener('click', () => acceptConfiguration(readForm({ bgColor: button.dataset.bg }))));
    // 失焦时补挂输入框自身的约束校验状态，避免清空后只在值变化时提示一次。
    document.addEventListener('focusout', event => {
      const input = event.target;
      if (input instanceof HTMLInputElement && input.type === 'number') {
        const empty = input.value.trim() === '';
        const editable = !input.disabled && document.body.contains(input);
        if (editable && empty) input.setAttribute('aria-invalid', 'true');
        else if (!empty && !input.validity.valid) input.setAttribute('aria-invalid', 'true');
      }
    });
    element('zoomIn').addEventListener('click', () => manualZoom(0.15));
    element('zoomOut').addEventListener('click', () => manualZoom(-0.15));
    element('zoomFit').addEventListener('click', () => { fitMode = true; fitZoom(); });
    const viewport = element('paperViewport');
    viewport.addEventListener('wheel', event => {
      if (event.ctrlKey || event.metaKey) { event.preventDefault(); manualZoom(event.deltaY < 0 ? 0.1 : -0.1); }
    }, { passive: false });
    let panState = null;
    viewport.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !viewport.classList.contains('can-pan')) return;
      panState = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, scrollLeft: viewport.scrollLeft, scrollTop: viewport.scrollTop };
      viewport.classList.add('panning');
      viewport.setPointerCapture?.(event.pointerId);
    });
    viewport.addEventListener('pointermove', event => {
      if (!panState || event.pointerId !== panState.pointerId) return;
      viewport.scrollLeft = panState.scrollLeft - (event.clientX - panState.startX);
      viewport.scrollTop = panState.scrollTop - (event.clientY - panState.startY);
    });
    const endPan = event => {
      if (!panState || event.pointerId !== panState.pointerId) return;
      panState = null;
      viewport.classList.remove('panning');
    };
    viewport.addEventListener('pointerup', endPan);
    viewport.addEventListener('pointercancel', endPan);
    element('previousPage').addEventListener('click', () => { currentPage = Math.max(0, currentPage - 1); scheduleRender(); });
    element('nextPage').addEventListener('click', () => { currentPage = Math.min(state.pageCount - 1, currentPage + 1); scheduleRender(); });
    document.addEventListener('keydown', event => {
      if (event.ctrlKey || event.metaKey) {
        if (event.key === '=' || event.key === '+') { event.preventDefault(); manualZoom(0.15); }
        else if (event.key === '-') { event.preventDefault(); manualZoom(-0.15); }
        else if (event.key === '0') { event.preventDefault(); fitMode = true; fitZoom(); }
        return;
      }
      if (event.altKey || !valid) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.matches('input, select, textarea, button, summary') || target.isContentEditable)) return;
      if ((event.key === 'ArrowLeft' || event.key === 'PageUp') && currentPage > 0) {
        event.preventDefault();
        currentPage--;
        scheduleRender();
      } else if ((event.key === 'ArrowRight' || event.key === 'PageDown') && currentPage < state.pageCount - 1) {
        event.preventDefault();
        currentPage++;
        scheduleRender();
      }
    });
    for (const [identifier, kind] of [['topExportPdfBtn', 'pdf'], ['topPrintBtn', 'print'], ['topExportSvgBtn', 'svg'], ['topExportPngBtn', 'png']]) {
      element(identifier).addEventListener('click', () => runExport(kind));
    }
    const moreExports = document.querySelector('.more-exports');
    if (moreExports) {
      document.addEventListener('click', event => {
        if (moreExports.open && !moreExports.contains(event.target)) moreExports.open = false;
      });
      document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && moreExports.open) {
          moreExports.open = false;
          moreExports.querySelector('summary')?.focus();
        }
      });
      for (const identifier of ['topExportSvgBtn', 'topExportPngBtn']) {
        element(identifier).addEventListener('click', () => { moreExports.open = false; });
      }
    }
    element('exportConfigBtn').addEventListener('click', () => grid.downloadBlob(new Blob([grid.serializeConfiguration(state)], { type: 'application/json;charset=utf-8' }), 'PaperGrid配置.json'));
    element('importConfigFile').addEventListener('change', importConfiguration);
    element('importConfigBtn').addEventListener('click', () => element('importConfigFile').click());
    element('resetConfigBtn').addEventListener('click', () => {
      if (confirm('恢复默认配置？当前设置将被替换，已保存的自定义模板会保留。')) {
        currentPage = 0;
        acceptConfiguration(grid.defaults, true);
        notify('已恢复默认配置。');
      }
    });
    element('saveTemplateBtn').addEventListener('click', () => {
      const name = element('templateName').value.trim();
      if (!name || name.length > 30) { notify('请输入 1–30 个字符的模板名称。', true); return; }
      const existing = templates.findIndex(template => template.name === name);
      if (existing < 0 && templates.length >= 20) { notify('最多保存 20 个模板，请先删除不用的模板。', true); return; }
      if (existing >= 0 && !confirm(`覆盖模板“${name}”？`)) return;
      try {
        const next = templates.filter(template => template.name !== name);
        next.push({ name, config: { ...state } });
        persistTemplates(next);
        element('templateName').value = '';
        notify(`模板“${name}”已保存到此浏览器。`);
      } catch { notify('无法保存模板，请导出 JSON 备份。', true); }
    });
    element('savedTemplates').addEventListener('change', event => {
      const selected = event.target.value;
      element('applyTemplateBtn').disabled = selected === '';
      element('deleteTemplateBtn').disabled = selected === '';
      if (selected !== '') applySelectedTemplate(selected);
    });
    element('applyTemplateBtn').addEventListener('click', () => {
      const selected = element('savedTemplates').value;
      if (selected !== '') applySelectedTemplate(selected);
    });
    element('deleteTemplateBtn').addEventListener('click', () => {
      const selected = element('savedTemplates').value;
      if (selected === '' || !confirm('删除选中的自定义模板？')) return;
      try { persistTemplates(templates.filter((template, index) => index !== Number(selected))); notify('模板已删除。'); }
      catch { notify('无法删除模板，请检查浏览器存储权限。', true); }
    });
    document.querySelectorAll('[data-workspace-view]').forEach(button => button.addEventListener('click', () => {
      document.body.dataset.view = button.dataset.workspaceView;
      document.querySelectorAll('[data-workspace-view]').forEach(tab => tab.setAttribute('aria-pressed', String(tab === button)));
      scheduleFitZoom();
    }));
    new ResizeObserver(scheduleFitZoom).observe(viewport);
    window.addEventListener('beforeprint', () => {
      if (state.pageCount > 1) notify(`浏览器直接打印仅含当前第 ${currentPage + 1} 页；要打印全部 ${state.pageCount} 页，请使用顶部“打印”按钮。`);
    });
    window.addEventListener('pagehide', flushSave);
    document.addEventListener('visibilitychange', () => { if (document.hidden) flushSave(); });
  }

  function init() {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) state = grid.validateDocument(grid.parseConfiguration(saved));
      element('saveStatus').textContent = saved ? '已恢复上次配置' : '调整后自动保存';
    } catch { notify('无法恢复上次配置，已使用默认模板。', true); }
    try {
      const saved = localStorage.getItem(templatesKey);
      if (saved && saved.length > 1310720) throw new Error('模板数据过大');
      const parsed = saved ? JSON.parse(saved) : [];
      if (!Array.isArray(parsed) || parsed.length > 20) throw new Error('模板数据格式错误');
      templates = parsed.map(template => {
        if (!template || typeof template.name !== 'string' || !template.name.trim() || template.name.length > 30) throw new Error('模板名称错误');
        return { name: template.name, config: grid.validateDocument(template.config) };
      });
    } catch { notify('无法读取已保存模板，可通过 JSON 备份重新导入。', true); }
    refreshTemplates();
    bindEvents();
    syncForm();
    renderPreview();
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.protocol === 'http:')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  init();
})(globalThis.PaperGrid);
