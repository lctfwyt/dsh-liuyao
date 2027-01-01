# 开发文档 · dsh-liuyao

面向维护者。用户安装、使用与卸载见 [README](../README.md)。

## 1. 目录与职责

| 路径 | 职责 |
| --- | --- |
| `package.json` | 包名、导出、`dsh.bundle.patch`、`dsh.client` 与发布文件列表 |
| `cordis.patch.yml` | 向 profile 插入 `id: liuyao` 的一行，包名同时挂载 Host 与 Client |
| `lib/index.js` | Host 入口：注册工具、技能，并惰性挂载卦例 HTTP 路由 |
| `lib/tools.js` | `liuyao_cast` / `liuyao_cases` 的定义与执行（手写 JSON Schema） |
| `lib/archive.js` | 卦例库：原子写、写链串行化、损坏自愈、条数上限 |
| `lib/doctrine.js`、`lib/doctrine.md` | 解卦体例（技能正文与工具内嵌摘要） |
| `lib/engine/` | 纯函数引擎：日历、取爻、装卦、纳甲、格式化成 Markdown |
| `lib/client.js` | 预编译的手写惰性 CJS bundle（无打包器），界面、样式与卡片 |
| `test/` | 单测与主题 token 快照 `dsw-theme-tokens.json` |
| `tools/` | 客户端离线自检、测试运行器、主题快照脚本 |

## 2. Host

### 2.1 插件契约

- `lib/index.js` 导出 `name = 'liuyao'`、`inject = ['tools', 'skills']`、`apply(ctx)`；不导出 `Config`。
- Host 与 `lib/engine/*` **只 import `node:*` 内建模块**，不依赖任何 `@deepseek-ai/*` 包。工具定义直接写标准 JSON Schema，允许的子集由 `test/tools.test.js` 锁定。
- `webServer` **不能**写进模块级 `inject`（headless 没有该服务）。用 `ctx.inject(['webServer'], scope => ...)` 局部等待；服务缺席时工具仍可用，只是没有卦例路由。
- 工具用 `ctx.tools.register(...)`，技能用 `ctx.skills.register({ name, description, content, source })`；它们随插件 fiber 自动撤销。

| 工具 | 行为 |
| --- | --- |
| `liuyao_cast` | `method='coins'` 由 Host 用加密随机数一键起卦；`method='lines'` 按给出的六个爻值装卦 |
| `liuyao_cases` | 卦例 `list` / `get` / `delete` / `clear` |

`liuyao_cast` 的 `output.render` 返回两段：给模型阅读的卦盘 Markdown，以及供界面卡片解析的 `JSON.stringify({ __liuyao: 'chart', ... })` 信封。卡片必须由客户端注册 `tool.call.toolview`；Host 的 `presentCall` / `presentResult` 不会传到浏览器。

### 2.2 数据、技能与路由

- 卦例存在 `$DSH_HOME/liuyao/cases.json`（缺失时回退 `~/.dsh`）。`DSH_HOME` 为空或损坏文件会备份后空库启动；不静默丢历史数据。
- 解卦技能名必须匹配 DSH 的 `SKILL_NAME` 正则；完整正文在 `lib/doctrine.md`，精简版内嵌工具描述。
- 路由为 `ctx.webServer.register({ kind: 'prefix', path: '/dsh-liuyao', handler })`：`GET /status`、`GET /cases`、`GET|DELETE /cases/:id`。走 HTTP 是因为 `dsh-api-remotes` 的命名空间在构建期固定，第三方插件无法运行期新增。
- DSH 0.3 起路由带认证；匿名裸请求返回 401，同源浏览器 `fetch` 会自动带 Cookie。写探针时先用页面 token 换取会话 Cookie。

### 2.3 插件页展示元数据

DSH 读取顺序：先解析 `<包名>/locale/en.json`（**锚点**，缺失就完全不看语言文件），再枚举同目录 `*.json`，最后读取每个文件的 `meta.title` / `meta.description`。因此：

- `package.json` 的 `exports` 必须声明 `"./locale/*.json"`，否则展示元数据会静默退回 `description`。
- 文案必须放在 `meta` 内；语言文件名须是合法的小写语言 id。
- 修改只影响插件页展示，重读即可，无需重启；`package.json` 的 `description` 只作 `en` 兜底。

## 3. Client

### 3.1 bundle 格式

`lib/client.js` 是预编译产物，以 `window.__ModuleLoader__.load({ id: 'dsh-liuyao', factory(require) { ... } })` 注册，工厂返回 `{ inject: ['slots', 'locale'], apply, __internals }`。JSX 不可用，统一 `const h = React.createElement`；不要 import 引擎或其它 ESM，浏览器端常量表须由 `test/client.test.js` 与引擎逐项核对。

`require()` 的可用模块由 **DSH 启动图**决定：0.3 改为动态模块图，`react` 由 `ui-react` 行提供；0.2.x 的固定 seed 表是历史情况。本插件只 `require('react')`。`tools/check-client.mjs` 的 `SEED_SPECIFIERS` 仅是 0.2.x 离线白名单，升级时须核对新版运行图，不能把它当成 0.3 的完整清单。

