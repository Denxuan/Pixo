# 接口调试台

> 状态：待审阅　｜　适用版本：Pixo 1.0
>
> 新插件。主程序源码不出现这个工具的名字、命令、路由或翻译。

## 意图

在 Pixo 里调试 HTTP 和 gRPC：把请求收成集合，用环境变量拼地址和参数，发出去，看响应。收藏、环境和历史都留在本机。它是可选插件，不装进主程序。

## 目标

- 插件 id 是 `api`，目录是 `plugins/api/`。界面、文案、命令和原生库都在这个目录。
- 三栏工作台：左边是集合或历史，中间是当前这一条请求，右边是响应。
- 集合里可以有嵌套文件夹。一条请求是 HTTP 或 gRPC。
- 环境提供 `{{name}}` 变量。集合上也有变量。当前环境覆盖同名的集合变量。
- HTTP 能发常见方法和正文，认证支持无、Basic、Bearer、API Key。
- gRPC 导入 `.proto`，在进程里解析。第一版能发一元调用和服务器流。
- 历史和收藏分开。历史是发出去之后的记录，改历史不会改收藏。
- 集合可以导出、再导入。文件格式是这个插件自己的。
- 关闭工具只停用入口。数据还在。

## 非目标

- 不改 `src/` 和 `src-tauri/`。不往 `src/plugins/registry.ts` 或 `src-tauri/src/plugins.rs` 登记。
- 不加宿主权限、宿主命令或宿主事件。
- 不做脚本、测试断言、Mock 服务、监控、账号和云同步。
- 不导入 Postman、Insomnia 或 OpenAPI 文件。
- 不做 OAuth、AWS 签名、Digest、NTLM。
- 不做 Cookie 罐。响应里的 `Set-Cookie` 只展示，下一次请求不自动带上。
- 不做 gRPC 服务端反射、gRPC-Web、客户端流和双向流。
- 不打包 `protoc`，不启动外部进程。
- 不读操作系统的代理设置。只沿用进程环境里的 `HTTP_PROXY`、`HTTPS_PROXY` 和 `NO_PROXY`。
- 不调用 `ssh` 或 `docker` 插件。用户要走隧道时，自己把地址写成已经转好的 `localhost`。
- 不同时打开多条请求，不同时发出多个交换。
- 不做托盘菜单。

## 反目标

- 为了这个插件去改宿主，或在主程序里写下 `api` 这个 id。
- 把密钥写进 SQLite、历史、导出文件或日志。
- 允许 `http`/`https` 以外的 URL，或在地址里放 `user:password@`。
- 未解析的 `{{name}}` 原样发到网上。
- 重定向到另一台主机时仍带上 `Authorization`。
- 插件启动时自己去连网。只有用户按下发送才连接。
- 用一条插件命令把整份响应正文塞回 JSON。正文走流，数据库只留摘要和文件位置。

## 约束

- 遵循 `docs/plugin-authoring.md`。清单第 1 版，`engines.pixo` 为 `^1.0.0`，三个桌面系统都支持。
- 原生库是 `cdylib`，只依赖 `pixo-plugin-abi`。不链接 Tauri，不保存 `AppHandle`。
- 数据在 `data_dir()` 下。移除插件时宿主会删掉这个目录。
- 权限只有 `path:appdata`、`dialog:allow-open`、`opener:allow-reveal-item-in-dir`。`process` 是空数组。
- 命令在宿主的阻塞线程里执行。网络工作放在插件自己的 Tokio 运行时上，从阻塞线程 `block_on`。不要在运行时内部再 `block_on`。
- 单次 `stream` 写入不能超过宿主现有的 80MB 上限。请求正文超过 32MiB 时拒绝发送。响应超过 32MiB 时截断保存。
- 面向用户的文案在 `plugins/api/ui/lang/`，简体中文和英文都要有。key 以 `zdx.` 开头。原生库只返回 `code` 和 `params`。
- 界面用 UnoCSS。插件组件显式导入。React、Ant Design 和 i18n 走主程序已经放进 `__PIXO_EXTERNALS__` 的那一份，本插件用自己的 `shims/`，照 `plugins/brew` 的接法，不引用其他插件的源码。
- 正文编辑用本插件自己的 CodeMirror 依赖。随深色主题切换。
- 安装后默认开启。侧栏名称不会因为关闭而改成「已关闭」，因为宿主只给登记表里的工具加这个后缀。关闭态做在本插件页面上。

