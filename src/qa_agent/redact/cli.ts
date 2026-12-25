import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { createRedactor } from '../config/index.ts'
export function run(args: string[]) {
  if (args[0] !== 'scan' || args.length !== 2) {
    console.log('用法：qa redact scan <文件或目录>')
    return args[0] === '--help' ? 0 : 2
  }
  const sanitize = createRedactor()
  let hits = 0
  let count = 0
  function scan(path: string) {
    const stat = lstatSync(path)
    if (stat.isSymbolicLink()) return
    if (stat.isDirectory()) {
      if (['.git', 'node_modules', 'secrets'].includes(basename(path))) return
      for (const entry of readdirSync(path)) scan(join(path, entry))
    } else if (stat.isFile() && !/\.(?:png|jpg|jpeg|webp|gif|mp4|zip)$/i.test(path)) {
      const body = readFileSync(path, 'utf8')
      count++
      if (sanitize(body) !== body) {
        hits++
        console.error(`检测到敏感文本：${sanitize(path)}`)
      }
    }
  }
  scan(args[1])
  console.log(`已扫描 ${count} 个文本文件，命中 ${hits} 个`)
  return hits ? 1 : 0
}
