# 臭棋篓子杯（GTA-chess）

> Golden Toilet Award — 在线中国象棋好友房间、分级人机与 Xiaozu-M 模型对弈平台。

登录后可创建房间、按房间号或邀请链接加入房间、观战、定制棋面字体与音效，以及上传 Xiaozu-M 模型参与对局。

## 在本机运行

需要 Node.js 22.13 或更高版本。使用模型还需 Python 3.12 或更高版本和 NumPy。在 Windows 上默认使用 `py -3.12`，也可通过 `CHESS_MODEL_PYTHON` 指定解释器。

在终端进入这个文件所在的 `chess` 目录，运行：

```powershell
npm ci
py -3.12 -m pip install -r requirements-xiaozu.txt
npm start
```

打开 [http://127.0.0.1:4317](http://127.0.0.1:4317)。保持终端运行；按 `Ctrl+C` 可停止服务。注册时填写邮箱并获取验证码。本地版把验证码写到启动终端和 `data/mail.log`，不会发送邮件。

想在一台电脑上体验双人房间，可以用两个独立浏览器会话（例如普通窗口与无痕窗口），分别注册、登录并打开同一个邀请链接。本机地址只能在同一台电脑上打开。

账号、设置、上传的音效和房间保存在 `data/chess.sqlite` 中，重启后仍可使用。可通过环境变量 `HOST`、`PORT`、`CHESS_DB` 和 `CHESS_MAIL_LOG` 更改监听地址、端口、数据库文件和本地验证码日志的位置。

只在本机体验时，可运行 `npm run preview`，打开 [http://127.0.0.1:4318](http://127.0.0.1:4318)。预览无需注册，同一浏览器会通过访客 Cookie 找回进度；普通窗口和无痕窗口各有自己的访客。预览数据存于 `data/local-preview/guest-preview.sqlite`，可用 `CHESS_PREVIEW_DATA_DIR` 另选目录，与普通服务的数据库分开。

资料设置中可给每种棋子设定一个字或表情。输入一个空格可留白，清空输入框会恢复默认字样。每种棋子可分别试听和替换吃子、被吃音效，也能设置胜利和失败音效。自定义上传音频最长 5 秒，上传前会转为 WAV；默认胜负音频支持完整曲目流式播放。吃子音效各归本方，观战不播放。

[本地音效试听](http://127.0.0.1:4317/sound-preview)无需登录。未配置 `CHESS_DEFAULT_…_AUDIO` 环境变量时，会自动读取 `data/default-audio/` 下的默认录音，或回退到临时代音。格式说明见[部署说明](deploy/README.md)。

## 模型接口

「个人设置 → 我的模型」最多保存 10 个 Xiaozu-M 模型。上传 float32 `.npz` 权重，单个不超过 8 MiB（8,388,608 字节）；好友房间和人机房间均可使用。删除模型会同时删除它参与的已结束对局和相应战绩。正在房间中使用的模型需要等对局结束后才能删除。

[模型接口](http://127.0.0.1:4318/model-doc.html)给出网络结构、输入、着法编号和权重文件格式。[对弈规则](http://127.0.0.1:4318/rules-doc.html)说明小卒裁判如何处理长将、长捉和重复局面。

## 自动测试

在同一个目录运行：

```powershell
npm test
py -3.12 -B test/xiaozu_worker_test.py
```

Linux / macOS 下将 `py -3.12` 替换为 `python3`。测试使用独立临时数据库，不会更改平时下棋的数据。

## 参与贡献与部署

- 开发约定、模块目录与提交流程见 [CONTRIBUTING.md](CONTRIBUTING.md)。
- 自托管、Docker Compose、自动拉取构建与环境变量配置见 [部署说明](deploy/README.md) 与 [campus.env.example](deploy/campus.env.example)。
- 开源协议：本项目采用 [MIT License](LICENSE)。
- 第三方致谢：离线象棋规则与推理参考 [Xiaozu](vendor/xiaozu/UPSTREAM.md)（MIT），界面图标来自 [Lucide](public/vendor/lucide.LICENSE)（ISC/MIT），可选外部人机引擎支持 [Pikafish](https://github.com/official-pikafish/Pikafish)。
