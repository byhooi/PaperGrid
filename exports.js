(function (grid) {
  'use strict';

  // 单个画布的应用安全预算（像素）。这不是浏览器画布上限：超出时需换 150 DPI 或 PDF，
  // 不因部分历史 Safari 限制统一降低，以免拦截原本可用的 A3 300 DPI。
  const pngPixelBudget = 25000000;
  const scripts = new Map();
  const liveUrls = new Set();

  function releaseUrl(url) {
    URL.revokeObjectURL(url);
    liveUrls.delete(url);
  }

  function createUrl(blob) {
    const url = URL.createObjectURL(blob);
    liveUrls.add(url);
    return url;
  }

  function downloadBlob(blob, filename) {
    const url = createUrl(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => releaseUrl(url), 60000);
  }

  function loadScript(source) {
    if (!scripts.has(source)) {
      const promise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        const timer = setTimeout(() => fail(), 20000);
        const fail = () => {
          clearTimeout(timer);
          script.remove();
          reject(new Error(`无法加载 ${source}，请检查文件是否完整，然后重试。`));
        };
        script.src = source;
        script.onload = () => { clearTimeout(timer); resolve(); };
        script.onerror = fail;
        document.head.append(script);
      }).catch(error => { scripts.delete(source); throw error; });
      scripts.set(source, promise);
    }
    return scripts.get(source);
  }

  async function loadFont() {
    if (!grid.fontBase64) await loadScript('assets/papergrid-font.js');
    if (!grid.fontBase64) throw new Error('中文字体加载失败，请重试。');
    return grid.fontBase64;
  }

  function filename(config, extension, pageIndex) {
    const name = { composition: '作文纸', english: '英语作业纸', lined: '横线纸' }[config.paperType];
    return `${name}_${config.paperSize.toUpperCase()}_${pageIndex === undefined ? config.pageCount + '页' : '第' + (pageIndex + 1) + '页'}.${extension}`;
  }

  // 仅在页内缓存绘图状态；每页调用必须从初始态开始，避免假定跨页自动继承样式。
  function drawSceneToPdf(documentPdf, scene) {
    let opacity = 1;
    let fillColor = null;
    let drawColor = null;
    let lineWidth = null;
    let dashKey = null;
    let textColor = null;
    let fontSize = null;

    for (const shape of scene.shapes) {
      const nextOpacity = shape.opacity ?? 1;
      if (nextOpacity !== opacity) {
        documentPdf.setGState(new documentPdf.GState({ opacity: nextOpacity, 'stroke-opacity': nextOpacity }));
        opacity = nextOpacity;
      }
      if (shape.type === 'rect') {
        if (shape.fill !== fillColor) {
          documentPdf.setFillColor(shape.fill);
          fillColor = shape.fill;
        }
        documentPdf.rect(shape.left, shape.top, shape.width, shape.height, 'F');
      } else if (shape.type === 'line') {
        if (shape.color !== drawColor) {
          documentPdf.setDrawColor(shape.color);
          drawColor = shape.color;
        }
        if (shape.width !== lineWidth) {
          documentPdf.setLineWidth(shape.width);
          lineWidth = shape.width;
        }
        const nextDashKey = shape.dash.join(',');
        if (nextDashKey !== dashKey) {
          documentPdf.setLineDashPattern(shape.dash, 0);
          dashKey = nextDashKey;
        }
        documentPdf.line(shape.startX, shape.startY, shape.endX, shape.endY);
      } else {
        if (shape.color !== textColor) {
          documentPdf.setTextColor(shape.color);
          textColor = shape.color;
        }
        const nextFontSize = shape.size * 72 / 25.4;
        if (nextFontSize !== fontSize) {
          documentPdf.setFontSize(nextFontSize);
          fontSize = nextFontSize;
        }
        documentPdf.text(shape.value, shape.left, shape.baseline, { align: shape.align });
      }
    }
    if (opacity !== 1) documentPdf.setGState(new documentPdf.GState({ opacity: 1, 'stroke-opacity': 1 }));
  }

  async function createPdf(input, onProgress = () => {}) {
    const config = grid.validateDocument(input);
    const [font] = await Promise.all([loadFont(), loadScript('assets/jspdf-4.2.1.umd.min.js')]);
    if (!globalThis.jspdf?.jsPDF) throw new Error('PDF 引擎加载失败，请重试。');
    const first = grid.computeLayout(config, 0);
    const orientation = config.paperOrientation === 'l' ? 'landscape' : 'portrait';
    const documentPdf = new globalThis.jspdf.jsPDF({ orientation, unit: 'mm', format: [first.paperWidth, first.paperHeight], compress: true, putOnlyUsedFonts: true });
    documentPdf.addFileToVFS('PaperGridSans.ttf', font);
    documentPdf.addFont('PaperGridSans.ttf', 'PaperGridSans', 'normal');
    documentPdf.setFont('PaperGridSans');
    documentPdf.setProperties({ title: filename(config, 'pdf'), creator: 'PaperGrid' });
    for (let pageIndex = 0; pageIndex < config.pageCount; pageIndex++) {
      const scene = grid.buildScene(config, pageIndex);
      if (pageIndex > 0) documentPdf.addPage([scene.paperWidth, scene.paperHeight], orientation);
      drawSceneToPdf(documentPdf, scene);
      onProgress(pageIndex + 1, config.pageCount);
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    return documentPdf;
  }

  async function exportSvg(config, pageIndex) {
    const font = await loadFont();
    const content = grid.sceneToSvg(grid.buildScene(config, pageIndex), font);
    downloadBlob(new Blob([content], { type: 'image/svg+xml;charset=utf-8' }), filename(config, 'svg', pageIndex));
  }

  // 先按场景物理尺寸算出目标像素并预检，通过后才创建画布；失败原因分开提示，
  // 未知原因不冒充已探测到的浏览器上限。
  function pngSize(scene, dpi) {
    const width = Math.round(scene.paperWidth / 25.4 * dpi);
    const height = Math.round(scene.paperHeight / 25.4 * dpi);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw new Error('图片尺寸无效，请检查纸张与 DPI 设置。');
    if (width * height > pngPixelBudget) {
      const megapixels = (width * height / 1e6).toFixed(1);
      throw new Error(`图片过大：${width} × ${height} 像素（${megapixels} 百万像素），超过 ${pngPixelBudget / 1e6} 百万像素的上限，请选择 150 DPI 或导出 PDF。`);
    }
    return { width, height };
  }

  async function exportPng(config, pageIndex) {
    const font = await loadFont();
    const scene = grid.buildScene(config, pageIndex);
    const size = pngSize(scene, config.pngDpi);
    const canvas = document.createElement('canvas');
    let context;
    let url;
    try {
      canvas.width = size.width;
      canvas.height = size.height;
      context = canvas.getContext('2d');
      if (!context) throw new Error('浏览器无法创建画布，请改用 SVG 或 PDF。');
      url = createUrl(new Blob([grid.sceneToSvg(scene, font)], { type: 'image/svg+xml;charset=utf-8' }));
      const image = new Image();
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('图片生成超时，请重试。')), 20000);
        image.onload = () => { clearTimeout(timer); resolve(); };
        image.onerror = () => { clearTimeout(timer); reject(new Error('图片加载失败，请重试或导出 SVG。')); };
        image.src = url;
      });
      context.drawImage(image, 0, 0, size.width, size.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('PNG 生成失败，请选择较低的 DPI。');
      downloadBlob(blob, filename(config, 'png', pageIndex));
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      if (typeof DOMException === 'function' && error instanceof DOMException || /memory|allocation|too large/i.test(error.message)) {
        throw new Error(`浏览器无法分配 ${size.width} × ${size.height} 的画布，请选择 150 DPI 或导出 PDF。`);
      }
      throw error;
    } finally {
      if (url) releaseUrl(url);
      if (context) {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
  }

  function openPrintPdf(documentPdf, printWindow) {
    documentPdf.autoPrint();
    const url = createUrl(documentPdf.output('blob'));
    printWindow.location.replace(url);
    const timer = setInterval(() => {
      if (printWindow.closed) { releaseUrl(url); clearInterval(timer); }
    }, 1000);
  }

  window.addEventListener('pagehide', () => liveUrls.forEach(releaseUrl));
  Object.assign(grid, { pngPixelBudget, pngSize, downloadBlob, loadFont, filename, drawSceneToPdf, createPdf, exportSvg, exportPng, openPrintPdf });
})(globalThis.PaperGrid ||= {});
