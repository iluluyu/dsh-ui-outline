<p align="right"><a href="README.md">简体中文</a> · <a href="README.en.md">English</a></p>

# dsh-ui-outline

**长对话，不必来回翻。** 轨道随心摆放，窄列依然常驻，⌘F 即刻搜索。

为 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 打造的轮次导航轨与对话搜索。

<p align="center"><img src="https://raw.githubusercontent.com/iluluyu/dsh-ui-outline/main/docs/img/board.webp" width="880" alt="真实界面拼盒：轨道与玻璃预览卡、三种材质、⌘F 搜索结果"></p>

[功能](#功能) · [安装](#安装) · [设置](#设置)

## 功能

- **导航轨** —— 贴左缘或右缘；紧凑 / 宽松 / 自定义间距刻度；宽域磁吸，点按或拖动都能穿梭；轮次超出后轨内平滑滚动。
- **悬停预览** —— 拂过刻度即浮出该轮的提问与回答；滚轮可逐轮步进，**正文始终原地不动**；点击或回车跳转，落点闪光。
- **轮次收藏** —— 点击预览卡右上角的书签即可收藏，再点一次取消。收藏后，卡片上的书签变为实心，轨道刻度内侧会亮起一个圆点（·—）。收藏只保存在当前浏览器。
- **窄列常驻** —— 分屏或展开侧栏时，窄列默认只保留轨道。需要隐藏时，在 Outline 设置中关闭「窄列保持显示」。
- **⌘F 搜索** —— Spotlight 式搜索条，输入即沿同一圆角生长为结果卡；空格分词 AND、`"精确短语"`、`-排除`；命中高亮，`↑` `↓` `↵` `esc` 全键盘操作；索引覆盖每个回答步骤，不只是最后一条。

<p align="center"><img src="https://raw.githubusercontent.com/iluluyu/dsh-ui-outline/main/docs/img/loop-rail.gif" width="460" alt="滚轮逐轮步进：游标与预览卡移动，正文原地不动"></p>
<p align="center"><sub>滚轮逐轮 · 会话原地待命</sub></p>

<p align="center"><img src="https://raw.githubusercontent.com/iluluyu/dsh-ui-outline/main/docs/img/loop-search.gif" width="760" alt="⌘F 搜索：输入后命中词块高亮"></p>
<p align="center"><sub>⌘F · 输入即命中</sub></p>

<details>
<summary><b>搜索语法与细节</b></summary>

| 输入 | 含义 |
| --- | --- |
| `预览 卡` | 多个词 AND，可分别命中同一轮的不同步骤 |
| `"预览卡高度"` | 精确短语，必须落在同一个字段内 |
| `-发灰` / `-"foo bar"` | 排除词 / 排除短语 |
| `预览卡高度` | 纯中文（≥3 字）允许有界容错：中间多 1–2 个字仍可命中 |

- 归一化：NFKC、去零宽、大小写折叠；中英混排不拆词，按整词匹配。
- 每个回答步骤单独索引，工具输出与报错文本也能搜到；后台分片构建，输入不卡顿。
- 结果按文档序排列，显示离当前阅读位置最近的 50 条，并在底部给出精确命中总数。

</details>

## 安装

Outline 按 DSH 0.2.2 系列的公开接口开发，不按宿主版本号限制安装或启动。新版宿主保留这些接口时，可以直接继续使用。

**npm 发布版**

```sh
dsh plugin --profile web add dsh-ui-outline
```

**GitHub 最新提交**

```sh
dsh plugin --profile web add github:iluluyu/dsh-ui-outline
```

安装后重启 `dsh web` 并刷新页面。

<details>
<summary><b>本地路径与卸载</b></summary>

```sh
dsh plugin --profile web add .   # 在插件目录下执行；相对路径以当前执行位置为准
dsh plugin --profile web add file:/absolute/path/to/plugin
dsh plugin --profile web remove dsh-ui-outline
```

</details>

## 设置

在 **插件 → dsh-ui-outline** 中调整，全部即时生效。

| 设置 | 选项与默认值 |
| --- | --- |
| 位置 | 左侧 / 右侧；默认右侧 |
| 材质 | 原生 / 毛玻璃（默认） / 液态玻璃 |
| 窄列保持显示 | 开 / 关；默认开启 |
| 刻度间距 | 紧凑 / 宽松 / 自定义（10–36px）；默认紧凑 |

<details>
<summary><b>材质参数</b></summary>

预览卡和搜索浮层默认使用**毛玻璃／标准**（透明度 **80**、虚化半径 **6**）。如果偏好不模糊背景，可选「原生」；液态玻璃的标准预设为 **75** / **4**。已有材质和自定义参数会保留，旧版「无材质」对应「原生」。

</details>

## 许可

MIT © iluluyu
