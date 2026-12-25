import { readFileSync } from 'node:fs'
import { basename, relative } from 'node:path'
import { marked, type Tokens } from 'marked'
import { isScalar, parse, parseDocument } from 'yaml'
import { z } from 'zod'

const nonEmpty = z.string().trim().min(1)
const strings = z.array(nonEmpty).default([])
const headerSchema = z.object({
  id: z.string().regex(/^[A-Za-z][\w-]*-\d+$/),
  title: nonEmpty,
  version: z.string().regex(/^\d+(?:\.\d+)*$/),
  status: z.enum(['draft', 'reviewed', 'approved']),
  source_type: z.enum(['PRD', 'PRODUCT', 'BUG_REGRESSION']),
  prd_ref: nonEmpty.optional(),
  product_scope: strings,
  external_refs: z.record(z.string(), nonEmpty).default({}),
  component: nonEmpty,
  project: nonEmpty,
  priority: z.enum(['P0', 'P1', 'P2']),
  case_type: z.enum(['主流程', '正向功能', '分支流程', '权限用例', '边界用例', '反向用例', 'UI']),
  platform: z.enum(['web', 'miniapp', 'api']),
  automation: z.enum(['auto', 'assisted', 'manual']),
  automation_blockers: strings,
  accounts: z.array(z.string().regex(/^role:[\w.@-]+$/)),
  test_data: z.array(z.string().regex(/^[\w.-]+$/)).default([]),
  open_questions: strings,
  split_suggestions: strings,
})
type Header = z.infer<typeof headerSchema>
interface Assertion {
  id: string
  after_step: number
  method: '结构' | '截图'
  expect: string
}
export type ParsedCase = Header & {
  schema_version: '1'
  path: string
  preconditions: string[]
  steps: { n: number; text: string }[]
  assertions: Assertion[]
}
export interface LintResult {
  errors: string[]
  warnings: string[]
  value?: ParsedCase
}

export function loadProjects(path = 'config/defects.yaml') {
  try {
    const config = parse(readFileSync(path, 'utf8'), { maxAliasCount: 0, logLevel: 'error' })
    return z.array(nonEmpty).min(1).parse(config?.projects?.values)
  } catch {
    throw new Error('请检查缺陷配置文件中的 projects.values')
  }
}

function parseHeader(source: string, errors: string[]) {
  try {
    const doc = parseDocument(source, { logLevel: 'error' })
    if (doc.errors.length || doc.warnings.length) throw Error()
    const data = doc.toJS({ maxAliasCount: 0 })
    const version = doc.get('version', true)
    // 旧用例的未加引号版本可能含尾零，必须使用 YAML 原始标量。
    if (isScalar(version) && typeof version.value === 'number') data.version = version.source
    const result = headerSchema.safeParse(data)
    if (result.success) return result.data
    for (const issue of result.error.issues)
      errors.push(`缺少字段或取值错误：${String(issue.path[0] ?? 'YAML 头')}`)
  } catch {
    errors.push('YAML 头格式错误或存在重复字段')
  }
}

function sections(body: string, errors: string[]) {
  const parts = new Map<string, Tokens.Generic[]>()
  let current: Tokens.Generic[] = []
  for (const token of marked.lexer(body)) {
    if (token.type === 'heading' && token.depth === 2) {
      const title = token.text.replace(/[（(]断言[）)]$/, '')
      if (parts.has(title)) errors.push('二级标题重复')
      current = []
      parts.set(title, current)
    } else if (token.type !== 'space') current.push(token)
  }
  return parts
}

