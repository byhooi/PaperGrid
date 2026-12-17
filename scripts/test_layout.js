'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
for (const source of ['config.js', 'layout.js', 'render.js']) require(path.join(__dirname, '..', source));
const grid = globalThis.PaperGrid;
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.000001, `${actual} != ${expected}`);
const gapOptions = [
  { gapMode: 'fixed', gapHeightMm: 2 },
  { gapMode: 'fixed', gapHeightMm: 0 },
  { gapMode: 'fixed', gapHeightMm: 4 },
  { gapMode: 'ratio', gapRatio: 0 },
  { gapMode: 'ratio', gapRatio: 0.5 },
  { enableGap: false },
];
let cases = 0;
let rejected = 0;

for (const [preset, compositionFitMode] of [
  ['primary-300', 'fill'], ['primary-300', 'square'],
  ['sample-400', 'fill'], ['sample-400', 'square'],
  ['english-four', 'fill'], ['lined-paper', 'fill'],
]) {
  for (const paperSize of Object.keys(grid.paperSpecs)) {
    for (const paperOrientation of ['p', 'l']) {
      for (const columnsCount of [1, 2]) {
        for (const header of [false, true]) {
          for (const gap of preset === 'primary-300' ? gapOptions : [{}]) {
            const config = {
              ...grid.presets[preset], ...gap, paperSize, paperOrientation, columnsCount, compositionFitMode,
              marginLeft: 13, marginRight: 21, marginBottom: 5, pageCount: 3,
              showHeaderInfo: header, showTitleLine: header, showPageNumber: true,
              gridHelperLine: 'mi', splitVerticalLines: true, englishSlantedGuides: true,
            };
            // 小纸张叠加页眉和大固定槽时，可能连 1 mm 格子也放不下。
            const paperHeight = grid.paperSpecs[paperSize][paperOrientation === 'p' ? 'height' : 'width'];
            const availableHeight = paperHeight - config.marginTop - config.marginBottom - (header ? 26 : 0) - 8;
            if (config.paperType === 'composition' && config.enableGap && config.gapMode === 'fixed' && availableHeight / config.rows - config.gapHeightMm < 1) {
              assert.throws(() => grid.validateDocument(config), /边长不足/);
              rejected++;
              continue;
            }
            grid.validateDocument(config);
            for (const pageIndex of [0, 2]) {
              const scene = grid.buildScene(config, pageIndex);
              const spec = grid.paperSpecs[paperSize];
              close(scene.paperWidth, paperOrientation === 'p' ? spec.width : spec.height);
              close(scene.paperHeight, paperOrientation === 'p' ? spec.height : spec.width);
              for (const [index, column] of scene.columns.entries()) {
                const slotLeft = config.marginLeft + index * (scene.columnWidth + scene.columnGap);
                close(column.left - slotLeft, slotLeft + scene.columnWidth - column.left - column.width);
                close(column.top - scene.contentTop, scene.contentTop + scene.contentHeight - column.top - column.height);
                assert.ok(column.width <= scene.columnWidth + 0.000001);
                assert.ok(column.height <= scene.contentHeight + 0.000001);
                if (config.paperType === 'composition') {
                  if (compositionFitMode === 'square') close(scene.cellWidth, scene.cellHeight);
                  else {
                    close(column.width, scene.columnWidth);
                    close(column.height, scene.contentHeight);
                  }
                  close(column.width, config.cols * scene.cellWidth);
                  close(column.height, config.rows * (scene.cellHeight + scene.gapHeight));
                  const expectedGap = !config.enableGap ? 0 : config.gapMode === 'fixed' ? config.gapHeightMm : scene.cellHeight * config.gapRatio;
                  close(scene.gapHeight, expectedGap);
                  assert.ok(Math.abs(column.width - scene.columnWidth) < 0.000001 || Math.abs(column.height - scene.contentHeight) < 0.000001);
                } else if (config.paperType === 'english') {
                  close(scene.english.groupHeight / scene.english.gapHeight, config.englishGroupHeight / config.englishGapHeight);
                } else {
                  close(scene.lined.spacing, scene.contentHeight / config.linedRows);
                }
              }
              if (columnsCount === 2) {
                const fold = scene.shapes.find(shape => shape.type === 'line' && shape.dash.join(',') === '2,3');
                const center = config.marginLeft + (scene.paperWidth - config.marginLeft - config.marginRight) / 2;
                close(fold.startX, center);
                close(fold.endX, center);
              }
              for (const shape of scene.shapes) {
                if (shape.type === 'line') {
                  for (const x of [shape.startX, shape.endX]) assert.ok(x >= 0 && x <= scene.paperWidth + 0.000001);
                  for (const y of [shape.startY, shape.endY]) assert.ok(y >= 0 && y <= scene.paperHeight + 0.000001);
                } else if (shape.type === 'text') {
                  assert.ok(shape.left >= 0 && shape.left <= scene.paperWidth);
                  assert.ok(shape.baseline > 0 && shape.baseline < scene.paperHeight);
                  if (pageIndex > 0) assert.ok(!/姓名|Name:|题目|Title:/.test(shape.value));
                }
              }
              const svg = grid.sceneToSvg(scene);
              assert.ok(svg.includes(`width="${scene.paperWidth}mm" height="${scene.paperHeight}mm" viewBox="0 0 ${scene.paperWidth} ${scene.paperHeight}"`));
              assert.ok(!svg.includes('NaN'));
              cases++;
            }
          }
        }
      }
    }
  }
}

