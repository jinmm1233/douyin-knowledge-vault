### 桌面端处理进度与可选运行时补丁

界面可以直接使用现有运行时的 start / done 事件。任务在等待下一条消息时显示计时和上次输出时间。30 秒无输出后首次提示，此后每分钟提示一次。条数按本轮上限展示，失败也计入已结束条数。

公开仓库未跟踪 build-runtime。要启用分阶段日志、转录百分比和 AI 空响应处理，请在打包前进入 build-runtime/project，先核对版本并检查补丁。补丁基于 Windows v1.1.7 的四个运行时文件，按 LF 换行生成。如果运行时有其他改动，请手动合并冲突。

    git apply --check --ignore-space-change ../../scripts/live-progress.patch
    git apply --ignore-space-change ../../scripts/live-progress.patch

转录进度为已识别片段的结束时间占总时长的比例，最高显示 99%，以完成消息为准。其他阶段没有准确分母，使用等待状态。请保留标准输出的 JSON 结果，进度消息通过标准错误流转发。

知识提炼请求仅对官方 DeepSeek V4 Flash / Pro 使用非思考模式。空白、截断、无法解析或顶层类型错误时，最多再请求一次精简结果，可能产生额外 API 费用。HTTP 错误和内容过滤不会触发此重试。每次请求限时 120 秒，含响应正文。日志仅记录结束原因、长度和用量。

运行界面测试可执行 node --test tests/task-progress.test.cjs。
