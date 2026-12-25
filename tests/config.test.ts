import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { inspect } from 'node:util'
import { stringify } from 'yaml'
import {
  checkConfig,
  createRedactor,
  loadConfig,
  resolve_secret,
  saveEnvironment,
  saveSecrets,
  validateEnvironment,
} from '../src/qa_agent/config/index.ts'
import { redact, redactJson } from '../src/qa_agent/redact/index.ts'

const env = {
  env_name: '测试',
  base_urls: { web: 'https://qa.example.test/a' },
  run_location: 'local',
  accounts: { 'role:editor': { secret_ref: 'accounts.editor' } },
}
function setup(t: { after: (fn: () => void) => void }) {
  const root = mkdtempSync(join(tmpdir(), '配置 试验-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'config'))
  const config = (name: string, value: unknown) =>
    writeFileSync(
      join(root, 'config', `${name}.yaml`),
      stringify(value, { aliasDuplicateObjects: false }),
    )
  config('test-origins.local', { allowed_origins: ['https://qa.example.test'] })
  return { root, config }
}

test('配置保存加载和切换运行位置，凭据只显式读取', (t) => {
  const { root, config } = setup(t)
  assert.ok(checkConfig(root).includes('缺少 config/env.local.yaml'))
  const token = randomUUID()
  saveSecrets(root, {
    accounts: { editor: { username: randomUUID(), password: token } },
    models: { direct: { key: token } },
  })
  saveEnvironment(root, env)
  const role = { model: 'example' }
  config('models', {
    active_profile: 'direct',
    profiles: {
      direct: {
        protocol: 'openai',
        base_url: 'https://example.test',
        api_key_ref: 'secret:models.direct.key',
        roles: { text: role, text_strong: role, vision: role },
      },
    },
  })
  config('testdata', { demo: {} })
  config('defects', { projects: { values: ['DEMO'] } })
  config('jira-sync', { assignee: { routing_table: 'feishu:example' } })
  assert.deepEqual(checkConfig(root), [])
  assert.equal(loadConfig(root).routing_table, 'feishu:example')
  assert.equal(loadConfig(root).env.run_location, 'local')
  saveEnvironment(root, { ...env, run_location: 'cloud' })
  assert.equal(loadConfig(root).env.run_location, 'cloud')
  const secret = resolve_secret('secret:accounts.editor.password', root)
  assert.equal(secret.reveal(), token)
  assert.equal(inspect(secret), '****')
  assert.equal(JSON.stringify({ secret }), '{"secret":"****"}')
  assert.equal(String(secret), '****')
  assert.equal(createRedactor(root)(token), '****')
  assert.equal(JSON.stringify(loadConfig(root)).includes(token), false)
  assert.throws(() => resolve_secret('secret:__proto__.value', root))
  const before = readFileSync(join(root, 'config/env.local.yaml'), 'utf8')
  assert.throws(() => saveEnvironment(root, { ...env, env_name: 'prod' }))
  assert.equal(readFileSync(join(root, 'config/env.local.yaml'), 'utf8'), before)
})
test('拒绝生产域名、用户信息、不同端口、相似域名及非白名单地址', (t) => {
  const { root, config } = setup(t)
  for (const address of [
    'https://prod.example.test',
    'https://qa.example.test.evil.test',
    'https://qa.example.test:999',
    'https://u@qa.example.test',
    'file:///tmp',
    'https://qa.example.test/?secret=x',
  ]) {
    assert.throws(() => validateEnvironment(root, { ...env, base_urls: { web: address } }))
  }
  config('test-origins.local', { allowed_origins: ['https://production.example.test'] })
  assert.throws(() =>
    validateEnvironment(root, { ...env, base_urls: { web: 'https://production.example.test' } }),
  )
})
test('敏感字段、自由文本、嵌套数据和结构快照脱敏', () => {
  const value = randomUUID()
  assert.deepEqual(redactJson({ accessToken: value, clientSecret: value }), {
    accessToken: '****',
    clientSecret: '****',
  })
  for (const prefix of ['Authorization: Basic ', '密码：含空格 ', '姓名：多段 ']) {
    assert.equal(redact(prefix + value).includes(value), false)
  }
  const phone = `13${'1'.repeat(9)}`
  const id = `${'1'.repeat(17)}X`
  for (const sample of [
    phone,
    id,
    '6'.repeat(16),
    `Bearer ${value}`,
    `密码：${value}`,
    `姓名=${value}`,
    `api_key="${value}"`,
  ]) {
    assert.equal(redact(sample).includes(value), false)
    assert.ok(redact(sample).includes('****'))
  }
  assert.deepEqual(redactJson({ data: [{ password: value, name: value, phone }] }, [value]), {
    data: [{ password: '****', name: '****', phone: '****' }],
  })
  assert.equal(redact(`textbox ${value}`, [value]), 'textbox ****')
})
test('损坏的私密 YAML 及扫描告警均不打印敏感原文，原图跳过', (t) => {
  const { root } = setup(t)
  const value = randomUUID()
  saveSecrets(root, { demo: value })
  mkdirSync(join(root, 'results'))
  writeFileSync(join(root, 'results', 'page.png'), value)
  const invoke = () =>
    spawnSync(
      process.execPath,
      [join(process.cwd(), 'src/qa_agent/cli.ts'), 'redact', 'scan', 'results'],
      { cwd: root, encoding: 'utf8' },
    )
  assert.equal(invoke().status, 0)
  writeFileSync(join(root, 'results', 'page.yml'), value)
  const alert = invoke()
  assert.equal(alert.status, 1)
  assert.equal((alert.stdout + alert.stderr).includes(value), false)
  writeFileSync(join(root, 'secrets/secrets.local.yaml'), `invalid: [${value}`)
  const failed = invoke()
  assert.equal(failed.status, 2)
  assert.equal((failed.stdout + failed.stderr).includes(value), false)
})
