# Research Mail · Windows 桌面客户端

本地 Windows 桌面邮件客户端（Electron + TypeScript），当前版本 0.0.12，面向科研邮件阅读与英译中翻译。

## 下载

Windows 安装包在 [Releases](https://github.com/pengivy-yan/research-mail/releases/latest)：`Research-Mail-Setup-0.0.12.exe`。安装包未签名，Windows 可能提示「未知发布者」，选择「更多信息 → 仍要运行」即可；缺少代码签名证书，不是文件损坏。

## 从源码运行

仓库源码不含安装包与模型权重。

1. 安装 Node.js 24 或更新版本。
2. `npm.cmd ci` 安装依赖。
3. `node scripts/fetch-translation-model.mjs` 下载并校验英译中模型，约 114 MB，只需执行一次。
4. `npm.cmd run desktop` 启动开发版；`npm.cmd run desktop:pack` 在 `release/` 下生成 Windows 包。

打包结果未签名，Windows 可能显示来源提示。

## 打开以后
- 首次打开不用登录，左下角「体验示例」展示内置示例，不会连接你邮箱。
- 「账户设置」默认只填邮箱地址和密码。常见服务商自动匹配；其他邮箱先尝试同域服务器，不成功时再点「高级设置」。可以保存多个邮箱，在左侧下拉框切换。提供 163、126、QQ 和 Gmail（需要账户允许应用专用密码）预设，也可手动填写使用 SSL/TLS 或强制 STARTTLS 的 IMAP/SMTP 参数。Gmail 支持官方网页登录，参见 OAUTH_SETUP.md。个人 Outlook.com、Hotmail 等微软邮箱在当前版本暂不支持。凭据经 Windows 安全存储加密；不会使用先前 CLI 的账户文件。
- 添加账户后可刷新文件夹、阅读最近 40 封、按主题或发件人筛选，并撰写纯文本邮件。发送前须明确确认。查看邮件不会自动标已读，不加载远程图片。
- 本版只显示附件信息；还没有附件下载、离线缓存、自动收件提醒或翻译。网络故障不会清除凭据，恢复后可手动刷新。桌面版本尚不支持代理设置。

## 开发
- `npm.cmd run check` 类型检查，`npm.cmd test` 运行单元测试。
- `npm.cmd run desktop:build` 只构建主进程与渲染进程到 `desktop-build/`。
- 原始路线保留在 DEVELOPMENT_PLAN.md。旧 CLI 只作诊断（`npm.cmd run mail`），不是桌面版前置条件，不需要运行 setup。

真实账号由使用者自行配置。桌面测试用内置示例，不读邮箱、不发信。

浙工商校园邮箱自动使用 mail.zjgsu.edu.cn，完整邮箱为登录用户名。密码请用学校网页邮箱生成的客户端专用密码。


## 本机翻译

阅读英文邮件时点「翻译成中文」，译文可随时切回原文。不自动翻译或上传正文；
附件不参与翻译。仅在用户点击时加载本地英译中模型（源码运行时位于 `translation-model/`），邮件标题和原文不被改写。
单次最多 24,000 字符。期刊名、稿号、截止日期与编辑决定请以原文为准。

模型是 Helsinki-NLP 的 OPUS-MT 英译中模型，经 Xenova 转换和量化为 ONNX；
原始模型许可为 Apache 2.0。开发环境可运行 node scripts/fetch-translation-model.mjs
获取固定版本资源并校验权重。便携版请保留完整文件夹。

## 在线翻译（可选）

打开英文邮件，在阅读区「翻译设置」分别保存小牛、DeepL、Google Cloud 翻译或 AI 服务的密钥。DeepL 请选择与密钥对应的 Free 或 Pro；OpenAI 兼容和 Anthropic 需填写服务给出的模型名，也可填自有 HTTPS 接口地址。兼容接口支持填写 base URL 或完整翻译请求端点。其他软件的配置和密钥不会导入。

引擎默认是本机翻译。主动选择在线引擎并点翻译后，还要确认这封正文将发往的服务和域名，取消不会联网。不会发送附件或邮箱登录凭据；服务商仍可能保存邮件正文中原有的个人信息或计费。在线失败不会自动换用其他服务，原文随时可见。密钥按提供商加密保存在当前 Windows 用户，可在「翻译设置」移除。

0.0.12 在线请求使用模拟响应测试；未使用真实 API 密钥访问服务商。

## 许可证

本项目代码以 MIT 许可证发布，见 [LICENSE](LICENSE)。英译中模型为 Helsinki-NLP/OPUS-MT（经 Xenova 转换量化），原始模型许可为 Apache 2.0，细节见上文「本机翻译」。
