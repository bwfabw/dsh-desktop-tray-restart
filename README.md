# dsh-desktop-tray-restart

给 **DeepSeek Harness Desktop `0.3.0-rc.3`（Windows）** 的原生系统托盘右键菜单增加一项 **“重启 DeepSeek Harness”**。

```text
打开 DeepSeek Harness
重启 DeepSeek Harness   ← 新增
────────────
退出 DeepSeek Harness
```

> 本插件只适配桌面端 **`0.3.0-rc.3`**。它修改安装目录里的 `resources/app.asar`（Electron 主进程）
> 来实现原生托盘项；这不是普通 UI 插件能做到的事。插件会在每次 Host 启动后自动检查并重打补丁。
> 需要安装目录可写；`Program Files` 等受保护目录可能失败，失败时只会记录状态，不会改坏应用。

## 功能 / What it does

- **重启 DeepSeek Harness**：点击后先走桌面端原有的任务检查。
  - 没有运行中或计划中的任务：直接走正常退出清理流程，然后 `app.relaunch()` 重新启动；
  - 有任务：弹出原生确认框“重启 DeepSeek Harness？”（按钮“重启”/“取消”），取消不会重启、不会留下待重启标记；
  - 清理完成（Host、窗口、托盘、更新检查等收尾）之后才重新拉起应用。
- 托盘菜单其余项不变；新增项跟随 DSH 当前语言（简体中文、English、日本語、Español、Français、Deutsch、Русский、Português）。
- **更新后自动重打**：桌面端自动更新会整包替换 `app.asar`。更新后的第一次启动，插件检测到原版 `0.3.0-rc.3` 会把补丁重新追加到归档末尾；下一次启动即可重新看到托盘项。若新版本的 `lib/main.js` 已变化，插件会明确标记 `unsupported` 并**拒绝写入**，不会生成不可用的菜单。
- **幂等**：已是补丁状态时只做只读校验，不重复修改。

## 安装 / Install

从插件市场收录后可在 **插件 → 发现** 搜索 `Tray restart` 安装。也可以直接从 GitHub 安装：

```powershell
dsh plugin add github:bwfabw/dsh-desktop-tray-restart
```

桌面端也可以在插件管理器中对仓库/本地目录使用 `install_bundle`。安装后在插件列表确认
**Tray restart (Desktop 0.3.0-rc.3)** 已启用。

**首次安装后需要完全退出并重新打开一次 DeepSeek Harness**（只关闭窗口只是隐藏到托盘）。
当前正在运行的 Electron 主进程已经加载了旧的托盘代码；插件虽然已经把 `app.asar` 准备好，但新菜单要下一次启动才出现。
之后就可以直接使用新菜单里的“重启 DeepSeek Harness”。

## 兼容性 / Compatibility

| 项目 | 要求 |
| --- | --- |
| 系统 | Windows 10 / 11 |
| 应用 | DeepSeek Harness Desktop `0.3.0-rc.3`（安装目录可写） |
| 其他形态 | `dsh web`、CLI、macOS / Linux 不会生效；插件会标记 `not-desktop` 或 `unsupported` |
| 指纹 | 原始 `lib/main.js` SHA-256 `16a8072b…d782`，打补丁后 `6ad27025…4baf5a` |

应用升级或重装会覆盖 `app.asar`；同版本的自动重打只在归档仍是本插件支持的原版指纹时进行。

## 实现方式 / How it works

DSH 插件运行在 Host 子进程，拿不到 Electron 主进程的 `Tray`。所以本插件是一个很薄的 Host Bundle：

1. `index.js` 在激活 1.5 秒后检查已安装的 `app.asar`（定位顺序：`DSH_DESKTOP_APP_ASAR` → `DSH_INSTALL_DIR` → `process.resourcesPath` → exe 同级 `resources` → 常见用户安装目录）。
2. `lib/patcher.mjs` 读取 asar 头部，验证 `lib/main.js` 的大小、偏移和 SHA-256 都是 `0.3.0-rc.3` 原始文件。
3. 使用内置的 30 条文本操作（`lib/patch-ops.json`）从原文件生成补丁后的 `lib/main.js`，并校验生成结果的大小与 SHA-256。
4. 把补丁后的文件**追加**到 `app.asar` 尾部，并只改写头部中 `lib/main.js` 的 `size` / `offset` / `integrity` 条目（等长改写，其他文件偏移不动、字节不动）。
5. 写入前把原始 asar 头和原 `lib/main.js` 备份到 `~/.dsh/dsh-desktop-tray-restart/backup-0.3.0-rc.3/`；检查结果写入 `~/.dsh/dsh-desktop-tray-restart/status.json`。
6. 写入过程中出错会截断回原长度并恢复原头部。

补丁本身只改 4 个地方：托盘菜单模板（打开 → 重启 → 分隔线 → 退出）、重启确认文案/按钮及共用的任务检查、`finishQuit()` 清理完成后的 `app.relaunch()`、以及取消/系统关机时清除重启意图。没有新增联网、遥测、后台进程或启动项。

### 手动命令 / CLI

补丁器是零依赖 ESM，也可以用任意 Node.js ≥ 22 单独运行：

```powershell
node lib/patcher.mjs status
node lib/patcher.mjs apply --dry-run
node lib/patcher.mjs apply
node lib/patcher.mjs restore --dry-run
node lib/patcher.mjs restore
# 手动指定 app.asar：加 --asar "D:\path\to\resources\app.asar"
```

`restore` 只在当前归档仍是本补丁版本、且备份存在时写回原头部并截断追加数据。

## 卸载 / Uninstall

插件被禁用/移除后不会再自动重打补丁，但**不会自动还原已经写入的 `app.asar`**。先还原再卸载：

```powershell
node lib/patcher.mjs restore
```

然后完全退出并重开应用。如果 `restore` 报告 `unsupported`，通常说明应用已经升级换过新包，无需还原。

## 安全边界 / Safety

- 只接受精确的 `0.3.0-rc.3` 原始归档指纹；其他版本拒绝写入（退出码 1 / `status: "unsupported"`）。
- 不执行命令、不联网、不读取会话内容；只读 `app.asar` 并写它和插件自己的状态目录。
- 不修改 `app.asar.unpacked`、注册表、计划任务或启动项。
- 与其它直接修改 `app.asar` 的插件可能冲突；若 `status` 为 `unsupported` 请不要强行套用。

## 已验证 / Verification

- 在 `0.3.0-rc.3` 原始安装包的工作区副本上：`status` → `apply --dry-run` → `apply` → 再次 `apply` 幂等 → `restore` 全部通过；打补丁后的归档与手工验证版 **整包 SHA-256 完全一致**，还原后与原包一致。
- 已验证 `lib/main.js` 生成结果的 SHA-256 与 asar 头部 integrity 记录一致，同包 21450 个其他条目仍可寻址；语法检查与托盘/确认逻辑的类级测试通过。
- 原生菜单的实际点击需要新主进程加载，安装后请完全退出并重开一次验证。

## License

MIT
