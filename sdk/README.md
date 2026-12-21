# 臭棋篓子杯 · 模型开发包

开发包提供小卒 M 的 PyTorch 网络、编码器、离线裁判，以及数据转换和权重导出工具。附带的棋谱和局面用于说明数据格式和验证接口。

## 运行样例

需要 Python 3.10 或更新版本。在解压后的目录中运行：

```sh
python -m pip install -r requirements.txt
python check_example.py
```

自检会转换两组样例，核对红黑双方的着法编号、结果标签和前向形状，并在临时目录验证 .npz 导出和重新载入。

## 准备数据

输入是 UTF-8 JSONL，每行一个 JSON 对象。包里的 `examples/positions.jsonl` 有 6 个局面，`examples/games.jsonl` 有 3 份棋谱，共 10 着。

```sh
python prepare_data.py positions examples/positions.jsonl encoded-positions.jsonl
python prepare_data.py games examples/games.jsonl encoded-games.jsonl
```

- **逐局面**：每行给 `game_id`、落子前的六字段 `fen` 和原坐标 UCI `move`，例如 `a7e7`。来自同一棋局的局面可共享 `game_id`。
- **整局棋谱**：每行给唯一的 `game_id` 和按顺序排列的 UCI `moves`。默认从标准开局重放，也可提供 `start_fen`。每着输出一条记录，终局后不能续走。
- 两种输入均可带 `result`：红胜 `1-0`、黑胜 `0-1`、和棋 `1/2-1/2`。未知结果可省略。非法着法会报告输入位置，转换工具不会覆盖已有文件。

转换后的每行包括：

| 字段 | 内容 |
| --- | --- |
| `game_id`、`ply` | 棋局 ID；重放时，从片段第一着起数，第一着为 0。逐局面输入的这一项为 `null`。 |
| `fen`、`move`、`turn` | 落子前的原始视角 FEN、UCI 着法，以及行棋方 `red` 或 `black`。 |
| `tokens`、`attacks` | 90 个棋子编号和 90 组攻击四元组。执黑已换算为行棋方视角。 |
| `legal_moves`、`legal_ids` | 原坐标合法着法和对应的策略编号，两列按同一顺序逐项对应。 |
| `policy_target` | 记录着法的策略编号。 |
| `wdl_target` | 按当时行棋方视角排列的胜、和、负标签。例如黑走且红胜为 `[0, 0, 1]`；结果缺失时为 `null`。 |

例如第一条局面样例是黑方被将军，合法着法是 `a7e7`、`e9d9`、`e9f9`，对应编号 1642、363、365。记录的着法为 `a7e7`，所以策略标签是 1642；这条记录没有胜和负标签。

整批模型输入为整数张量 `tokens`（B × 90）和 `attacks`（B × 90 × 4），其中 B 是局面数。调用 `model(tokens, attacks)` 返回策略分数（B × 8100）和胜、和、负原始分数（B × 3）。合法着法列表用于选择策略输出的对应项，不是网络输入。完整局面的棋盘和张量见站点内的「模型接口」页面（`/model-doc.html#position-example`）。

## 导出与检查

在自己的程序中创建 `xiangqi_model.XiangqiModel()`。训练完成后，用 `torch.save(model.state_dict(), "state.pt")` 写出参数字典：

```sh
python xiangqi_model.py export state.pt my-model.npz
python xiangqi_model.py check my-model.npz
```

导出命令检查红黑样例在重新加载前后的输出。上传时同时选择 `xiaozu-m-config.json` 和 `my-model.npz`。架构文件也可在网站的模型接口文档下载。通过检查表示文件符合模型接口，棋力需要另外评测。

离线规则来自[小卒](https://github.com/jamesliuai/xiaozu-xiangqi/tree/6c507e0087ac4449ca6ee995a366b49a5d525e81)，许可证随附在 `vendor/xiaozu/LICENSE`。
