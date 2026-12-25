import Anthropic from '@anthropic-ai/sdk'
import OpenAI from 'openai'
import type { ChatCompletionMessageParam } from 'openai/resources/chat/completions'

type Role = 'text' | 'text_strong' | 'vision'
interface Profile {
  protocol: 'openai' | 'anthropic'
  base_url: string
  api_key_ref: string
  roles: Record<Role, { model: string }>
}
interface Settings {
  active_profile: string
  profiles: Record<string, Profile>
}
interface UsageTag {
  case_id: string
  run_id: string
  acceptance_unit: string
  role: Role
}
type Usage = UsageTag & { input_tokens: number; output_tokens: number }
interface Tool {
  name: string
  description: string
  parameters: { type: 'object'; properties: Record<string, unknown>; required?: string[] }
}
interface ToolCall {
  id: string
  name: string
  arguments: Record<string, unknown>
}
type Message =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string; tool_calls?: ToolCall[] }
  | { role: 'tool'; content: string; tool_call_id: string }
interface Request {
  role: Role
  messages: Message[]
  tools?: Tool[]
  images?: { type: 'image/png' | 'image/jpeg' | 'image/webp'; bytes: Uint8Array }[]
  usage_tag: UsageTag
}
interface Options {
  fetch?: typeof fetch
  timeoutMs?: number
  retries?: number
  maxTokens?: number
}
type Failure = '配置' | '鉴权' | '限流' | '超时' | '网络' | '服务' | '请求' | '响应'
export class ModelError extends Error {
  readonly category: Failure
  constructor(category: Failure) {
    super(`模型调用失败：${category}异常`)
    this.category = category
  }
}

function classify(error: unknown) {
  if (error instanceof ModelError) return error
  if (
    error instanceof OpenAI.APIConnectionTimeoutError ||
    error instanceof Anthropic.APIConnectionTimeoutError
  )
    return new ModelError('超时')
  if (error instanceof OpenAI.APIError || error instanceof Anthropic.APIError) {
    if (!error.status) return new ModelError('网络')
    if (error.status === 401 || error.status === 403) return new ModelError('鉴权')
    if (error.status === 429) return new ModelError('限流')
    if (error.status === 408) return new ModelError('超时')
    return new ModelError(error.status >= 500 ? '服务' : '请求')
  }
  return new ModelError('响应')
}

function openMessages({ messages, images = [] }: Request): ChatCompletionMessageParam[] {
  return messages.map((message, i): ChatCompletionMessageParam => {
    if (message.role === 'assistant') {
      return {
        role: 'assistant',
        content: message.content,
        tool_calls: message.tool_calls?.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: JSON.stringify(call.arguments) },
        })),
      }
    }
    if (i === messages.length - 1 && images.length) {
      return {
        role: 'user',
        content: [
          { type: 'text', text: message.content },
          ...images.map((image) => ({
            type: 'image_url' as const,
            image_url: {
              url: `data:${image.type};base64,${Buffer.from(image.bytes).toString('base64')}`,
            },
          })),
        ],
      }
    }
    return message
  })
}

function anthropicMessages({ messages, images = [] }: Request) {
  const system: string[] = []
  const turns: Anthropic.MessageParam[] = []
  for (const [i, message] of messages.entries()) {
    if (message.role === 'system') {
      system.push(message.content)
      continue
    }
    if (message.role === 'tool') {
      turns.push({
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: message.tool_call_id, content: message.content },
        ],
      })
      continue
    }
    const content: Anthropic.ContentBlockParam[] = []
    if (message.content) content.push({ type: 'text', text: message.content })
    if (message.role === 'assistant') {
      for (const call of message.tool_calls ?? [])
        content.push({ type: 'tool_use', id: call.id, name: call.name, input: call.arguments })
    }
    if (i === messages.length - 1) {
      for (const image of images)
        content.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: image.type,
            data: Buffer.from(image.bytes).toString('base64'),
          },
        })
    }
    turns.push({ role: message.role, content })
  }
  return { system: system.join('\n') || undefined, messages: turns }
}

function argumentsObject(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ModelError('响应')
  return input as Record<string, unknown>
}

function checkedResult(text: string, tool_calls: ToolCall[], usage: Usage) {
  if (typeof text !== 'string' || (!text.trim() && !tool_calls.length)) throw new ModelError('响应')
  const ids = new Set<string>()
  for (const call of tool_calls) {
    if (
      typeof call.id !== 'string' ||
      !call.id.trim() ||
      ids.has(call.id) ||
      typeof call.name !== 'string' ||
      !call.name.trim()
    )
      throw new ModelError('响应')
    ids.add(call.id)
  }
  return { text, tool_calls, usage }
}