## 方案

考虑过三种做法。

1. 临时请求台。一条地址、一份响应、一列历史，能存几条请求。体积小，和要的工作台差一截。
2. 集合工作台。集合、文件夹、环境、当前请求和响应分栏。历史单独放。gRPC 只做一元调用和服务器流。
3. 契约优先。侧栏是导入的 OpenAPI 和 proto，请求从规范里点出来。随手打一个地址会别扭。导入可以以后加到集合上。

采用第 2 种。第 1 种保不住环境和成套接口。第 3 种把「先有文档」当成前提，而这个工作台要先能发出去。

## 身份与清单

| 项 | 值 |
|---|---|
| `name` | `api` |
| 显示名 | 接口 / API |
| 说明 | 调试 HTTP 和 gRPC 接口 / Debug HTTP and gRPC APIs |
| `version` | `1.0.0` |
| `order` | 40 |
| 分组 | `more` |
| 图标 | `ApiOutlined` |
| 分类 | `api`，文案「接口」/ `API` |
| 路由 | 宿主定为 `/api` |
| 库名 | `pixo_api`。macOS `libpixo_api.dylib`，Linux `libpixo_api.so`，Windows `pixo_api.dll` |
| 事件 | 只声明 `api.enabled` |
| 托盘 | 不声明 |

`register` 返回 `Page`、`place` 和 `export`。`place` 显示数据库文件并允许在访达或资源管理器中显示。`export` 导出当前选中的集合；没有选中时导出按钮不可用。不返回 `session`、`capability`、`activity`。

## 界面

页面使用宿主的 `Page`。标题是「接口」。

开启时是三栏，放在同一屏里，不另做窄屏布局：

```
环境 [开发 ▾]     GET  {{baseUrl}}/users          [发送]     200   42ms
集合 | 历史        Params  Headers  Body  Auth                 Body | Headers
  用户
    列表
    创建
  订单
```

- 左栏约 240px。顶上是环境下拉，其中一项是「无环境」。下面用分段切换「集合」和「历史」。
- 集合是一棵树。集合、文件夹、请求都可以拖动排序。文件夹最多嵌套 8 层。请求不能当父节点。拖进另一个集合时，这条请求改挂到目标集合。搜索框按名称过滤，只影响显示。
- 中栏是当前请求。顶上是名称、协议（HTTP / gRPC）、发送。发送中按钮变成取消。`Cmd/Ctrl+Enter` 也发送。
- 右栏约 380px。还没发送时是空状态。发送后显示状态、耗时、大小，以及正文和头部分段。正文可复制。有正文文件时可另存。
- 同时只打开一条请求。当前有未保存修改时，切换树节点、历史或协议之前先询问保存、放弃或留下。

HTTP 中栏的分段是 Params、Headers、Body、Auth。Params 和 Headers 是可启用的名值行。Body 的种类是：无、JSON、文本、表单、多部分表单、文件。Auth 的种类是：无、Basic、Bearer、API Key。API Key 可选放在 header 或 query。请求上还有超时、跟随重定向、跳过 TLS 校验。跳过校验默认关闭，打开时中栏上有可见警告。

gRPC 中栏是地址、TLS 开关、proto 集、服务和方法、Metadata、JSON 消息、Auth、超时。方法下拉标出调用类型。客户端流和双向流可以选择查看，但发送按钮不可用，并说明这一版不发送这两种。

关闭时整页换成关闭态：说明、开启按钮。不渲染工作台，也不去读集合。

删除集合、删除请求、清空历史、关闭工具，都先确认。关闭确认用插件自己的文案，走现有的确认框组件。

