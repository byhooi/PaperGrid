(function (grid) {
  'use strict';

  function buildScene(input, pageIndex = 0) {
    const config = grid.validateConfig(input);
    const layout = grid.computeLayout(config, pageIndex);
    const shapes = [{ type: 'rect', left: 0, top: 0, width: layout.paperWidth, height: layout.paperHeight, fill: config.bgColor }];
    const line = (startX, startY, endX, endY, width = config.innerLineWidth, dash = [], color = config.lineColor, opacity = 1) => {
      shapes.push({ type: 'line', startX, startY, endX, endY, width, dash, color, opacity });
    };
    const text = (value, left, baseline, size, align = 'left') => {
      shapes.push({ type: 'text', value, left, baseline, size, align, color: config.lineColor });
    };
    const english = config.paperType === 'english';
    if (pageIndex === 0 && config.showHeaderInfo) {
      const labels = english ? ['Name:', 'Class:', 'No:'] : ['姓名：', '班级：', '学号：'];
      const availableWidth = layout.paperWidth - config.marginLeft - config.marginRight;
      const slotWidth = availableWidth / labels.length;
      const itemGap = Math.min(5, slotWidth * 0.12);
      const fontSize = Math.max(2.4, Math.min(3.3, availableWidth / 55));
      const baseline = config.marginTop + 5.5;
      labels.forEach((label, labelIndex) => {
        const slotLeft = config.marginLeft + labelIndex * slotWidth;
        text(label, slotLeft, baseline, fontSize);
        const estimatedWidth = english ? label.length * fontSize * 0.56 : label.length * fontSize * 1.02;
        const lineStart = slotLeft + estimatedWidth + 1.2;
        const lineEnd = slotLeft + slotWidth - (labelIndex < labels.length - 1 ? itemGap : 0);
        if (lineEnd > lineStart + 2) line(lineStart, baseline + 1.1, lineEnd, baseline + 1.1, config.innerLineWidth);
      });
    }
    if (pageIndex === 0 && config.showTitleLine) {
      const baseline = config.marginTop + (config.showHeaderInfo ? 19 : 7);
      text(english ? 'Title:' : '题目：', config.marginLeft, baseline, 3.6);
      const lineStart = config.marginLeft + (english ? 10.5 : 11.5);
      const lineEnd = layout.paperWidth - config.marginRight;
      if (lineEnd > lineStart + 2) line(lineStart, baseline + 1.2, lineEnd, baseline + 1.2, config.innerLineWidth);
    }
    layout.columns.forEach((column, columnIndex) => {
      const { left, top, width, height } = column;
      if (config.paperType === 'composition') {
        const { cellWidth, cellHeight, gapHeight } = layout;
        const mergeVerticals = config.splitVerticalLines || gapHeight === 0;
        if (config.gridHelperLine !== 'none') {
          const helperWidth = config.innerLineWidth * 0.7;
          for (let rowIndex = 0; rowIndex < config.rows; rowIndex++) {
            const rowTop = top + rowIndex * (cellHeight + gapHeight);
            const rowBottom = rowTop + cellHeight;
            for (let cellIndex = 0; cellIndex < config.cols; cellIndex++) {
              const cellLeft = left + cellIndex * cellWidth;
              line(cellLeft, rowTop + cellHeight / 2, cellLeft + cellWidth, rowTop + cellHeight / 2, helperWidth, [0.8, 0.8]);
              line(cellLeft + cellWidth / 2, rowTop, cellLeft + cellWidth / 2, rowBottom, helperWidth, [0.8, 0.8]);
              if (config.gridHelperLine === 'mi') {
                line(cellLeft, rowTop, cellLeft + cellWidth, rowBottom, helperWidth, [0.8, 0.8]);
                line(cellLeft + cellWidth, rowTop, cellLeft, rowBottom, helperWidth, [0.8, 0.8]);
              }
            }
          }
        }
        line(left, top, left, top + height, config.outerLineWidth);
        line(left + width, top, left + width, top + height, config.outerLineWidth);
        if (mergeVerticals) {
          for (let columnNumber = 1; columnNumber < config.cols; columnNumber++) {
            const coordinate = left + columnNumber * cellWidth;
            line(coordinate, top, coordinate, top + height);
          }
        }
        for (let rowIndex = 0; rowIndex < config.rows; rowIndex++) {
          const rowTop = top + rowIndex * (cellHeight + gapHeight);
          const rowBottom = rowTop + cellHeight;
          const gapBottom = rowBottom + gapHeight;
          if (rowIndex === 0) line(left, rowTop, left + width, rowTop, config.outerLineWidth);
          line(left, rowBottom, left + width, rowBottom, gapHeight === 0 && rowIndex === config.rows - 1 ? config.outerLineWidth : config.innerLineWidth);
          if (gapHeight > 0) line(left, gapBottom, left + width, gapBottom, rowIndex === config.rows - 1 ? config.outerLineWidth : config.innerLineWidth);
          if (!mergeVerticals) {
            for (let columnNumber = 1; columnNumber < config.cols; columnNumber++) {
              const coordinate = left + columnNumber * cellWidth;
              line(coordinate, rowTop, coordinate, rowBottom);
            }
          }
          if (config.showWordCount && gapHeight > 0.8) {
            const wordsPerColumn = config.cols * config.rows;
            const rowStart = (pageIndex * config.columnsCount + columnIndex) * wordsPerColumn + rowIndex * config.cols;
            const rowEnd = rowStart + config.cols;
            const size = Math.min(gapHeight * 0.75, 2.8);
            const baseline = rowBottom + (gapHeight + size * 0.71) / 2;
            if (config.countStep === 'row') text(String(rowEnd), left + width - 1.2, baseline, size, 'right');
            else {
              const step = Number(config.countStep);
              for (let target = Math.ceil((rowStart + 1) / step) * step; target <= rowEnd; target += step) {
                text(String(target), left + (target - rowStart - 0.5) * cellWidth, baseline, size, 'center');
              }
            }
          }
        }
      } else if (english) {
        const { rows, groupHeight, gapHeight, subHeight } = layout.english;
        for (let rowIndex = 0; rowIndex < rows; rowIndex++) {
          const groupTop = top + rowIndex * (groupHeight + gapHeight);
          line(left, groupTop, left + width, groupTop);
          line(left, groupTop + subHeight, left + width, groupTop + subHeight, config.innerLineWidth, config.englishMidLineStyle === 'solid' ? [] : [1.2, 1.2], config.englishMidLineStyle === 'red' ? '#ef4444' : config.lineColor);
          line(left, groupTop + 2 * subHeight, left + width, groupTop + 2 * subHeight, config.innerLineWidth * 1.2);
          line(left, groupTop + groupHeight, left + width, groupTop + groupHeight);
          if (config.englishSlantedGuides) {
            const offset = groupHeight / Math.tan(75 * Math.PI / 180);
            for (let guideLeft = left + 10; guideLeft + offset < left + width; guideLeft += 15) {
              line(guideLeft + offset, groupTop, guideLeft, groupTop + groupHeight, config.innerLineWidth * 0.6, [0.8, 0.8], config.lineColor, 0.6);
            }
          }
        }
      } else {
        const { rows, spacing } = layout.lined;
        line(left, top, left + width, top, config.outerLineWidth);
        line(left, top + height, left + width, top + height, config.outerLineWidth);
        const dash = config.linedStyle === 'dashed' ? [2, 1.5] : config.linedStyle === 'dotted' ? [0.8, 1.2] : [];
        for (let rowIndex = 1; rowIndex < rows; rowIndex++) line(left, top + rowIndex * spacing, left + width, top + rowIndex * spacing, config.innerLineWidth, dash);
        if (config.linedMarginLine) line(left + 25, top, left + 25, top + height, config.innerLineWidth * 1.3, [], '#ef4444');
      }
    });
    if (config.columnsCount === 2) {
      const foldLeft = config.marginLeft + layout.columnWidth + layout.columnGap / 2;
      line(foldLeft, layout.contentTop, foldLeft, layout.paperHeight - config.marginBottom - (config.showPageNumber ? 8 : 0), config.innerLineWidth, [2, 3]);
    }
    if (config.showPageNumber) text(`- ${pageIndex + 1} -`, layout.paperWidth / 2, layout.footerBaseline, 3, 'center');
    return { ...layout, pageIndex, shapes };
  }

  function escapeXml(value) {
    return String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]);
  }

  function formatSvgNumber(value) {
    const rounded = Number(value.toFixed(4));
    return Object.is(rounded, -0) ? '0' : String(rounded);
  }

  function formatLineStyle(shape) {
    const dash = shape.dash.length ? shape.dash.map(formatSvgNumber).join(',') : '';
    const opacity = shape.opacity !== undefined && shape.opacity !== 1 ? formatSvgNumber(shape.opacity) : '';
    const width = formatSvgNumber(shape.width);
    const key = `${shape.color}|${width}|${dash}|${opacity}`;
    const attrs = `stroke="${escapeXml(shape.color)}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ''}${opacity ? ` opacity="${opacity}"` : ''}`;
    return { key, attrs };
  }

  function flushLineBatch(batch, parts) {
    if (!batch.length) return;
    if (batch.length === 1) {
      const shape = batch[0].shape;
      parts.push(`<line x1="${formatSvgNumber(shape.startX)}" y1="${formatSvgNumber(shape.startY)}" x2="${formatSvgNumber(shape.endX)}" y2="${formatSvgNumber(shape.endY)}" ${batch[0].attrs}/>`);
    } else {
      // 每个 M 子路径会按 SVG 规范重置虚线相位，因此同样式连续线段合批不影响虚线节奏。
      const d = batch.map(({ shape }) => `M${formatSvgNumber(shape.startX)} ${formatSvgNumber(shape.startY)}L${formatSvgNumber(shape.endX)} ${formatSvgNumber(shape.endY)}`).join('');
      parts.push(`<path d="${d}" fill="none" ${batch[0].attrs}/>`);
    }
    batch.length = 0;
  }

  function sceneToSvg(scene, embeddedFont = '') {
    const parts = [];
    const lineBatch = [];
    for (const shape of scene.shapes) {
      if (shape.type === 'line') {
        const style = formatLineStyle(shape);
        if (lineBatch.length && lineBatch[0].key !== style.key) flushLineBatch(lineBatch, parts);
        lineBatch.push({ shape, ...style });
        continue;
      }
      flushLineBatch(lineBatch, parts);
      if (shape.type === 'rect') {
        parts.push(`<rect x="${formatSvgNumber(shape.left)}" y="${formatSvgNumber(shape.top)}" width="${formatSvgNumber(shape.width)}" height="${formatSvgNumber(shape.height)}" fill="${escapeXml(shape.fill)}"/>`);
      } else {
        const anchor = { left: 'start', center: 'middle', right: 'end' }[shape.align];
        parts.push(`<text x="${formatSvgNumber(shape.left)}" y="${formatSvgNumber(shape.baseline)}" font-size="${formatSvgNumber(shape.size)}" font-family="PaperGridSans, sans-serif" fill="${escapeXml(shape.color)}" text-anchor="${anchor}">${escapeXml(shape.value)}</text>`);
      }
    }
    flushLineBatch(lineBatch, parts);
    const fontStyle = embeddedFont ? `<defs><style>@font-face{font-family:PaperGridSans;src:url(data:font/ttf;base64,${embeddedFont}) format('truetype');}</style></defs>` : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${formatSvgNumber(scene.paperWidth)}mm" height="${formatSvgNumber(scene.paperHeight)}mm" viewBox="0 0 ${formatSvgNumber(scene.paperWidth)} ${formatSvgNumber(scene.paperHeight)}" role="img" aria-label="稿纸第 ${scene.pageIndex + 1} 页">${fontStyle}${parts.join('')}</svg>`;
  }

  Object.assign(grid, { buildScene, sceneToSvg });
})(globalThis.PaperGrid ||= {});
