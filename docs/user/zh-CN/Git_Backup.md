# 用 Git 备份仓库

更新日期：2026-12-19

Plainva 没有内置 Git。不过，你可以在自己的电脑上自行用 Git 备份仓库：一个仓库可以同时是一个 Git 存储库，而 Plainva 不会碰 `.git` 文件夹。它不会出现在文件树和搜索中，Plainva 不同步它，ZIP 备份会跳过它，助手也看不到它。这样，Git 是对 Plainva 的**备份与版本历史**（见[Backups与版本历史](Backups_and_Versioning.md)）的补充，但不能替代它。

## 前提条件

电脑上已安装 Git（在终端中运行 `git --version` 会显示版本号），并且你知道仓库文件夹的路径。

## 五个步骤

1. **创建存储库：** 在终端中进入仓库文件夹并初始化 Git：

   ```bash
   cd "/path/to/your/vault"
   git init
   ```

2. **创建 `.gitignore`：** 在仓库文件夹中创建一个 `.gitignore` 文件，内容如下（原因见下文）：

   ```gitignore
   # Plainva：本设备的索引、版本历史、同步状态和账户
   .plainva/
   .plainva-tmp-*
   # Obsidian（如果你也在 Obsidian 中打开这个仓库）：它的回收站和各设备的窗口布局
   .trash/
   .obsidian/workspace.json
   .obsidian/workspace-mobile.json
   # 操作系统
   .DS_Store
   Thumbs.db
   desktop.ini
   ```

3. **第一次备份：**

   ```bash
   git add -A
   git commit -m "第一次备份"
   ```

4. **可选：发送到服务：** 在某个 Git 服务上创建一个**私有**存储库并连接它：

   ```bash
   git branch -M main
   git remote add origin <你的存储库地址>
   git push -u origin main
   ```

5. **定期备份：** `git add -A`、`git commit -m "备份"`，如已连接，再运行 `git push`。可以手动执行，也可以设为系统的计划任务（cron、launchd、任务计划程序）。

要找回旧的状态：`git log -- "Folder/Note.md"` 列出一条笔记的备份，`git restore --source <commit> -- "Folder/Note.md"` 把其中一次备份的状态写回去。

## 小贴士

- **Git 是备份，不是同步。** Plainva 不通过 Git 同步，自己也不会提交。手机上的 Plainva 没有 Git。如果你使用 Plainva 的同步，手机上的修改会到达电脑，并进入下一次备份。
- **一个存储库，一台电脑。** Plainva 的同步会跳过 `.git`，所以其他设备收到的笔记不带存储库。不要把第二台电脑上的修改拉进一个由 Plainva 同步的仓库（`git pull`、`git merge`）。合并冲突会把 `<<<<<<<` 这样的标记写进笔记，而同步会原样把这条笔记带到所有设备上。请在 Plainva 看到文件之前解决冲突。
- **恢复和其他修改一样。** Git 写进仓库的内容，Plainva 会接收并同步。之前的状态不会保存在**版本历史**中，因为版本历史只包含 Plainva 自己写入的内容。所以请先提交一次。如果 Git 修改某条笔记时，这条笔记正打开且有未保存的修改，你的文本中无法合并的部分会作为冲突副本（`.CONFLICT`）留在旁边。
- **不要再让第二个同步程序处理 `.git`。** 如果另一个程序同步同一个文件夹并包括 `.git`（例如系统的 Drive、OneDrive 或 Dropbox 客户端，或 Syncthing），它可能会损坏存储库。请在那里排除 `.git`，或者不要把存储库放在这样的文件夹里。
- **Git 什么都不会忘。** 删除的笔记仍留在历史中，每个附件也一样，大附件会让存储库永久变大。你发送到服务的内容会留在那里。助手的隐私规则（`cloud: deny`）不适用于 Git。
- **`.agent/` 保留在内。** 助手的规则、技能和记忆属于仓库，Plainva 的同步也会带上它们。那里新增或修改的文件，只有在你于某台设备上批准之后，Plainva 才会在该设备上遵循。如果不希望记忆发送到服务，就把 `.agent/` 写进 `.gitignore`；这样规则也不会随之传送。
- **没有工作区的评论**位于 `.plainva/sync/` 下，用上面的 `.gitignore` 不会被备份。如果也想备份它们，把 `.plainva/` 这一行换成下面四行：

  ```gitignore
  .plainva/*
  !.plainva/sync/
  .plainva/sync/*
  !.plainva/sync/comments.*
  ```

  不要加入 `.plainva/sync/` 的其余内容：那里还有你的账户以及加密的密码。
