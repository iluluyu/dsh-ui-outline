<p align="right"><a href="README.md">简体中文</a> · <a href="README.en.md">English</a></p>

# dsh-ui-outline

**Long conversations, without the scrolling.** Place the rail your way, keep it in narrow columns, search instantly with ⌘F.

A turn navigation rail and conversation search for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).

<p align="center"><img src="https://raw.githubusercontent.com/iluluyu/dsh-ui-outline/main/docs/img/board-en.webp" width="880" alt="Real UI board: turn rail with a glass preview card, the three materials, and ⌘F search results"></p>

[Features](#features) · [Install](#install) · [Settings](#settings)

## Features

- **Turn rail** — dock it left or right, with compact, loose, or custom tick spacing. A wide magnetic hit strip means clicks and drags both glide; long sessions scroll inside the rail.
- **Hover preview** — brush a tick to see that turn's prompt and response. The wheel steps turn by turn while **the conversation stays completely still**; click or press Enter to land with a flash.
- **Turn bookmarks** — click the bookmark in the top-right corner of a preview to save or remove it. A saved turn has a filled bookmark on its card and a distinct dot beside its rail tick. Bookmarks stay in the current browser.
- **Stays in narrow columns** — the rail stays visible when split view or a sidebar narrows the conversation. To hide it, turn off **Show in narrow columns** in Outline settings.
- **⌘F search** — a Spotlight-style bar that grows into a result card along the same corner radius. Whitespace AND, `"exact phrases"`, `-exclusions`, highlighted hits, full keyboard control (`↑` `↓` `↵` `esc`), and every answer step indexed — not just the last one.

<p align="center"><img src="https://raw.githubusercontent.com/iluluyu/dsh-ui-outline/main/docs/img/loop-rail-en.gif" width="460" alt="Wheel stepping: the cursor and preview move, the conversation stays put"></p>
<p align="center"><sub>Wheel stepping · conversation stays put</sub></p>

<p align="center"><img src="https://raw.githubusercontent.com/iluluyu/dsh-ui-outline/main/docs/img/loop-search-en.gif" width="760" alt="⌘F search with highlighted hits"></p>
<p align="center"><sub>⌘F · hits as you type</sub></p>

<details>
<summary><b>Query syntax and details</b></summary>

| Input | Meaning |
| --- | --- |
| `preview card` | Multiple words are ANDed; each may hit a different step of the same turn |
| `"preview card height"` | Exact phrase, inside a single field |
| `-draft` / `-"foo bar"` | Exclude a word / exclude a phrase |
| `预览卡高度` | Pure CJK input (≥3 chars) tolerates 1–2 inserted characters, so it still finds `预览卡的高度` |

- Normalization: NFKC, zero-width removal, case folding. Mixed-script words stay whole.
- Every assistant step is indexed separately, so tool output and error text are searchable too; background sliced builds keep typing smooth.
- Results read in document order, showing the 50 nearest to where you are reading, with the exact total in the footer.

</details>

## Install

Outline targets the public APIs in the DSH 0.2.2 series. It does not gate installation or startup on the host version number. Newer hosts that keep those APIs can run the same plugin.

**npm release**

```sh
dsh plugin --profile web add dsh-ui-outline
```

**Latest GitHub commit**

```sh
dsh plugin --profile web add github:iluluyu/dsh-ui-outline
```

Restart `dsh web` after installation, then reload the page.

<details>
<summary><b>Local path and uninstall</b></summary>

```sh
dsh plugin --profile web add .   # run from the plugin directory; relative paths resolve from the invoking directory
dsh plugin --profile web add file:/absolute/path/to/plugin
dsh plugin --profile web remove dsh-ui-outline
```

</details>

## Settings

Open **Plugins → dsh-ui-outline**; every option applies live.

| Setting | Options and defaults |
| --- | --- |
| Side | Left / Right; defaults to Right |
| Material | Native / Frosted (default) / Liquid |
| Show in narrow columns | On / Off; defaults to On |
| Mark spacing | Compact / Loose / Custom (10–36px); defaults to Compact |

<details>
<summary><b>Material parameters</b></summary>

The preview and search panel default to **Frosted / Standard** (transparency **80**, blur radius **6**). Choose Native if you prefer no backdrop blur. The Liquid standard preset is **75** / **4**. Saved choices and custom values are preserved; the old None option maps to Native.

</details>

## License

MIT © iluluyu