// 400 字默认大格铺满，保留窄行槽；正方格模式仍可主动选择。
const sample400 = grid.presets['sample-400'];
assert.equal(sample400.cols, 20);
assert.equal(sample400.rows, 20);
assert.equal(sample400.gapMode, 'fixed');
assert.equal(sample400.compositionFitMode, 'fill');
assert.equal(grid.presets['primary-300'].compositionFitMode, 'fill');
const portrait400 = grid.computeLayout(sample400);
close(portrait400.cellWidth, 9.1);
close(portrait400.cellHeight, 11.65);
close(portrait400.gapHeight, 1.8);
close(portrait400.columns[0].top, 14);
const square400 = grid.computeLayout({ ...sample400, compositionFitMode: 'square' });
close(square400.cellWidth, square400.cellHeight);
close(square400.gapHeight, 1.8);
assert.ok(square400.columns[0].top > portrait400.columns[0].top);

// 非适配模式保留原尺寸；方向切换不自动改行列数。
for (const paperOrientation of ['p', 'l']) {
  const composition = grid.computeLayout({ ...grid.defaults, paperOrientation, cols: 25, rows: 5, fillVerticalHeight: false });
  close(composition.cellWidth, composition.columnWidth / 25);
  close(composition.cellHeight, composition.cellWidth);
  close(composition.gapHeight, 2);
  const english = grid.computeLayout({ ...grid.presets['english-four'], paperOrientation, englishRows: 5, englishFillVertical: false });
  close(english.english.groupHeight, 9);
  close(english.english.gapHeight, 5);
  const lined = grid.computeLayout({ ...grid.presets['lined-paper'], paperOrientation, linedRows: 5, linedFillVertical: false });
  close(lined.lined.spacing, 9.5);
}

// 超高建议使用当前毫米尺寸，英语末组不额外计入组间距。
for (const [input, unit, expected] of [
  [{ ...grid.defaults, fillVerticalHeight: false }, '行', 9],
  [{ ...grid.presets['english-four'], englishFillVertical: false }, '组', 13],
  [{ ...grid.presets['lined-paper'], linedFillVertical: false }, '行', 18],
]) {
  const config = { ...input, paperOrientation: 'l' };
  assert.throws(() => grid.validateDocument(config), new RegExp(`减少至 ${expected} ${unit}以内`));
  const key = config.paperType === 'composition' ? 'rows' : config.paperType === 'english' ? 'englishRows' : 'linedRows';
  grid.validateDocument({ ...config, [key]: expected });
  assert.throws(() => grid.validateDocument({ ...config, [key]: expected + 1 }));
}
assert.throws(() => grid.computeLayout({ paperType: 'english', paperSize: 'a5', paperOrientation: 'l', marginTop: 40, marginBottom: 40, englishGroupHeight: 25, englishGapHeight: 20, englishFillVertical: false }), /最多可放 1 组，.*最少 5 组/);
assert.throws(() => grid.computeLayout({ paperSize: 'a5', paperOrientation: 'l', gapHeightMm: 15 }), /边长不足/);