空集合时，左栏提供「新建集合」和「新建请求」。新建请求可以不保存就发送，协议默认 HTTP，方法默认 GET。

## 保存的数据

SQLite 文件是 `data_dir()/api.db`，WAL，忙等 2 秒。密钥不进这个文件。

| 存储 | 内容 |
|---|---|
| `settings` | `enabled`、默认超时、默认是否跟随重定向、当前环境 id、CA 文件名 |
| 集合、文件夹、请求 | 名称、排序、协议、请求文档。请求文档是 JSON，不含密钥值 |
| 变量行 | 属于集合或环境。非密钥变量存值。密钥变量只存名字和 `secret` 标记 |
| proto 集 | 名称，以及 `data_dir()/protos/<id>/` 下的源文件 |
| 历史 | 时间、协议、标题、打码后的请求、响应摘要、错误码、正文相对路径 |
| 正文文件 | `data_dir()/bodies/<historyId>` |
| CA | `data_dir()/ca.pem`，由用户选择的 PEM 复制而来，最大 1MiB |

数量上限：200 个集合、500 个文件夹、2000 条请求、50 个环境、每个变量组 100 个变量、50 个 proto 集。超过返回 `too_many`。历史保留最近 200 条，超出的行和对应正文文件删掉。

请求文档：

```json
{
  "protocol": "http",
  "http": {
    "method": "GET",
    "url": "{{baseUrl}}/users",
    "query": [{ "enabled": true, "name": "q", "value": "" }],
    "headers": [{ "enabled": true, "name": "Accept", "value": "application/json" }],
    "body": { "kind": "none" },
    "auth": { "kind": "none" },
    "timeoutSeconds": 30,
    "followRedirects": true,
    "insecureTls": false
  }
}
```

正文 `kind`：`none`、`json`（`text`）、`text`（`contentType`、`text`）、`form`（字段列表）、`multipart`（`text` 或 `file` 字段；文件只存本机路径）、`file`（路径和 `contentType`）。

认证 `kind`：`none`、`basic`（只存 `username`）、`bearer`、`apikey`（`in` 为 `header` 或 `query`，再加 `name`）。密码、令牌和 API Key 的值在系统钥匙串。

gRPC 文档：

```json
{
  "protocol": "grpc",
  "grpc": {
    "address": "localhost:50051",
    "tls": true,
    "insecureTls": false,
    "protoSetId": 1,
    "service": "pkg.User",
    "method": "Get",
    "metadata": [{ "enabled": true, "name": "", "value": "" }],
    "json": "{}",
    "auth": { "kind": "none" },
    "timeoutSeconds": 30
  }
}
```

钥匙串服务名是 `pixo.api`，和 SSH 的 `pixo.ssh` 分开。账户名是 `request/{id}/auth`、`env/{id}/{name}`、`collection/{id}/{name}`。实现照 `plugins/ssh` 的 `keyring` 依赖方式，按系统打开对应 feature，不链接 SSH crate。一条密钥最长 8192 字符。空字符串不写入。

`request_get` 把密钥值带回界面，供表单编辑。这是本机插件调用。日志里不打印命令载荷。导出和历史不包含这些值。

Linux 上钥匙串不可用时，`status` 里 `keychain` 为 false。保存含密钥的请求或变量失败，返回 `keychain_unavailable`。不含密钥的请求仍可保存。未保存的草稿可以带着本次输入的密钥发送，密钥只留在这次调用里。

## 变量、环境与密钥

变量名匹配 `^[A-Za-z_][A-Za-z0-9_]{0,63}$`。替换只认 `{{name}}`，不计算表达式。替换发生在 HTTP URL、gRPC 地址、query 值、header 值、Metadata 值、JSON/文本/表单字段的值，以及认证用到的非密钥字段。不替换方法名、header 名、服务名和方法名。gRPC 地址里出现未知变量时，同 HTTP URL 一样，发送失败。

