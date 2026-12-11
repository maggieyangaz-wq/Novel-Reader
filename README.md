# 拾页 · 小说阅读器

拾页是一个免登录的本地小说阅读器，使用 React + TypeScript + Vite 构建成纯静态网页，部署在 Cloudflare Workers 上，运行时不需要服务器数据库。

网页本身就是一个可安装的 Web App（PWA）：可以从浏览器装到桌面或主屏幕，装好后离线也能打开。

## 部署到 Cloudflare Workers

仓库只保存源代码。每次推送后，Cloudflare 的 Workers Builds 从源代码构建网页并发布，构建产物 `dist/` 不进仓库。部署设置写在根目录的 `wrangler.jsonc`：Worker 名为 `novel-reader`，上传 `dist/` 里的静态文件，没有 Worker 脚本。

第一次连接或检查现有设置：

1. 打开 Cloudflare 控制台 **Workers & Pages**，选择 Worker **novel-reader**。
2. 进入 **Settings → Build**。没有连接仓库时选择 **Connect**，连接本 GitHub 仓库。
3. 在构建设置中填写：
   - **Build command**：`npm run build`
   - **Deploy command**：`npx wrangler deploy`（默认值）
   - **Root directory**：留空
4. 保存后推送一次提交，或在 **Deployments** 中重新运行构建。

之后推送到 `main` 会自动构建并发布到正式网址；推送到其他分支会生成预览版本，不影响正式网址。Cloudflare 会自动安装依赖，默认使用 Node.js 24，满足本项目要求（22.13 或更高）。

控制台里的 Worker 名称必须与 `wrangler.jsonc` 的 `name` 一致，否则构建会直接失败。若要改名，两处一起改。

