(function (grid) {
  'use strict';

  // 单个画布的应用安全预算（像素）。这不是浏览器画布上限：超出时需换 150 DPI 或 PDF，
  // 不因部分历史 Safari 限制统一降低，以免拦截原本可用的 A3 300 DPI。
  const pngPixelBudget = 25000000;
  const scripts = new Map();
  const liveUrls = new Set();
  const liveTimers = new Set();
  let canvasFontPromise = null;

  function releaseUrl(url) {
    URL.revokeObjectURL(url);
    liveUrls.delete(url);
  }

  function createUrl(blob) {
    const url = URL.createObjectURL(blob);
    liveUrls.add(url);
    return url;
  }

  function trackTimeout(callback, delay) {
    const timer = setTimeout(() => {
      liveTimers.delete(timer);
      callback();
    }, delay);
    if (typeof timer?.unref === 'function') timer.unref();
    liveTimers.add(timer);
    return timer;
  }

  function trackInterval(callback, delay) {
    const timer = setInterval(() => callback(timer), delay);
    if (typeof timer?.unref === 'function') timer.unref();
    liveTimers.add(timer);
    return timer;
  }

  function clearTrackedTimer(timer) {
    clearTimeout(timer);
    clearInterval(timer);
    liveTimers.delete(timer);
  }

  function downloadBlob(blob, filename) {
    const url = createUrl(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    trackTimeout(() => releaseUrl(url), 60000);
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

  function decodeBase64(base64) {
    const binary = globalThis.atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return bytes.buffer;
  }

  // 直接用离线 Base64 注册到宿主 FontFaceSet，避免 SVG-in-Image 跨上下文字体竞争和 file:// 限制。
  async function ensureCanvasFont() {
    const font = await loadFont();
    if (typeof globalThis.FontFace !== 'function' || !document.fonts?.add) return font;
    if (!canvasFontPromise) {
      canvasFontPromise = (async () => {
        const face = new globalThis.FontFace('PaperGridSans', decodeBase64(font), { weight: '400', style: 'normal' });
        await face.load();
        document.fonts.add(face);
        if (document.fonts.ready) await document.fonts.ready;
        return font;
      })().catch(error => {
        canvasFontPromise = null;
        throw new Error(`无法加载画布字体：${error.message || '请重试。'}`);
      });
    }
    return canvasFontPromise;
  }

  // 直接消费同一份 scene.shapes 在 Canvas 2D 绘制，跳过 SVG 序列化与浏览器二次光栅化。
  function drawSceneToCanvas(context, scene, dpi) {
    const scale = dpi / 25.4;
    let alpha = 1;
    let strokeKey = '';
    let pendingSolid = false;

    const flushSolid = () => {
      if (!pendingSolid) return;
      context.stroke();
      pendingSolid = false;
    };

    const setAlpha = nextAlpha => {
      if (nextAlpha !== alpha) {
        flushSolid();
        context.globalAlpha = nextAlpha;
        alpha = nextAlpha;
      }
    };

    context.lineCap = 'butt';
    context.lineJoin = 'miter';
    context.textBaseline = 'alphabetic';

    for (const shape of scene.shapes) {
      const nextAlpha = shape.opacity ?? 1;
      if (shape.type === 'line') {
        const dash = shape.dash.length ? shape.dash.map(value => value * scale) : [];
        const lineWidth = shape.width * scale;
        const key = `${shape.color}|${lineWidth}|${dash.join(',')}|${nextAlpha}`;
        if (!dash.length) {
          if (!pendingSolid || key !== strokeKey) {
            flushSolid();
            setAlpha(nextAlpha);
            context.strokeStyle = shape.color;
            context.lineWidth = lineWidth;
            context.setLineDash([]);
            context.beginPath();
            strokeKey = key;
            pendingSolid = true;
          }
          context.moveTo(shape.startX * scale, shape.startY * scale);
          context.lineTo(shape.endX * scale, shape.endY * scale);
        } else {
          // 虚线逐段独立描边，保证跨浏览器每条辅助虚线都严格从相位 0 起步。
          flushSolid();
          setAlpha(nextAlpha);
          if (key !== strokeKey) {
            context.strokeStyle = shape.color;
            context.lineWidth = lineWidth;
            context.setLineDash(dash);
            strokeKey = key;
          }
          context.beginPath();
          context.moveTo(shape.startX * scale, shape.startY * scale);
          context.lineTo(shape.endX * scale, shape.endY * scale);
          context.stroke();
        }
        continue;
      }
      flushSolid();
      setAlpha(nextAlpha);
      if (shape.type === 'rect') {
        context.fillStyle = shape.fill;
        context.fillRect(shape.left * scale, shape.top * scale, shape.width * scale, shape.height * scale);
      } else {
        context.fillStyle = shape.color;
        context.font = `400 ${shape.size * scale}px PaperGridSans, sans-serif`;
        context.textAlign = shape.align;
        context.fillText(shape.value, shape.left * scale, shape.baseline * scale);
      }
    }
    flushSolid();
    if (alpha !== 1) context.globalAlpha = 1;
    context.setLineDash([]);
  }

  async function exportPng(config, pageIndex) {
    await ensureCanvasFont();
    const scene = grid.buildScene(config, pageIndex);
    const size = pngSize(scene, config.pngDpi);
    const canvas = document.createElement('canvas');
    let context;
    try {
      canvas.width = size.width;
      canvas.height = size.height;
      context = canvas.getContext('2d');
      if (!context) throw new Error('浏览器无法创建画布，请改用 SVG 或 PDF。');
      drawSceneToCanvas(context, scene, config.pngDpi);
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
    trackInterval(timer => {
      if (printWindow.closed) { releaseUrl(url); clearTrackedTimer(timer); }
    }, 1000);
  }

  window.addEventListener('pagehide', () => {
    liveTimers.forEach(clearTrackedTimer);
    liveUrls.forEach(releaseUrl);
  });
  Object.assign(grid, { pngPixelBudget, pngSize, downloadBlob, loadFont, ensureCanvasFont, filename, drawSceneToPdf, drawSceneToCanvas, createPdf, exportSvg, exportPng, openPrintPdf });
})(globalThis.PaperGrid ||= {});
