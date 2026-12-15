/**
 * 从 DSH 安装包重新枚举 `--dsw-*` 主题 token，刷新 `test/dsw-theme-tokens.json`。
 * DSH 0.3+ 从 `dsh-client-ui-theme/lib/client.js` 的自定义属性定义中取；旧版回退扫描 dist CSS。
 *
 * 为什么需要它：`test/client-ui.test.js` 用这张快照拦住「样式里写了 DSH 不存在的
 * token」这类笔误（曾经把 `--dsw-alias-brand-primary`——一个前景/强调色 token——
 * 当成按钮背景，导致浅色黑底黑字、深色白底白字）。DSH 升级后 token 可能有增减，
 * 届时重跑本脚本刷新快照，再跑测试。
 *
 * 用法：`node tools/snapshot-theme-tokens.mjs [asar路径]`
 */

import { existsSync, openSync, readSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 候选的 app.asar 位置。
 *
 * 这里**不写死任何用户名或盘符**——桌面版可能装在任意盘。解析顺序：
 *   1. 命令行参数
 *   2. `DSH_ASAR` 环境变量
 *   3. `%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\app.asar`
 *   4. `%PROGRAMFILES%\DeepSeek Harness\resources\app.asar`
 * 都找不到时会给出可操作的报错，而不是猜一个路径然后 ENOENT。
 */
export const asarCandidates = (explicit) => [
  explicit,
  process.env.DSH_ASAR,
  process.env.LOCALAPPDATA === undefined ? undefined : join(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness', 'resources', 'app.asar'),
  process.env.PROGRAMFILES === undefined ? undefined : join(process.env.PROGRAMFILES, 'DeepSeek Harness', 'resources', 'app.asar'),
].filter((candidate) => typeof candidate === 'string' && candidate.length > 0);

/** 取第一个真实存在的候选路径；都不存在返回 undefined。 */
export const resolveAsar = (explicit) => asarCandidates(explicit).find((candidate) => existsSync(candidate));

/** Web 前端 dist 在 asar 里的路径前缀。 */
export const DIST_PREFIX = 'dsh/node_modules/@deepseek-ai/dsh-web-frontend/dist';

/** 0.3+ 的主题客户端产物（token 定义已编译进 JS）。 */
export const THEME_PREFIX = 'dsh/node_modules/@deepseek-ai/dsh-client-ui-theme';
export const THEME_CLIENT_ENTRY = `${THEME_PREFIX}/lib/client.js`;
export const CLI_PACKAGE_ENTRY = 'dsh/node_modules/@deepseek-ai/dsh/package.json';

const OUT_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'test', 'dsw-theme-tokens.json');

/** 只枚举自定义属性**定义**（`--dsw-x:`），不把 `var(--dsw-x)` 引用当成已定义。 */
export const extractThemeTokens = (text) => [...new Set(
  [...text.matchAll(/(--dsw-[a-z0-9-]+)\s*:/g)].map((match) => match[1]),
)].sort();

/** 在已打开的 asar 里取当前版本的主题 token；新版优先，0.2.x 回退旧 CSS。 */
export const collectThemeSnapshot = (archive) => {
  const themeClient = archive.readEntry(THEME_CLIENT_ENTRY);
  if (themeClient !== null) {
    const tokens = extractThemeTokens(themeClient);
    if (tokens.length === 0) throw new Error(`${THEME_CLIENT_ENTRY} 中没有找到 --dsw-* 定义`);
    return { kind: 'theme-client', files: [THEME_CLIENT_ENTRY], tokens };
  }

  const cssFiles = archive.listFiles(DIST_PREFIX).filter((file) => file.endsWith('.css'));
  if (cssFiles.length === 0) throw new Error(`找不到 ${THEME_CLIENT_ENTRY}，也没有 ${DIST_PREFIX} 下的 CSS`);
  const tokens = extractThemeTokens(cssFiles.map((file) => archive.readEntry(file) ?? '').join('\n'));
  if (tokens.length === 0) throw new Error(`${DIST_PREFIX} 的 CSS 中没有找到 --dsw-* 定义`);
  return { kind: 'legacy-css', files: cssFiles, tokens };
};

const readDshVersion = (archive) => {
  const manifest = archive.readEntry(CLI_PACKAGE_ENTRY);
  if (manifest === null) return null;
  try {
    return JSON.parse(manifest).version ?? null;
  } catch {
    return null;
  }
};

/**
 * 用最小的 asar 读取器打开归档（只读头部 + 按需读取条目，不依赖任何第三方包）。
 * @param asarPath asar 文件路径。
 * @returns `{ readEntry, listFiles }`。
 */
export const openArchive = (asarPath) => {
  const fd = openSync(asarPath, 'r');
  const sizeBuffer = Buffer.alloc(16);
  readSync(fd, sizeBuffer, 0, 16, 0);
  const headerSize = sizeBuffer.readUInt32LE(12);
  const headerBuffer = Buffer.alloc(headerSize);
  readSync(fd, headerBuffer, 0, headerSize, 16);
  const header = JSON.parse(headerBuffer.toString('utf8'));
  // 条目 offset 相对于数据区；数据区从「16 字节文件头 + JSON 头」按 4 字节对齐后开始。
  const baseOffset = Math.ceil((16 + headerSize) / 4) * 4;

  const nodeAt = (path) => {
    let current = header;
    for (const part of path.split('/')) {
      if (current?.files?.[part] === undefined) return null;
      current = current.files[part];
    }
    return current;
  };

  return {
    readEntry(path) {
      const entry = nodeAt(path);
      if (entry === null || entry.files) return null;
      const offset = Number.parseInt(entry.offset, 10);
      if (!Number.isFinite(offset)) return null;
      const buffer = Buffer.alloc(entry.size);
      readSync(fd, buffer, 0, entry.size, baseOffset + offset);
      return buffer.toString('utf8');
    },
    listFiles(path, out = []) {
      const entry = nodeAt(path);
      if (entry === null) return out;
      for (const key of Object.keys(entry.files ?? {})) {
        const child = entry.files[key];
        const childPath = `${path}/${key}`;
        if (child.files) this.listFiles(childPath, out);
        else out.push(childPath);
      }
      return out;
    },
  };
};

const main = () => {
  const asarPath = resolveAsar(process.argv[2]);
  if (asarPath === undefined) {
    console.error('找不到 app.asar。请显式指定路径，例如：');
    console.error('  node tools/snapshot-theme-tokens.mjs "D:\\path\\to\\DeepSeek Harness\\resources\\app.asar"');
    console.error('或设置环境变量 DSH_ASAR。已尝试的位置：');
    for (const candidate of asarCandidates(process.argv[2])) console.error(`  - ${candidate}`);
    process.exit(1);
  }
  const archive = openArchive(asarPath);
  let collected;
  try {
    collected = collectThemeSnapshot(archive);
  } catch (error) {
    console.error(`${asarPath}：${String(error?.message ?? error)}`);
    process.exit(1);
  }
  const { tokens: sorted, files } = collected;
  const version = readDshVersion(archive);
  const source = files.map((file) => file.replace('dsh/node_modules/@deepseek-ai/', '')).join(' + ');
  writeFileSync(OUT_FILE, `${JSON.stringify({
    note: 'DSH 运行版本实际定义的 --dsw-* 主题 token 快照（只枚举自定义属性定义，不含 var() 引用）。client.js 只允许使用这张表里的 token；表外名称视为笔误，测试会失败。',
    source,
    capturedFrom: version === null ? 'DeepSeek Harness app.asar' : `DeepSeek Harness ${version} app.asar`,
    dshVersion: version,
    tokens: sorted,
  }, null, 2)}\n`, 'utf8');

  console.log(`已写入 ${OUT_FILE}`);
  console.log(`DSH 版本：${version ?? '(未读到清单)'}`);
  console.log(`来源（${collected.kind === 'theme-client' ? '主题客户端产物' : '旧版 dist CSS'}）：${source}`);
  console.log(`token 数：${sorted.length}`);
};

if (process.argv[1] !== undefined && process.argv[1].endsWith('snapshot-theme-tokens.mjs')) {
  main();
}
