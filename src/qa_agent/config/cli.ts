import { checkConfig } from './index.ts'
export function run(args: string[]) {
  if (args.length !== 1 || args[0] !== 'check') {
    console.log('用法：qa config check（检查当前目录配置）')
    return args[0] === '--help' ? 0 : 2
  }
  const errors = checkConfig()
  for (const message of errors) console.error(message)
  if (!errors.length) console.log('本地配置检查通过')
  return errors.length ? 1 : 0
}