export class ModelClient {
  #settings: Settings
  #resolve: (ref: string) => { reveal(): string }
  #options: Options
  #usage: Usage[] = []
  constructor(
    settings: Settings,
    resolve: (ref: string) => { reveal(): string },
    options: Options = {},
  ) {
    this.#settings = settings
    this.#resolve = resolve
    this.#options = options
  }
  usage(run_id: string) {
    const records = this.#usage
      .filter((item) => item.run_id === run_id)
      .map((item) => ({ ...item }))
    return {
      records,
      input_tokens: records.reduce((total, item) => total + item.input_tokens, 0),
      output_tokens: records.reduce((total, item) => total + item.output_tokens, 0),
    }
  }
  async chat(request: Request) {
    const { role, usage_tag, images = [], messages, tools } = request
    const profile = this.#settings.profiles[this.#settings.active_profile]
    const model = profile?.roles?.[role]?.model
    const endpoint = URL.parse(profile?.base_url)
    if (
      !model ||
      model.startsWith('<') ||
      !['anthropic', 'openai'].includes(profile?.protocol) ||
      !endpoint ||
      endpoint.protocol !== 'https:' ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash ||
      !profile.api_key_ref?.startsWith('secret:')
    )
      throw new ModelError('配置')
    if (
      role !== usage_tag.role ||
      !messages.length ||
      (images.length && (role !== 'vision' || messages.at(-1)?.role !== 'user'))
    )
      throw new ModelError('请求')
    let apiKey: string
    try {
      apiKey = this.#resolve(profile.api_key_ref).reveal()
    } catch {
      throw new ModelError('配置')
    }
    if (!apiKey) throw new ModelError('配置')
    const options = {
      baseURL: profile.base_url,
      apiKey,
      logLevel: 'off' as const,
      timeout: this.#options.timeoutMs ?? 30000,
      maxRetries: this.#options.retries ?? 1,
      fetch: this.#options.fetch,
      fetchOptions: { redirect: 'error' as const },
    }
    const max_tokens = this.#options.maxTokens ?? 2048
    const record = (input_tokens: number, output_tokens: number) => {
      if (
        !Number.isSafeInteger(input_tokens) ||
        !Number.isSafeInteger(output_tokens) ||
        input_tokens < 0 ||
        output_tokens < 0
      )
        throw new ModelError('响应')
      const { case_id, run_id, acceptance_unit } = usage_tag
      const usage = { case_id, run_id, acceptance_unit, role, input_tokens, output_tokens }
      this.#usage.push(usage)
      return { ...usage }
    }
    try {
      if (profile.protocol === 'anthropic') {
        const sdk = new Anthropic({ ...options, authToken: null })
        const result = await sdk.messages.create({
          model,
          max_tokens,
          ...anthropicMessages(request),
          tools: tools?.map((tool) => ({
            name: tool.name,
            description: tool.description,
            input_schema: tool.parameters,
          })),
        })
        const usage = record(
          result.usage.input_tokens +
            (result.usage.cache_creation_input_tokens ?? 0) +
            (result.usage.cache_read_input_tokens ?? 0),
          result.usage.output_tokens,
        )
        if (
          result.stop_reason &&
          !['end_turn', 'tool_use', 'stop_sequence'].includes(result.stop_reason)
        )
          throw new ModelError('响应')
        const text = result.content
          .filter((block) => block.type === 'text')
          .map((block) => {
            if (typeof block.text !== 'string') throw new ModelError('响应')
            return block.text
          })
          .join('')
        const tool_calls = result.content
          .filter((block) => block.type === 'tool_use')
          .map((block) => ({
            id: block.id,
            name: block.name,
            arguments: argumentsObject(block.input),
          }))
        return checkedResult(text, tool_calls, usage)
      }
      const sdk = new OpenAI(options)
      const result = await sdk.chat.completions.create({
        model,
        max_tokens,
        messages: openMessages(request),
        tools: tools?.map((tool) => ({ type: 'function', function: tool })),
      })
      if (!result.usage) throw new ModelError('响应')
      const usage = record(result.usage.prompt_tokens, result.usage.completion_tokens)
      const { message, finish_reason } = result.choices[0]
      if (finish_reason && !['stop', 'tool_calls'].includes(finish_reason))
        throw new ModelError('响应')
      const tool_calls = (message.tool_calls ?? []).map((call) => {
        if (call.type !== 'function') throw new ModelError('响应')
        return {
          id: call.id,
          name: call.function.name,
          arguments: argumentsObject(JSON.parse(call.function.arguments)),
        }
      })
      return checkedResult(message.content ?? '', tool_calls, usage)
    } catch (error) {
      throw classify(error)
    }
  }
}
