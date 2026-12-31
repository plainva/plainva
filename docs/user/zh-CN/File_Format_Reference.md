# 文件格式参考

更新日期：2026-12-31

本页是**Plainva仓库中每一个文件**在磁盘上的精确格式约定。它的写作目的是让一个工具——或者另一个程序、脚本或AI助手——可以直接读取并安全地编辑仓库文件，而不必经过Plainva的用户界面。如果你只使用这款应用本身，永远不需要用到这一页；[其他手册页面](README.md)涵盖了日常使用方法。

这里的一切都是纯粹的UTF-8文本。笔记是带有YAML Frontmatter的Markdown；数据库是YAML。没有任何东西是私有专用格式，也没有任何东西被隐藏。

## 黄金法则（请先读这里）

1. **笔记才是真相来源。`.base`只是一个视图。** 属性的*值*保存在每篇笔记各自的Frontmatter中——绝不在`.base`里。要修改一个值，请编辑笔记本身。
2. **笔记始终保持Obsidian原生格式。** 在笔记的Frontmatter中，只写入普通的标量和列表（字符串、数字、布尔值、ISO日期、YAML列表）。绝不要在笔记中写入嵌套对象，也不要写入"激活/已选中"这类标记。
3. **`.base`只使用Obsidian的五个顶层键**（`filters`、`formulas`、`properties`、`summaries`、`views`）。Obsidian不理解任何其他顶层键。因此所有Plainva专有的数据都放在嵌套的`plainva:`子键之下。
4. **保留你不理解的内容。** 未知的键必须原样经受住一次读取/写入的往返过程。不要"清理"你不认识的键。
5. **写入UTF-8。新文件使用LF换行符且不带BOM；已有的文件保留它原有的换行符和BOM。** Plainva自己也是这样做的：它创建的文件以LF换行符开始且不带BOM，它遇到的文件则保留原有的换行符和BOM——编辑一篇笔记时，只有你改动的行会变化。混用两种换行符的文件，在第一次编辑时会统一为其中多数行所用的那一种。仅由回车符（CR）构成的换行符——旧版Mac文件使用的形式——可以读取，但不会保留：这样的文件第一次被修改时，Plainva会用LF保存它（如果它其余的换行符多数是CRLF，则用CRLF），并提示你。

## 仓库概览

仓库就是一个普通文件夹。你会遇到的文件类型：

