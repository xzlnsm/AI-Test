import { lstatSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { lintFile, loadProjects } from './index.ts'

function files(path: string): string[] {
  const stat = lstatSync(path)
  if (stat.isSymbolicLink()) return []
  if (stat.isFile()) return path.endsWith('.md') ? [path] : []
  if (!stat.isDirectory()) return []
  return readdirSync(path)
    .sort()
    .flatMap((name) => files(join(path, name)))
}

export function run(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    options: {
      config: { type: 'string' },
      json: { type: 'boolean' },
      strict: { type: 'boolean' },
      help: { type: 'boolean' },
      'allow-empty': { type: 'boolean' },
    },
    allowPositionals: true,
  })
  if (values.help || positionals.length !== 1) {
    console.log('用法：qa lint <用例文件或目录> [--config 项目配置] [--json] [--strict]')
    return values.help ? 0 : 2
  }
  const ids = new Set<string>()
  const paths = files(positionals[0])
  if (!paths.length && !values['allow-empty']) {
    console.error('路径中没有 Markdown 用例')
    return 2
  }
  const projects = paths.length ? loadProjects(values.config) : []
  const results = paths.map((path) => {
    const result = lintFile(path, projects)
    if (result.value) {
      if (ids.has(result.value.id)) result.errors.push('用例 ID 重复')
      ids.add(result.value.id)
    }
    return { path, errors: result.errors, warnings: result.warnings }
  })
  const failed = results.filter(
    (item) => item.errors.length || (values.strict && item.warnings.length),
  ).length
  const summary = {
    total: results.length,
    failed,
    warnings: results.reduce((sum, item) => sum + item.warnings.length, 0),
  }
  if (values.json) console.log(JSON.stringify({ schema_version: '1', ...summary, results }))
  else {
    for (const result of results) {
      for (const error of result.errors) console.log(`${result.path} 错误：${error}`)
      for (const warning of result.warnings) console.log(`${result.path} 提醒：${warning}`)
    }
    console.log(`共 ${summary.total} 条，未通过 ${failed} 条，提醒 ${summary.warnings} 项`)
  }
  return failed ? 1 : 0
}
