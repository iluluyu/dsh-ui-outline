# DSH 0.2.2 系列宿主接口验收

**0.2.2 是接口基线，不是安装门槛。** Outline 与 `btw` 一样，不声明 `engines.dsh`，也不把 DSH 包的具体版本写入 `peerDependencies`。插件依赖的是宿主提供的服务、槽位和 UI 组件。

基线取自 npm 发布的 `@deepseek-ai/dsh@0.2.2-rc.5`（[对应源码](https://github.com/deepseek-ai/deepseek-harness/tree/dsh-v0.2.2-rc.5)）。对最终清单调用该版公开的 [`evaluatePluginCompatibility`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/boot/app-boot/src/plugin-compatibility.ts)：传入 `0.2.2-rc.5`、`0.2.3-alpha.2`、`0.3.0`、`1.0.0`、`2.0.0-beta.1` 均未产生版本拒绝。后三项只验证版本号策略，不代表在未来宿主上跑过 UI。

| 使用的宿主接口 | 退役的代码 |
| --- | --- |
| [Web 平台组件](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/client/web/src/seed.ts) 的 `SegmentedControl` | 设置页的备用按钮组及其样式 |
| [`ConfigForm.mutate`](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/client/ui-settings/src/client/config-form-types.ts) | 把一次材质预设拆成两次写入的回退 |
| [会话滚动容器](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/client/ui-conversation/src/client/skeleton/ConversationContent.tsx) 和 [flow key](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/client/ui-chat/src/client/chat/ChatNodeSeat.tsx) | 猜 CSS 类名、遍历后代找滚动容器，以及定时轮询重绑 |
| [Chat 的语言服务](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/client/ui-chat/src/client/apply.ts) | 按中英文两个固定标签隐藏宿主原轨道 |

真实交互和截图：[Web 双版本](web/README.md) · [Windows 隔离开发壳](desktop/README.md)。
