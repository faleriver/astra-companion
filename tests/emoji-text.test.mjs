import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const require = createRequire(import.meta.url);
function load(file, dependencies = {}, globals = {}) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
    fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, { exports, Intl, require(name) {
    if (name in dependencies) return dependencies[name];
    if (name === 'react/jsx-runtime') return require(name);
    throw new Error('Unexpected dependency: ' + name);
  }, ...globals });
  return exports;
}
const emoji = load('../src/renderer/src/utils/emoji-text.ts');
const format = load('../src/renderer/src/utils/chat-format.ts');
const rows = text => JSON.parse(JSON.stringify(emoji.splitDisplayText(text)));

test('common emoji are displayed separately without removing or replacing original text', () => {
  const text = '你好 😊 ❤️ ✨ 😂'; const parts = rows(text);
  assert.equal(parts.map(part => part.text).join(''), text);
  assert.deepEqual(parts.filter(part => part.emoji).map(part => part.text), ['😊', '❤️', '✨', '😂']);
});
test('joined families, skin tones, flags and keycaps stay in whole grapheme clusters', () => {
  const parts = rows('👩🏽‍💻👨‍👩‍👧‍👦🇨🇳1️⃣');
  assert.deepEqual(parts, ['👩🏽‍💻','👨‍👩‍👧‍👦','🇨🇳','1️⃣'].map(text => ({text,emoji:true})));
});
test('plain text, code and control-looking strings retain exact literal semantics', () => {
  const text = 'let x = [joy]; 123 # * :joy: <img src=x onerror=alert(1)>\n```go\nreturn "😊"\n```';
  assert.equal(rows(text).map(part => part.text).join(''), text);
  assert.equal(rows('123 # * :joy: [joy]')[0].emoji, false);
});
test('missing Segmenter falls back to intact text rather than splitting joined emoji', () => {
  const fallback = load('../src/renderer/src/utils/emoji-text.ts', {}, {Intl:{}});
  const text = '👩🏽‍💻你好';
  assert.equal(fallback.splitDisplayText(text)[0].text, text);
});
test('rendering preserves emoji as text and escapes HTML without accepting unsafe markup', () => {
  const {default: ChatText} = load('../src/renderer/src/components/sidebar/chat-text.tsx', {
    '@/utils/emoji-text': emoji, '@/utils/chat-format': format, '../conversation/copy-button': {default:()=>null}, './chat-text.css': {},
  });
  const html = renderToStaticMarkup(React.createElement(ChatText, {text:'你好😊 <img src=x onerror=alert(1)> & [joy]'}));
  assert.match(html, /class="astra-emoji">😊<\/span>/);
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(!html.includes('<img')); assert.ok(html.includes('[joy]'));
});