// 横版推荐保留字数，首尾页的字数跨栏连续，行末标记跟随实际内容边界。
for (const [cols, rows, words] of [[25, 12, 300], [25, 16, 400]]) {
  for (const countStep of ['100', 'row']) {
    const config = { ...grid.defaults, cols, rows, paperOrientation: 'l', columnsCount: 2, pageCount: 3, showHeaderInfo: true, showTitleLine: true, countStep };
    assert.equal(cols * rows, words);
    for (const pageIndex of [0, 2]) {
      const scene = grid.buildScene(config, pageIndex);
      const counts = scene.shapes.filter(shape => shape.type === 'text' && /^\d+$/.test(shape.value));
      assert.equal(Number(counts.at(-1).value), (pageIndex + 1) * 2 * words);
      assert.equal(Number(counts[0].value), pageIndex * 2 * words + (countStep === 'row' ? cols : 100));
      if (countStep === 'row') {
        counts.forEach((shape, index) => {
          const column = scene.columns[Math.floor(index / rows)];
          close(shape.left, column.left + column.width - 1.2);
        });
      }
    }
  }
}

// JSON 字段及旧配置兼容性保持不变。
assert.deepEqual(grid.parseConfiguration(grid.serializeConfiguration(grid.defaults)), grid.defaults);
assert.equal(grid.parseConfiguration('{"gapRatio":0.3}').gapMode, 'ratio');
for (const input of ['{"version":2,"config":{}}', '{"unknown":true}', '{"lineColor":"bad"}', '{"pageCount":-1}', '{']) {
  assert.throws(() => grid.parseConfiguration(input));
}
assert.equal(grid.parseConfiguration('{"cols":20}').compositionFitMode, 'fill');
for (const compositionFitMode of ['fill', 'square']) {
  const config = { ...grid.defaults, compositionFitMode };
  assert.deepEqual(grid.parseConfiguration(grid.serializeConfiguration(config)), config);
}
assert.throws(() => grid.validateConfig({ compositionFitMode: 'stretch' }));
assert.throws(() => grid.validateConfig({ compositionFitMode: true }));

// 贯通竖线仅在允许贯穿或无行间槽时合并；默认槽高>0且不贯穿时保留行间留白。
const unmerged = grid.buildScene({ ...grid.defaults, columnsCount: 2 }, 0);
const mergedBySplit = grid.buildScene({ ...grid.defaults, columnsCount: 2, splitVerticalLines: true }, 0);
const mergedByZeroGap = grid.buildScene({ ...grid.defaults, columnsCount: 2, enableGap: false }, 0);
const verticalSegments = scene => scene.shapes.filter(shape => shape.type === 'line' && Math.abs(shape.startX - shape.endX) < 0.0001 && Math.abs(shape.width - grid.defaults.innerLineWidth) < 0.0001 && !shape.dash.length);
assert.equal(verticalSegments(unmerged).length, 2 * grid.defaults.rows * (grid.defaults.cols - 1));
assert.equal(verticalSegments(mergedBySplit).length, 2 * (grid.defaults.cols - 1));
assert.equal(verticalSegments(mergedByZeroGap).length, 2 * (grid.defaults.cols - 1));
for (const shape of verticalSegments(mergedBySplit)) {
  close(shape.startY, mergedBySplit.columns[0].top);
  close(shape.endY, mergedBySplit.columns[0].top + mergedBySplit.columns[0].height);
}

