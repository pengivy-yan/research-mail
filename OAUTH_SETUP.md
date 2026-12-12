# Google 网页登录

日常使用：在「添加邮箱」点「使用 Google 登录」。在默认浏览器选择账号并授权，客户端会验证 Gmail，并在本机加密保存授权。

注意：没有预置共享应用注册。首次设置须登记本应用的 Google 桌面凭据。个人 Outlook.com 暂不支持。

## 开发者一次性启用（仅应用维护者）

先在官方控制台完成应用注册，然后退出客户端，通过 PowerShell 用 --oauth-developer-setup 启动一次：
  & 'E:\study\1-项目\软件\mail\release\v0.0.9\win-unpacked\Research Mail.exe' --oauth-developer-setup
打开「添加邮箱」下的「网页登录设置」，仅在本机保存注册信息。之后退出开发者模式，日常只需点按钮。

- Google：Google Cloud 项目里启用 Gmail API，设置 Google Auth Platform 受众，创建「桌面应用」OAuth 客户端。测试发布状态时把相关 Gmail 账号加入测试用户。使用 openid、email、https://mail.google.com/ 范围，保存桌面 Client ID 和 Client secret。外部正式发布可能需要 Google 验证。

参考：
https://developers.google.com/identity/protocols/oauth2/native-app
https://developers.google.com/identity/openid-connect/openid-connect