### 3.2 扩展点

| 扩展点 | 用法 |
| --- | --- |
| `conversation.input.dock` | `ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({ name, id: 'liuyao', order: 30, locale: 'liuyao', inject }, LiuyaoDock))` |
| `tool.call.toolview` | `ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({ name, key: 'liuyao_cast', locale: 'liuyao' }, CastCard))` |
| `ctx.locale.register('liuyao', { zh, en })` | 中英文案；两份字典的键集必须一致 |

`inject(sessionId)` 返回 `{ send }`，内部经 `ctx.get('sessions')` 取会话绑定并调用 `session.prompt([{ type: 'text', text }], 'queue')`。`sessions` 故意不进模块级 `inject`：服务缺席时只降级为 composer 草稿，面板与卡片仍可用。

### 3.3 样式与卸载生命周期

- 只使用 DSH 真实存在的 `--dsw-*` token，并保留兜底值；快照由 `tools/snapshot-theme-tokens.mjs` 生成。`test/client-ui.test.js` 会拒绝快照外的名字。
- **有实心填充的规则必须同时给出前景色 token**。主按钮固定用 `--dsw-alias-button-primary-fill` + `--dsw-alias-label-primary-foreground`；次级按钮和选中标签共用 `--dsw-alias-interactive-bg-active` + `--dsw-alias-label-primary`，hover 只强化描边。
- 错误文字用 `--dsw-alias-state-error-primary`（兜底 `#d33`）；旧名 `--dsw-alias-label-error` 已从当前主题退役，不要再使用。
- 只注入一个 `<style data-plugin="dsh-liuyao">`。样式在 `apply` 内经 `ctx.effect(() => mountStyle(), 'liuyao: style')` 挂载；重复 apply 会先换掉旧节点，卸载只清理本实例自己的节点，避免 HMR 残留或误删新样式。

刷新快照（**只对当前目标 DSH 版本运行**）：

```bash
node tools/snapshot-theme-tokens.mjs "<DeepSeek Harness 安装目录>/resources/app.asar"
# 或设置 DSH_ASAR；不传参会尝试 %LOCALAPPDATA% 与 %PROGRAMFILES% 下的常见位置
```

脚本优先从 0.3+ 的 `dsh-client-ui-theme/lib/client.js` 枚举自定义属性**定义**（不把 `var()` 引用算进去）；找不到主题客户端时回退扫描 0.2.x 的 `dsh-web-frontend/dist/**/*.css`。刷新后看 `test/dsw-theme-tokens.json` 的 diff 与测试结果。

## 4. 六爻引擎口径

引擎全部是纯函数；时刻由调用方传入，随机源可注入，便于离线测试。

| 项目 | 口径 |
| --- | --- |
| 取爻 | 三枚铜钱为一爻，`b` 为背数、爻值 `6 + b`：6 老阴（动）、7 少阳、8 少阴、9 老阳（动）；背数分布 1:3:3:1 |
| 八宫与世应 | 京房八宫算法生成 8×8 卦序；游魂、归魂按宫变推；世应恒隔三位 |
| 纳甲、六亲、伏神 | 京房纳甲；六亲以本卦宫五行为“我”；缺亲时取本宫八纯卦同爻位为伏神 |
| 六神、旬空 | 按日干起六神；旬空由日柱六十甲子旬序推得 |
| 日柱 | `(JDN + 49) % 60`；锚点 1949-10-01 甲子日、2000-01-01 戊午日 |
| 月建、年干支 | 按节气切换，年以立春换；低精度公式误差约 ±15 分钟，距交节 30 分钟内标 `nearMonthBoundary` |
| 换日 | 默认子时换日（23:00 起算次日）；`dayBoundary` 不暴露给模型和前端；晚子时给 `civilEffectiveDay`、`dayRolled` |
| 变爻与格局 | 变爻六亲仍以本卦宫论；给回头生克、进退神、化空破墓绝；六冲、六合、三合、游魂、归魂、月破、暗动、日破 |
| 边界 | 只输出传统六爻盘内信息；应期给区间；不编造反吟、伏吟、卦身、神煞等未实现内容 |

## 5. 测试与升级核对

```bash
npm run check   # tools/check-client.mjs 离线加载 bundle + tools/run-tests.mjs（全部单测）
```

不用 `node --test` 的原因：它会为每个测试文件 spawn 子进程，在 DSH Windows 沙箱里可能以 `spawn EPERM` 失败。`run-tests.mjs` 在同一进程逐个 import，保留 `node:test` 的断言和退出码。

测试重点：客户端 bundle 结构/React stub/样式卸载生命周期、客户端与引擎的常量表一致、手写 schema 的允许子集、取爻随机分布、日历锚点与换日、全六十四卦伏神/六冲六合、卦例原子写与并发、Host 注册与真实 HTTP 路由、样式 token/前景配对、插件元数据，以及主题快照工具（定义提取、旧版回退、asar 对齐读取）。

