# 自托管与自动更新部署指南

本目录提供一套与个人站点解耦的通用部署模板。建议将**站点私密配置与数据目录**放在代码仓库目录之外，例如：

```text
/srv/chess/
├── app/              # 本仓库的 git clone（只放开源代码）
├── .env              # 站点域名、SMTP、默认音效路径与自定义展示名（不入库）
├── audio/            # 默认音效与背景音乐文件（不入库）
├── engine/           # 可选 Pikafish 二进制与 NNUE 权重（不入库）
├── var/              # SQLite 数据库 chess.sqlite（不入库）
└── compose.yaml      # 参考 compose.example.yaml 复制并按需调整
```

这样既能公开仓库接收 PR，又能让服务器在代码更新后自动拉取构建，同时保留私有配置、音频资源和历史棋局数据。

## 1. 环境变量与默认音效配置

复制 [`campus.env.example`](campus.env.example) 为 `.env`（建议权限 `0600`），填写：

- `CHESS_PUBLIC_ORIGIN`：站点的 HTTPS 域名（生产模式必填）。
- `CHESS_SMTP_URL` 与 `CHESS_MAIL_FROM`：用于发送注册验证码邮件（URL 中的特殊字符需先做 URL 编码）。
- `CHESS_MODEL_PYTHON`：已安装 `requirements-xiaozu.txt`（NumPy）的 Python 3.12+ 路径。
- `CHESS_MODEL_RATING=1`：启用 Rating 试运行。需配置 Pikafish；默认关闭并使用现有打榜。试算样本只在本地预览展示。
- `CHESS_PIKAFISH`、`CHESS_PIKAFISH_NNUE`、`CHESS_PIKAFISH_THREADS`、`CHESS_PIKAFISH_HASH`：可选 Pikafish 引擎路径及资源上限。
- 默认音效路径（`CHESS_DEFAULT_*_AUDIO`）与展示名（`CHESS_DEFAULT_*_LABEL`）：
  - 未配置对应 `*_AUDIO` 环境变量时，服务会自动查找 `data/default-audio/` 下的同名文件。
  - 吃子 / 被吃录音需为 44 字节标准头、单声道、24 kHz、16-bit PCM WAV，时长 ≤ 5 秒，可用 FFmpeg 转换：
    ```sh
    ffmpeg -i input.mp3 -t 5 -ac 1 -ar 24000 -c:a pcm_s16le -fflags +bitexact -flags:a +bitexact -map_metadata -1 output.wav
    ```
  - 胜利 / 落败与背景音乐支持 WAV、MP3、M4A 或 Ogg（默认音频单个 ≤ 24 MiB，个人上传背景音乐 ≤ 12 MiB，支持 Range 断点流式播放）。
  - 如需在个人设置与胜负弹窗中显示自定义曲目名，通过 `CHESS_DEFAULT_CAPTURE_LABEL`、`CHESS_DEFAULT_CAPTURED_LABEL`、`CHESS_DEFAULT_WIN_LABEL`、`CHESS_DEFAULT_LOSS_LABEL`、`CHESS_DEFAULT_BACKGROUND_LABEL` 注入即可，无需修改前端代码。

## 2. Docker Compose 部署（推荐）

参考 [`compose.example.yaml`](compose.example.yaml) 与根目录 [`Dockerfile`](../Dockerfile)：

```sh
git clone <你的仓库地址> /srv/chess/app
cd /srv/chess/app && npm ci --omit=dev
cd /srv/chess
cp app/deploy/compose.example.yaml compose.yaml
cp app/deploy/campus.env.example .env
# 编辑 .env 后启动
docker compose up -d --build
```

验证服务状态：

```sh
curl -fsS http://127.0.0.1:4317/api/health
```

## 3. 自动拉取与构建更新

仓库内附带 [`auto-deploy.sh`](auto-deploy.sh)，可在检测到远程分支有新提交时自动执行：

1. 使用 `flock` 防止并发重入，调用 `git fetch` 比对 `HEAD` 与 `origin/main`（无更新则直接退出）。
2. 当 `package.json` / `package-lock.json` 变更时自动执行 `npm ci --omit=dev`。
3. 当 `Dockerfile` / `requirements-xiaozu.txt` 变更时自动重建镜像（可通过 `BUILD_IMAGE=never` 跳过重建，复用外部自定义镜像）。
4. 重启容器并轮询 `/api/health`（最多 30 秒）；若健康检查失败，自动回滚到上一个提交并恢复服务。

将脚本复制到部署目录外（避免拉取时文件锁冲突）并配置定时任务（如每 3 分钟检查一次）：

```sh
cp /srv/chess/app/deploy/auto-deploy.sh /srv/chess/auto-deploy.sh
chmod +x /srv/chess/auto-deploy.sh

# 添加到 crontab -e：
*/3 * * * * STACK_DIR=/srv/chess BRANCH=main BUILD_IMAGE=auto /srv/chess/auto-deploy.sh >> /srv/chess/auto-deploy.log 2>&1
```

如果机器位于校园网或内网后且无法直接接受公网 Webhook，这种**宿主机主动拉取（Pull 模式）**既不需要开放 SSH 端口，也不需要在 GitHub Secrets 中存放服务器私钥。

## 4. 反向代理、HTTPS 与可选内网穿透

- **Nginx 反向代理**：参考 [`chess.nginx.conf`](chess.nginx.conf)，将 `chess.example.com` 和 `$chess_origin` 改为你的域名与后端地址。模板将 `/api/models` 的请求体放宽至 129 MiB（权重 128 MiB、架构 256 KiB，另留 multipart 开销），将 `/api/sounds` 放宽至 `12m`。
- **可选 FRP 隧道**：若应用部署在内网机器、由公网 VPS 做 HTTPS 反向代理，可参考 [`frpc.chess.toml`](frpc.chess.toml) 暴露本地 `4317` 端口到反代私网（勿直接向公网暴露该端口），让 Nginx 统一覆写 `X-Real-IP` 并终止 TLS。
- **裸机 systemd 部署**：若不使用 Docker，可将项目放在 `/opt/chess`，执行 `npm ci --omit=dev`，创建系统用户 `chess`，配置 `/etc/chess/chess.env` 后安装 [`chess.service`](chess.service) 并执行 `systemctl enable --now chess`。

已有部署需要同步实际使用的 Compose 与反代配置：上传路由的请求体上限至少为 129 MiB，容器临时目录须容纳并行上传和推理缓存。仅拉取仓库不会覆盖部署目录外的这些配置。

## 5. 数据备份

SQLite 数据库默认位于 `var/chess.sqlite`（裸机为 `/var/lib/chess/chess.sqlite`）。建议使用 `sqlite3 chess.sqlite ".backup backup.sqlite"` 进行在线热备，或在停止服务后完整备份数据目录。
