/**
 * 主题 token 快照工具的单测。
 *
 * 快照表是样式的「存在性白名单」：必须只收 DSH 真正定义的自定义属性，
 * 不能把 var() 引用或已退役的旧名字放进去，否则笔误仍会漏过测试。
 */

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  CLI_PACKAGE_ENTRY,
  DIST_PREFIX,
  THEME_CLIENT_ENTRY,
  collectThemeSnapshot,
  extractThemeTokens,
  openArchive,
} from '../tools/snapshot-theme-tokens.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const SNAPSHOT = JSON.parse(readFileSync(join(here, 'dsw-theme-tokens.json'), 'utf8'));

const fakeArchive = ({ theme, css = {} }) => ({
  readEntry(path) {
    if (path === THEME_CLIENT_ENTRY) return theme ?? null;
    if (path === CLI_PACKAGE_ENTRY) return JSON.stringify({ version: 'test' });
    return css[path] ?? null;
  },
  listFiles(prefix) {
    return Object.keys(css).filter((path) => path.startsWith(prefix));
  },
});

test('主题 token 只枚举定义，不把 var() 引用算进去', () => {
  const text = ':root{--dsw-b:var(--dsw-a);--dsw-a:#fff} .x{color:var(--dsw-referenced-only)}';
  assert.deepEqual(extractThemeTokens(text), ['--dsw-a', '--dsw-b']);
});

test('0.3+ 优先读取主题客户端产物，不混入旧 dist CSS 的退役名字', () => {
  const cssPath = `${DIST_PREFIX}/assets/index-test.css`;
  const archive = fakeArchive({
    theme: 'const css = `--dsw-new:1;--dsw-shared:var(--dsw-static)`;',
    css: { [cssPath]: '--dsw-legacy:1;--dsw-shared:1' },
  });
  const result = collectThemeSnapshot(archive);
  assert.equal(result.kind, 'theme-client');
  assert.deepEqual(result.files, [THEME_CLIENT_ENTRY]);
  assert.deepEqual(result.tokens, ['--dsw-new', '--dsw-shared']);
});

test('没有主题客户端产物时回退扫描旧版 dist CSS', () => {
  const cssPath = `${DIST_PREFIX}/assets/index-test.css`;
  const archive = fakeArchive({ css: { [cssPath]: '--dsw-old:1;--dsw-shared:var(--dsw-old)' } });
  const result = collectThemeSnapshot(archive);
  assert.equal(result.kind, 'legacy-css');
  assert.deepEqual(result.files, [cssPath]);
  assert.deepEqual(result.tokens, ['--dsw-old', '--dsw-shared']);
});

test('当前快照唯一、有序，并已切到当前错误状态 token', () => {
  assert.ok(SNAPSHOT.tokens.length > 0);
  assert.deepEqual(SNAPSHOT.tokens, [...new Set(SNAPSHOT.tokens)].sort());
  assert.ok(SNAPSHOT.tokens.includes('--dsw-alias-state-error-primary'));
  assert.ok(!SNAPSHOT.tokens.includes('--dsw-alias-label-error'));
  assert.match(SNAPSHOT.dshVersion, /^\d+\.\d+\.\d+/);
  assert.match(SNAPSHOT.source, /^dsh-client-ui-theme\/lib\/client\.js$/);
});

test('asar 读取器按 4 字节对齐数据区，不会把头部填充读进文件', () => {
  let headerText = JSON.stringify({ files: { 'a.txt': { size: 5, offset: '0' } } });
  while ((16 + Buffer.byteLength(headerText)) % 4 === 0) headerText += ' ';
  const padding = (4 - ((16 + Buffer.byteLength(headerText)) % 4)) % 4;
  const prefix = Buffer.alloc(16);
  prefix.writeUInt32LE(Buffer.byteLength(headerText), 12);
  const fixture = Buffer.concat([prefix, Buffer.from(headerText), Buffer.alloc(padding), Buffer.from('hello')]);

  const dir = mkdtempSync(join(tmpdir(), 'dsh-liuyao-asar-'));
  try {
    const asarPath = join(dir, 'fixture.asar');
    writeFileSync(asarPath, fixture);
    const archive = openArchive(asarPath);
    assert.equal(archive.readEntry('a.txt'), 'hello');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
