#!/usr/bin/env node
import { existsSync } from 'node:fs'

const [command, ...args] = process.argv.slice(2)
const modules = new Map([
  ['config', 'config'],
  ['redact', 'redact'],
  ['lint', 'cases'],
])
const available = new Map<string, URL>()
for (const [name, folder] of modules) {
  const path = new URL(`./${folder}/cli.ts`, import.meta.url)
  if (existsSync(path)) available.set(name, path)
}
const target = available.get(command)
if (!target || command === '--help') {
  console.log(`可用命令：${Array.from(available.keys(), (name) => `qa ${name} --help`).join('，')}`)
  if (command && command !== '--help') process.exitCode = 2
} else {
  try {
    const { run } = await import(target.href)
    process.exitCode = await run(args)
  } catch {
    console.error('命令执行失败，请检查依赖、输入文件和访问权限。')
    process.exitCode = 2
  }
}