解析顺序：请求里手写的文本先做替换；同名变量由当前环境覆盖集合变量。找不到名字时返回 `unresolved_variable`，参数带 `name`，不发出去。密钥还没有值时返回 `secret_missing`，参数带 `name`。

历史里，非密钥变量写成替换后的值。密钥变量的替换结果写成 `•••`。请求的 `Authorization` 头和认证材料同样写成 `•••`。响应头里的 `Set-Cookie` 值写成 `•••`。

## 发送

同一次只有一个交换。第二个 `exchange_send` 返回 `busy`，不写历史。

界面先打开 JSON 事件通道。HTTP 再打开原始字节通道，把两个 id 交给 `exchange_send`。gRPC 的原始通道 id 传 0。命令在交换结束、失败或取消后才返回。返回前事件已经推送。

事件 `kind`：

| kind | 何时 |
|---|---|
| `started` | 已分配 `exchangeId`，此后可以取消 |
| `status` | HTTP 收到状态行和响应头。含最终 URL |
| `message` | 一条 gRPC 响应消息，JSON 文本 |
| `trailer` | gRPC 状态码和消息 |
| `done` | 正常结束。含耗时、大小或消息数、是否截断 |
| `error` | 失败。含 `code` 和 `params` |

HTTP 正文按原始字节流按顺序推送。命令返回值里的 `bodyPreview` 最多 256KiB 的 UTF-8 文本。二进制预览为空，`bodyKind` 为 `binary`。图片且小于 8MiB 时，界面用收到的字节做预览。

请求正文或要读取的文件在连接前就能看出超过 32MiB 时，不连接，返回 `too_large`，不写历史。响应最多保存 32MiB。超出则停止读取，`truncated` 为 true，历史保留已收到的部分。gRPC 消息数另有上限 1000，先到者为准。

校验失败且连接还没开始时，不写历史。连接失败、超时、取消、gRPC 状态、HTTP 已收到状态，都写历史。

取消调用 `exchange_cancel`。进行中的发送返回 `cancelled`，并写历史。

`pixo_plugin_stop` 取消进行中的交换并停掉运行时。插件启动只打开数据库和运行时，不连接任何主机。

跟随重定向最多 10 次。源指 scheme、主机和端口。源变了就去掉请求里的 `Authorization` 和 `Cookie`。唯一的例外：同一主机从 `http` 升到 `https`，并且端口没变，或只是默认端口从 80 换成 443。从 `https` 降到 `http`，或端口改成别的数字，都去掉这两项。用户可以关掉跟随。

超时默认 30 秒，单条请求可改，范围 1 到 600 秒。到时返回 `timeout`。

TLS 使用 rustls，信任系统证书库。设置里可以导入一份 PEM，追加为自定义 CA；解析失败返回 `ca_invalid`。单条请求可以跳过证书校验，默认不跳过。HTTP 和 gRPC 用同一套 rustls 配置。

代理只读进程环境变量，由 HTTP 客户端自行处理。不提供代理输入框。

## HTTP

方法是 `GET`、`POST`、`PUT`、`PATCH`、`DELETE`、`HEAD`、`OPTIONS`，或匹配 `^[A-Za-z][A-Za-z0-9-]{0,15}$` 的自定义方法。

URL 替换后必须是带主机的 `http` 或 `https`，最长 8192。其他 scheme 返回 `unsupported_scheme`。带 userinfo 返回 `invalid_input`。

Header 和 query 各自最多 100 行。名字最长 128，值最长 8KiB。名字或值里有 CR 或 LF 则 `invalid_input`。用户设置 `Host`、`Content-Length`、`Transfer-Encoding`、`Connection` 时返回 `invalid_input`。

未由用户指定 `Content-Type` 时：JSON 用 `application/json; charset=utf-8`，文本用用户填的类型或 `text/plain; charset=utf-8`，表单用 `application/x-www-form-urlencoded`，文件用用户填的类型或 `application/octet-stream`。多部分表单的 `Content-Type` 由客户端带上 boundary；用户自己写了 `Content-Type` 则 `invalid_input`。

