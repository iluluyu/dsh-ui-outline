# Outline 在 DSH 0.2.3-alpha.2 上的验证

- 使用本机 DSH Web、Chromium 和已安装的 `dsh-ui-outline@0.2.6`。在独立测试 profile 中发出合成消息并收到模型回复后，确认两轮对话都出现刻度，悬停可见对应的提示词和回复。[刻度与悬停预览](rail.png)
- `Ctrl+F` 打开搜索，输入合成关键词后命中对应轮次；回车收起搜索框并高亮命中的消息。[搜索结果](search.png)
- 从插件详情打开设置，将轨道设到左侧。确认测试 profile 保存了设置，返回对话后轨道显示在左边。[设置页](settings.png)
- `npm run check` 通过。日常 Web profile 已成功启动，加载的是同一版本的 Outline。
