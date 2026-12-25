import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { lintSource, parse_case } from '../src/qa_agent/cases/index.ts'

const demo = `
---
id: DEMO-001
title: 关键词筛选只显示匹配结果
version: 0.10
status: draft
source_type: PRD
prd_ref: 搜索规则
project: DEMO
component: 搜索
priority: P1
case_type: 正向功能
platform: web
automation: auto
accounts: ["role:viewer"]
---

## 前置条件

- 已进入列表

## 步骤

1. 输入 {{data:query.word}}

## 预期（断言）

| 编号 | 校验时机 | 校验方式 | 预期 |
|---|---|---|---|
| A1 | 步骤 1 之后 | 截图 | 显示 1 张图片 |
`.trimStart()
const lint = (source: string) => lintSource(source, 'DEMO-001.md', ['DEMO'])
const bad: [string, string, string][] = [
  ['产品导入缺少外部编号', 'source_type: PRD', 'source_type: PRODUCT\nproduct_scope: [demo]'],
  ['符号开头的密码', '输入', `password: !${'x'.repeat(5)}`],
  ['多余断言列', '显示 1 张图片 |', '显示 1 张图片 | 其他 |'],
  ['缺少断言列', '截图 | 显示 1 张图片 |', '截图 |'],
  ['头分隔符', '---', '--'],
  ['重复键', 'title:', 'id: DEMO-001\ntitle:'],
  ['标题缺失', 'title:', 'other:'],
  ['文件名', 'DEMO-001', 'DEMO-002'],
  ['版本', '0.10', 'abc'],
  ['状态', 'draft', 'done'],
  ['来源', 'PRD', 'OTHER'],
  ['项目', 'project: DEMO', 'project: UNKNOWN'],
  ['需求章节', 'prd_ref:', 'other:'],
  ['产品范围', 'PRD', 'PRODUCT'],
  ['优先级', 'P1', 'P4'],
  ['类型', '正向功能', '常规'],
  ['平台', 'web', 'native'],
  ['自动化', 'auto\n', 'none\n'],
  ['角色标签', 'role:viewer', 'viewer'],
  ['前置条件', '## 前置条件', '## 准备'],
  ['有序步骤', '1. 输入', '- 输入'],
  ['步骤编号', '1. 输入', '2. 输入'],
  ['步骤过多', '1. 输入', Array.from({ length: 16 }, (_, i) => `${i + 1}. 点击`).join('\n')],
  ['占位符', 'data:query.word', 'invalid:query.word'],
  ['日期', '输入', '输入 2020-01-01'],
  ['手机', '输入', `输入 13${'2'.repeat(9)}`],
  ['密码', '输入', `密码：${'x'.repeat(8)}`],
  ['账号', '输入', '账号：sample'],
  ['断言表', '## 预期（断言）', '## 结果'],
  ['列名', '校验时机', '时机'],
  ['断言编号', 'A1', '1'],
  ['断言时机', '步骤 1', '步骤 9'],
  ['校验方式', '截图', '猜测'],
  ['空判据', '显示 1 张图片', ''],
  ['主观描述', '显示 1 张图片', '页面很好看'],
  ['含糊预期', '截图 | 显示 1 张图片', '结构 | 符合预期'],
  ['重复断言', '显示 1 张图片 |', '显示 1 张图片 |\n| A1 | 步骤 1 之后 | 结构 | 共 1 条 |'],
  ['未解决疑问', 'status: draft', 'status: approved\nopen_questions: [影响断言]'],
]
for (const [name, from, to] of bad)
  test(`拒绝${name}`, () => {
    const source = demo.replace(from, to)
    assert.notEqual(source, demo)
    const result = lint(source)
    assert.ok(result.errors.length > 0)
    assert.equal(result.value, undefined)
  })
test('角色标签、秘密占位符和转义竖线不触发误报', () => {
  const source = demo
    .replace('role:viewer', 'role:viewer@example.test')
    .replace('输入 {{data:query.word}}', '输入密码：{{secret:login.password}}')
    .replace('显示 1 张图片', '显示 1 张图片，标题为 A\\|B')
  assert.deepEqual(lint(source).errors, [])
})
test('支持 BOM、旧版断言表和未加引号版本号', () => {
  const old = demo
    .replace('校验方式 | ', '')
    .replace('|---|---|---|---|', '|---|---|---|')
    .replace('截图 | ', '')
  const result = lint(`\uFEFF${old.replaceAll('\n', '\r\n')}`)
  assert.deepEqual(result.errors, [])
  assert.equal(result.value?.version, '0.10')
  assert.equal(result.value?.assertions[0].method, '结构')
  assert.equal(result.value?.steps[0].text, '输入 {{data:query.word}}')
})
test('解析库和 JSON 命令输出，严格模式将提醒视作失败', (t) => {
  const root = mkdtempSync(join(tmpdir(), '用例 校验-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, 'DEMO-001.md')
  const config = join(root, 'projects.yaml')
  writeFileSync(config, 'projects: {values: [DEMO]}')
  writeFileSync(path, demo.replace('status: draft', 'status: draft\nopen_questions: [文案待确认]'))
  assert.equal(parse_case(path, ['DEMO']).assertions[0].after_step, 1)
  for (const strict of [false, true]) {
    const child = spawnSync(
      process.execPath,
      [
        'src/qa_agent/cli.ts',
        'lint',
        root,
        '--json',
        '--config',
        config,
        ...(strict ? ['--strict'] : []),
      ],
      { encoding: 'utf8' },
    )
    assert.equal(child.status, strict ? 1 : 0)
    const result = JSON.parse(child.stdout)
    assert.equal(result.total, 1)
    assert.equal(result.warnings, 1)
    assert.equal(result.failed, strict ? 1 : 0)
  }
})