`GET` 和 `HEAD` 如果带了正文，仍按用户的正文发送。

https 由客户端协商 HTTP/1.1 或 HTTP/2。`http://` 使用 HTTP/1.1。界面不提供版本开关。默认接受压缩，展示解压后的正文和大小。

正文按 UTF-8 解读。非法 UTF-8 视为二进制。`Content-Type` 含 `json`，或预览本身是 JSON 时，正文按 JSON 缩进展示。

文件在发送时读取。路径不存在返回 `file_missing`。发送前不把文件复制进数据目录。

Basic 写成 `Authorization: Basic …`。Bearer 写成 `Authorization: Bearer …`。API Key 按选择写入 header 或 query。

## gRPC

用 `protox` 在进程里解析 `.proto`，用 `prost-reflect` 做 proto3 JSON 和二进制消息的转换。传输用 `hyper` 的 HTTP/2 和 rustls，不用 tonic 代码生成，也不发布 `protoc`。

导入时让用户选一个目录。收录其中的 `.proto`，跳过隐藏文件和其他后缀。上限 200 个文件、单文件 1MiB、合计 8MiB，超出 `too_large`。相对路径保留，作为 import 路径。集的默认名称是目录名。

插件自带 `google/protobuf` 的常用源文件：`timestamp`、`duration`、`empty`、`struct`、`any`、`field_mask`、`wrappers`。这些 import 由自带文件提供。用户文件不能覆盖 `google/protobuf/` 前缀。其余 import 必须能在这个集里找到，否则 `proto_invalid`，参数含文件名和行号（解析器给得出时）。

`proto_methods` 返回服务全名、方法名和调用类型：`unary`、`server`、`client`、`bidi`。

地址是 `host:port` 或 `[IPv6]:port`，不含 scheme 和路径。TLS 默认打开，SNI 用主机名。`tls: false` 走明文 h2c。

路径是 `/{service}/{method}`，`Content-Type` 为 `application/grpc`。消息按 gRPC 帧发送：1 字节压缩标志加 4 字节长度，本插件不压缩。超时写成 `grpc-timeout`。

请求 JSON 和响应 JSON 使用 proto3 JSON 映射。字节字段是 base64。枚举用名字。JSON 对不上消息时返回 `json_invalid`。

一元调用收一条消息。服务器流按 `message` 事件逐条推送，直到 trailer。`grpc-status` 不是 `0` 时，命令返回 `grpc_status`，参数含数字 `status` 和 `message`。界面把数字翻译成状态名。连接失败不伪装成 gRPC 状态。

Metadata 规则与 HTTP header 相同。认证同样写成 `authorization` 这一条 metadata。

## 历史

历史是独立列表，最新的在前。点一条，把打码后的请求装进编辑器，作为未保存草稿，不连回原来的收藏。用户可以再把它存成新请求。

可以删除一条，或清空。删除时一起删正文文件。

响应正文写入 `bodies/<historyId>`。摘要里的预览不替代这个文件。

## 导入与导出

导出文件：

```json
{
  "kind": "pixo-api-collection",
  "version": 1,
  "name": "用户",
  "variables": [{ "name": "baseUrl", "value": "https://example.com", "secret": false }],
  "items": [
    { "type": "folder", "name": "用户", "items": [] },
    { "type": "request", "name": "列表", "protocol": "http", "document": {} }
  ],
  "protoSets": [{ "name": "users", "files": [{ "path": "user.proto", "text": "" }] }]
}
```

密钥变量导出为 `secret: true` 且没有 `value`。请求文档里没有密钥值。被这些请求引用的 proto 集嵌进文件，仍受 proto 的大小上限约束，超出则 `too_large`，不写出半份文件。多部分表单和文件正文只导出本机路径，不嵌入文件字节。

导入总是新建一个集合，不合并进现有集合。`kind` 必须是 `pixo-api-collection`，`version` 必须是 1。对不上返回 `import_invalid`。未知字段忽略。导入后的 proto 集使用新 id，请求文档里的 `protoSetId` 改写成新 id。密钥变量只有标记，值要用户再填。