| 文件 | 是什么 | 能否作为文本编辑 |
|---|---|---|
| `*.md` | 一篇笔记：YAML Frontmatter + Markdown正文 | 能 |
| `*.base` | 笔记之上的数据库视图（YAML） | 能 |
| `index.md` | 一个文件夹受管理的目录（保留名称） | 能，但需谨慎——参见[index.md](#indexmd文件夹目录) |
| `log.md` | 保留名称，目前未使用 | 不要碰 |
| 图片、PDF等 | 附件 | 不能（二进制） |
| `.plainva/` | Plainva的内部文件夹（备份、状态） | **不能——永远不要碰** |

保留名称`index.md`和`log.md`永远不是普通笔记；不要在这些名称下创建普通内容。

名称以点开头的文件和文件夹（例如 `.notes.md` 或 `.attachments/`）属于库的一部分：Plainva 会把它们保留在索引中，并像其他文件一样同步，但与 Obsidian 一样不会显示它们。它们不会出现在任何搜索、文件列表、图谱、建议、反向链接列表、标签或任务列表以及数据库中。指向此类文件的链接仍然可以打开它。Plainva 自己的 `.plainva/` 和 Obsidian 的 `.obsidian/` 仍按各自的规则处理。

---

## 笔记（`.md`）

笔记是一个Markdown文件。文件最顶端有一个可选的YAML Frontmatter块（位于两行`---`之间），其中保存着属性；随后是Markdown正文。

```markdown
---
type: Note
tags: [project, active]
status: In progress
due: 2026-07-20
plainva:
  icon: "🚀"
  header_color: "#2f6f6f"
---
# My Project

A **bold** thought that links to [[Another Note]].

- [ ] First task
```

块可以为空：`---`后紧跟`---`表示一个没有属性的块，而不是两条分割线——笔记正文从其后一行开始。Plainva不会留下空块：删除最后一个属性时，这两行`---`会一并删除。只有当正文本身以一行`---`开头时，这两行才会保留，否则该行会被误读为块的开始。 只剩下注释的块会连同注释一起保留。

Plainva无法作为属性读取的块会原样保留：两行`---`之间不是YAML的文本，或者是列表而不是`键: 值`行的YAML。两条线之间只有一行文本、一个数字或一个集合（`!!set`）时，也属于这样的块：搜索、链接和数据库同样不会从中读取任何属性。**属性**会说明这一点，而不是显示没有属性；在那里、数据库、便签板或任务列表中更改这类笔记的属性，或者更改它的图标和颜色，都不会改变任何内容，Plainva会给出提示：**无法保存属性**，后面是原因。在笔记文本中修正该块后，更改即可生效。单个形式出乎意料的值不会让块变得无法读取：Plainva会按其书写原样读取——空的`tags:`表示没有标签的笔记，标签中的数字（`- 2024`）就是标签`2024`，作为`title`的数字就是该标题，只是日期的`timestamp`则是一个普通属性。单数形式的 `tag` 和 `alias` 是普通属性（与 Obsidian 1.9 起一致），因此只有 `tags` 下的内容才是标签。

### OKF Frontmatter字段

Plainva遵循OKF（Open Knowledge Format），这是一种最小化的约定——目前是**0.2 版**。只有一个顶层字段是必需的，其余都是可选的：

| 字段 | 类型 | 含义 |
|---|---|---|
| `type` | 字符串 | 这是什么类型的文档（`Note`、`Daily Note`、`Project`……）。这是OKF实际要求的唯一字段。 |
| `generated`、`verified`、`sources`、`stale_after`、`status` | 见下文 | OKF 0.2 的可信度与生命周期字段——全部可选；参见本节之后的"可信度与生命周期"。 |
| `okf_version` | 字符串 | **仅限根目录`index.md`**：整个仓库所遵循的约定版本，例如`"0.2"`（加上引号，让YAML把它保留为字符串）。在OKF 0.1及之前，Plainva曾把这个字段写入每一篇笔记；自0.2起不再这样做。已存在的旧字段并不算错误——bundle升级可以按需将它们移除。 |

一个**没有**`type`的文件依然可以正常打开；它只是"不符合OKF约定"而已。一篇笔记缺少`okf_version`——或者仍然带着它——都不算违反约定。当你创建一篇新笔记时，添加`type`是良好的实践——不需要更多。完整的原理说明见[OKF](OKF.md)。

### 可信度与生命周期（OKF 0.2）

OKF 0.2新增了五个**可选**的顶层字段，笔记借此说明自己的来源、是否有人审阅过，以及是否仍然有效。Plainva会读取所有这些字段；写入它们时遵循固定规则（见下文）。

| 字段 | 结构 | 含义 |
|---|---|---|
| `generated` | 对象 `{ by, at }` | 谁生成了这篇笔记、何时生成。`at`是UTC下的ISO 8601时刻（`2026-08-21T10:11:12Z`）。 |
| `verified` | `{ by, at }`列表 | 谁审阅过这篇笔记。之所以是列表，是因为每次审阅都会被追加——审阅历史会保留，以最新一条为准。 |
| `sources` | `{ resource, id?, title?, … }`列表 | 这篇笔记是根据什么做出来的。`resource`是一个标识符（一个URL、一封邮件的`mid:<Message-ID>`、一个文件路径）；允许附加其他键。 |
| `stale_after` | 日期（`2026-12-31`）或时刻 | 从何时起内容算作过期。纯粹的信息——Plainva只会显示提示，不会改变任何内容。 |
| `status` | `draft` \| `stable` \| `deprecated` | 生命周期状态。只有这三个值；`draft`和`deprecated`会显示为徽章，`stable`保持沉默。 |

**行为者**（`generated`和`verified`中的`by`）遵循一项约定：个人写作`human:<name>`，程序写作`<producer>/<version>`。Plainva会写入`plainva-import/<version>`、`plainva-mail-capture/<version>`、`plainva-task-sync/<version>`，AI则写入`plainva-ai/<model>`——而审阅则写入`human:<your name>`。如果笔记由其他写入者创建，则写入该写入者在此设备上的标识：通过Plainva MCP服务器的程序为`mcp:<client>`，外部代理为`acp:<agent>`，脚本为`script:<name>`。

一篇被导入、后来又被审阅过的笔记示例：

```markdown
---
type: Note
generated:
  by: plainva-import/0.6.7
  at: 2026-08-21T10:11:12Z
sources:
  - resource: https://example.org/article
    title: Article
verified:
  - by: human:Marco
    at: 2026-08-22T08:00:00Z
status: stable
stale_after: 2027-08-21
---
```

**写入规则——谁设置什么：**

- `generated`和`sources`只由Plainva的**机器**写入路径写入：导入器（每次运行一个时刻；导入报告也会带上它）、邮件采集（当邮件带有稳定的Message-ID时，写入`sources: [{ resource: "mid:<Message-ID>" }]`）、任务同步（仅在它创建笔记时——之后的同步不会再动这个印记）、在AI回答上使用**保留为笔记**（以读取的页面、笔记和图片作为`sources`），以及AI、通过MCP服务器的程序或脚本以草稿形式创建的每条笔记和数据库条目——无论草稿由你创建，还是通过**直接应用**立即创建（草稿列出来源时带有`sources`）。外部代理创建的笔记只带`generated`。对现有笔记的修改从不加印记。
- `verified`只由**标记为已审阅**写入（桌面端：属性面板中的**可信度与来源**部分；手机端：笔记的上下文操作表）——而且是追加，而不是覆盖。
- 编辑器绝不会自行触碰这些字段中的任何一个，**已有的笔记也绝不会被事后补盖印记**。缺少某个字段只意味着：没有相关声明。
- `status`和`stale_after`由你自己设置（作为属性，或直接写在Frontmatter中）。超出`draft`/`stable`/`deprecated`之外的值——比如任务数据库里`status: Open`那一列——**不是**生命周期状态，只是一个普通属性；Plainva不会为它显示徽章。
- 创建笔记的工具和脚本应当用自己的行为者（`<your-tool>/<version>`）设置`generated`，并原样保留它们不认识的可信度字段。

### 属性值的序列化

每个Frontmatter键就是一个属性。请用其类型对应的原生YAML形式来写值：

| 属性类型 | YAML形式 | 示例 |
|---|---|---|
| 文本 | 标量字符串 | `title: Hello` |
| 数字 | 数字 | `priority: 3` |
| 复选框 | 布尔值 | `done: true` |
| 日期 | ISO日期字符串 | `due: 2026-07-20` |
| 日期和时间 | ISO日期时间字符串 | `at: 2026-07-20T14:30:00` |
| 列表 | 字符串的YAML列表 | `authors: [Ada, Alan]` |
| 标签 | 字符串的YAML列表 | `tags: [project, active]` |
| 单选 / 状态 | 单个标量字符串 | `status: Done` |
| 多选 | 字符串的YAML列表 | `labels: [urgent, later]` |
| URL / 邮箱 / 电话 | 标量字符串 | `site: https://example.org` |
| 关联（单个） | Wiki链接**字符串** | `project: "[[Project Alpha]]"` |
| 关联（多个） | Wiki链接字符串的YAML列表 | `related: ["[[A]]", "[[B]]"]` |

单选/状态属性的"激活"值就是这个普通标量本身。*允许选项的集合*及其颜色**不**保存在笔记中——它们保存在管理它的`.base`里（参见[选项与颜色](#选项与颜色)）。这样笔记就能保持100%的Obsidian原生格式。

> 请为Wiki链接的值加上引号（`"[[X]]"`）。不加引号的`[[X]]`在YAML中是一个流序列（flow sequence），不会按你的本意解析。

### 笔记中的`plainva:`命名空间

Plainva特有的笔记附加内容被统一归入一个单独的`plainva:`键之下，好让其他编辑器可以忽略它们：

| 键 | 值 | 含义 |
|---|---|---|
| `icon` | emoji字符，或`lucide:<kebab命名>` | 文档图标（Notion风格） |
| `icon_color` | 十六进制颜色（`#rgb` / `#rrggbb` / `#rrggbbaa`） | `lucide:`图标的着色（emoji会忽略它） |
| `header_color` | 十六进制颜色 | 全宽页眉色带 |
| `tasks` | `false` | 将此笔记的复选框从[任务视图](Tasks.md)中排除 |
| `templateFor` | 指向`.base`文件的Wiki链接列表 | 把一个**模板**分配给列出的数据库（仅对模板文件夹内的笔记有意义） |
| `pim` | 映射（见下文） | 把笔记与一个外部日历日程、任务或邮件关联起来的锚点 |
| `events` | 映射列表（见下文） | 把数据库条目与它被写入日历时对应的日程关联起来 |
| `ai` | 映射 `{cloud, web}`，每项为 `allow` 或 `deny` | 本笔记的 AI 隐私规则（见下文） |

以上这些都是可选的。如果一个都不写，就完全省略`plainva:`这个键。无效的值在读取时会被忽略，绝不会被当作错误。

`pim`是PIM集成功能的锚点（参见[日历与外部任务](Calendar_and_Tasks.md)和[邮件捕获](Email_Capture.md)）。当一篇笔记镜像一个外部对象时，Plainva会写入这样一个小型映射：`uid`加上它的来源，并根据种类，搭配`calendar`（会议笔记）、`kind: task` + `list`（已同步的任务），或`kind: email` + `mailbox`（已捕获的邮件）。工具应当原样保留它；删除这个锚点只会让笔记与其远端对象脱离关联（这不会导致远端删除任何内容）。示例：

```yaml
plainva:
  pim:
    kind: task
    uid: MTIzNDU2
    list: MDEyMzQ1
    provider: caldav
    identity: https://cloud.example.com:alice
    account: 3f9c21ab
```

**描述来源的字段。** 对于一个任务来说，真正重要的是`uid`和`list`——`uid`只在**单个**服务商内部唯一，跨两个服务商并不唯一。`provider`（`google`、`microsoft`、`caldav`）和`identity`（经过验证的账户身份，若该服务商提供的话）会把它进一步缩小范围，二者都能在重新连接后依然有效。`account`是**本地**账户id：Plainva仍然会写入它，以便旧版本可以读取这个锚点，但不再用它来比对——它在每次连接时都会重新生成，而这正是过去重新连接的账户会把它的任务再次导入一遍的原因。如果你自己编写锚点，请设置`uid`和`list`；`provider`/`identity`是推荐设置的，`account`则不是必需的。一旦Plainva看到服务商让任务再次出现（先完成，随后以同一个`uid`和更晚的日期重新变为未完成；若服务商自身表明该任务会重复，例如 iPhone 上的提醒事项，则只要以同一个`uid`和更晚的日期处于未完成状态即可），就会在任务锚点中添加`recurring: true`。该键仅供参考，从不参与比对，可以删除。

**文件名不属于身份标识。** 同步的任务以其标题命名（`<标题>.md`，同名时为 `<标题> 2.md`，依此类推）；匹配只依据锚点。只要锚点保留，工具可以重命名和移动该文件。形如 `<标题> — <16 或 64 位十六进制字符>.md` 的名称来自 2026 年 9 月 12 日至 24 日的 Plainva 版本：这些字符是对服务商、身份标识、列表和 `uid` 计算的 SHA-256 的开头部分。任务视图会提供一次按标题重命名——仅当这些字符与同一文件中的锚点相符时。

`events` 由 **添加到日历** 写入（参见[日历与外部任务](Calendar_and_Tasks.md)）：条目被写入日历时对应的每个日程一个映射。示例：

```yaml
plainva:
  events:
    - uid: 7f3c9a2e-5b1d-4e8a-9c0f-2d6b8e4a1c37
      account: 3f9c21ab
      calendar: personal
      dateField: due
      start: 2027-03-11 20:00
      at: 2027-03-11T19:00:00Z
```

`uid` 是日程在服务商处的 ID，`account` 是本地账户 ID，`calendar` 是创建日程的日历。`dateField` 指出保存条目日期的属性：日程被移动时，Plainva 把新日期写到那里。`start` 是最后一次写在那里的日期（`YYYY-MM-DD`）或日期加时间（`YYYY-MM-DD HH:MM`），用写入它的设备的本地时间。`at` 是日程开始的 UTC 时刻，精确到分钟，格式严格为 `YYYY-MM-DDTHH:MM:00Z`。Plainva 只为开始时间是固定时刻的定时日程写入它，从不为全天日程或没有自己时区的日程写入。是否移动按 `at` 判断，所以同一个日程在另一个时区读取时不算移动。Plainva 只从日程本身取 `at`，从不由 `start` 推出。

工具应保持 `at` 不变。没有 `at` 的条目是在有 `at` 之前写入的：Plainva 把 `start` 与日程的时间比较，二者一致时从日程补上 `at`。不完全符合这个格式的值视为不存在。符合格式但被改成另一个时刻的值无法与真实值区分：下一次同步会把它当作移动，写入日程的实际日期、`start` 和 `at`。被改的值永远不会成为日期。手动修改日期属性或 `start` 不会向日程写入任何内容。条目带有 `at` 时，下一次同步会保留两者，直到日程本身移动。没有 `at` 时（全天日程、没有自己时区的日程、较旧的条目），Plainva 把 `start` 与日程的时间比较，二者不一致时写回日程的日期。没有有效 `uid` 或 `dateField` 的条目会被忽略。从 `events` 中移除一个条目只会解除笔记与日程的关联；服务商那边不会删除任何东西。

`templateFor`是模板分配功能的字段契约（参见[数据库（.base）](Databases_Base.md)）：在模板文件夹内的笔记上，它列出了哪些数据库的**条目**菜单会默认显示该模板。值是完整的Wiki链接，包含`.base`扩展名——可以是裸链接（`"[[Tasks.base]]"`会匹配任意文件夹中同名的文件，因此在单纯的文件夹移动后依然有效），也可以是带路径限定的链接（`"[[Projekte/Tasks.base]]"`只匹配这个确切路径）。Plainva写入的都是裸链接，只有当存在两个同名的`.base`文件时，才会加上路径限定。也可以用一个标量代替列表。当从该模板创建一个条目时，`templateFor`——与其他`plainva:`键不同——**不会**被复制到新笔记中。

### AI 隐私规则（`plainva.ai` 与 `.agent/`）

`plainva: { ai: … }` 规定在涉及 AI 时，笔记内容可以去往哪里：

- `cloud: deny` — 永远不发给云端的 AI 接收方：不发送正文，也不发送标题、文件名、链接文本或摘要。设备上的本地模型仍然允许使用。
- `web: deny` — 永远不用于同时使用网络的任务。

```yaml
plainva:
  ai:
    cloud: deny
```

针对整个文件夹的规则写在 `.agent/policy.yml` 中。笔记自身的值优先，否则采用最近的文件夹规则：

```yaml
folders:
  Private/: { cloud: deny }
  Research/: { web: deny }
```

除 `cloud` 和 `web` 之外，文件夹还可以带有 `write: direct`——**无需询问即可修改**：AI助手可以在那里直接修改和创建笔记。`write: ask` 为子文件夹收回这一权限；没有这个键时，每个文件夹都会先询问。它不是隐私规则，也不会写在任何笔记中。

`true`/`false` 分别视为 `allow`/`deny`；其他任何值都会被忽略，绝不会放宽任何限制。隐藏文件夹 `.agent/` 的其余部分——技能（`skills/<name>/SKILL.md`）、记忆和对话笔记——属于 Plainva 的助手。那里新出现或被修改的文件，在用户于该设备上批准之前，Plainva 不会遵循；因此，除非用户明确要求，工具不应写入 `.agent/`。

### 助手的记忆（`.agent/active_memory.md`、`.agent/MEMORY.md`）

两个Markdown文件保存助手应当了解的关于用户的信息：`.agent/active_memory.md` 会进入每个新对话，`.agent/MEMORY.md` 则在问题需要时才会被查阅。一个条目是一个顶层列表项（`-`、`*` 或 `+`）；缩进的行是它的延续，标题用来给条目分组，文件顶部的YAML块和围栏代码块会被跳过。Plainva对条目所知道的信息，写在它后面的一条HTML注释中：

```markdown
- I bill per day, not per hour. <!-- plainva: added=2026-10-09; by=assistant; source=Offer for Harbour Studio; deny=cloud,web -->
```

- `added` — 添加该条目的日期（`YYYY-MM-DD`）。
- `by` — `user`；若是用户接受的草稿，则为 `assistant`。
- `source` — 草稿来源对话的标题。
- `deny` — `cloud`、`web` 或两者都写：该条目不得发送给的接收方，与笔记一样。

写入条目的工具会把它保持为一行、最多500个字符，并让其他条目的注释保持原样。损坏的注释——没有闭合、出现了两次，或写了Plainva不认识的规则——会让该条目不发送给任何模型。没有注释的条目没有自己的规则，所以工具改写条目时绝不能丢掉它的注释。助手应该做什么不写在这里：规则写成 `AGENTS.md` 中的行。

### 学习记录（`.agent/logs/learning.md`）

从助手的建议中采纳的每一项内容——新技能、技能的另一套指令、`AGENTS.md` 中的一条规则——以及每一次回到技能较早版本的操作，各记一行，内容是：精确到分钟的时间、更改了什么，以及来源对话的标题。Plainva只会添加行，从不回读其中任何一行。

```markdown
- 2026-10-09 10:14 · skill `offer-check`: other instructions, from an accepted suggestion — from the conversation "Offer for Harbour Studio"
```

这个文件是标题下的一个列表，可以缩短，也可以删除。文件中不含提出建议的那个模型所写的任何文字，也从不写入它的名称。超过100,000个字符时，Plainva会舍弃列表中最早的行。

### 链接

- **Wiki链接：** `[[笔记名称]]`——在整个仓库范围内按笔记名称解析。带标题锚点：`[[笔记#章节]]`——点击会**定位到该标题**打开笔记；`[[#章节]]` 在当前笔记内跳转，GitHub 风格的 slug（`[[笔记#cool-header]]`）同样可解析。带块引用：`[[笔记#^id]]` 指向以 `^id` 结尾的行。带显示文本：`[[笔记|显示的文字]]`。
- **Wiki链接的目标如何解析**——点击、嵌入、关联、关系图和反向链接都采用同一规则，桌面端与手机相同。按以下顺序：(1) 明确的路径——`/文件夹/笔记`从仓库根目录算起，`./笔记`或`../文件夹/笔记`从链接所在笔记的文件夹算起——对这类目标不再尝试其他方式；(2) 按书写原样的仓库路径——拼写完全一致的文件——然后是该路径上的笔记（`.md`）；(3) 笔记路径的末尾：单独的文件名，或前面带有文件夹（`客户/信函`可以找到`项目/客户/信函.md`）；(4) 不是笔记的文件（`plan.pdf`、`Tasks.base`、`LICENSE`），按其路径或路径的末尾查找——排在笔记之后，因此没有扩展名的目标只要有对应的笔记就指笔记；(5) 笔记属性中的`title`。比较名称时不区分大小写，同一个字母的合成形式与分解形式视为同一名称。如果有多个文件匹配：先取与书写完全一致的拼写，再取从链接所在笔记的文件夹读出的路径（只有名称时即旁边的笔记），再取最短的路径，最后按字母顺序。第1至4步也是Obsidian查找文件的方式，不过当多个文件同名时它可能选中另一个；通过`title`的链接（第5步）只在Plainva中有效——因此Plainva自己的选择列表写入的是文件名。
- **Markdown链接：** `[文本](目标)`。目标首先从链接所在笔记的文件夹读取——拼写完全一致的文件，然后是该路径上的笔记（`.md`）；如果那里什么也没有，则按Wiki链接目标的方式解析（上述第2至5步：从仓库根目录算起的路径、路径的末尾、不是笔记的文件、`title`）。明确的路径——`/文件夹/文件`、`./文件`、`../文件夹/文件`——只指向一个位置，不再尝试其他方式。以`/`结尾的目标指向一个文件夹，并通向它的`index.md`。百分号编码会被解码（`My%20letter.md`），尖括号和标题按CommonMark的方式读取（`[x](<My letter.md> "标题")`），第一个按原样写出的`#`开始一个片段：使用`[文本](#cool-header)`或`[文本](other.md#cool-header)`时，点击会定位到该标题；属于文件名的`#`要写成`%23`。Obsidian三种格式中的任何一种——最短路径、相对路径、仓库内绝对路径——的链接都按此方式解析；当一个文件位于从链接所在笔记的文件夹算起的路径上，另一个文件位于从仓库根目录算起的同一路径上时，Plainva取前者，与应用之外的Markdown阅读器一致。Plainva自己写入的是相对路径、经百分号编码的Markdown链接（文件夹概览、整理过的概览）。无论是点击、关系图还是反向链接，在桌面端和手机上，结果都相同。
- **反向链接**是自动生成的，也包括来自Frontmatter中Wiki链接的反向链接（这正是关联会以反向链接形式出现的原因）。

---

### 依赖关系（`blockedBy`）

一个普通的笔记属性——不在 `plainva:` 命名空间内——遵循 **RFC 9253**，也就是 TaskNotes 插件所写入的词汇：

```yaml
blockedBy:
  - uid: "[[Projects/Rollout]]"   # 指向前置任务的维基链接
    reltype: FINISHTOSTART        # RFC 9253 的词汇
    gap: P1D                      # 可选的间隔，ISO 8601
```

- 只存储**一个方向**（后继任务列出它的前置任务）。反方向由此推导；两个方向都存，就是两个可能互相矛盾的事实。
- `reltype` 可以是 `FINISHTOSTART`、`FINISHTOFINISH`、`STARTTOSTART` 或 `STARTTOFINISH`。Plainva **只计算并绘制 `FINISHTOSTART`**，其余类型原样保留。
- `gap` 是 ISO-8601 时长，可选。
- 不要写出环。Plainva 会拒绝，并指出它将闭合的路径。

## 数据库（`.base`）

`.base`文件是YAML格式。它存储的是笔记之上的一个*视图*——哪些笔记（来源）、如何展示它们（视图）、如何筛选和排序，以及列的模式（schema）。它**不存储任何笔记的值**。该格式与Obsidian的Bases插件兼容。

### 硬性规则——违反其中任何一条，Obsidian就会拒绝整个文件

- **只允许这些顶层键：** `filters`、`formulas`、`properties`、`summaries`、`views`。永远不要添加其他顶层键。（历史上，一个顶层的`columns:`键曾破坏过每一个文件——不要重新引入这种模式。）
- **每个视图都需要一个非空字符串的`name`。**
- **一个`filters`对象在每一层只能携带`and` / `or` / `not`中的恰好一个**——不能两个并列。

Plainva本身会在下次保存时自动修复违反后两条规则的旧文件，但直接写入文件的工具必须一开始就把它们写对。

### 属性标识符：何时使用`note.`前缀

这是最常见的绊脚石，因此明确说明：

| 位置 | 形式 | 示例 |
|---|---|---|
| `properties:`映射的键 | 带前缀 | `note.status`、`file.name` |
| 视图的`order:`列表 | 带前缀 | `[file.name, note.status]` |
| 视图的`sort[].property` | 带前缀 | `note.due` |
| **筛选**表达式内部 | **裸键（不带前缀）** | `status == "Done"` |
| `plainva`子键内部（`groupBy`、`dateField`、`endField`、`subItemsProperty`） | **裸键（不带前缀）** | `groupBy: status` |

经验法则：*面向Obsidian*的结构性字段使用`note.<key>`（内置字段如`file.name`、`file.folder`、`file.mtime`则使用`file.<x>`）；而**筛选公式**内部或 **`plainva`区块**内部的一切，都使用裸的Frontmatter键。

### 顶层键

- **`filters`**——哪些笔记属于这个数据库。在Plainva中，这里只保存**来源**（文件夹/标签）；属性筛选条件则按视图分别保存在`views[i].filters`下。参见[筛选](#筛选)。
- **`properties`**——列的模式（schema），按属性ID索引。原生的Obsidian子键（如`displayName`，即列标题标签）是允许的并会被保留；所有Plainva的丰富功能都位于`properties[id].plainva`之下。
- **`views`**——一个有序的视图列表。每个视图都需要`name`和`type`。
- **`formulas`**——一个Obsidian特性。Plainva不会创建它们，但会原样保留。

### `plainva:`子键映射表

所有Plainva专有的内容都被划入了命名空间。共有三个位置：

**`properties[<note.key>].plainva`**——每一列：

| 键 | 值 | 含义 |
|---|---|---|
| `input` | 下方输入类型之一 | 该列的字段类型 |
| `options` | 选项对象的列表 | 单选/状态/多选的精选值 |
| `relationBase` | 相对于仓库的`.base`路径 | 关联的目标数据库（参见[关联](#关联双向的契约)） |
| `relationLimit` | `one` | 基数：单个链接。省略即为不限。 |
| `reverseOf` | `{ base, property }` | 标记一个**计算得出的反向关联**列（没有`input`） |
| `rollup` | `{ through, of, fn, where }` | 标记一个**计算得出的汇总**列（没有 `input`）——见下文 |
| `previousKeys` | 以往裸键的列表（最多 8 个） | 重命名轨迹：锚定到该列的批注在重命名后仍能找到它。请保留，切勿臆造条目。 |

**`views[i].plainva`**——每一个视图：

| 键 | 值 | 含义 |
|---|---|---|
| `render` | `board` / `calendar` / `timeline` / `graph` / `pinboard` | 仅Plainva支持的视图类型（见下文） |
| `groupBy` | 裸属性键 | 看板的分组列 |
| `dateField` | 裸属性键 | 日历/时间轴的起始日期 |
| `endField` | 裸属性键 | 时间轴的结束日期 |
| `coverImage` | 裸属性键 | 画廊的封面图属性 |
| `subItemsProperty` | 裸属性键 | 用于子项嵌套的自关联父级列 |
| `widths` | id到像素的映射 | 列宽 |
| `dateFormat` | 字符串 | 每视图的日期格式（`default`是隐含的——可省略） |
| `boardColorMode` | `column` | 看板：用分组的颜色为整列着色（`chip`——仅表头标签——为默认值，可省略） |
| `boardLaneBy` | 裸属性键 | 看板泳道：第二个分组轴 |
| `boardWipLimits` | 分组值到数字的映射 | 看板：每列的在制品上限 |
| `colorBy` | 裸属性键 | 时间轴的条和看板的卡片采用此属性的选项颜色（在看板上，笔记自己的颜色优先） |
| `pinboardOrder` | 相对于仓库的路径列表 | 未固定的便签板卡片的手动排序 |
| `pinboardPinned` | 相对于仓库的路径列表 | 已固定的卡片；列表顺序即为该分区的顺序 |
| `pinboardFilterBy` | `tags`或裸的多选属性键 | 便签板芯片栏的标签来源（`tags`是隐含的——可省略） |

除了`plainva`区块之外，一个视图还可以携带一个原生的 **`views[i].filters`** 对象——即**按视图设置的属性筛选条件**（采用与文件级别`filters`相同的单根`and`/`or`/`not`语法）。Plainva会把属性筛选规则保存在这里，每个视图各存一份，因此每个视图可以独立筛选；文件级别的`filters`此时就只保留来源。Obsidian会原生地按视图应用`views[i].filters`。

**`views[0].plainva`**——文件级别的键，**仅允许出现在第一个视图上**：

| 键 | 值 | 含义 |
|---|---|---|
| `fileIconColor` | 十六进制颜色 | 数据库图标的着色（文件树/标签页/页眉） |
| `newItemFolder` | 相对于仓库的文件夹 | "新建"按钮存放新条目的位置 |
| `newItemTemplate` | 相对于仓库的`.md`路径 | 新条目的默认模板 |
| `contextFilters` | 裸属性键的列表 | 自我引用（"当前笔记"）筛选（见下文） |
| `taskList` | `"<账户 id> <清单 id>"` | 也一并创建新任务的服务商任务清单（见下文） |

`contextFilters`是Plainva中与Notion"此页面"筛选相对应的功能。每一项都是一个属性键；当该数据库被嵌入到某篇笔记中时，会通过这个属性把它的行限定到那篇宿主笔记（这一步是通过链接索引解析的——拥有该关联的属性或普通链接属性会匹配指向宿主笔记的行，计算得出的反向列则匹配宿主笔记所指向的内容）。它特意**不会**写入原生的`filters`，因此Obsidian会忽略它并显示全部行；在Plainva中单独打开时（没有宿主笔记），它同样会被丢弃，也会显示全部行。多个条目之间按AND逻辑组合（须同时满足）。

`taskList`指定在**Plainva 中创建**的任务同时也会在服务商的哪个任务清单中创建（Google Tasks、iCloud 提醒事项、Microsoft）。该值由账户 id 和清单 id 组成，以**第一个**空格分隔——CalDAV 的清单 id 本身可能包含空格。没有这个键，新任务仍然只是一篇笔记。如果该值后来失效（账户被移除、清单被删除），Plainva 的处理方式就如同这个键不存在，而不会去猜测另一个清单。Obsidian 会忽略它。

### 输入类型

`plainva.input`是以下之一：

```
text  number  rating  checkbox  date  datetime
select  status  multiselect
list  tags  url  email  phone
relation
```

一个计算得出的**反向**列**没有**`input`——它仅通过`reverseOf`来标识。
**`rating`** 列在文件里保存一个普通的**数字** —— `mood: 4` —— 显示为小点。两个可选子键控制它：

```yaml
    note.mood:
      plainva:
        input: rating
        ratingMax: 5        # 1 到 10，默认 5
        ratingGlyph: "★"      # 一个字符，默认为小点
```

排序和筛选与 `number` 相同。Obsidian 不认识 `rating`，会把该列当作数字显示 —— 它本来就是数字。

**`file.day`** 是一个虚拟字段：按保险库的文件夹和格式，日记的**文件名**所代表的那一天。它**不在任何笔记中**，在查询时计算得出，并且只读；唯一可用之处是日历或时间轴视图的 `dateField`。Obsidian 不认识它 —— 使用它的视图在那里会是空的。

### 汇总

**汇总**列同样也**没有**`input`。它会根据本数据库的某个关联列所指向的笔记来计算一个值：

```yaml
properties:
  note.offen:
    displayName: Open
    plainva:
      rollup:
        through: aufgaben      # 此数据库的关联列或反向列
        of: status             # 关联笔记的属性
        fn: countWhere
        where:
          op: "!="             # ==  !=  contains  notContains  >  <  >=  <=
          value: Erledigt
```

- `fn`是以下之一：`count`、`countWhere`、`percentWhere`、`sum`、`average`、`median`、`min`、`max`、`earliest`、`latest`、`checked`、`unchecked`、`empty`、`filled`、`unique`。
- `of`只有在`fn`为`count`时才会省略。`where`只允许用于`countWhere`和`percentWhere`，并且在这两种情况下都是必填项。
- 空操作数（`value: ""`）就是为空运算符，与筛选器中的用法完全一致。
- **该值不存在于任何文件中。** 切勿将它写入Frontmatter——它会在每次查询时重新计算，写入的值从第一次更改起就会是错误的。
- 不完整或未知的汇总在读取时会被**丢弃**，而不会被当作错误处理：该列会保持为空，文件仍可正常打开。
- Obsidian不认识这个键，会把该列显示为空。文件仍然有效。

### 选项与颜色

单选/状态/多选列可以携带一个精选的选项列表。每个选项：

```yaml
options:
  - value: Open          # 必填
    color: amber         # 可选的调色板名称（见下文）
    group: Active        # 可选；仅STATUS类型使用——把选项排列为阶段
  - value: Done
    color: green
    group: Closed
```

`color`是一个**调色板名称**，不是CSS颜色。有效名称：`gray`、`teal`、`blue`、`green`、`amber`、`coral`、`purple`、`pink`。未知的颜色会回退到由值本身派生出的颜色。

### 视图类型

`views[i].type`在磁盘上是一个原生的Obsidian类型。仅Plainva支持的渲染方式会被写成`type: table`加上一个`plainva.render`提示，这样Obsidian就会把它们降级显示为一个普通表格：

| 你想要的 | 磁盘上的`type` | `plainva.render` |
|---|---|---|
| 表格 | `table` | — |
| 列表 | `list` | — |
| 画廊 | `cards` | — |
| 看板 | `table` | `board` |
| 日历 | `table` | `calendar` |
| 时间轴 | `table` | `timeline` |

### 筛选

`filters`选择哪些笔记属于这个数据库，并对其加以限定。

**来源条件**决定成员资格：

- 文件夹：`file.folder == "Path/To/Folder"`（相对于仓库；根文件夹是`""`）。
- 标签：`file.hasTag("project")`（不带前导的`#`）。

多个来源就是多个条目而已。完全没有`filters` = 仓库中的每篇笔记。

**属性条件存放在哪里：** 在文件级别，`filters`适用于所有视图。而Plainva会把属性筛选规则按**视图**分别保存在`views[i].filters`中（结构同样是单根的），文件级别只保留来源，这样每个视图就可以独立筛选。这两种写法对Obsidian来说都是合法的；一个工具可以写入其中任意一种。一个在文件级别带有属性条件的旧文件仍然可以正常使用——Plainva会在下一次保存时把这些条件分发到每个视图中。

**属性条件**使用裸属性名和以下运算符：

| 运算符 | 表达式 |
|---|---|
| 等于 | `status == "Done"` |
| 不等于 | `status != "Done"` |
| 包含 | `contains(labels, "urgent")` |
| 不包含 | `!contains(labels, "urgent")` |
| 大于 / 小于 | `priority > "2"`、`priority < "5"` |
| 至少 / 至多 | `priority >= "2"`、`priority <= "5"` |
| 为空 | `status == ""` |
| 不为空 | `status != ""` |

**结构（单根！）：** `and` / `or` / `not`三者之一，其条目是条件字符串——或者一层嵌套的`{and:[...]}` / `{or:[...]}`分组对象（Notion风格的分组）。以下示例组合了一个来源、一个条件和一个OR分组：

```yaml
filters:
  and:
    - 'file.folder == "Projects"'
    - 'status != "Done"'
    - or:
        - 'priority == "1"'
        - 'priority == "2"'
```

### 一个完整的、带注释的`.base`示例

```yaml
filters:
  and:
    - 'file.folder == "Projects"'          # 来源：Projects文件夹中的笔记
properties:
  note.status:                             # 列ID带有note.前缀
    displayName: Status                    # 可选的Obsidian列标签
    plainva:
      input: status
      options:
        - value: Open
          color: amber
          group: Active
        - value: Done
          color: green
          group: Closed
views:
  - type: table                            # 第一个视图：还携带文件级别的键
    name: All projects                     # 每个视图都需要一个名称
    order: [file.name, note.status]        # order使用带note.前缀的id
    plainva:
      fileIconColor: "#2f6f6f"
      newItemFolder: Projects
  - type: table                            # 看板就是原生表格 + 渲染提示
    name: Board
    plainva:
      render: board
      groupBy: status                      # groupBy使用裸键
```

---

## 关联（双向的契约）

关联把笔记彼此链接起来。这是手动编写时最容易出错的部分，因为它横跨**三个**地方。请让这三处保持一致。

1. **值保存在来源笔记的Frontmatter中**，以Wiki链接（或其列表）的形式：

   ```markdown
   ---
   type: Task
   project: "[[Project Alpha]]"
   ---
   ```

2. **来源`.base`声明关联列**（`relationBase` = 目标数据库；`relationLimit: one`表示单个链接）：

   ```yaml
   properties:
     note.project:
       plainva:
         input: relation
         relationBase: Projects.base
         relationLimit: one
   ```

3. **目标`.base`可以用一个计算列展示反向关联。** 它的值**不**保存在任何地方——它们是从来源笔记的链接中派生出来的：

   ```yaml
   properties:
     note.tasks:
       plainva:
         reverseOf:
           base: Tasks.base       # 来源的.base（相对于仓库的路径）
           property: project      # 裸的来源属性键
   ```

### 完整示例：任务 ↔ 项目

**`Tasks.base`**

```yaml
filters:
  and:
    - 'file.folder == "Tasks"'
properties:
  note.status:
    plainva:
      input: status
      options:
        - value: Open
          color: amber
        - value: Done
          color: green
  note.project:
    plainva:
      input: relation
      relationBase: Projects.base
      relationLimit: one
views:
  - type: table
    name: All tasks
    order: [file.name, note.status, note.project]
```

**`Projects.base`**

```yaml
filters:
  and:
    - 'file.folder == "Projects"'
properties:
  note.tasks:
    plainva:
      reverseOf:
        base: Tasks.base
        property: project
views:
  - type: table
    name: All projects
    order: [file.name, note.tasks]
```

**`Tasks/Write proposal.md`**

```markdown
---
type: Task
status: Open
project: "[[Project Alpha]]"
---
# Write proposal
```

**`Projects/Project Alpha.md`**

```markdown
---
type: Project
---
# Project Alpha
```

结果：在`Projects.base`中，**Project Alpha**的计算列`tasks`会列出"Write proposal"，因为那篇任务的`project`字段链接回了它。请注意，`Project Alpha.md`**没有**`tasks:`这个键——反向的一侧是计算出来的，从不存储。

### 关联的禁忌事项

- **不要把反向值写入笔记。** `reverseOf`列是计算得出的。在`Project Alpha.md`中写入一个`tasks:`键是错误的，也无法在往返读写中保留下来。
- **确保链接目标能够解析。** `"[[Project Alpha]]"`必须与一个已存在的笔记名称匹配，否则该链接会显示为断开状态。
- **保持路径相对于仓库**，使用正斜杠，且不带前导的`./`（`Projects.base`、`DB/Projects.base`）。
- **`reverseOf.property`是裸的来源键**（`project`），而不是`note.project`。

### 自关联与子项

对于目标是同一个数据库的关联，让`relationBase`指向这同一个`.base`。要在表格视图中把子项嵌套在父项之下，请把`views[i].plainva.subItemsProperty`设置为裸的父级关联键。循环引用会被正确处理；关闭子项后，行会保持平铺，值仍会保留。

---

## `index.md`（文件夹目录）

`index.md`是一个文件夹目录的保留名称。

- **只有根`index.md`可以携带Frontmatter**，而且只能是`okf_version`——该仓库所遵循的约定版本（目前是`"0.2"`；它标记该仓库为OKF激活状态）。一个仍声明为`"0.1"`的仓库，可以在**设置 → 仓库 → 维护 → OKF 格式 → Bundle 版本 → 升级…** 中被升级；同一步骤也可以从笔记中移除旧的`okf_version`字段。非根目录下的`index.md`必须**不带Frontmatter**——那里的Frontmatter是一种保留名称违规。
- 一个由Plainva**管理**的`index.md`会以标记`<!-- plainva:index generated -->`结尾（一个HTML注释，在阅读模式下不可见）。它的存在意味着Plainva会自动让该文件保持最新。如果你手动编辑这样一个文件，要么保留该标记（并维持生成时的结构），要么有意地移除它，从而永久接管这个文件。
- 生成的列表是形如`* [标题](相对/url) - 描述`的链接区块。

如果你打算手动生成一个文件夹概览，安全的做法是**不要**添加该标记——这样Plainva就永远不会覆盖它。

---

### 关系图视图（`plainva.render: "graph"`）

关系图视图的存储方式与其他每一个非原生视图相同：`type: table`加上渲染提示。它的选项存放在**同一个**`views[i].plainva`命名空间下：

```yaml
views:
  - type: table
    name: Net
    plainva:
      render: graph
      graphEdges: [projekt]        # relation property keys drawn as edges
      graphColorBy: status         # select/status property -> node color
      graphSizeBy: prio            # number property -> node size
      graphShowExternal: true      # include relation targets outside the view
      graphShowIncoming: true      # 来自其他数据库、指向这些条目的关联（例如某个项目的任务）
```

所有关系图选项键都是可选的；未设置时应完全省略。Obsidian会把同一个文件渲染为一张普通表格，并且不能报错。

一个**看板**视图（`plainva.render: "board"`）还可以额外携带`views[i].plainva.boardColumnOrder`——一份分组列键的列表（`__UNGROUPED__`标记无值的列），用于记住手动设定的列顺序。单选/状态看板则改为对属性的`options`重新排序。未设置时省略该键。

### 便签板视图（`plainva.render: "pinboard"`）

便签板的存储方式与其他每一个非原生视图相同：`type: table`加上渲染提示。它的键存放在同一个`views[i].plainva`命名空间下：

```yaml
views:
  - type: table
    name: Pinboard
    plainva:
      render: pinboard
      pinboardOrder:                  # 未固定卡片的手动排序
        - "Notes/Groceries.md"
      pinboardPinned:                 # 已固定；列表顺序 = 分区顺序
        - "Notes/Idea.md"
      pinboardFilterBy: note.labels   # 芯片栏的标签来源；省略即为tags
```

规则：已固定的路径不会在`pinboardOrder`中重复出现。两个列表都不包含的卡片会显示在最上方，按创建时间从新到旧排列。如果某个条目对应的文件已不存在，或已离开来源集合，则会被忽略，并在下一次保存时被清理。当一篇笔记被重命名或移动时，Plainva会自动更新这两个列表中对应的路径；外部工具也必须做到同样的处理。Obsidian会忽略这些键，并将该视图显示为一个表格。

## 不要碰的内容与安全性

- **`.plainva/`** 保存着备份和内部状态。永远不要从中读取程序逻辑，也不要向其中写入内容。
- **`.agent/`** 保存着 Plainva 的 AI 规则、技能和记忆。只有在用户明确要求时才修改，并遵守 `cloud: deny` 与 `web: deny`（见上文的 AI 隐私规则）。
- **未知的键是神圣不可侵犯的。** 当你重写一个`.base`或一篇笔记时，把每一个你不打算更改的键原样带过去。Plainva自身通过内部的原始副本来保留未知的`.base`键；第三方的写入程序也应该这样做（解析→只更改你想更改的内容→序列化）。
- **值在笔记中改变，而不是在`.base`中。** 要设置一个单元格的值，请编辑笔记的Frontmatter。`.base`只决定展示哪些笔记和哪些列。
- **不要在`.base`中添加**`filters` / `formulas` / `properties` / `summaries` / `views`之外的顶层键。
- **编码：** UTF-8。新文件：LF换行符，不带BOM。已经使用CRLF换行符或带有BOM的笔记或文本文件会保留它们——Plainva不会改动，工具也不应改动。唯一的例外是`.base`：每当它的配置发生变化，Plainva都会以LF换行符、不带BOM重新写入。仅由回车符（CR）构成的换行符（旧版Mac文件）可以读取，但不会保留：Plainva会在第一次修改这样的文件时用LF保存它。

## 另请参阅

- [笔记与Markdown](Notes_and_Markdown.md)——从"在应用中手动书写"这个角度看待同样的内容
- [数据库（.base）](Databases_Base.md)——面向日常使用讲解的数据库
- [OKF](OKF.md)——`type`、bundle 版本、OKF 0.2的可信度字段、index.md与仓库转换

## 顶部色条 / 图标 / 标签 · 整篇笔记

可按色条、图标、整篇笔记的标签或便笺板配置的标签属性筛选。标签精确匹配：#work不会匹配#workshop或#work/child。正文和frontmatter中的标签会合并。即使没有结果，可选值仍来自完整数据源；未知的已保存图标名称会保留。

```yaml
filters:
  and:
    - file.folder == "Notes"
views:
  - type: table
    name: Example
    filters:
      and:
        - 'note.plainva.header_color == "#2a7f7b"'
        - 'note.plainva.icon == "lucide:pin"'
        - 'file.tags.contains("#work")'
```

- `不包含`: `!file.tags.contains("#work")`
- `为空`: `file.tags.isEmpty()`
- `不为空`: `!file.tags.isEmpty()`

<!-- planner-capture-2026-09-20 -->
## 任务属性：时间、优先级、提醒、状态

- **截止时间。** 任务的截止属性——也就是数据库中的日期列，在中文 Vault 中是`截止日期`——可以带有时间：`截止日期: 2026-09-21T14:00`。无论该列的类型是什么，Plainva 都会读取其中的时间；仅有日期（`2026-09-21`）和午夜（`T00:00`）都表示“无时间”。Plainva 新建的任务数据库会将该列的类型设为日期和时间；较旧的数据库会保留纯日期列，直到你接受一次性的切换提示。对于 Google、Microsoft 和 CalDAV，任务仍然只携带日期部分。
- **优先级。** 一个选择列，其名称在 Plainva 支持的十种语言中的某一种里表示“优先级”(`priority`, `priorität`, `prioridad`, `priorité`, `priorità`, `優先度`, `prioriteit`, `priorytet`, `prioridade`, `优先级`)。等级取决于选项的位置：第一个 = 高，第二个 = 中，第三个 = 低；空 = 无。选项的具体措辞由你决定。
- **提醒例外。** `remind: off`会关闭单个任务的提醒；`remind: 30`会在其时间前 30 分钟提醒（只有带时间的任务才有意义）。没有该属性时，将使用设置中的默认值。
- **复选框状态。** `- [ ]`未完成，`- [x]`已完成，`- [/]`进行中，`- [-]`已取消。进行中算作未完成，已取消算作已完成；已取消的子任务会从`file.tasks`计数中移出。只有当你选择**设置状态**时，Plainva 才会写入`[/]`和`[-]`。
- **复选框上的优先级标记。** 读取：🔺 ⏫（高）、🔼（中）、🔽 ⏬（低）。写入：⏫、🔼 或 🔽，放在第一个日期字段之前。

<!-- journal-2026-09-20 -->
## 日志条目

- **位置。** 位于日记的一个标题下方，该标题的文字是仓库的日志标题（设置**日志标题**，默认值为`Journal`）；标题的级别（`#`到`######`）无关紧要。该区段在笔记顶层的下一个标题处结束。代码块和HTML注释内部的行不算条目。
- **书写形式。** `- HH:mm 文字`——设备的 24 小时制本地时间，一个空格，然后是文字。同一条目的后续行是延续行，缩进对齐到文字处。任务条目会在时间前带上复选框：`- [ ] HH:mm 文字`。
- **同样可以读取。** `HH:mm:ss`、个位数的小时（`9:05`）、项目符号`*`和`+`、每一种复选框状态（`[ ]`、`[x]`、`[/]`、`[-]`），以及条目之间带空行的列表。没有时间的列表行不算条目，会被保留不动。
- **顺序。** 新条目会追加在该区段末尾、结尾空行之前；列表会保留笔记已经使用的项目符号和间距。缺失的标题会以配置的文字作为`## Journal`添加到笔记末尾，间隔一个空行。已有的行都不会被重新格式化；行尾（LF或CRLF）和Frontmatter保持原样。
- **合并。** 当两台设备都在同一区段追加内容时，同步会按时间合并条目——是整条条目，而不是单独的行；相同的行只保留一份，时间相同时本地的一份排在前面。这同样适用于两台设备都创建了这篇笔记的情况。其他任何差异仍然按以往一样算作冲突。
- **设置。** `journalHeading`是仓库设置配置文件的一部分，与日记的文件夹和格式并列，这样每台设备读取到的都是同一个标题。
