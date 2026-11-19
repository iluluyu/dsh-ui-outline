# Outline 开发与验收规则

通用版本发布、端到端与截图、隐私卫生、文档按需加载规则，继承工作区 [`../docs/rules/`](../docs/rules/)。

## 按需加载文档（仅在对应场景读取）

| 场景 | 文档 |
|:---|:---|
| `⌘F` 搜索核心实现与测试抽离 | [search.md](docs/architecture/search.md) |
| 搜索结果编号与就近排序调研 | [search-order.md](docs/research/search-order.md) |
| 客户端模块化 / 构建边界调研 | [modular.md](docs/research/modular.md) |
| 轮次标注与收藏调研 | [annotations.md](docs/research/annotations.md) |
| 设置页与材质截图验收 | [docs/verification/](docs/verification/) |
| README 本地预览与素材管线 | [docs/preview/README.md](docs/preview/README.md)、[video/README.md](video/README.md) |

## 本地检查与端到端验收

- 自动化检查：`npm run check`（覆盖语法检查、`search-engine`、`favorites`、`settings` 测试）。
- UI 与交互改动需在真实 DSH Web / Windows 桌面端核对轨道、预览卡、`⌘F` 搜索与设置页生效效果，并留存截图至 `docs/verification/`。