对话框由 `dialog:allow-open` 完成。用户取消时命令成功返回，`path` 为空，不报错。

## 命令

命令都列在清单里。除 `status` 和 `set_enabled` 外，工具关闭时一律返回 `disabled`。

| 命令 | 作用 |
|---|---|
| `api.status` | `{ enabled, keychain }` |
| `api.set_enabled` | `{ enabled }`。成功后发出 `api.enabled`，载荷是布尔值 |
| `api.collections` | 集合树。每个集合带 `variables`：`{ name, secret, value }`，密钥值也返回，供编辑。文件夹和请求只含 id、名称、协议、排序，不含请求文档 |
| `api.collection_save` | 新建或改名 |
| `api.collection_delete` | 删集合及其文件夹、请求、变量和钥匙串项 |
| `api.folder_save` | 新建或改名，可指定父文件夹 |
| `api.folder_delete` | 删文件夹时，子文件夹和其中的请求一起删 |
| `api.request_get` | 文档加密钥值 |
| `api.request_save` | 新建或覆盖。密钥写入钥匙串 |
| `api.request_delete` | 删请求和对应钥匙串项 |
| `api.request_duplicate` | 复制文档和钥匙串项，名称由界面传入 |
| `api.reorder` | `{ kind, parentId, ids }`。`kind` 为 `collection`、`folder` 或 `request` |
| `api.environments` | `{ activeId, environments }`。每个环境的变量是 `{ name, secret, value }`，密钥值也返回。钥匙串不可用时密钥的 `value` 为空 |
| `api.environment_save` | 新建或改名 |
| `api.environment_delete` | 删除。若它是当前环境，当前环境变为空 |
| `api.environment_activate` | `{ id }` 或 `{ id: null }` |
| `api.variable_save` | `{ scope: "collection" 或 "environment", ownerId, name, value, secret }` |
| `api.variable_delete` | 按 scope、owner 和名字删除 |
| `api.exchange_send` | 见下文 |
| `api.exchange_cancel` | `{ exchangeId }` |
| `api.history` | 最近的摘要列表，不含正文 |
| `api.history_delete` | 删一条和正文文件 |
| `api.history_clear` | 清空 |
| `api.proto_import` | 打开目录选择并建立 proto 集 |
| `api.proto_sets` | 列表 |
| `api.proto_delete` | 删集。已引用它的请求保留 id，发送时 `proto_missing` |
| `api.proto_methods` | `{ protoSetId }` |
| `api.export_collection` | `{ collectionId }`，接着保存对话框 |
| `api.import_collection` | 打开文件并新建集合 |
| `api.settings_get` | 默认超时、默认重定向、是否已有 CA |
| `api.settings_set` | 改超时和重定向。CA 用 `pick` 或 `clear` |

`exchange_send` 的载荷：

```json
{
  "events": 1,
  "output": 2,
  "requestId": null,
  "document": {},
  "secrets": { "auth": "", "variables": { "token": "" } }
}
```

`requestId` 有值时，先从钥匙串取密钥，`secrets` 里的同名项覆盖本次发送，不写回钥匙串。未保存的草稿用 `requestId: null`，密钥只来自 `secrets`。返回值是摘要：协议、状态或 gRPC 状态、耗时、大小、最终 URL、是否截断、`historyId`、预览。返回值里没有密钥。

保存类命令返回保存后的对象。删除类成功时返回空对象。读不到 id 时返回 `not_found`。

## 错误码

界面为每一个码准备中英文案。参数只用于插值。

