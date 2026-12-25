import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { test } from 'node:test'

test('架构列出的模块和运行目录均可用', () => {
  const architecture = readFileSync('README.md', 'utf8')
  const modules = Array.from(architecture.matchAll(/^\| `([a-z_]+)` \|/gm), (match) => match[1])
  assert.ok(modules.includes('runner') && modules.includes('jira_sync'))
  for (const name of modules) {
    assert.ok(statSync(`src/qa_agent/${name}/README.md`).isFile())
  }
  for (const directory of [
    'config',
    'cases/web',
    'cases/miniapp',
    'cases/api',
    'suites',
    'index',
    'results',
    'records',
    'tools/miniapp-mcp',
    'deploy',
    'tests/e2e',
  ]) {
    assert.ok(statSync(directory).isDirectory(), directory)
  }
})

test('本地私密配置、原始截图和浏览器产物均被 Git 忽略', () => {
  const local = [
    'secrets/credentials.txt',
    'config/env.local.yaml',
    '子目录/测试 环境.local.yml',
    '.env',
    'traces/log.zip',
    'videos/run.webm',
    'run.har',
    '.playwright-mcp/page.yml',
    'screenshots/原图.png',
    'results/验收 单元/20261225-101000-abcdef/DEMO-001/evidence/A1.png',
    'results/验收 单元/run-summary.json',
    'index/cases.json',
  ]
  const shared = [
    'config/.gitkeep',
    'config/sample.example.yaml',
    'results/.gitkeep',
    'index/.gitkeep',
    'suites/smoke.yaml',
    'records/验收单元/20261225-1010/gate.json',
  ]
  const ignored = execFileSync('git', ['check-ignore', '--no-index', '-z', '--stdin'], {
    input: [...local, ...shared, ''].join('\0'),
    encoding: 'utf8',
  })
  assert.deepEqual(ignored.split('\0').filter(Boolean), local)
})

test('即使使用 git add -f，也拒绝跟踪被项目排除的文件', () => {
  const localRules = execFileSync('git', ['rev-parse', '--git-path', 'info/exclude'], {
    encoding: 'utf8',
  }).trim()
  const excludeFiles = ['.gitignore']
  if (existsSync(localRules)) excludeFiles.push(localRules)
  const tracked = execFileSync('git', [
    'ls-files',
    '--cached',
    '--ignored',
    ...excludeFiles.map((file) => `--exclude-from=${file}`),
    '-z',
  ])
  assert.equal(
    tracked.length,
    0,
    '暂存区含应忽略的本地文件，请用 git ls-files -ci --exclude-standard 定位',
  )
})
