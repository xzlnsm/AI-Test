# config

对应工作包：WP-03、WP-07、WP-37。

在根目录执行 `npm run qa -- config check`。成功返回 0，缺文件或校验失败返回 1。检查只读本地文件。使用 YAML 解析、Zod 校验和 write-file-atomic 单文件原子替换。

| 路径 | 最小约定 |
|---|---|
| config/test-origins.local.yaml | 由测试负责人单独维护，如 `allowed_origins: ["https://qa.example.test"]`。按协议、主机、端口精确匹配 |
| config/env.local.yaml | env_name、run_location（local 或 cloud）、base_urls、accounts。角色映射示例为 `"role:editor": { secret_ref: "accounts.editor" }` |
| config/models.yaml | active_profile 选择 profiles 下的一项，含 protocol、base_url、api_key_ref、roles 下三个角色的 model |
| config/defects.yaml | projects.values 非空列表 |
| config/jira-sync.yaml | assignee.routing_table 为经办人路由表引用，飞书读取由同步层负责 |
| config/testdata.yaml | 数据标签映射 |
| secrets/secrets.local.yaml | 模型密钥和角色对应的 username、password，仅保存在本地 |

调用方传仓库根路径给 `loadConfig(root)`。仅需模型时用 `loadModels(root)`。Skill 先用 `saveSecrets(root, 完整对象)` 保存全部凭据，再用 `saveEnvironment(root, 完整对象)` 验证白名单和账号后启用环境。两个函数分别替换整份配置，调用方需串行维护，避免覆盖其他角色。密钥由 `resolve_secret(ref, root)` 返回，只有调用 reveal() 才得到原文。查看[可运行样例](../../../tests/config.test.ts)。
