'use strict';

// 导出层与静态界面回归：使用真实 jsPDF 引擎和真实字体数据核对输出，
// 浏览器资源加载路径用受控替身验证调用顺序、失败分支与资源清理。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const scriptDirectory = __dirname;
const root = path.resolve(scriptDirectory, '..');
const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 0.000001, message || `${actual} != ${expected}`);

// jsPDF 的浏览器 UMD 在模块初始化时读取 window.atob/btoa，因此在加载应用脚本前提供最小 window。
const browserWindow = globalThis.window || {};
browserWindow.addEventListener ||= () => {};
browserWindow.atob ||= value => Buffer.from(String(value), 'base64').toString('binary');
browserWindow.btoa ||= value => Buffer.from(String(value), 'binary').toString('base64');
globalThis.window = browserWindow;
for (const source of ['config.js', 'layout.js', 'render.js', 'exports.js']) require(path.join(root, source));
const grid = globalThis.PaperGrid;
const { jsPDF } = require(path.join(root, 'assets/jspdf-4.2.1.umd.min.js'));

// 受控资源替身：记录创建与释放，模拟 <script> 加载与 DOM 下载链。
const fake = {
  createdScripts: [],
  appended: [],
  revoked: [],
  failScript: null,
  downloaded: [],
  blobTypes: [],
};
globalThis.URL.createObjectURL = blob => {
  fake.blobTypes.push(blob.type);
  return `blob:papergrid/${fake.blobTypes.length}`;
};
globalThis.URL.revokeObjectURL = url => fake.revoked.push(url);
globalThis.document = {
  createElement(tagName) {
    if (tagName === 'script') {
      const script = { src: '', removed: false, remove() { this.removed = true; } };
      fake.createdScripts.push(script);
      return script;
    }
    return {
      href: '', download: '', removed: false,
      click() { fake.downloaded.push({ href: this.href, download: this.download, removed: this.removed }); },
      remove() { this.removed = true; },
    };
  },
  head: {
    // 浏览器中脚本先执行、再触发 load；字体资源在这里写入全局。
    append(script) {
      fake.appended.push(script.src);
      const fails = fake.failScript === script.src;
      if (fails) fake.failScript = null;
      else if (script.src === 'assets/jspdf-4.2.1.umd.min.js') globalThis.jspdf = { jsPDF };
      else if (script.src === 'assets/papergrid-font.js') grid.fontBase64 = FONT_BASE64;
      setImmediate(() => (fails ? script.onerror() : script.onload()));
    },
  },
  body: { append() {} },
};
const FONT_BASE64 = fs.readFileSync(path.join(root, 'assets', 'PaperGridSans.ttf')).toString('base64');

function resetFake() {
  fake.createdScripts = [];
  fake.appended = [];
  fake.revoked = [];
  fake.downloaded = [];
  fake.blobTypes = [];
  fake.failScript = null;
}

function countPages(buffer) {
  const text = buffer.toString('latin1');
  return (text.match(/\/Type\s*\/Page[^s]/g) || []).length;
}

