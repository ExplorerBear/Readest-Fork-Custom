# Bear Reader

由 [ExplorerBear](https://github.com/ExplorerBear) 个人维护的 **Readest 非官方修改版**，主要用于 PDF 原文与译文对照阅读。这里的改动和安装包由个人维护，不代表 Readest 官方发布。

[Readest 官方仓库](https://github.com/readest/readest) · [官方 README](https://github.com/readest/readest/blob/main/README.md) · [本版发布页](https://github.com/ExplorerBear/Readest-Fork-Custom/releases)

## 这个版本改了什么

2026 年 12 月 29 日，ExplorerBear 在 Readest 的基础上增加了以下功能。

- **PDF 双语阅读**。阅读 PDF 时可以对照原文和译文，遇到术语或长句时方便回看原文。
- **整书翻译与缓存**。保存已完成的翻译，减少重复请求。建议先用几页内容确认译文质量和费用，再翻译整本书。
- **双语导出**。将翻译后的 PDF 内容导出为 EPUB 或 HTML，方便在其他阅读器或浏览器中阅读。
- **本地构建**。提供 Windows x64 和 Android ARM64 构建脚本，并增加了提交和推送前的敏感信息检查。

## 如何选择版本

两个版本都支持 PDF 双语阅读、整书翻译、缓存、双语导出和自定义 OpenAI 兼容翻译服务（例如本地 HY-MT）。这两套构建脚本只生成客户端，均需手动更新。翻译服务、WebDAV 或 S3 需要自行配置。

| 项目 | Bear Reader 独立发行版（1.0.1 起） | Readest 个人自托管版 |
| --- | --- | --- |
| 适用场景 | 希望与原版并存、使用独立书库 | 希望延续原有 Readest 配置和账号功能 |
| 应用身份 | 独立名称、图标、版本号和标识 `io.github.explorerbear.bearreader` | 沿用 Readest 的名称和标识，Android 包名为 `com.bilingify.readest` |
| 官方账号与同步 | 禁用登录、登录回调及官方账号同步 | 保留原有逻辑，可用性取决于服务配置 |
| 遥测与联网 | 关闭 PostHog、Sentry 和官方更新日志自动请求 | 沿用原有遥测及联网逻辑，自托管开关不会阻止全部官方请求 |
| 构建目录 | 在 `.selfhost` 下生成独立源码副本 | 直接使用当前工作区 |

## 下载与安装

请在[本版发布页](https://github.com/ExplorerBear/Readest-Fork-Custom/releases)查看可用的安装包。如果页面为空，说明还没有公开发布版本。想使用官方版，请前往 [Readest 官方发布页](https://github.com/readest/readest/releases)。

> [!WARNING]
> **安装前请备份书库和配置。** Bear Reader 不会自动迁移原版书库、笔记和翻译缓存。个人自托管版与原版共用安装身份，可能覆盖已有安装。Android 签名不一致时无法覆盖升级。

Bear Reader 自 1.0.1 起停用 Readest 官方账号登录、账号同步和 PostHog、Sentry 遥测。升级会清除 Bear Reader 内保存的 Readest 会话，不会删除原版书库或服务器上的账号。关于页的 Discord 和 Reddit 属于 Readest 上游社区，定制版问题请在本仓库反馈。

使用在线翻译时，书中文字可能会发送给你选择的翻译服务商，并产生费用。请使用自己的密钥，避免将密钥或私人文档发到公开仓库。

## 从源码构建

定制代码位于 `custom` 分支。首次克隆时请一并获取子模块。

```sh
git clone --branch custom --recurse-submodules https://github.com/ExplorerBear/Readest-Fork-Custom.git
cd Readest-Fork-Custom
```

在 Windows 上按[构建环境说明](../scripts/selfhost/README.md)准备 Node.js 24、Rust MSVC、Visual Studio C++ 构建工具和 Windows SDK。构建 Android 还需 JDK 17、Android SDK、NDK 和 Rust 的 `aarch64-linux-android` 目标。首次构建需要联网。以下命令在仓库根目录的 PowerShell 中运行，每次选择一条，等待完成后再运行下一条。

### Bear Reader 独立发行版

| 构建目标 | 命令 |
| --- | --- |
| Windows、Android 和对应源码归档 | `.\Build-BearReader.cmd` |
| 仅 Windows x64 | `.\Build-BearReader.cmd -Platform windows` |
| 仅 Android ARM64 | `.\Build-BearReader.cmd -Platform android` |
| 仅源码归档 | `.\Build-BearReader.cmd -Platform source` |

输出位于 `dist-selfhost/BearReader/`。单独构建安装包时不会刷新源码归档。需要分发时，建议使用第一条命令同时生成安装包和对应源码。从已生成的源码归档重建时，请按归档内的 `BUILD.md` 操作。详见 [Bear Reader 构建说明](../scripts/bear/README.md)。

### Readest 个人自托管版

| 构建目标 | 命令 |
| --- | --- |
| Windows x64 | `.\Build-Readest.cmd` |
| Android ARM64 | `.\Build-Android.cmd` |

输出位于 `dist-selfhost/`，文件名以 `Readest-SelfHosted-` 开头。详见[个人自托管版构建说明](../scripts/selfhost/README.md)。

两个版本的 Android 构建脚本默认复用当前 Windows 用户的本地签名密钥。请妥善备份密钥库和密码，以便后续升级。不要将签名文件、密码、API 密钥或 `.env.local` 提交到 Git 或放入发布附件。

## 许可证与致谢

本修改版沿用 [GNU AGPL-3.0](../LICENSE)，保留原项目的版权及许可声明。感谢 [Readest 团队和贡献者](https://github.com/readest/readest/graphs/contributors) 的工作。有关原项目的完整功能和使用说明，请参阅[官方 README](https://github.com/readest/readest/blob/main/README.md)。
