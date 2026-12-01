# Windows 桌面验证记录

状态：**部分通过；设置切换及窄列隐藏待排查**。

## 环境

使用独立 Windows 原生开发壳：官方 Electron 44.7.0 加载未修改的已安装 DSH 应用归档，使用隔离的 Electron 数据、DSH profile 和工作区，以及环回合成模型。**这不是已安装的正式桌面二进制**：正式二进制启动会注册 URL 协议，不能在不触碰用户设置的约束下启动。未操作现有正式实例。隔离进程树在验证后已停止。

本轮三选项客户端 SHA-256 `4f8ffc8f4b6d62153f466bca58c2c7d927ed10f0c4da2281b4a8934da393bab7` 已复制并核对，host 入口和配置也已同步；[设置截图](settings-native.png)为本轮。下方收藏、搜索和窄列截图及交互是前一版客户端 `96fc527573bc40536f4d34780e13be7ed696f3315ce35cccb716e8903ba4ba83` 的实测，不冒称本轮重测。

## 实测

- **合成交流**：通过桌面界面发送新消息，完整收到合成回复并显示“已完成”。[窄列对话和回复](narrow-native.png)
- **收藏**：真实指针点击后 `aria-pressed` 从 false 变 true、轨道出现圆点；重载仍为 true 且圆点保留；再次点击后变 false、圆点消失。预览中的书签仍为 SVG。最终圆点计算宽高均为 2px、圆角 50%，轨道线高 2px。[收藏与右侧预览](bookmark-native.png)
- **搜索**：Ctrl+F 输入合成关键词，返回第 3、4 轮两条命中；Enter 关闭搜索层，重新打开后 Esc 关闭。未独立确认 Enter 后的精确滚动落点，不记作跳转通过。[搜索结果](search-native.png)
- **原生材质和边缘**：设置页显示原生选中；预览和搜索均标记 `native`。右侧预览实测矩形在视口内，截图中右侧两角可见。[右侧预览](bookmark-native.png)（上一轮）
- **窄列显示**：将独立窗口渲染视口设为 800px 后，轨道带 `data-narrow`，预览可见，未发现 `.ol-narrowSwitch`。[窄列](narrow-native.png)

## 未通过或未覆盖

- 本轮设置仅显示原生、毛玻璃、液态玻璃三个选项。排查写入失败：只有一个设置卡，控件未禁用；逐项滚入视口后 `elementFromPoint` 命中目标，真实指针点击毛玻璃、液态玻璃、左侧和窄列开关后状态仍不变。`configForms` 快照为 `ready`、`writable: true`、revision 0；直接 `scope.set('narrow','hide')` 返回 false，直接调用同一 settings mutate RPC 返回 `settings/rejected`（namespace `outline`），profile patch 未写入。重新提取非枚举的错误消息，实际原文为 `dsh: profile reload requires the root Include entry`。宿主的重组流程未能找到启动时的 root Include；给 scratch patch 添加显式 outline 行后重启再试仍拒绝。此问题出在隔离宿主重载路径，尚不能确定为什么缺失，也不能断言插件设置实现有误；未修改宿主或用户环境，设置持久化未通过。
- 窄列隐藏模式及其 header 去除未验证；搜索 Enter 的精确跳转位置未验证。未对正式安装版作通过结论。

截图仅包含合成内容，已裁剪并重新编码为不含图像元数据的 PNG；未使用 Web 验证作为桌面证据。本轮隔离进程树已停止。
