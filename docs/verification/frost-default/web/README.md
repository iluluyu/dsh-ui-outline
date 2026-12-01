# Frosted 默认值：Web 实测

独立新 DSH profile、全新浏览器及合成会话；首次截图前未点击材质设置或保存 Outline 覆盖。通过真实输入框发送两条合成提示，两条均显示 Completed 和完整的中英文环回模型回复。截图为真实页面裁剪、重新编码的无元数据 PNG，不含地址栏或本机路径。

- `preview.png`：默认轨道预览 `data-material=frost`，卡片 300×82 CSS px；`::before` 计算值为 `blur(14px) saturate(1.15)`。
- `search.png`：Ctrl+F 搜索 frost 得到两条结果，搜索层 `data-material=frost`，`::before` 同为 `blur(14px) saturate(1.15)`。
- `settings.png`：未更改材质前，真实设置页选中 Frosted 与 Standard。工作配置及预设对应该组合的透明度 80、模糊参数 6；实测 CSS 模糊为 14px，代码对该参数加 8px，不能把参数 6 误写为计算模糊 6px。

默认态取证后，真实设置页选择 Native 并重载：轨道预览和搜索层均为 `data-material=native`，预览伪元素 backdrop-filter 为 none，证明该浏览器的显式选择跨重载保留。

测试视口 1280×720，浅色；不代表 Windows 桌面、其他视口或所有主题。验收专用 Web 服务已停止。
