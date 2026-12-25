import { inspect } from 'node:util'

const mask = '****'
const protectedKey =
  /(?:password|passwd|token|secret|api[_-]?key|authorization|phone|mobile|real[_-]?name|id[_-]?card|card[_-]?number|密码|密钥|令牌|手机号|身份证号|银行卡号|真实姓名|姓名)$/i

export class SecretStr {
  #value: string
  constructor(value: string) {
    this.#value = value
  }
  reveal() {
    return this.#value
  }
  toString() {
    return mask
  }
  toJSON() {
    return mask
  }
  [inspect.custom]() {
    return mask
  }
}

export function redact(text: string, extraSecrets: Iterable<string> = []): string {
  let output = text
  for (const secret of [...new Set(extraSecrets)]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)) {
    output = output.replaceAll(secret, mask)
  }
  return output
    .replace(/\b(Bearer|Basic)[ \t]+[^\s"',;]+/gi, '$1 ****')
    .replace(
      /(["']?(?:\b[\w-]*(?:password|passwd|token|secret|api[_-]?key|authorization|real[_-]?name)|密码|密钥|令牌|手机号|身份证号|银行卡号|真实姓名|姓名)["']?[ \t]*[:=：][ \t]*)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\r\n,，;；}]+)/gi,
      (_, prefix: string, value: string) => prefix + (value.startsWith('"') ? '"****"' : mask),
    )
    .replace(
      /(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)|(?<!\d)\d{17}[\dXx](?!\d)|(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g,
      mask,
    )
}

export function redactJson(value: unknown, extraSecrets: string[] = []): unknown {
  if (value instanceof SecretStr) return mask
  if (typeof value === 'string') return redact(value, extraSecrets)
  if (typeof value === 'number' && redact(String(value), extraSecrets) === mask) return mask
  if (Array.isArray(value)) return value.map((item) => redactJson(item, extraSecrets))
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        redact(key, extraSecrets),
        protectedKey.test(key) ? mask : redactJson(item, extraSecrets),
      ]),
    )
  }
  return value
}
