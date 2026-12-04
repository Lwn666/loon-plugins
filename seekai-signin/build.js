#!/usr/bin/env node
/* 构建 seekai-inject.js：把 seekai-page.js 内联成字符串放进模板 */
const fs = require('fs');
const path = require('path');

const dir = __dirname;
const page = fs.readFileSync(path.join(dir, 'seekai-page.js'), 'utf8');
const tpl = fs.readFileSync(path.join(dir, 'inject.tpl.js'), 'utf8');

// 内联进 <script> 时必须避免提前闭合
if (/<\/script/i.test(page)) {
  console.error('FATAL: seekai-page.js 含 </script，会提前闭合标签');
  process.exit(1);
}
// 字符串里的反斜杠/反引号/美元符需安全编码：用 JSON.stringify 生成字面量
const literal = JSON.stringify(page); // 生成合法的 JS 字符串字面量
const marker = '@@PAGE_CODE@@';
if (tpl.split(marker).length !== 2) {
  console.error('FATAL: 模板占位符数量异常');
  process.exit(1);
}
const out = tpl.replace(marker, literal);

if (out.length < page.length) {
  console.error('FATAL: 生成结果异常短');
  process.exit(1);
}
fs.writeFileSync(path.join(dir, 'seekai-inject.js'), out);
console.log('built seekai-inject.js', out.length, 'bytes');
