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

## 模型接口与模型大厅

在「模型大厅 → 我的模型」中可以上传、重命名、下架和删除模型。每人最多保存 10 个模型，名称最多 20 个字。重命名会保留排名和战绩；下架会移除榜单名次但保留模型与历史，再次加入时排到榜尾。

支持**默认架构（Xiaozu-M）**或**自定义网络架构（JSON 结构 + `.npz` 权重）**；单个权重文件不超过 10 MiB（10,485,760 字节），好友房间、人机房间与模型排行榜均可使用。删除模型会将其从模型大厅移除，已结束对局、打榜记录和棋局回放会保留；正在房间中或打榜中的模型需等结束后再删除。

「模型大厅」内置 5 档默认人机（魔虚罗、五条悟、夏油杰、东堂葵、三轮霞）作为基准。上传模型后点击「加入榜尾」即可参与排名，向更高名次对手发起 20 局（10 红 10 黑，胜 2 / 和 1 / 负 0）打榜挑战，并在只读观战页调速回放。

挑战内置人机或其他玩家的模型需付 2 偷偷币门票。胜出退回门票、另奖 10 币（受每日奖励限制），平分或落败不退票；挑战自己名下排名更高的其他模型免门票、无奖励。

[在线模型接口文档](https://chess.toudens.com/model-doc.html)给出网络结构、输入、着法编号和权重文件格式；打榜流程见[在线打榜规则](https://chess.toudens.com/rules-doc.html#leaderboard)。

## 娱乐模式与小卖部

娱乐模式每方必须选满 4 个已解锁起手牌位，同名卡可以重复选择，但特级最多 1 张。选牌阶段双方各自只看得到自己的牌组；双方确认开局后，双方所选牌组（包括尚未解锁的牌）全部公开，锁定只表示暂时不能发动。开局时所有起手牌均锁定；每完成第 5、10、20、30 个完整回合，系统分别从双方尚未解锁的已选牌中随机解锁 1 张，不会发放新牌。每个牌位最多发动一次，每回合最多发动一张；已打出或被封印的牌仍显示在卡牌面板并变灰。

小卖部娱乐卡牌单抽 10 偷偷币，十连 90 偷偷币。卡牌图鉴直接用卡面区分已解锁与未解锁状态，点击卡面可查看详情。对局内每次出牌按品级扣费：二级 2 币、一级 3 币、特级 5 币。

抽卡保底见[偷偷币与小卖部](https://chess.toudens.com/rules-doc.html#economy)，各张卡牌的效果、费用与冲突裁定见[娱乐模式规则](https://chess.toudens.com/rules-doc.html#jujutsu)。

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
- 第三方致谢：离线象棋规则与推理参考 [Xiaozu](vendor/xiaozu/UPSTREAM.md)（MIT），界面图标来自 [Lucide](public/vendor/lucide.LICENSE)（ISC/MIT），文档公式渲染使用 [KaTeX](public/vendor/katex/LICENSE)（MIT），可选外部人机引擎支持 [Pikafish](https://github.com/official-pikafish/Pikafish)。