function checkContent(source: string, errors: string[]) {
  const clean = source
    .replace(/\{\{(?:secret|data):[\w-]+(?:\.[\w-]+)*\}\}/g, '')
    .replace(/\brole:[\w.@-]+/g, '')
  if (/\{\{|\}\}|\{(?:secret|data):/.test(clean)) errors.push('占位符格式错误')
  if (/(?<!\d)1[3-9]\d{9}(?!\d)|(?<!\d)\d{17}[\dXx](?!\d)|(?<!\d)\d{13,19}(?!\d)/.test(clean))
    errors.push('疑似敏感号码明文')
  const assignment =
    /(?:密码|账号|用户名|令牌|密钥|password|token|api_key)["']?[ \t]*[:=：][ \t]*["'「]?[^\s"'「」,，。；]/i
  const literal =
    /(?:(?:密码|账号|用户名|令牌|密钥)[ \t]*(?:为|是)|(?:输入|填写)(?:账号|密码))[ \t]*["'「]?[a-zA-Z0-9_@.-]+/
  const email = /\b[\w.+-]+@[\w.-]+\.[a-z]+/i
  if (assignment.test(clean) || literal.test(clean) || email.test(clean))
    errors.push('请改用角色或私密占位符')
}

function assertions(table: Tokens.Table, stepCount: number, errors: string[]) {
  // Marked 会截去多余单元格或补空单元格，先在原文中检查列宽。
  for (const line of table.raw.trim().split('\n')) {
    const row = line
      .trim()
      .replace(/\\[\\|]/g, '_')
      .replace(/^\||\|$/g, '')
    if (row.split('|').length !== table.header.length) {
      errors.push('断言表各行列数必须与表头一致')
      return []
    }
  }
  const columns = table.header.map((cell) => cell.text.trim()).join('|')
  if (!['编号|校验时机|校验方式|预期', '编号|校验时机|预期'].includes(columns)) {
    errors.push('断言表列名或顺序错误')
    return []
  }
  const items: Assertion[] = []
  const ids = new Set<string>()
  for (const [i, row] of table.rows.entries()) {
    const cells = row.map((cell) => cell.text.trim())
    const [id, timing] = cells
    const method = cells.length === 4 ? cells[2] || '结构' : '结构'
    const expect = cells.at(-1) ?? ''
    const step = Number(timing.match(/^步骤\s*(\d+)\s*之后$/)?.[1])
    const label = `断言第${i + 1}行：`
    if (!/^A[1-9]\d*$/.test(id) || ids.has(id)) errors.push(`${label}编号无效或重复`)
    ids.add(id)
    if (!step || step > stepCount) errors.push(`${label}校验时机未指向有效步骤`)
    if (method !== '结构' && method !== '截图') {
      errors.push(`${label}校验方式错误`)
      continue
    }
    if (
      !expect ||
      /功能正常|显示正确|符合预期|^成功进入|看起来正常|好看|美观|符合设计|样式没问题|^正常$/.test(
        expect,
      )
    )
      errors.push(`${label}缺少可观察预期`)
    if (
      method === '截图' &&
      (/正常|正确|没问题|好看|美观|符合设计/.test(expect) ||
        !/[0-9]|显示|可见|隐藏|颜色|色号|图标|上方|下方|对齐|重叠|标红|出现|像素|边框|居中|遮挡|红色|蓝色|绿色/.test(
          expect,
        ))
    )
      errors.push(`${label}截图缺少客观判据`)
    items.push({ id, after_step: step, method, expect })
  }
  return items
}

export function lintSource(source: string, path: string, projects: string[]): LintResult {
  const errors: string[] = []
  const warnings: string[] = []
  const normalized = source.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n')
  const match = normalized.match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*\n([\s\S]*)$/)
  if (!match) return { errors: ['缺少 YAML 头或分隔符'], warnings }
  checkContent(normalized, errors)
  const header = parseHeader(match[1], errors)
  if (!header) return { errors, warnings }
  if (basename(path) !== `${header.id}.md`) errors.push('文件名与用例 ID 不符')
  if (!projects.includes(header.project)) errors.push('项目未在配置中登记')
  if (header.source_type === 'PRD' && !header.prd_ref) errors.push('缺少 prd_ref')
  if (header.source_type === 'PRODUCT' && !header.product_scope.length)
    errors.push('缺少 product_scope')
  if (
    header.source_type === 'PRODUCT' &&
    /^[A-Z][A-Z0-9_]+-\d+$/.test(header.id) &&
    !header.external_refs.jira
  )
    errors.push('缺少外部用例编号')
  if (header.open_questions.length && header.automation !== 'manual') {
    const issues = header.status === 'draft' ? warnings : errors
    issues.push('待确认项需复核，影响断言时应标为 manual')
  }
  const body = match[2]
  const parts = sections(body, errors)
  const pre = parts.get('前置条件') ?? []
  const actions = parts.get('步骤') ?? []
  const expected = parts.get('预期') ?? []
  const preconditions: string[] = []
  if (pre.length === 1 && pre[0].type === 'list') {
    for (const item of (pre[0] as Tokens.List).items) preconditions.push(item.text.trim())
  }
  if (!preconditions.length || preconditions.some((text) => !text))
    errors.push('前置条件需使用非空列表')
  const steps: ParsedCase['steps'] = []
  if (actions.length === 1 && actions[0].type === 'list' && actions[0].ordered) {
    for (const [i, item] of (actions[0] as Tokens.List).items.entries()) {
      if (Number(item.raw.match(/^\s*(\d+)[.)]/)?.[1]) !== i + 1 || !item.text.trim())
        errors.push('步骤编号需从 1 连续且动作不能为空')
      steps.push({ n: i + 1, text: item.text.trim() })
    }
  }
  if (!steps.length || steps.length > 15) errors.push('需要 1 至 15 个有序步骤')
  const checks =
    expected.length === 1 && expected[0].type === 'table'
      ? assertions(expected[0] as Tokens.Table, steps.length, errors)
      : []
  if (!checks.length) errors.push('需要非空断言表')
  if (checks.length > 3) warnings.push('断言超过 3 个，请复核是否需要拆分')
  const executable = [
    ...preconditions,
    ...steps.map((item) => item.text),
    ...checks.map((item) => item.expect),
  ].join('\n')
  if (/\b(?:19|20)\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}/.test(executable)) errors.push('请使用相对日期')
  if (errors.length) return { errors, warnings }
  return {
    errors,
    warnings,
    value: {
      schema_version: '1',
      ...header,
      path: path.replaceAll('\\', '/'),
      preconditions,
      steps,
      assertions: checks,
    },
  }
}

export function lintFile(path: string, projects: string[]): LintResult {
  try {
    return lintSource(readFileSync(path, 'utf8'), relative('.', path), projects)
  } catch {
    return { errors: ['无法读取或解析用例'], warnings: [] }
  }
}

export function parse_case(path: string, projects = loadProjects()): ParsedCase {
  const result = lintFile(path, projects)
  if (!result.value) throw new Error(result.errors.join('；'))
  return result.value
}
