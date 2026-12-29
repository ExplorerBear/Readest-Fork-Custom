# Bear Reader 1.0.1

独立版不提供 Readest 账号登录或云端账号同步。升级后会清除本应用保存的旧 Readest 会话，不会删除远端账号。已关闭 PostHog 和 Sentry。关于页的 Discord 和 Reddit 链接指向 Readest 上游社群。自定义翻译与第三方存储仍按用户配置联网。

账号限制由脚本 `scripts/bear/guest.mjs` 应用于独立构建目录，个人自托管版不加载此脚本。要复测，请在已安装依赖的独立版源码根目录执行 `pnpm -C apps/readest-app test --run bear-guest pdfBookTranslation pdfContinuous usePdfTranslation pdfBlocks pdfBilingualExport openaiCompatible`。

ExplorerBear 于 2026-12-29 基于 Readest 0.12.26 修改的非官方发行版，提供 PDF 双语对照、整本翻译、缓存、EPUB 与 HTML 导出。保留上游版权和 AGPL 许可，软件不提供担保。详见根目录 LICENSE。

- [定制项目](https://github.com/ExplorerBear/Readest-Fork-Custom/tree/custom)
- [上游 Readest](https://github.com/readest/readest)
- [构建环境说明](../selfhost/README.md)

## 使用

Windows x64 与 Android ARM64 均使用独立标识 `io.github.explorerbear.bearreader`。新安装不会自动复制 Readest 的书库、笔记、密钥或翻译缓存。请保留原版，先备份，再从 Bear Reader 导入需要的书籍。Android 更新需要相同签名。Windows 版不注册原版的资源管理器预览扩展，不抢占文件关联。

自托管模式关闭内置更新。请手动安装后续版本。使用在线翻译会将所选内容发给配置的服务商。自托管模式不保证离线，部分原项目在线服务仍可能联网。应用仅注册 bearreader://，依赖官方回调的第三方登录需要另行配置。

## 从 Git 工作区构建

Windows 上准备 Node.js 24、Git、pnpm、Rust MSVC、Visual Studio 2022 C++ 工具链、Windows SDK。Android 还需 JDK 17、Android SDK 36、Build Tools 36.0.0、NDK 30.0.16248370、Rust aarch64-linux-android 目标。使用短路径，启用 Git 长路径，初始化构建所需的子模块。

```powershell
git submodule update --init --recursive -- packages apps/readest-app/src-tauri/plugins
.\Build-BearReader.cmd
```

也可单独指定 windows、android 或 source。脚本将 Git 索引中的应用源码和已固定的子模块复制到独立目录，再应用 scripts/bear 的配置、图标和自托管脚本。未暂存的应用源码不会自动纳入构建。输出位于 dist-selfhost/BearReader。原有 Build-Readest.cmd 与 Build-Android.cmd 仍用于个人版。

## 从发布的源码归档构建

归档已展开构建子模块并应用品牌配置，无需 Git 元数据或重新运行品牌转换。请将归档解压至短路径，在解压根目录运行以下命令。用 `Build-BearReader.cmd windows` 或 `Build-BearReader.cmd android` 可单独构建一个平台。

```powershell
node scripts/bear/verify.mjs .
.\Build-BearReader.cmd
```

请使用 dist-selfhost/BearReader 下的成品。首次签名在当前 Windows 用户目录创建 .readest-signing，若已存在签名则复用。请安全备份，切勿上传私钥或口令。重建时使用自己的签名，无需发行者的私钥。

归档不含编译器、依赖下载缓存、用户配置或发行者签名。第三方依赖及测试夹具保留其各自的许可和声明。发布前请复核第三方通知和图标使用权。
