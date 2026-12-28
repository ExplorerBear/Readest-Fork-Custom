# Readest 自托管构建

## Android ARM64

双击仓库根目录的 `Build-Android.cmd`。使用本机 JDK 17、SDK 36、Build-Tools 36.0.0、NDK 30.0.16248370 和 Rust 的 aarch64-linux-android 目标。首次构建生成 Gradle 工程前会把已有的原生文件保存到 `.selfhost/android-original`，生成后将它们复制回来。不要同时运行 Windows 和 Android 构建，两者共用前端输出目录。

构建沿用项目的 FOSS 和 genericPen 默认配置，启用自托管，关闭内置更新。APK 在通过签名和对齐检查后复制到 `dist-selfhost`。包名仍为 `com.bilingify.readest`。若设备上已有另一签名的同名应用，请先导出书库、笔记和设置并确认备份可用，卸载会清除应用私有数据。

首次签名生成 `%USERPROFILE%\.readest-signing\readest.p12` 和 `password.dpapi`，后续构建复用。不要把这两个文件放入仓库或发给别人。密码通过 Windows DPAPI 保护，只能在原用户环境解密。换电脑或重装前，需在原账户下将密码另存到安全的密码管理器并备份密钥库。丢失密钥将无法直接覆盖升级。

## Windows x64

在仓库根目录双击 `Build-Readest.cmd`。成功后在 `dist-selfhost` 目录中找到带版本号的 NSIS 安装包。脚本会打印 SHA-256，失败时保留窗口显示错误。旧安装包不会因构建失败而删除，请确认本次输出。

本机使用 Node.js 24、Git、Rust stable MSVC、Visual Studio 2022 C++ Build Tools 和 Windows SDK 10.0.26100。Git 需开启 `git config --global core.longpaths true` 才能检出依赖中的深层路径。pnpm 版本由根目录 package.json 指定，安装在 .selfhost/tools。首次构建需要联网。

脚本在子进程中设置 `NEXT_PUBLIC_SELF_HOSTED=true` 与 `NEXT_PUBLIC_DISABLE_UPDATER=true`，通过 windows.json 跳过更新包签名和源码映射上传。安装后无需保留构建环境变量。升级时重新运行脚本，退出 Readest 后手动运行新安装包。

保留原应用名称、标识、文件关联和数据路径。与官方安装版共用安装身份，安装前请备份书库和配置。请勿用其他软件管理器自动升级 Readest。此配置不会部署服务器，也不会拦截官方网络请求。需要个人存储时，在设置里配置自己的 WebDAV 或 S3 服务。
