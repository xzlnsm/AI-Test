# AI-Test

AI-Test 的目标是让测试人员用自然语言用例驱动自动化测试，并按步骤收集证据。当前 WP-01 提供工程骨架、提交前检查与持续集成。执行器和业务命令将在各自工作包中实现。

## 在本地运行检查

安装 Git 和 Node.js 24 LTS，在仓库根目录运行以下命令。Windows PowerShell 可使用 `npm.cmd`。

```sh
npm ci --ignore-scripts
npm run check
npm run hooks:install
```

`check` 顺序执行 Biome、TypeScript 类型检查和 Node 测试。添加 `lint:cases` 脚本后，用例校验会自动纳入同一流程。检查可离线运行，无需配置模型或测试账号。

`hooks:install` 将当前仓库的 `core.hooksPath` 设为 `.githooks`。提交时会检查工作区代码和 Git 暂存区，发现被强制跟踪的本地产物会阻止提交。已有自定义 hooks 时可从原有 pre-commit 调用 `npm run check`。

## 分支与评审

`main` 是主分支。每个工作包从最新的 `origin/main` 创建独立分支，名称采用 `wp-两位编号/简短主题`，每个分支通过一个 PR 合并。以下示例用于 WP-03 启动时。

```sh
git fetch origin main
git switch --no-track -c wp-03/config origin/main
git push -u origin HEAD
```

在 PR 中逐条给出验收证据。GitHub Actions 对 PR 和主分支推送运行 `qa-check`。合并前同步最新主分支并通过该检查。引入新依赖前先比较可复用的开源项目、维护成本和许可证。

## 目录约定

| 目录 | 用途 |
|---|---|
| `src/qa_agent/` | 按职责划分的模块，见下表 |
| `cases/<平台>/<项目>/` | 一条用例一个 Markdown 文件 |
| `suites/` | 用例集查询条件 |
| `index/` | 工具生成的本地用例索引 |
| `results/<验收单元>/<运行编号>/` | 本地执行结果，单条用例目录下放 result.json 和 evidence/ |
| `records/<验收单元>/<时间>/` | 已核对的验收决定和门禁记录 |
| `config/`、`secrets/` | 公共模板、本地配置与私密配置。私密文件只放在本地 |
| `tools/miniapp-mcp/` | 小程序自动化适配 |
| `tests/`、`deploy/` | 测试和部署文件 |

试跑期间允许在测试环境直接保存页面截图原图，证据保存在本地 `evidence/`。报告只引用文件名。页面结构快照、文本日志和报告正文中的敏感值需要脱敏。请勿将真实业务数据或截图写入公开仓库。

本地专用资料可放在仓库外，或在当前仓库的 `.git/info/exclude` 中排除。提交前检查同时读取项目根目录的 `.gitignore` 和该本地文件。远端 CI 只能核对随仓库分发的规则。

### 模块

| 模块 | 职责 |
|---|---|
| `config` | 配置加载与测试环境校验 |
| `redact` | 文本与结构化数据脱敏 |
| `models` | 模型接入和用量统计 |
| `cases` | 用例转换、校验与检索 |
| `runner` | 按步骤执行测试与收集证据 |
| `report` | 报告生成 |
| `gate` | 验收条件判断 |
| `feishu` | 飞书表格读写 |
| `defects` | 缺陷草稿与手工记录 |
| `jira_sync` | 缺陷同步和经办人路由 |
| `skill` | 对话入口 |
| `repo` | 版本管理与评审记录 |
| `metrics` | 质量度量 |
