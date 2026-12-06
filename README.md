# Rclone for Dopame OS

中文 | [English](README.en.md)

> 状态：迁移完成，待主办方验收（2026-12-04）。用 acdev 1.2.3 打包通过（`acdev check`、`acdev build`），端到端测试在真实运行时里连续跑两遍全部通过（见「端到端测试」）。也在主办方 12/03 稳定镜像（`dopameos-20261203T125313Z`）的 Dopame OS 虚拟机里装好打开过，界面和后端都正常。

把 [rclone](https://github.com/rclone/rclone) 做成一个有界面的 Dopame 应用：建本地文件夹远端、浏览文件、把一个文件夹同步到另一个并实时看进度、查看传输历史和出错信息。

## 原项目

| 项 | 内容 |
|---|---|
| 项目 | rclone，命令行文件同步工具 |
| 版本 | v1.76.0（2026-11-06 发布） |
| 许可证 | MIT（见 `LICENSE`，原样复制自 rclone 的 `COPYING`） |
| 用到的部分 | 官方发布的 Linux x86_64 程序 `rclone`，用它的远程控制服务 `rclone rcd` |

`bin/linux-x64/rclone` 是官方发布包 `rclone-v1.76.0-linux-amd64.zip` 里的程序，没有改动。它的 SHA256 和官方 `SHA256SUMS` 一致：下载、校验、解压的步骤见下面「更新 rclone」。

## 怎么装

```sh
git clone https://github.com/0x00-Migration/app-rclone-Emma-yyuan.git
cd app-rclone-Emma-yyuan
acdev build          # 打出 .acde/，不用联网
acdev install        # 装进 Dopame OS
```

打开应用就能用，不用补依赖、改配置或敲命令。第一次打开时，应用在自己的数据目录里建好 `Files/Documents`（几个示例文件和一个 12 MB 的 `Photos` 文件夹）和空的 `Files/Backup`，方便直接试同步。

## 改了什么，为什么

原项目是命令行工具，这里的界面是全新写的（`index.html`、`src/main.js`、`src/style.css`），后端是新写的薄薄一层（`src/server.js`）。

| 改动 | 为什么 |
|---|---|
| 后端用 `rclone rcd` 起远程控制服务，监听应用自己的 Unix 套接字（`ACDE_APP_SOCKETS` 里），加 `--rc-no-auth` | 不开 TCP 端口，别的应用连不到；套接字目录只有当前用户能打开，所以不需要密码 |
| 不用 `--rc-web-gui` | 它会从网上下载网页界面，应用不能依赖外网 |
| 页面只能调后端的固定接口（`/api/...`），后端再转给 rclone 的固定几个方法 | 页面不能直接调 rclone 任意命令 |
| 远端只能是应用 `Files` 文件夹里的文件夹，路径越界会被拒绝（`../` 不行） | 数据都留在应用数据目录里 |
| 配置文件 `rclone.conf`、缓存、传输历史 `history.json` 都放在 `ACDE_APP_DATA` | 关掉再开，远端和历史都在 |
| 同步用异步任务（`_async`），后端每 0.5 秒读一次 `job/status` 和 `core/stats`，结束后把结果和逐个文件的记录（`core/transferred`）写进历史 | rclone 的任务列表只在内存里，关掉就没了 |
| 关应用时还没跑完的任务，下次打开记为「已中断」 | 历史不会一直显示「进行中」 |
| rclone 意外退出时，后端 1 秒后再把它拉起来 | 界面不会卡住 |
| 中文、英文界面，跟随系统语言；浅色、深色跟随系统 | |

### 随包带的程序和通信方式

| 程序 | 怎么带 | 通信 |
|---|---|---|
| `rclone` v1.76.0（静态链接的 Linux x86_64 程序，约 86 MB） | `backend.files: ["bin"]`，打包时连同可执行位一起复制 | 后端用 `fetch(..., { unix })` 走 Unix 套接字 `ACDE_APP_SOCKETS/rclone-rc-<pid>.sock` |

没有要现场安装的服务。

内存：应用在 cde.config.jsonc 里设了 heapMb: 1024，沙箱内存上限是 4 × heapMb，即 4 GiB（FAQ Q19；不设时是 1 GiB）。

## 核心功能和验证步骤

1. **新建一个本地目录类型的远端**
   - 左边「远端」旁点 **+** → 名称填 `Docs`，类型是「本地文件夹」，文件夹填 `Documents` → 创建。
   - 验证：左边出现 `Docs`，下面写着 `Files/Documents`。关掉应用再打开，它还在。
2. **浏览远端的文件和目录**
   - 点左边的 `Docs` → 「文件」页列出 `Photos`、`Notes.md`、`Welcome.txt`，带大小和修改时间。
   - 点 `Photos` 进入，上方路径变成 `Docs › Photos`，点 `Docs` 回到上一层。「新建文件夹」可以在当前位置建文件夹。
3. **把一个目录同步到另一个远端，进度实时显示**
   - 再建一个远端 `Backup`，文件夹填 `Backup`。
   - 「同步」页：从 `Docs` 到 `Backup`，方式选「同步」或「复制」→ 开始。
   - 验证：下面的卡片里进度条和百分比、已传大小、文件数、速度、剩余时间、正在复制的文件都在变；结束后显示「完成」。打开 `Backup`，文件都在。
4. **查看传输历史和出错信息**
   - 「历史」页列出每次传输：结果、开始时间、传了多少、文件数、错误数、用时；「详情」里是每个文件。
   - 出错的例子：同步时「从」里面的文件夹填一个不存在的名字（如 `No such folder`）→ 结果是「失败」，红框里写着 rclone 的错误 `directory not found`。关掉再开，这条记录还在。

## 新功能

原项目只有命令行。下面 4 个是这个应用新加的，都有界面、总管能调用的 action 和端到端测试。

1. **预演**：「同步」页点 **预演**，列出这次会新增、更新、删除哪些文件（绿色 +、蓝色 ~、红色 −），以及有多少已经一样。只看不改，用的是 rclone 的 `operations/check`。复制方式不会删文件，「到」里多出来的只提示数量。
   - 验证：从 `Docs` 到空的 `Backup` 点预演 → 显示「新增 8」和 8 个文件名；打开 `Backup`，还是空的。
   - action：`preview_sync`
2. **搜索文件**：「文件」页右上角输入文件名回车，在整个远端里（包括子文件夹）找，结果带所在位置；点结果跳到它所在的文件夹。
   - 验证：在 `Docs` 里搜 `photo-3` → 「找到 1 个」，位置是 `Docs / Photos`；点它进入 `Photos`。
   - action：`search_files`
3. **远端大小**：「文件」页路径旁显示这个远端一共多少个文件、占多少空间（rclone `operations/size`）。
   - 验证：打开 `Docs` → 「8 个文件 · 12 MB」。
4. **定时同步**：「同步」页下方，用上面选好的「从」「到」和方式，设每隔几分钟（1–1440）自动同步。设置存在应用数据目录的 `schedules.json`，关掉再开还在；应用开着时到点就跑，关着时错过的，下次打开补一次。可以「立即运行」或删除。定时跑的任务在历史里标「定时」。
   - 验证：设「每 30 分钟」→ 列表出现这一条；关掉再开还在；点「立即运行」→ 完成，历史第一条标着「定时」。
   - action：`add_schedule`、`list_schedules`

## 总管能调用（actions）

`acde.config.jsonc` 里声明了 10 个 action，页面用 `acde:actions` 回答。

| action | 做什么 | 只读 | 会删改数据 |
|---|---|---|---|
| `list_remotes` | 列出远端和对应文件夹 | 是 | 否 |
| `create_remote` | 给 Files 里的一个文件夹建本地远端（同名已存在时报错，不覆盖） | 否 | 否 |
| `list_files` | 列出远端里某个文件夹的内容 | 是 | 否 |
| `start_sync` | 同步或复制，默认等它跑完再回答（`wait: false` 立刻回答） | 否 | 是：同步方式会删掉目标里多出的文件，复制方式会覆盖目标里已有的同名文件 |
| `get_job` | 某个任务的状态和实时进度 | 是 | 否 |
| `list_history` | 最近 20 次传输的结果和错误 | 是 | 否 |
| `preview_sync` | 预演：会新增、更新、删除哪些文件 | 是 | 否 |
| `search_files` | 按名字在远端里找文件 | 是 | 否 |
| `list_schedules` | 列出定时同步和下次、上次运行时间 | 是 | 否 |
| `add_schedule` | 添加定时同步（每 1–1440 分钟） | 否 | 是：默认的同步方式每次运行都会删掉目标里多出的文件，复制方式会覆盖同名文件 |

标「会删改数据：是」的 action 在 `acde.config.jsonc` 里带 `"destructive": true`；总管调用它们时，Dopame 会先弹出系统确认框，由用户确认后才执行（FAQ Q22）。其余 action 直接执行。

```sh
acdev action rclone create_remote '{"name":"Docs","folder":"Documents"}'
acdev action rclone create_remote '{"name":"Backup","folder":"Backup"}'
acdev action rclone start_sync '{"from":"Docs","to":"Backup","mode":"copy"}'
acdev action rclone list_history
```

远端不存在时，回答是错误 `not_found`；名称重复是 `exists`；参数不对是 `invalid_args`。

### 每个动作怎么测（总管评测用）

在刚装好的应用上按顺序调用。第一次打开时应用已经建好 `Files/Documents`（8 个文件，共 12 MB，其中 6 个在 `Photos` 里）和空的 `Files/Backup`。

| 顺序 | action | 对应核心功能 | 测试数据 | 预期结果 |
|---|---|---|---|---|
| 1 | `create_remote` | 1. 新建本地目录远端 | `{"name":"Docs","folder":"Documents"}` | `{"remote":{"name":"Docs","type":"local","folder":"Documents"}}`；左边出现 **Docs** |
| 2 | `create_remote` | 1. 新建本地目录远端 | `{"name":"Backup","folder":"Backup"}` | `{"remote":{"name":"Backup",…}}`；左边出现 **Backup** |
| 3 | `list_remotes` | 1. 远端重开还在 | `{}` | `remotes` 里有 `Docs` 和 `Backup` |
| 4 | `list_files` | 2. 浏览文件和目录 | `{"remote":"Docs"}` | `items` 里有文件夹 `Photos`、文件 `Notes.md` 和 `Welcome.txt`，带大小和时间 |
| 5 | `preview_sync` | 新功能：预演 | `{"from":"Docs","to":"Backup","mode":"copy"}` | `copy` 里有 8 个文件，`update`、`delete` 是空的；`Backup` 里还是空的 |
| 6 | `start_sync` | 3. 同步到另一个远端 | `{"from":"Docs","to":"Backup","mode":"copy"}` | 等它跑完再回答：`job.status` 是 `done`，`job.files` 是 `8`，`job.errors` 是 `0`；界面「同步」页显示进度和完成 |
| 7 | `list_files` | 3. 文件到了 | `{"remote":"Backup"}` | 和第 4 步一样的 3 项 |
| 8 | `list_history` | 4. 传输历史 | `{}` | 第一条是 `Docs → Backup`，`status` 是 `done` |
| 9 | `start_sync` | 4. 出错信息 | `{"from":"Docs","fromPath":"No such folder","to":"Backup","mode":"copy"}` | `job.status` 是 `failed`，`job.error` 里有 `directory not found`；`list_history` 第一条就是它 |
| 10 | `get_job` | 3. 进度 | `{"id":"<第 6 步的 job.id>"}` | 这次任务的结果、已传字节数和文件数 |
| 11 | `search_files` | 新功能：搜索 | `{"remote":"Docs","query":"photo-3"}` | `items` 里只有 `Photos/photo-3.bin` |
| 12 | `add_schedule` | 新功能：定时同步 | `{"from":"Docs","to":"Backup","mode":"copy","everyMinutes":30}` | `{"schedule":{…,"everyMinutes":30}}`；「同步」页下方出现这一条 |
| 13 | `list_schedules` | 新功能：定时同步重开还在 | `{}` | 有第 12 步那一条，带下次运行时间 |
| 14 | `list_files` | 出错时 | `{"remote":"Nope"}` | 错误 `not_found` |

`start_sync` 的「同步」方式会删掉目标里多出来的文件，所以系统会先问一下用户；测试时用「复制」（`"mode":"copy"`）。


### 总管能操作

总管按页面语义树里的角色和名字操作界面（界面语言跟随系统，下面括号里是英文界面的名字）：

- 左边：**新建远端**（New remote）是按钮；每个远端是一个按钮，名字形如「远端名 (文件夹)」；每个远端旁的删除按钮名字是「删除远端: 远端名」（Delete remote: 名）。
- 标签页：**文件 / 同步 / 历史**（Files / Sync / History）是 `tab`。
- 文件页：**搜索文件**（Search files）是搜索框；**刷新**、**新建文件夹**是按钮；文件列表是名字为「文件」的表格，每个文件夹和文件是一个按钮，名字就是文件名。
- 同步页：**从 / 到**（From / To）是下拉框；「从」「到」各带一个「里面的文件夹（可不填）」文本框；同步方式是两个单选；**预演**、**开始**是按钮；进度条是 `progressbar`，名字是「进度」；定时同步的「间隔分钟数」是数字框，**按上面的设置添加**是按钮，每条定时同步有「删除定时同步: 路线」按钮。
- 新建远端的对话框：**名称**、**类型**、**文件夹**三个输入框都有名字，**创建 / 取消**是按钮，出错时的提示是 `alert`。
- 历史页：**清空历史**是按钮；每条记录是名字为「路线 状态」的 `article`。
- 底部的提示是 `status` 区域。

这些名字也是端到端测试里用的（`e2e/app.e2e.ts` 按角色和名字找控件，不用像素坐标）。

## 端到端测试

`e2e/app.e2e.ts` 在真实运行时里跑，每个测试都从空的数据目录开始。本机用 acdev 1.2.3 连续跑两遍，全部通过：

| 测试 | 查什么 |
|---|---|
| 新建远端并浏览 | 建 `Docs`，看到示例文件，进入 `Photos` |
| 刷新后远端还在 | 数据不丢 |
| 同步 | 出现进度条，显示完成，文件到了 `Backup` |
| 历史和错误 | 不存在的文件夹同步失败，刷新后历史里还有这条和错误原因 |
| 总管调用 | create_remote、list_files、start_sync、list_history，以及 not_found 错误 |
| 新功能：预演 | 列出 8 个新增文件，目标文件夹没被改动 |
| 新功能：搜索 | 在子文件夹里找到文件，点结果进入所在文件夹 |
| 新功能：大小 | 显示「8 个文件 · 12 MB」 |
| 新功能：定时同步 | 添加后刷新还在，立即运行完成，历史标「定时」 |
| 动作表 | 按「每个动作怎么测」一步步调用，每步结果都和表里写的一样 |

```sh
acdev test
```

## 和原项目的不同

- 原项目是命令行工具，这里是图形界面。用到的是 rclone 的一部分：本地文件夹远端、浏览、同步和复制、预演（`operations/check`）、搜索、大小、任务进度和传输记录。
- 不能建网盘类远端（S3、Google Drive 等），也没有 `mount`、`serve`、`crypt` 这些命令的界面。
- 远端只能是应用 `Files` 文件夹里的文件夹，不能指向系统里别的位置。
- 不用 rclone 自带的网页界面（`--rc-web-gui`），它要从网上下载。
- 定时同步是这个应用加的，只在应用开着时运行；原项目本身没有定时功能。
- 配置 `rclone.conf` 和传输历史放在应用数据目录，不在原项目默认的 `~/.config/rclone`。

## 已知问题

- 只做了「本地文件夹」类型的远端，这是清单要求的。rclone 的网盘类远端要登录和联网，没有做界面。
- 同步大量小文件时，进度每 0.5 秒刷新一次。
- 数据：关掉应用再打开，数据还在（应用数据目录里的远端配置、传输历史和定时同步）。已在 Dopame 虚拟机里验证（镜像 dopameos-20261205：退出应用后、重启会话后数据都在）。内存：不设 heapMb 时上限是 1 GiB，设 heapMb: 1024 是 4 GiB（FAQ Q19）；本应用设了 `heapMb: 1024`，内存上限是 4 GiB。
- 在 Windows 上开发和测试时，需要把 Windows 版 `rclone.exe` 放到 `bin/win32-x64/`（这个目录不进仓库，见下面）。Dopame OS 上只用 `bin/linux-x64/rclone`。

## 更新 rclone

```sh
v=v1.76.0
curl -fsSLO https://github.com/rclone/rclone/releases/download/$v/rclone-$v-linux-amd64.zip
curl -fsSLO https://github.com/rclone/rclone/releases/download/$v/SHA256SUMS
grep "rclone-$v-linux-amd64.zip" SHA256SUMS | sha256sum -c -
unzip -j rclone-$v-linux-amd64.zip "rclone-$v-linux-amd64/rclone" -d bin/linux-x64/
chmod +x bin/linux-x64/rclone
```

## AI 工具

- Kiro（Claude）：写后端、界面、端到端测试和这份说明；人工确认每一步并在真实运行时里测试。