升级 DSH 后按顺序核对：

1. `npm run check`，修真实失败的断言，不要为使测试变绿而放宽契约。
2. 重抓主题快照，检查退役/新增 token；若在新版安装上只抓到很少 token，先查主题产物位置是否已变。
3. 核对 `react` 等实际 `require` 的模块是否仍由启动图提供，并核 `ctx.tools/skills/webServer/locale/slots` 接缝。
4. 做一次当前客户端真机冒烟（工具可见且能调用、dock 展开、一键起卦、卦例读写、提示送入会话）。隔离 Web profile 没配模型 Key 时，只能验证到消息入队，不能验证模型回答。

**已核对记录：** 0.2.0-rc.2 → 0.2.1-rc.2 → 0.2.2-rc.1 未发现破坏性接缝。0.2.2-rc.1 → **0.3.0-rc.2** 已验证：React 19 动态模块图仍加载旧式 bundle，Host/Client 六处接缝正常；主题快照改为 453 个实际定义，错误文字改用 `--dsw-alias-state-error-primary`，快照脚本支持新主题产物；样式改随插件生命周期清理。

0.3.0-rc.2 → **0.4.0-rc.2** 已核对（插件 0.2.2，**无需改运行代码、无需发新版**）：升级条目未命中实际接缝，453 个主题 token 完全一致，插件使用的 18 个均有定义；Host 两个工具可调用、技能可见，Client 的 dock 与 `liuyao_cast` 卡片槽位正常，107/107 单测和隔离 Web 17/17 交互检查通过（隔离环境无模型 Key，未验证模型回答）。本提交只刷新快照版本元数据与本节记录。

**核对不等于发版。** 本插件不声明 `engines.dsh`，也不靠版本号跟 DSH 同步；接缝不变时同一插件版本可跨多个 DSH 版本工作。只有插件自身出现用户可感知变化（功能、修复或真正被迫适配）才 bump／publish／push。不要为了“兼容”随手加 `engines.dsh`：它会被安装器当作硬门槛，而放行也不等于已经验证。

## 6. 安装、发布与开发回路

- 用户安装/卸载方式见 [README](../README.md)。维护者常用来源：npm 包名 `dsh-liuyao` 或 `github:lctfwyt/dsh-liuyao`；CLI 为 `dsh plugin --profile desktop add ...`（桌面）或 `--profile web`（`dsh web` 网页版）。
- `--profile` 必须对应实际客户端；写错 profile 会“安装成功”但目标客户端永不加载。列在依赖里也不够，还要在 profile 的 `dsh.profile.bundles` 中；插件消失先查这里。
- 桌面版改完 Host／`package.json` 要重启；Web 版先 F5，仍是旧版再重启 `dsh web`。Client bundle 通常由 HMR 热换，失败时同样 F5/重启。
- 发布前 `npm run check`、`git diff --check`、`npm pack --dry-run`；包内应只有 `lib/`、`locale/*.json`、`cordis.patch.yml`、`docs/`、`README.md`、`LICENSE`，不应包含 `backup/`、`test/`、`tools/`。受限环境把 npm 缓存定向到工作区：`--cache .npm-cache`。
- 调试配置：`dsh --profile <name> --dump-config`；启动失败看 `%USERPROFILE%\.dsh\logs\startup-*.log`。维护者可用 `link:` 把工作树接进自己的 profile 立即看到修改，但这不面向用户。
- 排错前先确认 `dsh` 实际版本与安装路径（`cordis_inspect` 的 Runtime.getVersion 与安装包清单）；profile 的 `node_modules` 可能是旧副本，不代表运行版本。

## 7. 入库前脱敏

仓库公开，提交前必须确认无绝对路径、用户名、机器名、profile 备份、日志或诊断转储。用 `<仓库绝对路径>`、`<DSH 安装目录>`、`%LOCALAPPDATA%`、`%USERPROFILE%\.dsh`、`$env:DSH_HOME` 等占位符。`.scratch/`、`backup/`、`test/.tmp/`、`node_modules/`、失效缓存已由 `.gitignore` 忽略。可运行一次 `git diff --check` 并用本机用户名/盘符拼接成模式扫描 tracked 文件。

## 8. 已知限制

- 卦例库在 dock 的「卦例」标签页，不在右侧栏；右侧栏的 `sidebar.right.pane.tab` 需要未完全离线确认的 `sidebarRightTabs` 资源注册表，暂不冒险迁移。
- `liuyao_cases` 使用通用文本卡片，没有单独注册 toolview。
- 节气算法为低精度（±15 分钟）；临界由 `nearMonthBoundary` 明示。
- 未实现反吟、伏吟、飞神细节、卦身、命爻、神煞、太岁冲、奇门六壬等；工具与体例明确禁止编造盘外内容。
- 一个包同时改 Host 与 Client 时，Client 可热换，Host 改动要重启；一次改完再重启。