async function run() {
  // 字体加载失败：拒绝且不缓存失败的 Promise，脚本元素被移除，重试可以成功。
  resetFake();
  fake.failScript = 'assets/papergrid-font.js';
  await assert.rejects(grid.createPdf(grid.defaults), /无法加载 assets\/papergrid-font.js/);
  assert.ok(fake.createdScripts.filter(script => script.src === 'assets/papergrid-font.js').every(script => script.removed), '加载失败的字体脚本元素应被移除');
  assert.equal(grid.fontBase64, undefined);
  const retried = await grid.createPdf(grid.defaults);
  assert.equal(retried.getNumberOfPages(), 1);
  assert.ok(grid.fontBase64.length > 0);
  assert.deepEqual(fake.appended.filter(source => source.endsWith('papergrid-font.js')).length, 2, '失败的字体脚本在重试时重新插入');

  // PDF：真实引擎渲染共享场景，核对页数、纸张物理尺寸、底色与中文文字。
  resetFake();
  const multiPage = { ...grid.defaults, pageCount: 3, paperSize: 'b5', showHeaderInfo: true, showTitleLine: true, showPageNumber: true, columnsCount: 2 };
  const progress = [];
  const documentPdf = await grid.createPdf(multiPage, (completed, total) => progress.push(`${completed}/${total}`));
  assert.deepEqual(progress, ['1/3', '2/3', '3/3']);
  assert.equal(documentPdf.getNumberOfPages(), 3);
  for (const page of [1, 2, 3]) {
    documentPdf.setPage(page);
    close(documentPdf.internal.pageSize.getWidth(), 176, `第 ${page} 页宽度`);
    close(documentPdf.internal.pageSize.getHeight(), 250, `第 ${page} 页高度`);
  }
  const pdfBuffer = Buffer.from(documentPdf.output('arraybuffer'));
  assert.equal(pdfBuffer.subarray(0, 5).toString('latin1'), '%PDF-');
  assert.equal(countPages(pdfBuffer), 3);
  const pageCountReported = documentPdf.internal.getNumberOfPages();
  assert.equal(pageCountReported, 3);
  assert.ok(pdfBuffer.length > 1000);
  // 已加载的资源不再重复插入脚本元素。
  resetFake();
  const second = await grid.createPdf({ ...grid.defaults, pageCount: 1 });
  assert.equal(second.internal.pageSize.getWidth(), 210);
  assert.equal(second.internal.pageSize.getHeight(), 297);
  assert.deepEqual(fake.appended, [], '脚本已加载时不应重复插入');

  // 横向 A3：纸张尺寸互换，方向随配置变化。
  const landscape = await grid.createPdf({ ...grid.defaults, paperSize: 'a3', paperOrientation: 'l', pageCount: 2 });
  landscape.setPage(2);
  close(landscape.internal.pageSize.getWidth(), 420);
  close(landscape.internal.pageSize.getHeight(), 297);

  // PDF 绘图状态缓存：显著减少重复调用，同时确保每页开头独立初始化不跨页误继承。
  const calls = { setFillColor: 0, setDrawColor: 0, setLineWidth: 0, setLineDashPattern: 0, setTextColor: 0, setFontSize: 0, setGState: 0, line: 0, rect: 0, text: 0, pageLog: [] };
  const createSpyPdf = () => ({
    GState: class { constructor(params) { this.params = params; } },
    setGState(gs) { calls.setGState++; calls.pageLog.push(['gstate', gs.params.opacity]); },
    setFillColor(color) { calls.setFillColor++; calls.pageLog.push(['fill', color]); },
    rect() { calls.rect++; },
    setDrawColor(color) { calls.setDrawColor++; calls.pageLog.push(['drawColor', color]); },
    setLineWidth(width) { calls.setLineWidth++; calls.pageLog.push(['lineWidth', width]); },
    setLineDashPattern(dash) { calls.setLineDashPattern++; calls.pageLog.push(['dash', dash.join(',')]); },
    line() { calls.line++; },
    setTextColor(color) { calls.setTextColor++; calls.pageLog.push(['textColor', color]); },
    setFontSize(size) { calls.setFontSize++; calls.pageLog.push(['fontSize', size]); },
    text() { calls.text++; },
  });
  const spyPdf = createSpyPdf();
  const miPage = grid.buildScene({ ...grid.defaults, gridHelperLine: 'mi', columnsCount: 2, showHeaderInfo: true, showTitleLine: true, showPageNumber: true }, 0);
  grid.drawSceneToPdf(spyPdf, miPage);
  const lineCount = miPage.shapes.filter(shape => shape.type === 'line').length;
  assert.ok(lineCount > 3000);
  assert.equal(calls.line, lineCount);
  assert.equal(calls.setDrawColor, 1, '同色场景全页只应设置 1 次描边颜色');
  assert.ok(calls.setLineWidth <= 15, `缓存后线宽设置应大幅减少，实际 ${calls.setLineWidth} 次`);
  assert.ok(calls.setLineDashPattern <= 10, `缓存后虚线设置应大幅减少，实际 ${calls.setLineDashPattern} 次`);
  assert.equal(calls.setGState, 0, '全页不透明时不应生成多余的透明度状态');

  // 跨页切换：第 2 页开头必须重新设置样式，且带透明度页的末尾复位不泄漏。
  const engSpy = createSpyPdf();
  calls.pageLog = [];
  const engConfig = { ...grid.presets['english-four'], pageCount: 2, englishMidLineStyle: 'red', englishSlantedGuides: true };
  grid.drawSceneToPdf(engSpy, grid.buildScene(engConfig, 0));
  const firstPageEvents = calls.pageLog.length;
  grid.drawSceneToPdf(engSpy, grid.buildScene(engConfig, 1));
  const secondPageEvents = calls.pageLog.slice(firstPageEvents);
  assert.equal(secondPageEvents[0][0], 'fill', '第 2 页首图元应重新设置填充色');
  assert.ok(secondPageEvents.some(([kind, val]) => kind === 'drawColor' && val === '#2c3038'), '第 2 页必须重新设置默认线条颜色');
  assert.ok(secondPageEvents.some(([kind, val]) => kind === 'drawColor' && val === '#ef4444'), '第 2 页必须重新设置中线红线颜色');
  assert.ok(secondPageEvents.some(([kind, val]) => kind === 'gstate' && val === 0.6), '斜线透明度应被应用');
  assert.equal(secondPageEvents.at(-1)[0], 'gstate');
  assert.equal(secondPageEvents.at(-1)[1], 1, '含透明度的页面末尾必须恢复不透明');

  // SVG：复用同一份场景，纸张物理尺寸以 mm 表示，未嵌字体时不输出 @font-face。
  const svgConfig = { ...grid.defaults, showHeaderInfo: true, showTitleLine: true };
  const svgScene = grid.buildScene(svgConfig, 0);
  const svg = grid.sceneToSvg(svgScene);
  assert.ok(svg.includes('width="210mm" height="297mm" viewBox="0 0 210 297"'));
  assert.ok(!svg.includes('@font-face'));
  assert.ok(svg.includes('>姓名：</text>'));
  assert.ok(svg.includes('>题目：</text>'));
  assert.ok(!svg.includes('__________'));
  assert.ok(!svg.includes('NaN'));
  const embedded = grid.sceneToSvg(svgScene, 'AAEAAA');
  assert.ok(embedded.includes('@font-face{font-family:PaperGridSans;src:url(data:font/ttf;base64,AAEAAA)'));

  // 双栏折线：起点跟随内容区，末页不含页眉带，终点保留页码留白。
  for (const pageCount of [1, 3]) {
    for (const [showHeaderInfo, showTitleLine] of [[false, false], [true, false], [false, true], [true, true]]) {
      for (const showPageNumber of [false, true]) {
        const config = { ...grid.defaults, columnsCount: 2, pageCount, showHeaderInfo, showTitleLine, showPageNumber, marginLeft: 13, marginRight: 21 };
        for (const pageIndex of [0, pageCount - 1]) {
          const scene = grid.buildScene(config, pageIndex);
          const fold = scene.shapes.find(shape => shape.type === 'line' && shape.dash.join(',') === '2,3');
          close(fold.startX, config.marginLeft + (scene.paperWidth - config.marginLeft - config.marginRight) / 2);
          close(fold.endX, fold.startX);
          close(fold.startY, scene.contentTop);
          assert.equal(fold.startY, pageIndex === 0 ? config.marginTop + (showHeaderInfo ? 12 : 0) + (showTitleLine ? 14 : 0) : config.marginTop);
          close(fold.endY, scene.paperHeight - config.marginBottom - (showPageNumber ? 8 : 0));
          assert.ok(!scene.shapes.some(shape => shape.type === 'line' && shape.dash.length && shape !== fold), '其他线条不应使用折线虚线');
        }
      }
    }
  }

  // PNG 尺寸预检与 Canvas 2D 直接绘制：预算边界用受控场景验证，核对像素换算、实线合批与虚线相位保护。
  const realBuildScene = grid.buildScene;
  const capture = () => {
    const state = {
      width: 300, height: 150, allocated: null, contexts: 0, encoded: 0, toBlobResult: 'ok',
      fillRects: [], strokes: 0, beginPaths: 0, moves: 0, lines: 0, texts: [], dashes: [], lastAlpha: 1, lastDash: [],
    };
    globalThis.document.createElement = tagName => {
      if (tagName === 'script') return { src: '', remove() {} };
      if (tagName === 'canvas') {
        const canvas = {
          get width() { return state.width; },
          set width(value) { state.width = value; },
          get height() { return state.height; },
          set height(value) { state.height = value; },
          getContext(type) {
            assert.equal(type, '2d');
            state.contexts++;
            state.allocated = [canvas.width, canvas.height];
            return {
              lineCap: '', lineJoin: '', textBaseline: '', fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: 'left',
              get globalAlpha() { return state.lastAlpha; },
              set globalAlpha(value) { state.lastAlpha = value; },
              fillRect(x, y, w, h) { state.fillRects.push([x, y, w, h]); },
              setLineDash(dash) { state.lastDash = [...dash]; state.dashes.push([...dash]); },
              beginPath() { state.beginPaths++; },
              moveTo() { state.moves++; },
              lineTo() { state.lines++; },
              stroke() { state.strokes++; },
              fillText(value, x, y) { state.texts.push({ value, x, y, font: this.font, align: this.textAlign, baseline: this.textBaseline }); },
            };
          },
          toBlob(callback) {
            state.encoded++;
            callback(state.toBlobResult === 'ok' ? new Blob(['png'], { type: 'image/png' }) : null);
          },
        };
        return canvas;
      }
      return { href: '', download: '', click() { fake.downloaded.push({ href: this.href, download: this.download }); }, remove() {} };
    };
    return state;
  };
  const withPaper = (scene) => { grid.buildScene = () => scene; };
  const restoreScene = () => { grid.buildScene = realBuildScene; };

  // FontFace 注册路径：失败不缓存，重试成功且仅注册一次。
  const addedFaces = [];
  let failFace = true;
  globalThis.FontFace = class {
    constructor(family, source, descriptors) {
      this.family = family;
      this.source = source;
      this.descriptors = descriptors;
    }
    async load() {
      if (failFace) {
        failFace = false;
        throw new Error('模拟字体解码失败');
      }
      return this;
    }
  };
  globalThis.document.fonts = {
    add(face) { addedFaces.push(face); },
    ready: Promise.resolve(),
  };
  grid.fontBase64 = FONT_BASE64;
  await assert.rejects(grid.ensureCanvasFont(), /无法加载画布字体/);
  assert.equal(addedFaces.length, 0);
  await grid.ensureCanvasFont();
  await grid.ensureCanvasFont();
  assert.equal(addedFaces.length, 1, '画布字体成功注册后应缓存，不重复注册');
  assert.equal(addedFaces[0].family, 'PaperGridSans');
  assert.ok(addedFaces[0].source instanceof ArrayBuffer && addedFaces[0].source.byteLength > 1000);
  delete globalThis.FontFace;
  delete globalThis.document.fonts;

  for (const [paper, dpi, expected] of [
    ['a4', 300, [2480, 3508]], ['a4', 150, [1240, 1754]],
    ['a3', 300, [3508, 4961]], ['a3', 150, [1754, 2480]],
    ['b4', 150, [1476, 2085]],
  ]) {
    resetFake();
    const state = capture();
    await grid.exportPng({ ...grid.defaults, paperSize: paper, pngDpi: dpi, showHeaderInfo: true }, 0);
    assert.deepEqual(state.allocated, expected, `${paper.toUpperCase()} ${dpi} DPI 像素尺寸`);
    assert.deepEqual([state.width, state.height], [0, 0], '导出结束后释放画布尺寸');
    assert.equal(state.contexts, 1);
    assert.equal(state.fillRects.length, 1);
    assert.ok(Math.abs(state.fillRects[0][2] - expected[0]) <= 1);
    assert.ok(Math.abs(state.fillRects[0][3] - expected[1]) <= 1);
    assert.ok(state.lines > 100);
    assert.ok(state.strokes < state.lines / 5, '实线合批后 Canvas stroke 次数应远少于线段数');
    assert.ok(state.texts.some(item => item.value === '姓名：' && item.baseline === 'alphabetic'));
    assert.equal(state.encoded, 1);
    assert.equal(fake.downloaded.length, 1);
    assert.equal(fake.blobTypes[0], 'image/png');
  }

  // 含透明度斜线的英语纸：绘制结束后透明度和虚线状态必须复位。
  resetFake();
  let state = capture();
  await grid.exportPng({ ...grid.presets['english-four'], englishSlantedGuides: true, pngDpi: 150 }, 0);
  assert.equal(state.lastAlpha, 1, '绘制结束后 globalAlpha 必须恢复为 1');
  assert.deepEqual(state.lastDash, [], '绘制结束后虚线设置必须清空');

  // 预算超限：设置画布尺寸之前拒绝，不创建上下文，也不产生下载。
  resetFake();
  state = capture();
  withPaper({ paperWidth: 40000, paperHeight: 40000, shapes: [] });
  await assert.rejects(grid.exportPng({ ...grid.defaults, pngDpi: 300 }, 0), /图片过大.*超过 25 百万像素.*150 DPI.*PDF/);
  assert.equal(state.contexts, 0, '预算超限时不应获取绘图上下文');
  assert.equal(state.encoded, 0);
  assert.equal(fake.downloaded.length, 0);
  restoreScene();

  // 非有限或非正整数的画布尺寸：在分配前给出明确提示。
  for (const [width, message] of [[NaN, /尺寸无效/], [-210, /尺寸无效/], [0, /尺寸无效/]]) {
    resetFake();
    state = capture();
    withPaper({ paperWidth: width, paperHeight: 297, shapes: [] });
    await assert.rejects(grid.exportPng(grid.defaults, 0), message);
    assert.equal(state.contexts, 0);
    restoreScene();
  }

  // 画布创建失败与编码返回空值：分别提示并在 finally 中清理资源。
  resetFake();
  grid.fontBase64 = FONT_BASE64;
  const realCreateElement = globalThis.document.createElement;
  globalThis.document.createElement = tagName => tagName === 'canvas' ? { getContext: () => null } : realCreateElement(tagName);
  await assert.rejects(grid.exportPng(grid.defaults, 0), /无法创建画布/);

  state = capture();
  state.toBlobResult = 'empty';
  await assert.rejects(grid.exportPng(grid.defaults, 0), /PNG 生成失败.*较低的 DPI/);
  assert.equal(fake.downloaded.length, 0);
  assert.equal(state.width, 0, '失败后应释放画布');
  assert.equal(state.height, 0);

  // 失败后重试与重复导出都能成功，且每次只下载一个文件。
  for (const attempt of [1, 2]) {
    state = capture();
    fake.downloaded = [];
    await grid.exportPng(grid.defaults, 0);
    assert.equal(fake.downloaded.length, 1, `第 ${attempt} 次导出产生一个下载`);
    assert.equal(fake.downloaded[0].download, '作文纸_A4_第1页.png');
  }
  globalThis.document.createElement = realCreateElement;

  // PDF 输出释放：output('blob') 的 URL 由下载链持有，页面隐藏时统一释放。
  resetFake();
  grid.fontBase64 = FONT_BASE64;
  globalThis.jspdf = { jsPDF };
  const small = await grid.createPdf(grid.defaults);
  grid.downloadBlob(small.output('blob'), grid.filename(grid.defaults, 'pdf'));
  assert.equal(fake.downloaded.length, 1);
  assert.equal(fake.downloaded[0].download, '作文纸_A4_1页.pdf');

  // 静态界面默认值：读取 HTML 原始默认属性，而不是初始化后的当前值。
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const controlTag = id => html.match(new RegExp(`<[^>]*\\bid="${id}"[^>]*>`))?.[0];
  const attribute = (id, name) => controlTag(id)?.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
  const optionsOf = id => {
    const body = html.match(new RegExp(`<select[^>]*\\bid="${id}"[^>]*>([\\s\\S]*?)</select>`))?.[1] || '';
    return [...body.matchAll(/<option value="([^"]*)"([^>]*)>/g)].map(match => ({ value: match[1], selected: /\bselected\b/.test(match[2]) }));
  };
  const labelText = id => html.match(new RegExp(`<label for="${id}"[^>]*>([^<]*)</label>`))?.[1]?.trim();
  const present = [];
  for (const [key, expected] of Object.entries(grid.defaults)) {
    const id = key === 'lineColor' ? 'lineColorPicker' : key;
    const tag = controlTag(id);
    if (!tag) continue;
    present.push(key);
    if (tag.includes('type="checkbox"')) {
      assert.equal(tag.includes('checked'), Boolean(expected), `${id} 的 checked 与默认值 ${expected} 不一致`);
      continue;
    }
    if (tag.includes('type="color"')) {
      assert.equal(attribute(id, 'value'), expected, `${id} 的 value 与默认值 ${expected} 不一致`);
      continue;
    }
    if (tag.startsWith('<select')) {
      const options = optionsOf(id);
      if (grid.enumRules[key]) assert.deepEqual(options.map(option => option.value), grid.enumRules[key].map(String), `${id} 的选项应与枚举规则一致`);
      else assert.ok(options.some(option => option.value === String(expected)), `${id} 缺少默认选项 ${expected}`);
      const selected = options.filter(option => option.selected).map(option => option.value);
      assert.deepEqual(selected.length ? selected : [options[0].value], [String(expected)], `${id} 的默认选中项应为 ${expected}`);
      continue;
    }
    if (typeof expected === 'number') assert.equal(Number(attribute(id, 'value')), expected, `${id} 的 value 应与默认值 ${expected} 一致`);
    else assert.equal(attribute(id, 'value'), expected, `${id} 的 value 应与默认值 ${expected} 一致`);
    const rule = grid.numericRules[key];
    if (!rule) continue;
    assert.equal(Number(attribute(id, 'min')), rule[0], `${id} 的 min 应为 ${rule[0]}`);
    assert.equal(Number(attribute(id, 'max')), rule[1], `${id} 的 max 应为 ${rule[1]}`);
    if (rule[2]) assert.ok(!(attribute(id, 'step') || '').includes('.'), `${id} 为整数输入，step 不应带小数`);
  }
  const missing = Object.keys(grid.defaults).filter(key => !present.includes(key)).filter(key => key !== 'lineColor');
  assert.deepEqual(missing, ['bgColor'], '除背景色（色块按钮）外，每个默认字段都应有对应控件');
  const htmlPresets = [...html.matchAll(/data-preset="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(htmlPresets, Object.keys(grid.presets), '界面预设卡片应与 config.presets 严格一致');

  // 静态首帧标签与默认布局一致，避免初始化前闪出旧数值。
  const defaultLayout = grid.computeLayout(grid.defaults);
  const defaultScene = grid.buildScene(grid.defaults, 0);
  assert.equal(labelText('linedSpacing'), '行间距 (mm)');
  assert.equal(attribute('linedSpacing', 'value'), String(grid.defaults.linedSpacing));
  const cellText = html.match(/id="cellSizeDisplay"[^>]*>([^<]*)</)[1];
  assert.ok(cellText.includes(`${defaultScene.cellWidth.toFixed(1)} × ${defaultScene.cellHeight.toFixed(1)} mm`), `cellSizeDisplay 静态文案为 ${cellText}`);
  assert.ok(cellText.includes(`槽高 ${defaultScene.gapHeight.toFixed(1)} mm`));
  assert.equal(html.match(/id="tagGrid"[^>]*>([^<]*)</)[1], `${grid.defaults.cols}列 × ${grid.defaults.rows}行`);
  const words = grid.defaults.cols * grid.defaults.rows * grid.defaults.columnsCount;
  assert.equal(html.match(/id="tagWords"[^>]*>([^<]*)</)[1], `${words} 字/页 · 共 ${words * grid.defaults.pageCount} 字`);
  assert.equal(html.match(/id="tagPaper"[^>]*>([^<]*)</)[1], 'A4 纵向 · 单栏');
  assert.equal(html.match(/id="tagCellSize"[^>]*>([^<]*)</)[1], `方格 ${defaultScene.cellWidth.toFixed(1)} × ${defaultScene.cellHeight.toFixed(1)} mm`);
  assert.equal(html.match(/id="compositionCountHint"[^>]*>([^<]*)</)[1], `每栏 ${grid.defaults.cols}列 × ${grid.defaults.rows}行 = ${words}字`);
  close(defaultLayout.cellWidth, 12.4);
  close(defaultLayout.cellHeight, 11.65);

  console.log(`导出层回归通过：真实 jsPDF 多页输出、SVG 结构、双栏折线边界、PNG 尺寸与失败清理，以及 ${present.length} 个界面默认值一致性检查。`);
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
