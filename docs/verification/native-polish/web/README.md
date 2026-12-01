# Web 原生材质与轨道验收

隔离 Web、同一合成会话和本地模型；截图均来自真实页面，裁剪并重编码以清除元数据。`baseline-*` 是更新前；轨道相关 `final-*` 截图拍摄于运行时 SHA-256 `96fc527573bc40536f4d34780e13be7ed696f3315ce35cccb716e8903ba4ba83`。下述三材质复测及 `final-three-material-settings.png` 使用后续运行时 `4f8ffc8f4b6d62153f466bca58c2c7d927ed10f0c4da2281b4a8934da393bab7`。

## 三材质版本复测

真实插件设置仅有 Native、Frosted、Liquid 三项，无 None；见 `final-three-material-settings.png`。依次切换三项，预览卡与搜索面板的 `data-material` 分别为 native、frost、liquid；Frosted/Standard 预览伪元素计算值为 `blur(14px) saturate(1.15)`，Liquid 为 `blur(4px) saturate(1.8)`，Liquid 搜索伪元素为 `blur(10px) saturate(1.8)`。已切回 Native，预览与搜索均显示 native。旧收藏点复测仍为 2×2 CSS px，轨道无 SVG。旧 None 配置的兼容性见[独立 profile 实测](../README.md)。

## 前一版本轨道验收

- 收藏：旧版 beta 收藏重载后仍绑定。真实点击取消时 `aria-pressed=false`、点消失；再点击添加并重载后点和 bookmarked 标签仍在。预览 `.ol-favButton` 内仍有 SVG，轨道无 SVG。浅色保存/未保存见 `final-light-saved.png`、`final-light-unsaved.png`；暗色窄列见 `final-dark-saved.png`、`final-dark-unsaved.png`。
- 空闲轨道：`.ol-favDot` 测得 **2×2 CSS px**，`.ol-line` 高 2px，点与线之间 3px，颜色与线相同。右侧空闲点/线矩形分别为 (734.609,255.188,2,2)、(739.609,255.188,6,2)；左侧为 (21,255.188,2,2)、(12,255.188,6,2)，左右镜像。截图 `final-narrow-right-header.png`、`final-narrow-left-header.png` 同时保留窄列标题与轨道。可见性限于这些实测背景和尺寸。
- 窄列：真实设置关闭 Show in narrow columns 后，760×577 轨道隐藏，1280×577 轨道恢复；打开后窄列显示。两种窄列状态均无 `.ol-narrowSwitch`。轨道隐藏时 Ctrl+F 搜索 beta，显示 #2，Enter 后 beta 用户消息滚入视口并高亮（`final-hidden-search.png`、`final-hidden-jump.png`）。测试后恢复右侧、窄列显示、Native。
- Native 暗色窄列 DPR 1.25：预览卡矩形 (415.609,235.188,300,102) CSS px，右上和右下角可见，未见卡与轨道重叠；卡片 computed backdrop-filter 为 none。DPR 1.25 不等于浏览器页面缩放。独立真实 125% 缩放证据：[预览](../web-125-preview.png)、[搜索](../web-125-search.png)。

## 版本边界与对照

原始浅/暗截图使用星形收藏标记，新版为预览书签与轨道小圆点；前后均为同一 beta 合成会话，但原始三轮，更新后追加 delta 共四轮，轨道高度和背景滚动位置不同，不是严格像素对照。更早的更新版本曾完成一次真实 delta 发送并收到完整回复，搜索方向键/Enter/Escape，以及 Frosted/Standard、Liquid、None 真实设置冒烟；**这些未在上述 2px 轨道版本重复**。三材质版本仅复测本节所列材质切换与收藏点；未测 Windows 桌面。

## 复现

侧栏选择合成会话，真实设置经 Plugins → View dsh-ui-outline；窄列开关可聚焦后 Space。鼠标先离开再悬停 `.ol-marks` 的 beta 刻度；测 `.ol-favDot` 与 `.ol-line` 的 boundingClientRect。切换主题经 Account menu → Settings；视口用 1280×577 DPR1 或 760×577 DPR1.25。截图只保留合成页面必要区域并重编码去元数据。