| code | 含义 |
|---|---|
| `disabled` | 工具已关闭 |
| `busy` | 已有交换在进行 |
| `storage` | 数据库或文件读写失败 |
| `invalid_input` | 字段不合法 |
| `not_found` | id 不存在 |
| `too_many` | 超过数量上限 |
| `too_large` | 超过大小上限 |
| `unresolved_variable` | `params.name` |
| `secret_missing` | `params.name` |
| `keychain_unavailable` | 系统钥匙串不可用 |
| `unsupported_scheme` | URL 不是 http 或 https |
| `file_missing` | `params.name` 为字段名 |
| `timeout` | 超过超时 |
| `cancelled` | 用户取消 |
| `connect` | `params.reason` 为 `dns`、`refused`、`reset`、`tls`、`other`。`other` 可带最多 200 字的 `detail` |
| `truncated` | 只在摘要标记里使用；截断本身不是失败 |
| `proto_invalid` | `params.file`、`params.line` |
| `proto_missing` | 请求指向的 proto 集不在了 |
| `json_invalid` | gRPC JSON 对不上消息 |
| `grpc_status` | `params.status`、`params.message` |
| `ca_invalid` | PEM 解析失败 |
| `import_invalid` | 集合文件不对 |
| `unknown` | 没有更具体的码 |

`connect` 的 `detail` 去掉换行后截断，不返回栈和本机源码路径。

## 开关

`enabled` 缺省视为 true，这样安装之后打开就能用。`set_enabled(false)` 写出 false，取消进行中的交换，发出 `api.enabled`。再次开启不删除数据。

关闭态下页面只调用 `status` 和 `set_enabled`。

## 测试

原生库测试放在插件 crate 里，命令是 `cargo test --manifest-path plugins/api/Cargo.toml --lib`。至少覆盖：

- `{{name}}` 的替换、环境覆盖集合、未知名字、密钥打码。
- 拒绝非 http(s)、拒绝 userinfo、拒绝 CR/LF header、拒绝 `Host` 和 `Content-Length`。
- 重定向换主机时去掉 `Authorization`。
- 关闭时 `exchange_send` 返回 `disabled`。第二个并发发送返回 `busy`。
- 历史超过 200 条时删掉最旧的行和正文文件。
- 文件夹深度超过 8 或成环时拒绝。
- proto 夹具能把 JSON 编成动态消息再解回来，包含一个 well-known `Timestamp` 字段。
- 在 `127.0.0.1` 上起一个临时 HTTP 服务，发送并记录状态、正文和历史。
- 在 `127.0.0.1` 上起一个最小的 HTTP/2 gRPC 服务，完成一次一元调用和一次两条消息的服务器流。

界面随 `pnpm build:plugins` 打出 `plugins/api/target/ui/ui.js`。不要求为界面另写浏览器测试。

实现完成时，`src/` 和 `src-tauri/` 没有为这个插件增加的 diff。不在这次里跑插件发布。

## 审阅时定下的

这四条是写完初稿后补上的，避免实现时各做各的。

- 请求侧超过 32MiB：发送前拒绝，`too_large`。响应侧仍是截断保留。
- 重定向：按 scheme、主机、端口判断源。`http` 升到 `https` 且主机相同、端口只是默认端口变化时，保留 `Authorization` 和 `Cookie`。降级或改端口则去掉。
- 集合变量和环境变量都由已有的 `api.collections`、`api.environments` 带回，含密钥值。不另加命令。
- gRPC 地址参与 `{{name}}` 替换。

## 留给实现的

这些选择不影响上面的行为，实现时自己定：

- Rust 模块怎么拆文件。
- 三栏用 Ant Design 的 Splitter 还是固定宽度的网格，只要三栏同时在。
- `reqwest`、`hyper`、`rustls`、`protox`、`prost-reflect`、`tokio`、`keyring` 的具体版本。选当前能在三个桌面系统编译的版本，HTTP 与 gRPC 都走 rustls。
- Tokio worker 数量。
- 翻译 key 的最后一段怎么命名，只要前缀是 `zdx.text.api`、`zdx.label.api`、`zdx.placeholder.api`，并且两种语言对齐。
- SQLite 的列类型和索引，只要上面的字段和上限检查还在。
- 树的拖动如果在当前 Ant Design 里不可靠，可以改成上移和下移，深度和跨集合移动的规则不变。
