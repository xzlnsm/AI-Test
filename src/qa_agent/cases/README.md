# cases

对应工作包：WP-13、WP-21、WP-23、WP-24、WP-31、WP-32。

WP-13 提供 Markdown 用例解析和校验。安装依赖后在仓库根目录运行以下命令。

```sh
npm run qa -- lint cases
node src/qa_agent/cli.ts lint cases --config config/defects.yaml --json --strict
```

支持文件或目录，默认从 config/defects.yaml 读取项目列表，例如 `projects: {values: [DEMO]}`。只扫描 Markdown，跳过符号链接。CI 在用例库尚空时仍验证合成样例。退出码 0 表示通过，1 表示发现阻断项，2 表示参数、配置或输入不可用。JSON 报告只含路径、计数和诊断。

YAML 头用 Zod 校验，Markdown 列表与表格用 Marked 解析。旧版三列断言默认按结构判定。未加引号的版本按原始标量读取，保留末尾零。写死日期检查覆盖前置条件、步骤和预期，允许在改写说明中引用原日期。

断言超过三个、草稿自动化用例存在待确认项时给出提醒。严格模式将提醒计为失败。已评审或已确认的自动化用例需先处理待确认项。截图判据和敏感内容检查采用规则匹配，业务合理性由评审人员确认。

其他模块通过 `parse_case(path, projects)` 读取用例，返回 schema_version 为字符串 1 的对象。传入项目名数组即可覆盖默认项目列表。需要诊断时使用 `lintFile(path, projects)` 或 `lintSource(source, path, projects)`。样例见[单元测试](../../../tests/cases.test.ts)。
