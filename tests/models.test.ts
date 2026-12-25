import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { inspect } from 'node:util'
import { ModelClient, ModelError } from '../src/qa_agent/models/index.ts'

const key = randomUUID()
const resolve = () => ({ reveal: () => key })
const roles = {
  text: { model: 'small' },
  text_strong: { model: 'large' },
  vision: { model: 'image' },
}
const base = {
  api_key_ref: 'secret:models.direct.key',
  base_url: 'https://unit.example.test',
  roles,
}
const settings = {
  active_profile: 'direct',
  profiles: {
    direct: { ...base, protocol: 'openai' as const },
    gateway: { ...base, protocol: 'anthropic' as const, base_url: `${base.base_url}/anthropic` },
  },
}
const tag = { case_id: 'DEMO-001', run_id: 'run-a', acceptance_unit: '样例', role: 'text' as const }
const request = {
  role: tag.role,
  usage_tag: tag,
  messages: [{ role: 'user' as const, content: '查询' }],
}
const tool = {
  name: 'lookup',
  description: '查询',
  parameters: { type: 'object' as const, properties: {} },
}
const call = { id: 't1', name: 'lookup', arguments: { item: 1 } }
const open = {
  choices: [
    {
      message: {
        content: '返回',
        tool_calls: [
          { id: 't1', type: 'function', function: { name: 'lookup', arguments: '{"item":1}' } },
        ],
      },
    },
  ],
  usage: { prompt_tokens: 4, completion_tokens: 2 },
}
const anthropic = {
  content: [
    { type: 'text', text: '返回' },
    { id: 't1', type: 'tool_use', name: 'lookup', input: { item: 1 } },
  ],
  usage: { input_tokens: 3, cache_read_input_tokens: 1, output_tokens: 2 },
}

test('拒绝空内容、截断和缺失工具编号的响应', async () => {
  for (const choice of [
    { message: { content: '' } },
    { finish_reason: 'length', message: { content: '截断' } },
    {
      message: {
        tool_calls: [{ type: 'function', function: { name: 'lookup', arguments: '{}' } }],
      },
    },
  ]) {
    const client = new ModelClient(settings, resolve, {
      fetch: async () => Response.json({ ...open, choices: [choice] }),
    })
    await assert.rejects(client.chat(request), /响应异常/)
  }
  const client = new ModelClient({ ...settings, active_profile: 'gateway' }, resolve, {
    fetch: async () => Response.json({ ...anthropic, stop_reason: 'max_tokens' }),
  })
  await assert.rejects(client.chat(request), /响应异常/)
})

for (const active_profile of ['direct', 'gateway']) {
  test(`${active_profile} 协议支持工具往返、图片和分组计量`, async () => {
    const bodies: string[] = []
    const paths: string[] = []
    const client = new ModelClient({ ...settings, active_profile }, resolve, {
      fetch: async (url, init) => {
        bodies.push(String(init?.body))
        paths.push(String(url))
        return Response.json(active_profile === 'direct' ? open : anthropic)
      },
    })
    const result = await client.chat({ ...request, tools: [tool] })
    assert.equal(result.text, '返回')
    assert.deepEqual(result.tool_calls, [call])
    await client.chat({
      role: 'text_strong',
      usage_tag: { ...tag, role: 'text_strong' },
      messages: [
        ...request.messages,
        { role: 'assistant', content: '', tool_calls: result.tool_calls },
        { role: 'tool', tool_call_id: 't1', content: '完成' },
      ],
    })
    await client.chat({
      ...request,
      role: 'vision',
      usage_tag: { ...tag, role: 'vision', run_id: 'run-b' },
      images: [{ type: 'image/png', bytes: new Uint8Array([1, 2, 3]) }],
    })
    assert.equal(
      paths[0],
      base.base_url +
        (active_profile === 'direct' ? '/chat/completions' : '/anthropic/v1/messages'),
    )
    assert.ok(bodies.every((body) => !body.includes(key)))
    assert.match(bodies[0], /lookup/)
    assert.match(bodies[1], /large/)
    assert.match(bodies[1], /t1/)
    assert.match(bodies[2], /AQID/)
    assert.deepEqual(
      client.usage('run-a').records.map((row) => row.role),
      ['text', 'text_strong'],
    )
    assert.equal(client.usage('run-a').input_tokens, 8)
    assert.equal(client.usage('run-b').output_tokens, 2)
    assert.equal(client.usage('other').records.length, 0)
  })
  test(`${active_profile} 认证错误不重试且上游异常不泄露凭据`, async () => {
    let count = 0
    const client = new ModelClient({ ...settings, active_profile }, resolve, {
      fetch: async () => {
        count++
        return Response.json({ error: { message: key } }, { status: 401 })
      },
    })
    await assert.rejects(
      client.chat(request),
      (error) =>
        error instanceof ModelError && error.category === '鉴权' && !inspect(error).includes(key),
    )
    assert.equal(count, 1)
  })
}
test('限流后重试一次，只记录成功响应', async () => {
  let attempts = 0
  const client = new ModelClient(settings, resolve, {
    fetch: async () => {
      attempts++
      if (attempts === 1)
        return Response.json({}, { status: 429, headers: { 'retry-after-ms': '1' } })
      return Response.json(open)
    },
  })
  await client.chat(request)
  assert.equal(attempts, 2)
  assert.equal(client.usage('run-a').records.length, 1)
})
test('错误的角色或未配置的网关立即拒绝', async () => {
  const client = new ModelClient(settings, resolve, {
    fetch: async () => {
      throw Error('意外请求')
    },
  })
  await assert.rejects(
    client.chat({ ...request, images: [{ type: 'image/png', bytes: new Uint8Array() }] }),
    /请求异常/,
  )
  const stub = new ModelClient({ ...settings, active_profile: 'pending' }, resolve)
  await assert.rejects(stub.chat(request), /配置异常/)
})
test('超时异常分类', async () => {
  const client = new ModelClient(settings, resolve, {
    timeoutMs: 20,
    retries: 0,
    fetch: async (_, init) =>
      new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(new DOMException('中断', 'AbortError')),
          { once: true },
        )
      }),
  })
  await assert.rejects(client.chat(request), /超时异常/)
})
