# Windows 开发壳：毛玻璃默认启动验证

- **范围与环境**：Windows 原生 Electron 开发壳加载未修改的 DSH 应用归档，独立 Electron 数据、DSH profile 和工作区，环回合成模型；这不是已安装的正式桌面二进制。本次未点击设置、未调用设置写入 RPC，也未操作用户实例；隔离进程树已停止。
- **启动默认值**：移除隔离 profile 中先前测试写入的 `material: native`，其他 patch 保持不变；复制当前插件客户端、host 入口和 cordis 配置后核对哈希。客户端 SHA-256：`aa12341ad28244c3abbf4f105c85498a8459dfa82d19c945b960722bb9db6442`。配置声明默认 `frost`，客户端默认亦为 `frost`。
- **合成交流**：通过开发壳发送新合成消息，完整收到合成回复，界面显示“已完成”。
- **预览与搜索**：悬停新轮次后，轨道 `data-material=frost`；搜索“毛玻璃默认”命中该轮，搜索层 `data-material=frost`。两者的 `::before` 计算 `backdrop-filter` 均为 `blur(14px) saturate(1.15)`；主体自身的 backdrop-filter 为 `none`。预览矩形在视口内。[预览](preview.png) · [搜索](search.png)
- **边界**：本次只核对无覆盖时的启动表现，不证明设置切换或持久化；此前隔离宿主的设置写入阻塞未在本次操作中测试。截图仅保留合成内容并重新编码去除元数据。
