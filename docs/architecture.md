# 架构和兼容性

```mermaid
flowchart TD
  Monaco & Ace -->|LSP over postMessage| Worker
  VSCode[VS Code Desktop] -->|LSP over stdio| Node
  Worker & Node --> Server[Shared LSP server]
  Server --> Service[Language service]
  Service --> Lezer[Lezer XML]
  Service --> Metadata[Compiled metadata]
  Service --> Converter[Published XML converter]
  XSD[XSD 1.0] --> Compiler[Build-time compiler] --> Metadata
```

## ADR

1. **使用独立 pnpm 工作区和发布版转换器。** 本仓库是 `EIHRTeam/xml-lsp`，原转换器由 `EIHRTeam/xml` 单独维护。依赖精确锁定为 `@eihrteam/xml@1.1.0`。保留本仓库的 Apache-2.0，随包附带第三方许可证。
2. **同一分析服务连接两个标准 transport。** Lezer 提供容错语法树和增量片段，LSP SDK 单独负责 stdio、Worker 消息和 JSON-RPC。按 URI 缓存语法投影和诊断结果，增量同步接收每次文本变更。转换校验在语法和静态结构均通过后执行。
3. **构建期编译现有 XSD。** 参考文件声明 XSD 1.0、无目标命名空间，并注明以转换器 1.1.0 为依据。编译产物记录源路径、版本和 SHA-256。内容模型编译为状态机，用于序列、分支、无序分组和出现次数。运行时使用同一上下文进行静态诊断和补全。
4. **使用轻量浏览器客户端。** Monaco 和 Ace 通过共享的 `vscode-jsonrpc/browser` 会话调用标准 LSP。Monaco 直接注册原生 provider，Ace 直接使用 session、completer 和 tooltip。此方案避免在示例中加载 Monaco 的 VS Code Workbench 兼容层和 Ace 的额外语言服务器。VS Code 使用 `vscode-languageclient`。
5. **只改可证明安全的布局。** 格式化在 Schema 标识的 element-only 容器中修改标签和注释之间的 XML 空白。保留 mixed content、CDATA、实体、声明、属性值和 `xml:space="preserve"` 的子树。快速修复按当前文档版本生成，用户可以显式采用关闭标签的机械修复。

## Schema 范围

编译器支持参考 XSD 使用的命名类型和局部匿名类型、元素、属性、组引用、类型扩展、`sequence`、`choice`、`all`、枚举、`minLength` 和跳过额外属性检查的通配规则。元数据支持文档注释、默认值及固定值。语言服务根据草稿状态、章节模式、块格式和保留空白的上下文选择内容模型。诊断、补全片段和悬停共用这些规则。`schemaInfo.version` 仍表示 XSD 版本，`hash` 随参考文件变化。

编译器会报告未实现的构造及所在行，包含外部 schema、任意元素通配、复杂限制、模式断言和多命名空间模型。语言服务执行已声明范围内的静态检查。外部 XSD 验证器可用于额外的标准合规检查。

## XSD 与转换器

| 场景       | 语言服务和转换器的分工                                                                                                                                                                         |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 文档根     | XSD 允许多个章节组。语言服务检查重复单例，转换器要求 `itemId`、`metainfo` 和 `description`                                                                                                     |
| 章节       | `table`、`audio` 和 `dialog` 为 `true` 时互斥，并排斥 `tabStyle`。简单表格使用 `row/cell`，复杂表格使用 `tr/td/th`。普通章节可用 `tabStyle="text"` 或 `"image"` 指定显示方式                   |
| 草稿       | `draft="true"` 允许未完成的对话、空分支、缺失或空的头像和图片地址，以及单格简单行。角色、章节模式和表格几何仍需合法                                                                            |
| 块格式     | 只有 `imgIntro` 的描述和对话 `text` 支持 `format="blocks"`。完整对话限左对齐正文段落、无样式文字和表情，草稿可编辑富文本                                                                       |
| 空白与颜色 | `p` 默认保留边界空白，标题和 `align` 可用 `xml:space="preserve"`。保留空白的行内上下文允许自定义非空颜色。普通颜色由语言服务根据上下文检查枚举值                                               |
| 扩展       | 编译器将 `xs:anyType` 用于扩展载荷。转换器检查显式包装中的单个元素。允许混合块的容器可直接保留未知或带命名空间的块，语言服务为每个隐式扩展提供一条信息提示。未知行内元素和错位的保留标签仍报错 |

语言服务在没有语法和结构错误时调用 `parseXmlWithWarnings`。转换器的异常只有类型和消息，`conversion-error` 定位在根元素名称。提示排在错误和警告之后。格式化跳过混合内容和扩展子树。JSON 写入器另行检查目标格式能否无损表示文档。

## 运行环境

浏览器主线程可使用原生 `DOMParser` 和 `XMLSerializer`。构建脚本对转换器内部的两个依赖保留默认实现，确保没有 DOM 的 Dedicated Worker 和 Node 可用 `@xmldom/xmldom` 解析和序列化，并用 `saxes` 预检命名空间及字符引用。JSON-RPC 继续使用浏览器适配。分发的 Worker 包含全部解析依赖，无需宿主注入 DOM。

## 工作边界

文档、引用、链接和 Schema 全部在本地处理。DTD 被禁用。分析预算默认为 5 Mi 个 UTF-16 码元、128 层嵌套和 50 万个语法节点。语言服务对表格坐标和单格跨度设定 1 万的上限，单文档累计展开预算为 25 万格。转换器还限制每张复杂表格最多 10 万个网格位置。扩展子树不计入表格预算。预算耗尽会产生可定位的诊断。诊断以 100 条为上限。

浏览器语言服务、Worker 和适配器使用纯 JavaScript 产物。两种 transport 默认使用消息式取消。大型文档的分析是同步计算，已进入解析的任务会运行到当前阶段返回。
