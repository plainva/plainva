# Plainva用户手册

更新日期：2026-12-18

本翻译由机器自动生成，欢迎指正。

Plainva是一款Markdown仓库编辑器：你的笔记就是电脑上某个文件夹（一个"仓库"）里普通的Markdown文件——没有数据库孤岛，也不强制使用云账户。本手册说明如何使用Plainva，以及各种文件格式是如何工作的。

## 目录

| 页面 | 内容概览 |
|---|---|
| [快速上手](Getting_Started.md) | 打开或新建仓库、界面介绍、编辑器模式、标签页与分屏 |
| [笔记与Markdown](Notes_and_Markdown.md) | Markdown文件如何工作：写作、格式化、属性（Frontmatter）、图标、链接、模板、图片 |
| [数据库（.base）](Databases_Base.md) | 把笔记当作数据库查看——视图、筛选、属性、关联、新建条目（类似Notion，但基于文件） |
| [数据库参考（.base）](Base_Reference.md) | `.base`文件可以包含的一切，以及Plainva对它们的处理：键、筛选、视图类型、汇总、限制，以及与Obsidian的差异 |
| [从其他应用导入](Import.md) | 从Notion、Evernote、Google Keep、Simplenote、Logseq或一个Markdown文件夹中导入笔记——以及每种导入方式无法迁移的内容 |
| [OKF](OKF.md) | Open Knowledge Format（0.2 版）：`type`、来源与审阅标记、bundle 版本、index.md管理与可选的仓库转换 |
| [文件格式参考](File_Format_Reference.md) | 仓库中每个文件在磁盘上的精确格式——面向直接编辑笔记和`.base`文件的工具、脚本或AI |
| [自动化与脚本](Automation_and_Scripts.md) | 无需插件即可扩展Plainva：脚本、CLI工具和AI助手如何安全地读写仓库 |
| [Backups与版本历史](Backups_and_Versioning.md) | 自动文件版本、恢复（包括已删除的文件）以及仓库的每日ZIP备份 |
| [用 Git 备份仓库](Git_Backup.md) | 在电脑上另外用 Git 备份仓库：步骤、`.gitignore` 和注意事项 |
| [移动应用](Mobile_App.md) | Android 和 iOS 上的 Plainva：布局、编辑、数据库、同步与安全网 |
| [设置同步](Sync_Setup.md) | 各服务商的分步指南：WebDAV/Nextcloud、Google Drive、OneDrive、Dropbox、S3 |
| [安全与共享](Security_and_Sharing.md) | 个人加密工作区、恢复备份、迁移与锁定 |
| [评论与建议](Comments_and_Suggestions.md) | 评论、建议模式、总览和通知——在每个保险库中，无论是否加密 |
| [同步兼容性](Sync_Compatibility.md) | 目前哪些服务可以使用——直接集成、通过WebDAV，或通过服务商自己的桌面客户端 |
| [Google Drive（BYO）](Google_Drive_BYO_Guide.md) | 使用自己的凭据配置Google Drive同步 |
| [OneDrive与Dropbox（BYO）](OneDrive_and_Dropbox_BYO_Guide.md) | 使用自己的App注册配置OneDrive和Dropbox同步 |
| [搜索](Search.md) | 全文搜索、快速切换、查找和替换、标签 |
| [任务](Tasks.md) | 仓库范围的任务视图：笔记中的每一个复选框，支持按状态/标签/文件夹/截止日期筛选，并可一键切换完成状态 |
| [AI助手（测试版）](AI_Assistant.md) | 用你选择的AI模型提问你的笔记：服务商与密钥、配置、上下文、隐私规则和历史记录 |
| [技能（测试版）](AI_Skills.md) | 用于重复性工作的指令：自带的十四个技能、自己的技能、导入，以及在运行前批准新到达的内容 |
| [脚本（测试版）](AI_Scripts.md) | 读取你的仓库并计算出结果的小程序：运行脚本、编写脚本、工具返回的内容、限制，以及在运行前批准新到达的内容 |
| [记忆（测试版）](AI_Memory.md) | AI应该了解的关于你的内容，无需你再次告知：两个存放位置、自己添加条目、让AI记住、规则、隐私，以及这两个文件 |
| [连接AI应用（测试版）](Connect_AI_Apps.md) | 让此电脑上的AI应用（Claude Code、Claude Desktop、编辑器）通过Plainva的MCP服务器读取仓库：开启、配对、文件夹、应用能看到什么，以及让应用提出修改建议 |
| [外部智能体（测试版）](External_Agents.md) | 在仓库的文件夹中启动其他厂商的AI智能体：Plainva在其会话中能控制什么、不能控制什么，添加智能体、登录、建议和新笔记 |
| [日志](Journal.md) | 快速记入今天的日记：随时随地记录、跨越所有日期的日志视图、条目如何保存，以及可选的全局快捷键 |
| [日历与外部任务](Calendar_and_Tasks.md) | 连接CalDAV/Google/Microsoft日历、日历标签页、会议笔记，以及把外部任务列表同步进任务数据库 |
| [邮件捕获](Email_Capture.md) | 只读IMAP：沙盒查看器、把邮件保存为笔记/.eml/任务，以及在不发送的情况下取出内容 |
| [关系图](Graph.md) | 上下文关系图、带有清理模式和时间回放的仓库地图，以及作为数据库视图的关系图 |
| [快捷键](Keyboard_Shortcuts.md) | 所有快捷键一览 |
| [常见问题与故障排查](FAQ.md) | 常见问题：Obsidian兼容性、冲突文件、备份等 |

## 核心原则

- **你的文件属于你。** 仓库就是一个普通的Markdown文件文件夹。你可以随时用任何其他程序打开、复制或备份它。
- **纯Markdown是标准格式。** 就连额外功能（属性、图标、数据库）也以开放、可读的文本格式存储。
- **兼容Obsidian。** 已有的Obsidian仓库不会被破坏或重新格式化；Obsidian可以打开Plainva创建的每一个文件。