// SVG 合批输出保持虚线子路径相位与精确线宽，省略冗余默认属性。
const miScene = grid.buildScene({ ...grid.presets['primary-300'], gridHelperLine: 'mi', columnsCount: 2 }, 0);
const miSvg = grid.sceneToSvg(miScene);
assert.ok(miSvg.includes('stroke-width="0.105"'), '辅助线宽 0.105 mm 不应被四舍五入截断');
assert.ok(!miSvg.includes('stroke-dasharray="none"'), '实线不应输出冗余 stroke-dasharray="none"');
assert.ok(!miSvg.includes('opacity="1"'), '默认不透明不应输出冗余 opacity="1"');
const helperPaths = [...miSvg.matchAll(/<path d="([^"]+)"[^>]*stroke-dasharray="0\.8,0\.8"/g)].map(match => match[1]);
assert.equal(helperPaths.length, 2, '双栏米字格辅助线应按栏合批为 2 个 path');
const totalSubpaths = helperPaths.reduce((sum, d) => sum + (d.match(/M/g) || []).length, 0);
assert.equal(totalSubpaths, 2 * grid.defaults.cols * grid.defaults.rows * 4, '合批后子路径数应与格内辅助线数量严格一致');

// 新增预设：800 字考场作文纸与低年级田字格。
const exam800 = grid.presets['exam-800'];
grid.validateDocument(exam800);
assert.equal(exam800.cols * exam800.rows * exam800.pageCount, 800);
assert.equal(exam800.showHeaderInfo, true);
assert.equal(exam800.showTitleLine, true);
assert.equal(exam800.showPageNumber, true);
const examPage2 = grid.buildScene(exam800, 1);
const examPage2Counts = examPage2.shapes.filter(shape => shape.type === 'text' && /^\d+$/.test(shape.value));
assert.equal(Number(examPage2Counts.at(-1).value), 800);

const tianPractice = grid.presets['tian-practice'];
grid.validateDocument(tianPractice);
const tianLayout = grid.computeLayout(tianPractice);
close(tianLayout.cellWidth, tianLayout.cellHeight);
assert.equal(tianPractice.gridHelperLine, 'tian');
assert.equal(tianPractice.showWordCount, false);

// 页眉信息栏与题目行改用矢量横线：窄纸张大边距下字号可读且全部线条不越界。
for (const paperType of ['composition', 'english']) {
  const narrow = grid.buildScene({
    ...grid.defaults, paperType, paperSize: 'a5', paperOrientation: 'p',
    marginLeft: 40, marginRight: 40, showHeaderInfo: true, showTitleLine: true,
    cols: 10, rows: 10, englishRows: 8,
  }, 0);
  const headerTexts = narrow.shapes.filter(shape => shape.type === 'text' && shape.baseline < narrow.contentTop);
  assert.equal(headerTexts.length, 4, '信息栏 3 项 + 题目行 1 项共 4 处标签');
  for (const label of headerTexts) {
    assert.ok(!label.value.includes('___'), '页眉不再使用下划线字符拼接填表线');
    assert.ok(label.size >= 2.4, `窄纸张页眉字号不应过小，实际 ${label.size}`);
  }
  const headerLines = narrow.shapes.filter(shape => shape.type === 'line' && shape.startY < narrow.contentTop);
  assert.equal(headerLines.length, 4, '信息栏 3 条 + 题目行 1 条共 4 条矢量下划线');
  for (const underline of headerLines) {
    assert.ok(underline.startX >= 40 && underline.endX <= narrow.paperWidth - 40 + 0.000001);
    assert.ok(underline.endX > underline.startX + 2);
  }
}

assert.equal(rejected, 4);
console.log(`布局回归通过：${cases} 种有效页面组合、${rejected} 种无法排版配置，以及新预设、矢量页眉、固定尺寸、超高恢复、跨页字数、竖线合批和配置兼容检查。`);
