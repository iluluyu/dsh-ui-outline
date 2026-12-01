# Windows 开发壳：毛玻璃进入帧

- **环境**：隔离 Windows 原生 Electron 开发壳、DSH `0.2.2-rc.5` 应用归档、独立 profile、环回合成模型。不是正式安装版；未操作用户实例。先用此前候选运行时发送合成消息并确认完整回复，之后重启并复制最终客户端进行测量。
- **版本**：最终复制文件 SHA-256 `4812356170472c1da495f16488b8328d8a186fd78e5b0e4583ccaacf5254a8ae`；宿主页面实际注入的样式同时包含预览和搜索 glass-enter 动画及 preview wrapper 的 `will-change: transform` 签名。无法从宿主单独取回客户端文件并再次计算服务端哈希；此前候选 `0f5c64de02c94eaa41a77fe280edcfe7cec8e833a3d472c5640bbfc5908b7302` 不作为最终测量版本。
- **正常动态效果**：环境原始设置为减少动态效果，本次仅对隔离渲染器通过 CDP 模拟 `prefers-reduced-motion: no-preference`，未改系统设置。真实指针移动到轨道及 Ctrl+F 前，预览卡和搜索层均不存在；两次关闭后再次打开均如此。没有预先创建隐藏卡片来预热。
- **首次可测 rAF**：预览卡首次采样在布设采样器后 15.7ms，卡、父节点、轨道根与 marks 的计算 opacity 均为 `1`；动画为 `ol-preview-glass-enter`，初始 transform 横移 4px，卡片 `::before` 的 backdrop-filter 为 `blur(14px) saturate(1.15)`。搜索层首次采样在布设后 4.6ms，层、父节点、轨道根和 marks 的 opacity 均为 `1`；动画 `ol-search-glass-enter`，scale 0.92，`::before` 为相同滤镜。时间相对于采样器布设，并非输入到像素显示延迟。
- **重复打开**：预览首次采样 10.9ms、搜索 7.9ms；上述 opacity 和滤镜相同，transform 随后变化。Esc 后搜索和预览 DOM 均消失。截图为最终版本的稳定悬停状态，已裁剪并重新编码去元数据：[预览](preview.png)。
- **限制**：这是 DOM/rAF 计算样式证据，不是屏幕级首帧拍摄或主观无闪烁保证；未检查设置写入、不同 GPU/显示比例或正式桌面二进制。隔离进程树已停止。
