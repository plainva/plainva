/**
 * The forms a copy in Plainva must give back as written (issue #209): every
 * block the live preview draws, the inline marks it hides, and the shapes the
 * report named — headings, lists with indented sub-items. Shared by the
 * round-trip tests of both shells and the E2E.
 */
export const COPY_CORPUS: Record<string, string> = {
  "headings": "# One\n\n## Two **bold**\n\n### Three [[Note]]\n\n###### Six",
  "setext heading": "Title\n=====\n\nSub\n---",
  "nested mixed list": "- Top\n  - Child\n    1. One\n    2. Two\n       - Deep\n- Second\n\n  A paragraph of the second item.\n\n  ```js\n  const x = 1;\n  ```",
  "tab-indented list": "- a\n\t- b\n\t\t- c\n* star\n+ plus",
  "ordered from seven": "7. seven\n8. eight\n   1) inner",
  "tasks of every state": "- [ ] open\n- [x] done\n- [X] done too\n- [/] in progress\n- [-] cancelled\n  - [ ] nested *task*",
  "wiki links and embeds": "See [[Note]], [[Note|alias]], [[Note#Head|h]], [[Note#^block]] and ![[Picture.png]] or ![[Other note]].",
  "markdown links": "[site](https://example.com) and [inner](notes/a%20b.md) and <https://auto.test> and https://bare.test",
  "inline marks": "**bold** *it* _it_ ***both*** ~~strike~~ ==mark== `code` \\*escaped\\* a<br>b",
  "table": "| Name | Value |\n| :--- | ---: |\n| **a** | [[b]] |\n| `c\\|d` | e |",
  "fenced code": "```python\n# not a heading\n- not a list\n**not bold**\n```\n\n~~~\ntilde\n~~~",
  "indented code": "    indented code\n    - kept",
  "footnotes": "Text with a note[^1] and another[^long].\n\n[^1]: The note.\n[^long]: A longer one\n    with a second line.",
  "callout": "> [!note] Title\n> Body with **bold**\n> - list in callout\n>   - sub\n\n> [!warning]- Folded\n> hidden",
  "quote": "> one\n> > nested\n> back",
  "comments": "Visible %%hidden%% text\n\n%%\nblock comment\n%%\n\n<!-- html comment -->",
  "math": "Inline $E=mc^2$ and\n\n$$\nx^2\n$$",
  "html": "<div align=\"center\">raw <b>html</b></div>\n\n<details><summary>s</summary>d</details>",
  "rules and breaks": "line one  \nline two\\\nline three\n\n---\n\n***\n\n___",
  "tags and properties-like": "#tag #nested/tag\n\n---\nnot: properties\n---",
  "unicode and spaces": "Ümläute 😀 中文 عربى\n\n\ttab start   trailing   \n\n\n\nafter blanks",
  "references": "[ref link][r] and ![img][i]\n\n[r]: https://example.com \"Title\"\n[i]: pic.png",
};
