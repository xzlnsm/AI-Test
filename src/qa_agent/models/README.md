# models

对应工作包：WP-04、WP-37。

使用 OpenAI 与 Anthropic 官方 TypeScript SDK。执行 `node --test tests/models.test.ts` 即可使用注入的模拟网络响应验证两种协议，无需账号。模型和地址均由调用方提供。

```ts
const client = new ModelClient(loadModels(root), ref => resolve_secret(ref, root))
const result = await client.chat({
  role: 'text',
  messages: [{ role: 'user', content: '概括测试步骤' }],
  usage_tag: { run_id, case_id, acceptance_unit, role: 'text' }
})
const summary = client.usage(run_id)
```

上例使用 WP-03 的配置与凭据接口。配置包括 active_profile 和 profiles，每个 profile 包含 protocol（openai 或 anthropic）、base_url、api_key_ref 和 roles。角色 text、text_strong、vision 分别配置 model。只有 vision 的最后一条用户消息接受 images。工具声明采用 name、description、parameters，返回 tool_calls 中的 id 用于下一轮 tool_call_id。

SDK 默认每次请求超时 30 秒，临时故障最多重试一次。可注入 timeoutMs、retries、maxTokens 和 fetch。ModelError 只提供错误分类。调用前由上层准备已脱敏的文本。usage 按当前实例和运行编号汇总内存中的用量，返回 records、input_tokens 和 output_tokens，调用方负责将记录随测试结果持久化。未配置的网关直接返回配置错误，真实服务联调另行验证。
