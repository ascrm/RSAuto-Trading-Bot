Ran check existing winget, VS Build Tools, and Rust paths

我先检查了你当前 Windows 本机环境：
- `winget` **已可用**；
- **Visual Studio / MSVC C++ 构建工具**尚未安装；
- **Rust / Cargo** 尚未安装。

因为 Rust 在 Windows 上链接可执行文件、以及编译本项目 `sqlx` 内置的 SQLite C 源码都需要 MSVC（`cl.exe` / `link.exe`）和 Windows SDK，按下面 **6 步** 顺序在 **PowerShell** 中执行即可一次装全。

---

### 第 1 步：安装 C++ 构建工具（MSVC + Windows SDK，必需）

在 PowerShell 中执行（会自动勾选「使用 C++ 的桌面开发」及推荐的 Windows SDK，弹出 UAC 权限框点确认即可）：

```powershell
winget install Microsoft.VisualStudio.2022.BuildTools --override "--passive --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
```

> 备选：如果 `winget` 下载慢，可直接访问微软官网下载 [Visual Studio Build Tools](https://visualstudio.microsoft.com/zh-hans/visual-cpp-build-tools/)，运行后勾选 **「使用 C++ 的桌面开发」**（右侧保留默认的 MSVC v143 与 Windows SDK）点安装即可。

---

### 第 2 步：配置 Rustup 国内镜像（可选，直连快或开全局代理可跳过）

```powershell
[Environment]::SetEnvironmentVariable("RUSTUP_DIST_SERVER", "https://rsproxy.cn", "User")
[Environment]::SetEnvironmentVariable("RUSTUP_UPDATE_ROOT", "https://rsproxy.cn/rustup", "User")
$env:RUSTUP_DIST_SERVER = "https://rsproxy.cn"
$env:RUSTUP_UPDATE_ROOT = "https://rsproxy.cn/rustup"
```

---

### 第 3 步：安装 `rustup` 与稳定版 Rust 工具链

```powershell
winget install Rustlang.Rustup
```

如果安装完成后没有自动弹出工具链初始化向导，手动执行：

```powershell
rustup-init
```

在提示界面直接按回车（选择默认 `1) Proceed with standard installation`，目标三元组应为 `x86_64-pc-windows-msvc`）。

> **重要**：装完后请**关闭当前 PowerShell 并重新打开一个新窗口**（如果当前编辑器也在开着，之后建议重开终端），让 `%USERPROFILE%\.cargo\bin` 生效到 `PATH`。

---

### 第 4 步：安装静态检查、格式化与源码组件

在**新打开的 PowerShell** 中执行：

```powershell
rustup default stable
rustup component add clippy rustfmt rust-src
```

---

### 第 5 步：配置 Cargo 依赖国内镜像（可选，强烈推荐）

在 PowerShell 中执行以下脚本写入全局 `%USERPROFILE%\.cargo\config.toml`（显式使用无 BOM UTF-8 编码，避免 PowerShell 5.1 写入 BOM 导致 TOML 解析报错）：

```powershell
$cargoDir = Join-Path $env:USERPROFILE ".cargo"
New-Item -ItemType Directory -Force -Path $cargoDir | Out-Null
$cfg = @"
[source.crates-io]
replace-with = "rsproxy-sparse"

[source.rsproxy-sparse]
registry = "sparse+https://rsproxy.cn/index/"

[net]
git-fetch-with-cli = true
"@
[System.IO.File]::WriteAllText((Join-Path $cargoDir "config.toml"), $cfg, (New-Object System.Text.UTF8Encoding $false))
```

*(如果后续你全程走稳定外网代理、不想用镜像，删掉 `%USERPROFILE%\.cargo\config.toml` 即可切回官方源。)*

---

### 第 6 步：验证安装结果

在**新的 PowerShell** 中运行：

```powershell
rustc --version
cargo --version
cargo clippy --version
cargo fmt --version
rustup show
```

看到 `Default host: x86_64-pc-windows-msvc` 且 4 个版本号均正常输出，即表示环境完全就绪。（无需把 `cl.exe` 手动加到 `PATH`，`rustc` 会通过 Visual Studio 安装器自动定位 MSVC 链接器。）

> **IDE 插件建议**：在编辑器扩展市场安装 **`rust-analyzer`**（官方 Rust 语言服务，提供类型推断、跳转与实时诊断）。

装好后告诉我一声，我们直接开始 **Phase 0**（搭建 `RSAuto-Trading-Bot` 的 8 Crate Workspace 骨架、迁移 `frontend/`，并从原项目导出黄金回测对拍基线）。





Ran verify installed Rust binaries and MSVC toolchain
Ran inspect installed Visual Studio Build Tools components
Ran check installed Rustup components

这是正常现象，不用运行 `rustup-init`——`winget install Rustlang.Rustup` 在安装过程中**已经自动静默装好了全套 Rust 工具链**，旧 PowerShell 窗口只是还没刷新 `PATH`。

我刚帮你核实了本机安装状态，**全部核心工具都已经装好了**：
- **MSVC 2022 BuildTools**：已就位（检测到 `MSVC 14.44.35207` 的 `x64\link.exe`）
- **Rust / Cargo**：已就位（`rustc 1.101.0`、`cargo 1.101.0`，默认 `stable-x86_64-pc-windows-msvc`）
- **组件**：`clippy` 与 `rustfmt` 已随工具链自动装好

### 现在只需收尾 2 步

**1. 关闭当前 PowerShell，新开一个普通 PowerShell 窗口**（让 `%USERPROFILE%\.cargo\bin` 生效到 `PATH`），补装 `rust-src`（供 IDE `rust-analyzer` 跳转标准库）并验证：

```powershell
rustup component add rust-src
rustc --version
cargo --version
cargo clippy --version
cargo fmt --version
```

**2. （可选）配置 crates.io 国内镜像源**（如果拉依赖快或已开全局代理可跳过）：

```powershell
$cargoDir = Join-Path $env:USERPROFILE ".cargo"
New-Item -ItemType Directory -Force -Path $cargoDir | Out-Null
$cfg = @"
[source.crates-io]
replace-with = "rsproxy-sparse"

[source.rsproxy-sparse]
registry = "sparse+https://rsproxy.cn/index/"

[net]
git-fetch-with-cli = true
"@
[System.IO.File]::WriteAllText((Join-Path $cargoDir "config.toml"), $cfg, (New-Object System.Text.UTF8Encoding $false))
```

验证输出版本号都正常后，直接告诉我，我们就正式启动 **Phase 0**！