官方帮助：[Workers Builds 设置](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)、[静态资源](https://developers.cloudflare.com/workers/static-assets/)。

## 安装到桌面（Web App）

用 HTTPS 网址打开拾页（workers.dev 网址和绑定的自定义域名默认都是 HTTPS），就可以把它装成独立窗口的应用：

- **Chrome、Edge（Windows / macOS / Linux）**：点击页面右上角的「安装应用」，或用地址栏右侧的安装图标，也可以从浏览器菜单选择「安装拾页」。
- **Safari（macOS Sonoma 起）**：菜单栏「文件 → 添加到程序坞」。
- **iPhone、iPad**：Safari 点击分享按钮，选择「添加到主屏幕」。
- **Android**：Chrome 菜单选择「安装应用」或「添加到主屏幕」。

安装之后：

- 从桌面、开始菜单、程序坞或主屏幕图标直接打开，独立窗口，没有地址栏。
- 断网也能启动：界面和代码缓存在本机，书本来就存在本机。
- 可以在系统里用「打开方式 → 拾页」打开 .txt、.md、.markdown、.docx，或把文件拖到应用图标上（Chrome、Edge 桌面版）。
- 右键桌面图标或长按主屏图标，可以直接跳到「导入书籍」。
- 联网打开、断网后重新联网或切回应用时会检查新版本；一直开着也会定时检查。新版资源完整下载后提示「立即更新」，点击后重载页面，书架不受影响。

不安装也能正常阅读，安装只是多一个入口和离线启动。卸载应用与清除浏览器数据一样，可能连本机书架一起删掉，卸载前请先导出备份。

## 安卓 app

拾页也有安卓 app，用 [Capacitor](https://capacitorjs.com/) 把同一份网页包进安卓工程（`android/`），支持安卓 8 到安卓 17（minSdk 26，targetSdk 37）。网页和 app 用同一套代码，改网页就是改 app。

- **正式版**：合并进 `main` 后，GitHub Actions 的「Android 发版」自动构建签名的 APK，发布成 GitHub Release（标签 `vX.Y.Z`），在仓库的 Releases 页面下载安装。只改 `.md` 文档时不发版。主次版本取 `package.json` 的 `version`，修订号每次自动加一；要升到 1.1.0，把 `package.json` 改成 `1.1.0` 即可。
- **快照测试版**：每个 PR 都会构建一个「拾页 测试版」APK，在那次 Actions 运行的摘要里下载。测试版和正式版可以同时装在手机上，书架各自独立。
- **自动检查**：每个 PR 跑网页测试，并在安卓 11（API 30）和安卓 17（API 37）模拟器上真的打开 app：WebView 够新时确认书架能显示，太旧时确认 app 会提示更新（安卓 11 模拟器自带的 WebView 是 83 版）。

app 和网页版的区别：

- 书架存在 app 自己的数据里，和浏览器里的书架互不相通，用「备份与恢复」搬过来即可。卸载 app 会删掉书架，卸载前请先导出备份；覆盖安装新版不影响书架。
- 「保存备份文件」会打开系统分享面板，可以存到「文件」、网盘或发给自己。
- 安卓返回键：关闭打开的面板，阅读时保存进度并回到书架，在书架上把 app 退到后台。
- 不需要离线缓存和「安装应用」按钮，新版本通过新的 APK 更新。
- 界面靠手机里的「Android System WebView」显示，需要 111 版以上。它一般由 Play 商店自动更新；太旧时 app 会弹出说明和「去更新」按钮。

### 签名

正式版必须一直用同一把签名钥匙，否则手机会拒绝覆盖升级。钥匙由 GitHub Actions 生成，加密后放在 `android/signing/shiye-release.p12.enc`，解开它要用仓库的 Actions 机密 `SHIYE_SIGNING_PASSWORD`（Settings → Secrets and variables → Actions）。

1. 用密码管理器生成一个至少 24 位的随机密码，存成机密 `SHIYE_SIGNING_PASSWORD`，密码管理器里也留一份。
2. 下一次有 PR 更新时，「生成签名钥匙」会自动生成钥匙、加密并提交到这个 PR 的分支；也可以在 Actions 页面手动运行它。仓库里已经有钥匙时它会停下，不会覆盖。

密码丢了就再也解不开钥匙，以后的新版本也就没法覆盖升级已装的 app，所以一定要留好密码。没有密码或钥匙时，「Android 发版」会停下不发；快照测试版退回临时调试签名，下一个测试版装不上时先卸载旧的测试版。

## 从原来的网址迁移

以前在其他网址（例如 GitHub Pages 的 `github.io` 网址）读过书的，按下面的步骤把书架搬过来：

1. 在原网址的「备份与恢复」中点击「生成备份」，再点击「保存备份文件」。
2. 在 Cloudflare 上的新网址打开拾页，选择「备份与恢复」→「选择备份文件」。
3. 查看书籍和书签数量，点击「确认恢复」。

新旧网址属于不同的网站来源，浏览器不会自动搬移 IndexedDB。无需逐本重新导入，备份可以带走正文、目录、阅读进度、书签、配色和字号。默认恢复会合并书籍和书签，并保留新网址已有的阅读进度；可勾选采用备份进度。

## 功能与数据

- 导入 TXT、Markdown（.md / .markdown）和 DOCX；支持多文件与拖放导入。
- 自动识别 Markdown 标题、Word 标题样式和常见中英文章节名。
- 本机书架、阅读进度、目录跳转、书签定位、日夜配色和字号设置。
- 书架完整备份与恢复，保持与当前拾页备份格式兼容。
- 页面比例固定，手机上双指捏合或双击不会把页面放大；正文字号在「阅读设置」里调。
- 手机上长按不会选中文字或弹出菜单；电脑上仍可用鼠标选择复制。
- 可安装为桌面或主屏幕应用，安装后离线可用，并能接管系统里的 TXT、Markdown、DOCX 打开方式。

书籍和记录保存在当前浏览器中；访客各自使用自己的书架。GitHub 保存阅读器源代码，Cloudflare 托管网页，导入的小说不会上传到任何一方。请不要把个人备份 JSON 当作网站源文件上传。

清除网站数据、卸载已安装的应用、退出无痕浏览或更换浏览器后，需用备份恢复。请定期把备份保存到自己的设备或网盘。首次打开会把界面和代码缓存到本机，之后断网也能启动；缓存里只有阅读器本身，不含任何书籍内容。

单本文档最大 20 MB、300 万字；单份备份最大 200 MB。旧 `.doc` 文件需先另存为 `.docx`。文件中的可执行 HTML 和远程嵌入会被移除，阅读器不保留 Word 原有的逐页排版或插图。

Cloudflare Workers 的服务仍受其账户、政策和额度限制，不代表永久托管承诺。保存这份源代码，运行 `npm run build` 得到的 `dist/` 也能放到其他支持静态网页的服务。[静态资源的计费与限制](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)

## 修改与重新构建

安装 Node.js 22.13 或更高版本，在项目目录运行：

```bash
npm ci
npm test
npm run build
```

`npm run dev` 启动本地开发；`npm run preview` 预览构建结果。修改后只需提交源代码，推送到 `main` 后 Cloudflare 会自动构建发布。需要从本机直接发布时，先运行 `npx wrangler login` 登录，再运行 `npm run deploy`。

`npm run build` 把网页构建到 `dist/`，结束时会把这次产物的文件清单和版本号写进 `dist/sw.js`。浏览器检测到新的 Service Worker 后，先完整缓存新版网页资源，再显示更新提示；更新失败时旧缓存仍可离线使用。`npm run icons` 依据 `public/favicon.svg` 的图案重新生成 `public/icons/` 下的应用图标，用的是纯 Node 脚本，不需要额外依赖。

构建采用相对资源路径，manifest 与离线缓存同样使用相对地址，支持普通项目子路径和独立域名。请通过 HTTP 本地预览或 HTTPS 网站使用；不要双击 HTML 以 `file://` 方式打开。安装与离线缓存需要 HTTPS 或 localhost，这是浏览器的要求。

源文件：`app/page.tsx` 是阅读器界面，`lib/document-parser.ts` 解析文档，`lib/local-shelf.ts` 保存本机书架，`lib/backup-format.ts` 定义备份格式，`components/backup-dialog.tsx` 提供备份界面。`tests/reader-storage.test.mts` 覆盖持久保存、完整恢复、重复合并和异常回滚。

安卓 app 相关的文件：`capacitor.config.json` 是 app 设置，`android/` 是安卓工程，`lib/native.ts` 处理返回键、系统栏配色和备份分享，`scripts/android-version.mjs` 算发版版本号，`.github/workflows/` 里是测试、快照和发版流程，`tests/android.test.mts` 检查这些设置。`npm run icons` 也会生成安卓的启动图标。

安装与离线相关的文件：`public/manifest.webmanifest` 声明应用名称、图标、快捷方式和文件关联，`public/sw.js` 负责离线缓存，`scripts/pwa-build.ts` 在构建结束时把预缓存清单写进 `dist/sw.js`，`scripts/generate-icons.mjs` 生成图标，`lib/pwa.ts` 处理安装按钮、更新提示和系统交来的文件。`tests/pwa-assets.test.mts` 覆盖这些声明与清单，`tests/cloudflare.test.mts` 检查部署设置与构建目录一致。
