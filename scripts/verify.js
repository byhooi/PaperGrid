'use strict';

// 跨平台验证入口：纯 Node，无第三方依赖，可在 Windows、macOS 和 Linux CI 上运行。
// 检查内容与 scripts/verify.ps1 等价：语法、离线资源、回归测试与空白。
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const scripts = ['config.js', 'layout.js', 'render.js', 'exports.js', 'app.js', 'sw.js', 'assets/papergrid-font.js', 'scripts/test_layout.js', 'scripts/test_exports.js', 'scripts/verify.js'];
const assets = ['favicon.svg', 'manifest.webmanifest', 'assets/jspdf-4.2.1.umd.min.js', 'assets/PaperGridSans.ttf', 'assets/jsPDF-LICENSE.txt', 'assets/NotoSansSC-OFL.txt'];
const tests = ['scripts/test_layout.js', 'scripts/test_exports.js'];
const textExtensions = new Set(['.js', '.html', '.css', '.md', '.ps1', '.py', '.yml', '.json', '.svg', '.webmanifest']);
const generated = new Set(['assets/papergrid-font.js', 'assets/jspdf-4.2.1.umd.min.js']);
const failures = [];

function fail(message) {
  failures.push(message);
  console.error(`FAIL ${message}`);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', ...options });
  return { status: result.status, stdout: result.stdout || '', stderr: result.stderr || '', error: result.error };
}

for (const source of scripts) {
  const result = run(process.execPath, ['--check', source]);
  if (result.status !== 0) fail(`JavaScript 语法检查失败：${source}\n${result.stderr.trim()}`);
}

for (const asset of assets) {
  if (!fs.existsSync(path.join(root, asset))) fail(`缺少离线资源：${asset}`);
}

for (const test of tests) {
  const result = run(process.execPath, [test], { stdio: 'inherit' });
  if (result.status !== 0) fail(`回归测试失败：${test}`);
}

// 已跟踪与未跟踪文件都扫描空白；普通 git diff --check 不覆盖新建文件。
const listed = run('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
if (listed.error || listed.status !== 0) {
  console.warn('跳过空白检查：当前环境无法执行 git ls-files。');
} else {
  const files = listed.stdout.split('\0').filter(Boolean);
  for (const relative of files.sort()) {
    if (generated.has(relative) || !textExtensions.has(path.extname(relative).toLowerCase())) continue;
    const lines = fs.readFileSync(path.join(root, relative), 'utf8').split('\n');
    lines.forEach((line, index) => {
      if (/[ \t]+$/.test(line)) fail(`行尾空白：${relative}:${index + 1}`);
    });
  }
}

const diff = run('git', ['diff', '--check']);
if (!diff.error && diff.status !== 0) fail(`git diff --check 未通过：\n${diff.stdout.trim()}`);

if (failures.length) {
  console.error(`\n验证失败：${failures.length} 项。`);
  process.exitCode = 1;
} else {
  console.log('验证通过：JavaScript 语法、离线资源、布局与导出回归、文件空白。');
}
