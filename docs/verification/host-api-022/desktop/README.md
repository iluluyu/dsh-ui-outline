# Windows 桌面 Host API 验证

状态：**开发壳交互部分通过；设置持久化受隔离宿主限制**。

- **环境**：Windows x64 独立 Electron 开发壳加载未修改的已安装 DSH 应用归档；归档 runtime 描述符报告 DSH `0.2.2-rc.5`。这是原生开发壳，不是已安装正式桌面二进制。独立 Electron 数据、DSH profile 和工作区，模型仅使用环回合成 fixture，未操作已有用户实例。
- **版本核验**：隔离包客户端 SHA-256 `684a58790b6e9ea2d757968dc422768708d5095804c6a6327f6ff87cf0cbd6b7`；manifest SHA-256 `62a02c349f0085b5bd55364d8ad59a79af16354a70296dc001a24040770937a7`。客户端源码仅使用宿主 `SegmentedControl` 和原子 `scope.mutate`，无旧版 fallback；manifest 无 `engines.dsh` 门槛。
- **合成交流与轨道**：从开发壳 UI 发送新合成消息，完整合成回复显示“已完成”；轨道和悬停预览显示本轮，默认材质为毛玻璃。[轨道和回复](rail.png)
- **搜索**：Ctrl+F 输入合成关键词，返回本会话第 5、6 轮两条命中，Esc 收起。未单独验证结果跳转落点。
- **设置 UI**：插件组件显示运行中；宿主分段控件呈现原生、毛玻璃、液态玻璃三个选项，毛玻璃与标准质感选中；未出现旧 fallback 控件。[设置](settings.png)
- **限制**：一次隔离设置写入 RPC 返回已知宿主错误 `dsh: profile reload requires the root Include entry`，故本次未证明设置变更或原子写入持久化，不修改或绕过宿主。

截图已裁剪为合成内容并重新编码去除元数据；独立进程树验证后已停止。
