# redact

对应工作包：WP-03。

用 `npm run qa -- redact scan results` 扫描文本产物。退出码 0 表示未命中，1 表示发现风险，2 表示读取失败或参数无效。扫描只报告文件路径和数量，跳过图片、视频、密钥目录和符号链接。

`redact(text, extraSecrets)` 处理日志和结构快照，`redactJson(value, extraSecrets)` 递归处理 JSON。通过 config 的 `createRedactor(root)` 可自动收集私密文件内的已知字符串。规则识别标注字段、常见号码及显式提供的值。自由文本中的未知姓名、任意格式的令牌仍需调用方提供精确匹配值。测试页面截图可原样保存在本地。
