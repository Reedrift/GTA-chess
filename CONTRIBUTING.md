# 参与贡献（Contributing）

欢迎为「臭棋篓子杯」提交 Issue 和 Pull Request！

## 技术栈与原则

- **服务端**：Node.js（≥ 22.13，使用原生 ESM 与内置 `node:sqlite`）+ 可选 Python 3.12+ / NumPy（用于 Xiaozu-M 模型推理）+ 可选外部 Pikafish UCI 二进制（用于分级 AI）。
- **前端**：原生 HTML / CSS / ES Modules，**无构建步骤、无前端框架**。DOM 更新请使用 `textContent` / `createElement`，禁止 `innerHTML` 拼接用户输入。
- **数据兼容**：修改 SQLite 表结构时，必须提供向后兼容的启动迁移逻辑，不能破坏已有数据库。
- **版权与隐私**：不要向仓库提交真实邮件凭据、`.env`、SQLite 数据文件或受版权保护的第三方音频素材（统一放在 `.gitignore` 忽略的 `data/` 下）。

## 本地开发与预览

```sh
npm ci
python3 -m pip install -r requirements-xiaozu.txt
```

- **免注册快速预览**（独立访客数据库，端口 `4318`）：
  ```sh
  npm run preview
  ```
- **完整账号模式**（端口 `4317`，本地验证码输出到终端与 `data/mail.log`）：
  ```sh
  npm start
  ```

## 测试与检查

提交 PR 前请确认以下测试全部通过：

```sh
npm test
python3 -B test/xiaozu_worker_test.py
```

如果修改了 `sdk/`、`public/train-model.py` 或 `vendor/xiaozu/`，请同步重新打包并验证模型开发包：

```sh
python3 sdk/build_kit.py
```

## 目录说明

- `server.mjs`：HTTP 服务入口、顶层路由分发与生命周期管理
- `lib/`：服务端核心模块
  - `lib/config.mjs`：环境变量、默认音效与展示名加载
  - `lib/db.mjs`：SQLite 初始化、向后兼容迁移与预编译查询
  - `lib/auth.mjs`：会话、邮箱验证码、限流与资料接口
  - `lib/rooms.mjs`：房间状态机、在线超时、观战/召集与 AI/模型调度
  - `lib/http.mjs`：请求体校验、安全响应头、音频 Range 流与静态资源映射
- `engine.mjs`：Pikafish UCI 分级人机调度与本地回退评估
- `sounds.mjs`：自定义音效与背景音乐校验及存储
- `xiaozu-model.mjs` / `xiaozu-worker.py`：Xiaozu-M 模型 `.npz` 安全校验与推理工作进程
- `public/`：原生前端页面、样式、规则与在线文档；`public/js/` 拆分了 API、棋盘渲染、棋子皮肤、AI 难度、音频标签与个人设置模块
- `sdk/`：面向玩家发布的模型训练与数据转换开发包源码
- `deploy/`：Docker Compose、自动拉取构建脚本、systemd、Nginx、FRP 与环境模板
- `test/`：Node.js 与 Python 自动化测试
