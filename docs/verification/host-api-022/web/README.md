# DSH 0.2.2 / 0.2.3 Web 兼容性

隔离 profile、环回合成模型、1280×720 浅色；所有截图均为真实浏览器画面，裁剪并重新编码去元数据。

## 两版本实测

- **0.2.2-rc.5**（发布版）和 **0.2.3-alpha.2**（安装版）均通过输入框发送最终合成 gamma，显示 Completed 和完整中英文回复；各自还有前期的 alpha、beta。
- 两边默认轨道悬停 beta 为 `frost`；真实点击预览书签后按钮 `aria-pressed=true`、轨道收藏点出现。Ctrl+F 搜索 beta 显示 #2，Enter 后该用户消息滚入视口并高亮；书签在后续页面重载后仍存在。`final-rc5-rail.png`、`final-alpha2-rail.png`、`final-rc5-jump.png`。
- 两边插件设置均挂载；Material / Finish / Mark spacing 使用宿主分段控件 DOM，未发现 `.ol-scale-fallback`。选 Frosted → Misty 后再展开 Custom，两个数值均为透明度 55、模糊 18；重载后 Misty 仍选中。设置截图 `final-rc5-settings.png`、`final-alpha2-settings.png` 展示展开后的两个数值。随后选择 Native 并重载，两边轨道实际为 native。
- 两个数值的最终状态和重载持久化已核对；**未独立抓取写入事务，不能仅凭画面证明原子性**。
- alpha.2 在宿主设置中实时切换到 Español 后，宿主 `nav[aria-label="Navegación por turnos"]` 的 computed display 为 none，而 Outline 轨道可见；随后恢复 English。空白新会话无轨道，回到有内容会话轨道恢复，再新建空白会话轨道消失。

## 代码版本边界

最初交接运行时 `client.js` SHA-256 为 `684a58790b6e9ea2d757968dc422768708d5095804c6a6327f6ff87cf0cbd6b7`，上述主要交互和截图在该阶段完成。测试期间工作文件变为 `98293c664a92f5ba15a53bfe7e7af595e3c3f9b79fab536c4d4cc71bda98e47d`；两边随后重载并复查轨道、Native、收藏点、设置挂载和无 fallback 均存在，但未独立验证服务器实际响应的脚本哈希，也未在变更后重跑全部交互。需要对后续最终包另做完整确认。未测 Windows 桌面。
