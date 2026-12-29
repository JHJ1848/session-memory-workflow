# 《SMW · AI 会话管理插件》制作与素材说明

[看短片](https://github.com/JHJ1848/session-memory-workflow/releases/download/v2.0.0/smw.mp4) · [逐字稿与实测](transcript.md) · [工程演进](history.md) · [返回首页](../README.md)

## 故事与实测

这是 [JHJ1848 / Session Memory Workflow](https://github.com/JHJ1848/session-memory-workflow) 的开发故事。片中的办公室情景、测试数据、设备和对话内容经过编写，没有使用个人聊天、客户资料或真实订单。画面里的对话框用来说明操作过程。

[项目登记、匹配与记忆读写](session-demo.json)取自 2.0.0 正式源码在临时样例项目里的运行结果。示例预先写入了会话和进度，未连接真实聊天客户端。片中确认保存的动作是演示，实测使用专门为样例设置的确认参数。[Java 示例](LunchCount.java)和[旧设备的两次摘录](lunch.json)各有独立来源。[提交记录](history.md)可查到会话修复、插件合并与统一入口的经过。

## 画面

影片使用项目自己的 SMW 标识。纸盒、转椅、线圈笔记本和聊天气泡使用 Blender 建模、布光和逐帧渲染。手绘人物、指示箭头、会话卡片、代码、字幕和转场由 Remotion 生成，部分动效和剪辑工具来自 video-talkcraft。

以下实拍镜头依 [Pexels License](https://www.pexels.com/license/) 截取、静音、裁切并处理为黑白。镜头中的人物用于情景演示，与产品作者及推荐无关。时间为各实拍片段在源视频中的起点，帧数按每秒 30 帧列出。

- [回到旧项目，侧拍键盘 · 7261930](https://www.pexels.com/video/man-wearing-eyeglasses-using-a-laptop-7261930/)　desk.mp4 从 1.9 秒起，共 120 帧，pencil.mp4 从 12.05 秒起，共 150 帧，pause.mp4 从 26.3 秒起，共 104 帧
- [手指敲键盘 · 30292913](https://www.pexels.com/video/hands-typing-on-laptop-keyboard-close-up-30292913/)　tap.mp4 从 5 秒起，共 216 帧
- [找文件，翻页 · 7732805](https://www.pexels.com/video/close-up-footage-of-a-person-flipping-pages-of-documents-on-a-folder-7732805/)　folder.mp4 从 0.14 秒起，共 123 帧
- [在便笺上记下来 · 7660496](https://www.pexels.com/video/man-writing-on-sticky-notes-7660496/)　note.mp4 从 0.23 秒起，共 129 帧，tear.mp4 从 5.91 秒起，共 117 帧
- [两个人对照笔记上的决定 · 8554164](https://www.pexels.com/video/close-up-of-a-person-writing-in-a-notebook-8554164/)　hand.mp4 从 7.2 秒起，共 162 帧
- [翻看桌面便笺 · 7657370](https://www.pexels.com/video/a-hand-flipping-sticky-note-7657370/)　pen.mp4 从 0.74 秒起，共 141 帧
- [回头查资料 · 7989700](https://www.pexels.com/video/close-up-shot-of-a-person-typing-on-the-laptop-7989700/)　machine.mp4 从 6.33 秒起，共 102 帧，team.mp4 从 16.82 秒起，共 137 帧
- [同事回看屏幕 · 7989668](https://www.pexels.com/video/a-man-pointing-at-a-computer-monitor-7989668/)　look.mp4 从 1.23 秒起，共 124 帧

## 声音

- 中文旁白在本机用 [Qwen3-TTS CustomVoice](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice) 的 Aiden 预设合成。全片使用同一男声，按年轻人向同学演示项目的语气处理。没有使用个人录音或模仿真人。
- 配乐由 Sound 为 SMW 原创生成。按每分钟 120 拍重新编排，给说话和转场留出空间。
- 纸盒落桌、折纸、滚轮与盖章等拟音为本片制作。按键、翻页、提示与转场等部分音效取自 video-talkcraft 内置的 [Mixkit 采样](https://mixkit.co/license/)。

插件的代码许可不涵盖第三方影像、音乐和音效。再次剪辑或分发时，须按各自授权处理。
