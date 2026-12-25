import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import writeFile from 'write-file-atomic'
import { parse, stringify } from 'yaml'
import { z } from 'zod'
import { redact, SecretStr } from '../redact/index.ts'

export class ConfigError extends Error {}
const text = z
  .string()
  .trim()
  .min(1)
  .refine((value) => !value.startsWith('<'))
const mapping = z.record(z.string(), z.unknown())
const role = z.object({ model: text })
const profile = z.strictObject({
  request_tags: z.record(z.string(), z.string()).optional(),
  protocol: z.enum(['openai', 'anthropic']),
  base_url: text,
  api_key_ref: z.string().regex(/^secret:[\w.-]+$/),
  roles: z.object({ text: role, text_strong: role, vision: role }),
})
const environment = z.strictObject({
  env_name: text,
  run_location: z.enum(['local', 'cloud']),
  base_urls: z.record(z.string(), text),
  accounts: z.record(
    z.string().regex(/^role:[\w.@-]+$/),
    z.strictObject({
      secret_ref: z.string().regex(/^(?:secret:)?accounts\.[\w.-]+$/),
    }),
  ),
  miniapp: z.object({ devtools_project_path: z.string() }).optional(),
})
const paths = {
  env: 'config/env.local.yaml',
  models: 'config/models.yaml',
  testdata: 'config/testdata.yaml',
  defects: 'config/defects.yaml',
  jira: 'config/jira-sync.yaml',
  origins: 'config/test-origins.local.yaml',
  secrets: 'secrets/secrets.local.yaml',
} as const

function read(root: string, name: keyof typeof paths) {
  const file = join(root, paths[name])
  if (!existsSync(file)) throw new ConfigError(`缺少 ${paths[name]}`)
  try {
    return mapping.parse(parse(readFileSync(file, 'utf8'), { maxAliasCount: 0, logLevel: 'error' }))
  } catch {
    throw new ConfigError(`${paths[name]} 无法读取，请检查 YAML 格式与权限`)
  }
}

function checked<T>(schema: z.ZodType<T>, data: unknown, title: string): T {
  const result = schema.safeParse(data)
  if (!result.success)
    throw new ConfigError(
      title +
        ' 字段缺失或格式错误：' +
        result.error.issues.map((issue) => issue.path[0] ?? '根节点').join('、'),
    )
  return result.data
}

export function loadModels(root = '.') {
  const models = read(root, 'models')
  const name = checked(text, models.active_profile, 'active_profile')
  const profiles = checked(mapping, models.profiles, 'profiles')
  const selected = checked(profile, profiles[name], '当前模型配置')
  const endpoint = URL.parse(selected.base_url)
  if (
    endpoint?.protocol !== 'https:' ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash
  ) {
    throw new ConfigError('模型 base_url 需要无凭据的 HTTPS 地址')
  }
  return { active_profile: name, profiles: { [name]: selected } }
}

function testOrigin(value: string) {
  if (!URL.canParse(value)) throw new ConfigError('测试地址格式无效')
  const url = new URL(value)
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    /(^|[.-])(prod(?:uction)?|live)\d*([.-]|$)/i.test(url.hostname)
  ) {
    throw new ConfigError('仅允许无凭据的测试地址，禁止生产环境')
  }
  return url.origin
}

export function validateEnvironment(root: string, value: unknown) {
  const env = checked(environment, value, '测试环境')
  if (!Object.keys(env.accounts).length || !Object.keys(env.base_urls).length)
    throw new ConfigError('请提供测试地址和角色账号映射')
  if (/prod|live|生产|正式/i.test(env.env_name)) throw new ConfigError('禁止生产环境')
  const allowed = checked(
    z.array(text).min(1),
    read(root, 'origins').allowed_origins,
    'allowed_origins',
  )
  const origins = new Set(allowed.map(testOrigin))
  for (const address of Object.values(env.base_urls)) {
    if (!origins.has(testOrigin(address))) throw new ConfigError('地址未列入测试环境白名单')
  }
  return env
}

function getSecret(data: unknown, ref: string) {
  let item = data
  for (const key of ref.replace(/^secret:/, '').split('.')) {
    if (!key || !item || typeof item !== 'object' || !Object.hasOwn(item, key))
      throw new ConfigError('私密配置引用不存在')
    item = (item as Record<string, unknown>)[key]
  }
  if (typeof item !== 'string' || !text.safeParse(item).success)
    throw new ConfigError('请填写私密配置引用对应的值')
  return new SecretStr(item)
}
export function resolve_secret(ref: string, root = '.') {
  return getSecret(read(root, 'secrets'), ref)
}

export function createRedactor(root = '.') {
  const values: string[] = []
  function collect(value: unknown) {
    if (typeof value === 'string') values.push(value)
    if (value && typeof value === 'object') Object.values(value).forEach(collect)
  }
  if (existsSync(join(root, paths.secrets))) collect(read(root, 'secrets'))
  return (input: string) => redact(input, values)
}

function checkAccounts(env: z.infer<typeof environment>, secrets: unknown) {
  for (const { secret_ref } of Object.values(env.accounts)) {
    getSecret(secrets, `${secret_ref}.username`)
    getSecret(secrets, `${secret_ref}.password`)
  }
}

// Skill 分别提交完整环境和私密配置。每次写入原子替换一个文件，先录入凭据再启用新环境。
export function saveSecrets(root: string, values: unknown) {
  const data = checked(mapping, values, '私密配置')
  if (!Object.keys(data).length) throw new ConfigError('私密配置不能为空')
  save(root, 'secrets', data)
}
export function saveEnvironment(root: string, values: unknown) {
  const env = validateEnvironment(root, values)
  checkAccounts(env, read(root, 'secrets'))
  save(root, 'env', env)
}
function save(root: string, kind: 'env' | 'secrets', data: unknown) {
  try {
    mkdirSync(join(root, kind === 'env' ? 'config' : 'secrets'), { recursive: true, mode: 0o700 })
    writeFile.sync(join(root, paths[kind]), stringify(data, { aliasDuplicateObjects: false }), {
      mode: 0o600,
    })
  } catch {
    throw new ConfigError('配置保存失败，请检查目录权限')
  }
}

export function loadConfig(root = '.') {
  const env = validateEnvironment(root, read(root, 'env'))
  const models = loadModels(root)
  const secrets = read(root, 'secrets')
  checkAccounts(env, secrets)
  getSecret(secrets, models.profiles[models.active_profile].api_key_ref)
  const defects = checked(
    z.looseObject({ projects: z.object({ values: z.array(text).min(1) }) }),
    read(root, 'defects'),
    '缺陷表',
  )
  const jira = checked(
    z.looseObject({ assignee: z.looseObject({ routing_table: text }) }),
    read(root, 'jira'),
    '经办人路由',
  )
  const testdata = read(root, 'testdata')
  return { env, models, defects, jira, testdata, routing_table: jira.assignee.routing_table }
}

export function checkConfig(root = '.') {
  const missing = Object.values(paths).filter((path) => !existsSync(join(root, path)))
  if (missing.length) return missing.map((path) => `缺少 ${path}`)
  try {
    loadConfig(root)
    return []
  } catch (error) {
    return [error instanceof ConfigError ? error.message : '配置读取失败']
  }
}
