# Readest-Fork-Custom

由 [ExplorerBear](https://github.com/ExplorerBear) 个人维护的 **Readest 非官方修改版**，主要用于 PDF 原文与译文对照阅读。这里的改动和安装包由个人维护，不代表 Readest 官方发布。

[Readest 官方仓库](https://github.com/readest/readest) · [官方 README](https://github.com/readest/readest/blob/main/README.md) · [本版发布页](https://github.com/ExplorerBear/Readest-Fork-Custom/releases)

## 这个版本改了什么

2026 年 12 月 29 日，ExplorerBear 在 Readest 的基础上增加了以下功能。

- **PDF 双语阅读**。阅读 PDF 时可以对照原文和译文，遇到术语或长句时方便回看原文。
- **整书翻译与缓存**。保存已完成的翻译，减少重复请求。建议先用几页内容确认译文质量和费用，再翻译整本书。
- **双语导出**。将翻译后的 PDF 内容导出为 EPUB 或 HTML，方便在其他阅读器或浏览器中阅读。
- **本地构建**。提供 Windows x64 和 Android ARM64 构建脚本，并增加了提交和推送前的敏感信息检查。

## 下载与安装

请在[本版发布页](https://github.com/ExplorerBear/Readest-Fork-Custom/releases)查看可用的安装包。如果页面为空，说明还没有公开发布版本。想使用官方版，请前往 [Readest 官方发布页](https://github.com/readest/readest/releases)。

> [!WARNING]
> **安装前请导出书库、笔记和设置，并确认备份可用。** 本版沿用官方应用标识。Windows 安装可能覆盖已有版本。Android 如遇签名冲突，请先确认备份，再考虑卸载旧版，卸载会清除应用私有数据。

本仓库提供的本地构建脚本关闭了内置更新。使用这些脚本构建的版本需要手动更新。

使用在线翻译时，书中文字可能会发送给你选择的翻译服务商，并产生费用。请使用自己的密钥，避免将密钥或私人文档发到公开仓库。

## 从源码构建

定制代码位于 `custom` 分支。首次克隆时请一并获取子模块。

```sh
git clone --branch custom --recurse-submodules https://github.com/ExplorerBear/Readest-Fork-Custom.git
cd Readest-Fork-Custom
```

按照[本地构建说明](../scripts/selfhost/README.md)准备环境。在 Windows 上运行 [Build-Readest.cmd](../Build-Readest.cmd) 构建桌面版，或运行 [Build-Android.cmd](../Build-Android.cmd) 构建 Android 版。请分开运行，打包结果位于 `dist-selfhost`。

## 许可证与致谢

本修改版沿用 [GNU AGPL-3.0](../LICENSE)，保留原项目的版权及许可声明。感谢 [Readest 团队和贡献者](https://github.com/readest/readest/graphs/contributors) 的工作。有关原项目的完整功能和使用说明，请参阅[官方 README](https://github.com/readest/readest/blob/main/README.md)。
