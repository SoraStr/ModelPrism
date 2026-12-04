# ModelPrism 棱镜 —「光谱玻璃 Spectral Glass」改版设计规范

- 日期：2026-12-04
- 适用仓库：`ModelPrism`（原 HuePrintWeb 公开无状态 Web 版；Cloudflare Workers + Static Assets）
- 设计范围：全站 Web UI 改版——品牌与顶栏、设计 token、通用组件、简易模式、专业验真、专业对比、指纹库、设置与关于弹窗、响应式与动效、全站文案改名
- 配套文件：`src/web/styles/tokens.css`（与定稿逐字节一致，sha256 `61b896c9…8e36b`）。下文提到的 `final/tokens.css` 即此文件
- 方向来源：四个候选方向（光学台 / 展厅 / 光谱玻璃 / 光谱仪）经三视角评审后，由用户选定**光谱玻璃**

## 阅读说明

- 正文是设计阶段定稿的**英文实现契约**，按 `src/web` 的真实文件组织（章节 A–K），保留原文以便色值、选择器、文案逐字可查。
- 第 0 章列出五条不可破坏的规则；第 K 章是验收清单。
- 实现阶段相对本规范有意偏离的几处，见下方「实现偏离记录」。

## 实现偏离记录（2026-12-04）

| 规范条目 | 实际实现 | 原因 |
|---|---|---|
| I2 保留主题名「暗房 / 样张纸 / Darkroom / Proof Paper」 | 全部退役，改为「深色 / 浅色」「Dark / Light」 | 品牌改名后旧主题名不再成立，用户要求统一 |
| I4 首页新标题 | 沿用用户看过的样稿原文；其后用户指定改为 `["你所用的模型是它", "「自己」", "吗？"]`，英文同步为 `["Is the model you're using really", "“itself”", "?"]` | 样稿文案已经过用户确认，随后按用户新指定的中英文案调整 |
| C1 首页标题强调方式（`.spec-ul` 彩色下划线） | 去掉下划线，改为强调括号：中文 `「」` 加粗并取光谱两端色（`--spec-1` / `--spec-7`），英文 `“”` 仅加粗；两语文案一字未改。中文系统字体最重只有 Semibold，`font-weight` 无法加粗括号，改用 `-webkit-text-stroke: 0.04em` 补足 | 用户要求 |
| H3 离线状态 | 不实现；`common.offline`、`common.resumeBtn` 两个键不存在 | 避免跨文件协调风险，收益不足 |
| C7 页脚两个键 `colophonCredit` / `colophonLicense` | 合并为一个键 `common.colophon`，页脚为 logo + 该句 + `rgb100_v1` | 简易模式与指纹库共用一句署名，去掉重复品牌名 |
| G2 主题顺序 系统 / 深色 / 浅色 | 系统 / 浅色 / 深色 | 与样稿一致 |
| `results.partialWarn` | 仅在有效率低于 80% 时显示 | 避免高有效率时误报警 |
| 「最终参考样稿」阶段 | 跳过，直接以本规范 + 玻璃样稿为实现目标 | 用户要求直接动仓库，不设检查点 |
| C 色彩 DNA 区块 | 标题改为披露按钮（`.dna-toggle`，尾部箭头沿用 `details.adv` 的 `--ico-chev` 与旋转约定），整块可折叠且默认折叠；说明文字、列头、图例与行区一起收起，行保持挂载以便保留 3D 筛选与「全部探针」按钮。仅作用于「色彩 DNA 对照」（专业验真结果与简易报告），对比视图与指纹库弹窗不变 | 用户要求 |
| C 验真结果页区块顺序 | 「色彩 DNA 对照」移到页面末尾，顺序为：结论卡 → 最近邻 Top-5 / 距离读数 → 深度检视 → 色彩 DNA 对照；简易报告证据框内的顺序不变 | 用户要求 |
| I4 关于弹窗副标题与致谢 | `brandSubtitle` 改为「改良自影色舞 HuePrint 色彩指纹方法的模型验真工具」（英文同步为 improved from）；关于弹窗在其下新增两行 `settings.aboutOriginRepo`「原仓库：SoraStr/HuePrintWeb」与 `settings.aboutCredit`「ModelTrace 制作组在此感谢该方法原作者 Kirarin。」 | 用户要求 |
| C 核验清单四种状态（实锤检出 / 存在迹象 / 未发现异常 / 提示说明） | 增加第五种 `inconclusive`（无法判断 / Inconclusive，info 色调） | 探测全部失败、已检模型全是盲测或对比未取得结果时没有可判定证据，报「未发现异常」会误导用户 |
| I4 首页眉标与页脚署名文案 | `easy.hero.eyebrow` 中文「基于影色舞 HuePrint 色彩指纹方法」→「改良自影色舞 HuePrint 色彩指纹方法」，英文 `Based on…` → `Improved from…`；`common.colophon` 中文「…的公开部署版…」→「…的第三方公开部署版…」，英文 `the public deployment` → `a third-party public deployment` | 用户要求 |
| I3 `wrangler.jsonc` worker 名（列为不可改） | 由 `hueprint-web` 改为 `modelprism` | 用户要求。`workers.dev` 子域随之改变，下次 `wrangler deploy` 会新建一个 Worker，旧的 `hueprint-web` 需另行删除 |

---

# ModelPrism 棱镜 — "Spectral Glass" implementation spec (final)

Design direction: **光谱玻璃 Spectral Glass** (chosen by the user). This document is the
contract the engineering team implements. It is organised by the real files in
`src/web`, because each engineer owns different files and will work in parallel.

Companion file: `final/tokens.css` — drop it over `src/web/styles/tokens.css` verbatim.
Everything below refers to token names defined there.

---

## 0. How to use this document

### 0.1 The five rules nothing may break

1. **Data colour fidelity.** A measured swatch sits only on a chroma-0 surface
   (`--panel`, `--raised`, `--sunken`, `--data`, `--chrome`, `--tip-bg`). No gradient,
   aurora, tint, filter, blend mode, opacity or shadow ever sits behind or under a swatch.
   Swatches are flat discrete chips with square-ish corners (`--r-chip` 3 px, `--r-band` 4 px)
   and a 1 px neutral edge (`--swatch-ring`). Nothing else.
2. **No translucency over content.** There is **no `backdrop-filter` anywhere** in the final
   system. The sticky header, every dialog and the loupe are opaque, so a measured colour can
   never be seen through a filter. The glass character comes from layered soft shadows,
   hairline edges and the spectrum motif.
3. **Verdict semantics.** Exactly three tones (ok / warn / bad) plus a hue-less info tone.
   Every use pairs the tone with an icon (`--ico-*`) or a word. Distance zones use the solid
   shape glyphs (`--glyph-ok` ● / `--glyph-warn` ▲ / `--glyph-bad` ■) plus a number, so
   nothing in the system is colour-only.
4. **Brand vs data.** Brand colour is always a smooth gradient or the single accent fill
   (`--accent`, hue 268 — deliberately far from the verdict hues 152 / 66 / 25). The spectrum
   appears in exactly five places: the logo, the Easy hero illustration, the hero eyebrow dot, the hero headline underline,
   and the progress fill. Never next to a swatch, never in the top colour bar.
5. **Contrast.** `--line` is the control border and clears 3:1 against `--panel`, `--bg` and
   `--sunken` in both themes (light 3.62 / 3.33 / 3.26, dark 3.47 / 3.88 / 3.69). Text is
   ≥ 4.5:1; placeholders use `--placeholder` (= `--ink-3`, 5.07:1 light / 5.61:1 dark).
   `--line-2` is the decorative hairline and is exempt.

### 0.2 Ownership map

| Real file | Spec section | Notes |
| --- | --- | --- |
| `src/web/styles/tokens.css` | A1 | replaced wholesale by `final/tokens.css` |
| `src/web/main.tsx` | A2 | two font imports added |
| `src/web/styles/base.css` | A3 | rewritten |
| `src/web/index.html` | A4 | title + favicon |
| `src/web/App.tsx` | A5, B3, B4 | theme, loupe, notices, document title |
| `public/theme-init.js` | A5 | **no change** |
| `src/web/styles/chrome.css` + `components/Header.tsx` | B1–B3 | header, colour bar, loupe |
| `src/web/styles/primitives.css` | B5 | buttons, inputs, segmented, badges, dialog shell |
| `src/web/styles/easy.css` + `EasyWizardView.tsx`, `EasyStepCards.tsx`, `EasyReportView.tsx` | C | Easy Mode |
| `src/web/styles/check.css` + `CheckView.tsx`, `ProofSheet.tsx`, `ColorDnaStrip.tsx`, `MatchRanking.tsx`, `TechnicalDrawer.tsx`, `SwatchBook.tsx`, `RgbCubeCanvas.tsx` | D | Expert Check |
| **new** `src/web/styles/compare.css` + `CompareView.tsx` | E | Expert Compare |
| `src/web/styles/library.css` + `LibraryView.tsx` | F1 | library page |
| `src/web/styles/dialogs.css` + `components/Dialogs.tsx` | F2, F3, G | inspector, enroll, settings, About |
| `src/web/i18n/webI18n.ts` | I | every string change |
| all CSS files | H | responsive + motion |

`main.tsx` imports the stylesheets in a fixed order. Adding `compare.css` means inserting
`import "./styles/compare.css";` **after** `check.css` and **before** `library.css`.

### 0.3 What changed relative to the glass mockups (the ten fixes)

| # | Problem in the glass files | Final decision | Where |
| --- | --- | --- | --- |
| 1 | `--overlay` 72 % + `saturate(1.6) blur(20px)` header; settings dialog `saturate(1.6) blur(40px)` | **Opaque** `--chrome` / `--panel`; zero `backdrop-filter`; flat scrim | A1, B2, B4, B5 |
| 2 | No `@media (forced-colors)` block; all edges were inset box-shadows | Every ring control also reserves a 1 px transparent border; real forced-colors blocks set it to `CanvasText`; data keeps `forced-color-adjust: none` | A3, B5, D3 |
| 3 | Reduced motion only shortened durations | Keep `base.css`'s blanket `animation: none` / `transition: none`; add `scroll-behavior: auto`; give every looping effect a static equivalent | A3, H2 |
| 4 | Control borders 1.40:1 light / 1.57:1 dark | `--line` = `#86868b` (3.62:1) light / `#6e6e73` (3.47:1) dark; `--line-2` becomes the hairline | A1 |
| 5 | Verdict and ruler zones could read as colour-only | Icon + label everywhere; zone glyphs ● ▲ ■ beside every distance value and in the ruler legend | A1, B5, D3, D4 |
| 6 | Bands 9 px, slots 7 px, signature cells 4 px — too close to chrome radii | `--r-band` 4 px, `--r-chip` 3 px, signature cell 3 px, colour-bar cells 0 px | A1, D4, B3 |
| 7 | Report summary was a large red wash | Neutral `--panel` surface, 4 px tone edge on the left, tone badge for the verdict | C7 |
| 8 | Dark theme thumbnail low-contrast on the dialog | Every thumbnail gets a 1 px `--line` frame; dark thumbnail internals lifted | G2 |
| 9 | Only running / idle / notices were specified | empty, running, partial, error, offline for Easy **and** Expert, plus notices | C6, D7 |
| 10 | Compare, inspector, enroll, Easy steps 2–3, Expert idle, Expert on a phone were not mocked | Specified at the same level of detail as the mocked screens | C4, C5, D3, D8, E, F2, F3 |

### 0.4 Order of work

1. Foundations (A) — everything else depends on the tokens being in place.
2. Primitives (B5) and chrome (B1–B4) — they unblock every screen.
3. Screens in parallel: C (Easy), D (Check), E (Compare), F (Library), G (Settings).
4. Copy (I) can land at any time; it is additive except for the renames in I1.
5. Responsive + motion (H) is a per-file pass, not a separate phase.

---

## A. Foundations

### A1 `src/web/styles/tokens.css`

Replace the file with `final/tokens.css` **verbatim**. Do not edit it per-screen; if a screen
needs a new value, add a token in a review with the foundations owner.

**Token contract.** Component CSS may only use these names. Raw hex is allowed in exactly two
places: measured data colours (they come from data, never from CSS) and the logo SVG.

*Surfaces*: `--bg`, `--bg-deep`, `--panel`, `--raised`, `--sunken`, `--data`, `--chrome`,
`--tip-bg`, `--scrim`, `--overlay`, `--overlay-strong`.
*Lines*: `--line` (control border, 3:1), `--line-2` / `--line-hair` (divider), `--line-strong`.
*Ink*: `--ink`, `--ink-2`, `--ink-3`, `--ink-4` (disabled only), `--placeholder`, `--ink-inv`.
*Brand*: `--accent`, `--accent-hover`, `--accent-press`, `--accent-ink`, `--accent-text`,
`--accent-soft`, `--accent-line`, `--focus-color`, `--focus-ring`.
*Verdict*: `--ok`, `--ok-text`, `--ok-soft`, `--ok-line` (same four for `warn`, `bad`),
`--info`, `--info-text`, `--info-soft`, `--info-line`.
*Data*: `--swatch-ring`, `--hatch`.
*Elevation*: `--shadow-0` … `--shadow-3`, `--shadow-float`, `--shadow-accent`.
*Type / space / radii / layout / motion*: the `--fs-*`, `--lh-*`, `--fw-*`, `--s-*`, `--r-*`,
`--header-h`, `--rail`, `--page-max`, `--gutter`, `--ctl-h`, `--ctl-h-sm`, `--band`,
`--rowpad`, `--slot-gap`, `--swatch-gap`, `--ruler-h`, `--bar-h`, `--dur-*`, `--ease-*` scales.
*Icons*: `--ico-ok`, `--ico-warn`, `--ico-bad`, `--ico-info`, `--ico-chev`, `--ico-diamond`,
`--ico-play`, `--ico-offline`, and the solid zone glyphs `--glyph-ok`, `--glyph-warn`, `--glyph-bad`.

**Legacy aliases kept working** (used by the current CSS and by inline styles in TSX):
`--bg --panel --raise --line --line-2 --ink --ink-2 --ink-3 --ink-inv --hatch --ok --warn --bad
--r --rail --band --rowpad --ease --f-sans --f-mono --backdrop-scrim --shadow-float`, plus
`--ring --glass --bg-2 --accent-2 --aurora-a/b/c --spectrum-diag --bg-window --bg-card
--bg-secondary --bg-tertiary --bg-input --border-hairline --border-strong --text-primary
--text-secondary --text-tertiary`. `--glass` now resolves to the **opaque** `--chrome`.

**Root attributes** (all already written by `theme-init.js` / `App.tsx`, no change):
`html[data-labels="hover|always"]`, `html[data-density="comfy|compact"]`,
`html[data-colorbar="on|off"]`.

**Theme mechanism — four paths, no JS change required.**

| Path | Selector in tokens.css |
| --- | --- |
| default | `:root` |
| system dark | `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]):not(:has(> head > meta[name="color-scheme"][content="light"])) … }` |
| explicit `data-theme` | `:root[data-theme="dark"]`, `:root[data-theme="light"]` |
| the app's existing meta override | `:root:not([data-theme="light"]):has(> head > meta[name="color-scheme"][content="dark"])` and the `content="light"` twin |

Precedence: `data-theme` > `meta` > system > light. `syncThemeMeta` in `App.tsx` writes
`light dark` for "system", `dark` or `light` for an override, which is exactly what these
selectors expect. **Recommended (optional, one line):** also set
`document.documentElement.dataset.theme = next === "system" ? "" : next` in `syncThemeMeta`
so the resolved theme is inspectable in devtools. Never remove the meta write.

**Canvas-critical tokens.** `RgbCubeCanvas.tsx` reads `--line`, `--ink` and `--ink-3` with
`getComputedStyle` and paints them on a `<canvas>`. All three are **literal hex in every block
of tokens.css**, including the forced-colors block (where they stay hex on purpose: CSS borders
are forced to `CanvasText` by the user agent anyway, and the canvas keeps painting).
Do not "clean up" those three values.

**Density.** `:root[data-density="compact"]` shrinks `--fs-body` 14, `--fs-body-sm` 13,
`--fs-display` 54, `--ctl-h` 38, `--ctl-h-sm` 30, `--band` 20, `--rowpad` 6, `--slot-gap` 2,
`--gutter` 16, `--ruler-h` 54, `--s-6` 20, `--s-8` 26. Nothing else may be hard-coded against
density; every rule that needs to change must read one of these tokens.

**`prefers-contrast: more`** raises `--line` to `#6b6b70` / `#8e8e93`, `--line-2` to
`#c6c6ca` / `#4b4c4f`, `--ink-3` to `#55555a` / `#b4b4b9` and strengthens `--swatch-ring`.

### A2 Font loading — `src/web/main.tsx`

**Verified state today:** there is no `@font-face` and no `@fontsource` import anywhere in
`src/web`; the two packages are installed but never loaded, so the app currently renders in
system fonts. Add the imports **before** `./styles/tokens.css`:

```ts
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./styles/tokens.css";
```

* Do **not** import `@fontsource-variable/inter/opsz.css`: the opsz axis costs about 25 KB and the
  display cut is not needed (the score numeral uses weight 600 + `tabular-nums` + `-0.045em`).
* No other font package. Chinese uses the system stack in `--f-sans`
  (PingFang SC → Hiragino Sans GB → Microsoft YaHei UI → Noto Sans SC → Source Han Sans SC).
* `base.css` must not contain a `file://` `@font-face` block.
* CSP `font-src 'self'` is satisfied: `@fontsource-variable` ships the woff2 files inside the bundle.

### A3 `src/web/styles/base.css` (rewrite)

Keep the reset and the data-swatch exemption; replace everything else with the following.

```css
*,
*::before,
*::after { box-sizing: border-box; }

html { -webkit-text-size-adjust: 100%; scrollbar-width: thin; scrollbar-color: var(--line) transparent; }

html,
body { margin: 0; padding: 0; background: var(--bg); color: var(--ink); }

body {
  font: var(--fw-body) var(--fs-body) / var(--lh-body) var(--f-sans);
  -webkit-font-smoothing: antialiased;
  text-wrap: pretty;
  transition: background-color var(--dur-2) var(--ease), color var(--dur-2) var(--ease);
}

h1, h2, h3, h4 { text-wrap: balance; margin: 0; }
p { margin: 0; }

button, input, select, textarea { font: inherit; color: inherit; }
button { cursor: pointer; }

code, .mono { font-family: var(--f-mono); font-variant-numeric: tabular-nums; }
.tabular { font-variant-numeric: tabular-nums; }

/* inline model IDs inside prose (renderMidifiedText) */
code.mid { font-size: 0.92em; letter-spacing: -0.01em; color: var(--ink); }

::placeholder { color: var(--placeholder); opacity: 1; }
::selection { background: var(--accent-soft); color: var(--ink); }

:focus-visible { outline: 2px solid var(--focus-color); outline-offset: 2px; }

[hidden] { display: none !important; }

.sr-only {
  position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
  overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0;
}

/* --- Data swatches keep their true measured colour in Windows forced colors --- */
.colorbar i, .band i, .slot.on, .sig i, .chip .c, .tip i, .swatch-data,
.cube-pt, .acq-c.on, .thumb-c { forced-color-adjust: none; }

/* --- Every control that draws its edge as an inset ring reserves a real 1px
       border, so Windows forced colors (which drop box-shadow) still shows a
       boundary without a layout shift. --- */
.btn, .in, .seg, .chips button, .chip-btn, .mode, .easy-card, .easy-step-btn,
.switch, .pill-filter, .badge, .easy-pill, .stamp, .proto, .notice-bar,
.app-dialog, .dlg-cli, .stepper, .thumb, .lm, .rk-cards .rk, .easy-model-row,
.easy-discovery-box, .easy-budget, .easy-check-item, .easy-model-card, .empty {
  border: 1px solid transparent;
}

@media (forced-colors: active) {
  .btn, .in, .seg, .chips button, .chip-btn, .mode, .easy-card, .easy-step-btn,
  .switch, .pill-filter, .badge, .easy-pill, .stamp, .proto, .notice-bar,
  .app-dialog, .dlg-cli, .stepper, .thumb, .lm, .rk-cards .rk, .easy-model-row,
  .easy-discovery-box, .easy-budget, .easy-check-item, .easy-model-card, .empty {
    border-color: CanvasText;
  }
  .seg button[aria-pressed="true"],
  .nav button[aria-current="page"],
  .mode-switch button[aria-pressed="true"],
  .chips button[aria-pressed="true"],
  .pill-filter[aria-pressed="true"],
  .demo[aria-pressed="true"],
  .easy-card.is-selected,
  .mode:has(input:checked),
  .switch:checked {
    forced-color-adjust: none;
    background: Highlight;
    color: HighlightText;
    border-color: Highlight;
  }
  .band, .sig, .slot.on, .tip i, .colorbar i { outline: 1px solid CanvasText; }
  .ruler .z { border: 1px solid GrayText; }
  .ruler .pin, .rk .sc::after, .dist .bar i { forced-color-adjust: none; background: CanvasText; }
  :focus-visible { outline: 3px solid Highlight; outline-offset: 2px; }
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation: none !important;        /* already in base.css — keep it, do not weaken it */
    transition: none !important;       /* already in base.css */
    scroll-behavior: auto !important;  /* the only addition */
  }
}
```

Notes for the implementer:

* The current `base.css` sets `body { font: 400 14px / 1.55 }`; the new body is 15 px / 1.65.
  Anything that hard-codes 14 px in a component must move to `--fs-body-sm` or `--fs-small`.
* `.swatch-inline i` (probe-log table) keeps its own 14 px box; give it
  `border-radius: var(--r-chip)` and `box-shadow: var(--swatch-ring)` instead of `border`.
* Do **not** replace `base.css`'s blanket `animation: none` / `transition: none` with a
  duration-shortening variant, and do not add a second reduced-motion block anywhere. The existing
  rule is the strongest form of the requirement, and it is safe here: `stampIn`, `rise` and `ink`
  (`check.css:288-620`) only declare a `from` state, so with the animation removed every element
  renders at its base `opacity: 1` — nothing disappears.
* What the blanket rule does **not** do is preserve meaning, so every looping effect needs a static
  equivalent: `.stamp.live::before` (`blink 1s steps(2) infinite`, `check.css:275-283`) must remain
  a visible dot; the `.prog-fill::after` shimmer (`easy.css:521`) must not be the only progress cue;
  the new `.acq-c.fly` in-flight cell must read as in-flight without its pulse (border + legend, D3).

### A4 `src/web/index.html`

```html
<html lang="zh-CN" data-labels="hover" data-density="comfy" data-colorbar="on">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="light dark" />
    <script src="/theme-init.js"></script>
    <title>ModelPrism 棱镜 — 基于影色舞 HuePrint 色彩指纹方法的模型验真工具</title>
    <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%2032%2032'%3E%3Crect%20width='32'%20height='32'%20rx='7'%20fill='%2316171c'/%3E%3Cdefs%3E%3ClinearGradient%20id='g'%20x1='0'%20y1='0'%20x2='.62'%20y2='1'%3E%3Cstop%20offset='0'%20stop-color='%23474a54'/%3E%3Cstop%20offset='1'%20stop-color='%2315161b'/%3E%3C/linearGradient%3E%3ClinearGradient%20id='s'%20x1='0'%20y1='0'%20x2='0'%20y2='1'%3E%3Cstop%20offset='.08'%20stop-color='%23FF4F6D'/%3E%3Cstop%20offset='.24'%20stop-color='%23FF9A3D'/%3E%3Cstop%20offset='.4'%20stop-color='%23FFD84A'/%3E%3Cstop%20offset='.56'%20stop-color='%233FD68D'/%3E%3Cstop%20offset='.72'%20stop-color='%2336B8F2'/%3E%3Cstop%20offset='.86'%20stop-color='%235B6CFF'/%3E%3Cstop%20offset='1'%20stop-color='%239A5BFF'/%3E%3C/linearGradient%3E%3Cmask%20id='m'%20maskUnits='userSpaceOnUse'%20x='0'%20y='0'%20width='32'%20height='32'%3E%3Cpath%20d='M16%204.4%2028.4%2026.2H3.6z'%20fill='%23fff'%20stroke='%23fff'%20stroke-width='3'%20stroke-linejoin='round'/%3E%3C/mask%3E%3C/defs%3E%3Cg%20mask='url(%23m)'%3E%3Cpath%20d='M16%200%200%2030h20.5z'%20fill='url(%23g)'/%3E%3Cpath%20d='M16%200%2020.5%2030H32V0z'%20fill='url(%23s)'/%3E%3Cpath%20d='M16%202.6%2020.3%2028'%20stroke='%23fff'%20stroke-opacity='.5'%20stroke-width='.8'/%3E%3C/g%3E%3C/svg%3E" />
  </head>
```

* The `<meta name="color-scheme">`, the `data-*` defaults and the `theme-init.js` script tag stay
  exactly as they are.
* The favicon is the brand mark with the tile baked in (see B1 for the drawing). It is a
  `data:` URI so no extra asset is added to the Worker bundle.

### A5 `src/web/App.tsx` and `public/theme-init.js`

**`theme-init.js` — no change.** It reads `color-scheme`, `hp-labels`, `hp-density`,
`hp-colorbar` from `localStorage`; those keys must not be renamed (see I3).

**`App.tsx` changes:**

1. `document.title` effect (currently lines ~250–257) becomes:
   ```ts
   document.title =
     locale === "zh-CN"
       ? "ModelPrism 棱镜 — 基于影色舞 HuePrint 色彩指纹方法的模型验真工具"
       : "ModelPrism — Model identity verification powered by the HuePrint method";
   ```
2. `syncThemeMeta` keeps writing the meta tag; optionally also set
   `document.documentElement.dataset.theme` (A1).
3. The hidden `<svg class="sr-only"><symbol id="reg">` block can be deleted once
   `ProofSheet.tsx` drops its four `svg.reg` corner marks (D3).
4. The loupe markup becomes (B3):
   ```tsx
   <div className={`tip ${loupe ? "on" : ""}`} role="tooltip" aria-hidden={loupe ? undefined : true}
        style={loupe ? { left: `${loupe.x}px`, top: `${loupe.y}px` } : undefined}>
     {loupe && (
       <>
         <i style={{ backgroundColor: /^#[0-9A-Fa-f]{6}$/.test(loupe.hex) ? loupe.hex : "#808080" }} />
         <div className="tip-t">
           <b>{loupe.hex}</b>
           <span>{loupe.rgb100Text}</span>
           {loupe.extra && <em>{loupe.extra}</em>}
         </div>
       </>
     )}
   </div>
   ```
   The `[data-hex]` pointerover/pointerout effect, the clamping maths and the
   `data-tip` contract are unchanged.
5. The `loadError` notice keeps `className="notice-bar is-error"` and `role="alert"`; it gains
   the icon through CSS (`::before`), no markup change. The inline `style={{ padding: "16px 24px 0" }}`
   wrapper becomes `<div className="app-notice-wrap">` (padding 16px 24px 0, 12px on phones).
6. `.app-main` keeps `overflow-x: clip`.

---

## B. Brand, global chrome and shared primitives

Files: `src/web/styles/chrome.css`, `src/web/styles/primitives.css`, `components/Header.tsx`,
`src/web/App.tsx`.

### B1 The brand mark

The mark is a rounded graphite tile with a glass triangle inside it: the left facet is dark
glass, the right facet is the spectrum, and the seam between them is the refraction plane. The
tile colour `--logo-tile` (`#16171c`) is identical in both themes, so the mark reads as an app
icon, not as a themed glyph. The glass facet inverts per theme
(`--logo-facet-1/2`); the seven spectrum stops are fixed hex so the mark never drifts.

**Put the symbol once in `App.tsx`** (in the existing hidden `<svg class="sr-only">`, replacing
the `#reg` symbol) so the header and the About block can both `<use>` it without duplicating ids:

```tsx
<svg width="0" height="0" className="sr-only" aria-hidden="true">
  <symbol id="mp-mark" viewBox="0 0 32 32">
    <defs>
      <linearGradient id="mpGlass" x1="0" y1="0" x2=".62" y2="1">
        <stop offset="0" stop-color="var(--logo-facet-1)" />
        <stop offset="1" stop-color="var(--logo-facet-2)" />
      </linearGradient>
      <linearGradient id="mpSpec" x1="0" y1="0" x2="0" y2="1">
        <stop offset=".08" stop-color="#FF4F6D" /><stop offset=".24" stop-color="#FF9A3D" />
        <stop offset=".4" stop-color="#FFD84A" /><stop offset=".56" stop-color="#3FD68D" />
        <stop offset=".72" stop-color="#36B8F2" /><stop offset=".86" stop-color="#5B6CFF" />
        <stop offset="1" stop-color="#9A5BFF" />
      </linearGradient>
      <mask id="mpTri" maskUnits="userSpaceOnUse" x="0" y="0" width="32" height="32">
        <path d="M16 4.4 28.4 26.2H3.6z" fill="#fff" stroke="#fff" stroke-width="3" stroke-linejoin="round" />
      </mask>
    </defs>
    <g mask="url(#mpTri)">
      <path d="M16 0 0 30h20.5z" fill="url(#mpGlass)" />
      <path d="M16 0 20.5 30H32V0z" fill="url(#mpSpec)" />
      <path d="M16 2.6 20.3 28" stroke="var(--logo-seam)" stroke-width=".8" />
    </g>
  </symbol>
</svg>
```

**Usage** (header brand, About block):

```tsx
<span className="mp-logo" aria-hidden="true">
  <svg viewBox="0 0 32 32"><use href="#mp-mark" /></svg>
</span>
```

```css
.mp-logo {
  display: inline-grid; place-items: center; flex: none;
  width: 32px; height: 32px; border-radius: 8px;
  background: var(--logo-tile);
}
.mp-logo svg { width: 32px; height: 32px; display: block; }
```

The favicon in `index.html` (A4) is the same drawing with the tile baked in as a
`<rect rx="7" fill="#16171c">`, so no asset is added.

### B2 Sticky header — `chrome.css` + `Header.tsx`

**Surface: opaque.** `background: var(--chrome)`, no `backdrop-filter`, no `saturate()`. The
library wall, the DNA bands and the top colour bar all scroll under this header in the real app,
so a translucent header would put a saturation-boosted filter over measured colour. The glass
feel comes from the hairline, the soft shadow and the pill controls.

```css
.top {
  position: sticky; top: 0; z-index: 30;
  height: var(--header-h);
  display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center; gap: var(--s-4);
  padding: 0 var(--s-6);
  background: var(--chrome);                 /* OPAQUE. No backdrop-filter, ever. */
  border-bottom: 1px solid var(--line-2);
}
.top.is-easy { grid-template-columns: minmax(0, 1fr) auto; }
.top.is-easy .top-r { grid-column: 2; }

.brand { grid-column: 1; justify-self: start; display: flex; align-items: center; gap: 10px;
  min-width: 0; color: var(--ink); }
.brand b { font-size: 17px; font-weight: 650; letter-spacing: -0.022em; white-space: nowrap; }
.brand span { font-size: 15px; font-weight: 500; color: var(--ink-2); white-space: nowrap;
  padding-left: 10px; border-left: 1px solid var(--line-2); line-height: 14px; }

.nav { grid-column: 2; justify-self: center; }
.nav button { min-width: 88px; }
.nav button small { display: none; }         /* 01 / 02 / 03 retire; the DOM stays for i18n */

.top-r { grid-column: 3; display: flex; align-items: center; justify-content: flex-end;
  gap: 6px; min-width: 0; }
.top-r .mode-switch { margin-right: 6px; }

.proto {
  font: 500 11.5px/1 var(--f-mono); color: var(--ink-3);
  padding: 7px 10px; margin-right: 4px;
  border-radius: var(--r-pill); border: 1px solid var(--line-2);
  white-space: nowrap;
}
```

The segmented implementation shared by `.nav`, `.mode-switch` and `.seg` is in B5.

**Phone (`max-width: 720px`)**

```css
@media (max-width: 720px) {
  .top { grid-template-columns: minmax(0, 1fr) auto; height: auto; min-height: var(--header-h);
    padding: 0 10px 0 16px; column-gap: 8px; }
  .brand { height: var(--header-h); }
  .brand span { display: none; }
  .brand b { font-size: 16px; }
  .top-r { grid-column: 2; gap: 0; }
  .top-r .ibtn.is-desk, .proto { display: none; }
  .top-r .mode-switch { margin-right: 2px; }
  .mode-switch button { padding: 0 11px; font-size: 13px; }
  .nav { grid-column: 1 / -1; grid-row: 2; justify-self: stretch; display: flex; margin: 0 0 10px; }
  .nav button { flex: 1 1 0; min-width: 0; }
}
@media (max-width: 380px) {
  .mode-switch button { padding: 0 9px; font-size: 12.5px; }
  .brand b { font-size: 15px; }
}
```

**`Header.tsx` markup changes**

| Now | Becomes |
| --- | --- |
| `<svg viewBox="0 0 20 20">` crosshair | `<span className="mp-logo" aria-hidden="true"><svg viewBox="0 0 32 32"><use href="#mp-mark" /></svg></span>` |
| `<b>影色舞</b><span>HuePrint</span>` / `<b>HuePrint</b><span>Color Proof</span>` | `<b>ModelPrism</b><span>棱镜</span>` in **both** locales; keep `title={strings.brandSubtitle}` |
| `<span className="proto">PROTOCOL rgb100_v1</span>` | `<span className="proto">rgb100_v1</span>` |
| locale `ibtn` | add `is-desk` to `className` |
| theme `ibtn` `aria-label` / `title` "切换暗房与样张纸主题" / "Toggle Darkroom / Proof Paper theme" | `"切换浅色 / 深色主题"` / `"Toggle light / dark theme"` (static; the button flips the rendered scheme) |
| `barPalette` idle wedge built from `oklch()` | idle: return `[]` and add `is-idle` to `.colorbar`; render 16 `<i>` **without** a `style` attribute (B3) |
| tab `<small>{t.index}</small>` | unchanged (hidden by CSS) |

### B3 Top measured-colour bar

Data, not chrome. 6 px tall, 16 cells, 1 px gaps, **no radius**, no gradient, no brand colour —
the bar is the one place where hue-sorted measured colour sits at the top of the viewport, so
nothing decorative may sit next to it.

```css
.colorbar {
  display: flex; gap: var(--swatch-gap);
  height: var(--bar-h); width: 100%;
  background: var(--bg);
  border-bottom: 1px solid var(--line-2);
}
.colorbar i { flex: 1; transition: background-color var(--dur-4) var(--ease-out); }
.colorbar.is-idle i { background: var(--line-2); }
.colorbar.is-idle i:nth-child(even) { background: var(--hatch); }
:root[data-colorbar="off"] .colorbar { display: none; }
```

* `forced-color-adjust: none` is already applied to `.colorbar i` in base.css (A3).
* The idle wedge is deliberately two neutral greys with no chroma, so an empty bar can never be
  mistaken for data.
* `Header.tsx` keeps the hue sort (`hexHue`) and the 16-cell resampling when `stampColors`
  is non-empty; it must not emit `oklch()` strings any more.
* Rejected: a brand spectrum hairline in or under the bar. The spectrum would sit directly
  above hue-sorted measured colour and could be read as data.

### B4 Loupe tooltip

The only floating surface that carries a data chip, therefore **opaque**
(`--tip-bg`, chroma 0, no blur). The chip keeps its true colour with a 3 px surface gap and a
1 px hairline ring.

```css
.tip {
  position: fixed; z-index: 60; pointer-events: none;
  display: flex; align-items: center; gap: 12px;
  padding: 7px 14px 7px 7px;
  background: var(--tip-bg); color: var(--ink);
  border: 1px solid var(--line-2);
  border-radius: var(--r-lg);
  box-shadow: var(--shadow-3);
  opacity: 0; transform: translateY(4px);
  transition: opacity var(--dur-1) var(--ease), transform var(--dur-1) var(--ease);
}
.tip.on { opacity: 1; transform: none; }
.tip i {
  width: 40px; height: 40px; flex: none; margin: 4px;
  border-radius: var(--r-xs);                    /* data chip: square-ish, not a pill */
  box-shadow: var(--swatch-ring), 0 0 0 3px var(--tip-bg), 0 0 0 4px var(--line-2);
}
.tip b { display: block; font: 600 14px/1.3 var(--f-mono); letter-spacing: 0; }
.tip-t > span { display: block; font: 450 12px/1.4 var(--f-mono); color: var(--ink-2); }
.tip em { display: block; font: 500 11.5px/1.4 var(--f-sans); font-style: normal;
  color: var(--ink-3); margin-top: 1px; }
```

The dark `--tip-bg` (`#2c2c2e`) is one step above `--panel` (`#191919`) so the loupe reads as
floating without any blur. Markup is in A5.4.

### B5 Shared primitives — `primitives.css`

**Buttons.** Pills. `.btn` is the only control that reserves the transparent border from A3.

```css
.btn {
  appearance: none; display: inline-flex; align-items: center; justify-content: center;
  gap: 8px; height: 40px; padding: 0 18px;
  border: 1px solid transparent; border-radius: var(--r-pill);
  background: var(--panel); color: var(--ink);
  font-size: 14px; font-weight: 500; white-space: nowrap;
  box-shadow: inset 0 0 0 1px var(--line);
  transition: background-color var(--dur-1) var(--ease), box-shadow var(--dur-1) var(--ease),
    transform var(--dur-1) var(--ease);
}
.btn:hover:not([disabled]) { background: var(--raised); box-shadow: inset 0 0 0 1px var(--line-strong); }
.btn:active:not([disabled]) { transform: scale(0.98); }
.btn:focus-visible { outline: none; box-shadow: inset 0 0 0 1.5px var(--accent), var(--focus-ring); }
.btn svg { width: 17px; height: 17px; margin-left: -2px; color: var(--ink-2); }
.btn.sm { height: var(--ctl-h-sm); padding: 0 14px; font-size: 13px; }
.btn.lg { height: 48px; padding: 0 26px; font-size: 15.5px; }
.btn.primary {
  background: var(--accent); color: var(--accent-ink);
  box-shadow: var(--shadow-accent), inset 0 1px 0 rgb(255 255 255 / 0.16);
}
.btn.primary svg { color: currentColor; margin: 0 -4px 0 0; }
.btn.primary:hover:not([disabled]) { background: var(--accent-hover); }
.btn.ghost { background: none; box-shadow: none; color: var(--ink-2); }
.btn.ghost:hover:not([disabled]) { background: var(--sunken); color: var(--ink); box-shadow: none; }
.btn.danger { color: var(--bad-text); }
.btn.danger svg { color: currentColor; }
.btn.danger:hover:not([disabled]) { background: var(--bad-soft); box-shadow: inset 0 0 0 1px var(--bad-line); }
.btn[disabled] { opacity: 1; color: var(--ink-4); background: var(--sunken); box-shadow: none; cursor: not-allowed; }
.btn[disabled] svg { color: var(--ink-4); }
.btn small { font: 400 11px var(--f-mono); opacity: 0.72; }
```

States: hover = `--raised` + `--line-strong`; active = `scale(0.98)`; focus-visible = accent
ring; disabled = `--ink-4` on `--sunken` with **no** ring and **no** opacity (opacity on a
control with a swatch behind it is a filter); selected (where a `.btn` is used as a toggle, e.g.
the library stealth filter) = `--accent-soft` + `--accent-text` + `inset 0 0 0 1.5px var(--accent-line)`;
loading = the label is replaced by a 16 px `--accent` spinner and the button keeps its width
(no new component: reuse `.stamp.live::before`'s dot with `animation: mp-pulse`).

**Icon buttons** — `.ibtn`: 36 px circle, transparent border, `--sunken` on hover,
`aria-pressed="true"` = `--accent-soft` + `--accent-text`. In `.in-wrap` it is positioned
`right: 4px; top: 50%; transform: translateY(-50%)`.

**Inputs.**

```css
.in {
  width: 100%; height: var(--ctl-h); padding: 0 14px;
  border: 1px solid transparent; border-radius: var(--r);
  background: var(--panel); color: var(--ink); font-size: 14px;
  box-shadow: inset 0 0 0 1px var(--line);
  transition: box-shadow var(--dur-1) var(--ease);
}
.in::placeholder { color: var(--placeholder); }
.in:hover { box-shadow: inset 0 0 0 1px var(--line-strong); }
.in:focus, .in:focus-visible { outline: none;
  box-shadow: inset 0 0 0 1.5px var(--accent), 0 0 0 4px color-mix(in oklab, var(--accent) 18%, transparent); }
.in[aria-invalid="true"] { box-shadow: inset 0 0 0 1.5px var(--bad), 0 0 0 4px var(--bad-soft); }
.in[disabled] { background: var(--sunken); color: var(--ink-4); box-shadow: inset 0 0 0 1px var(--line-2); }
.in.mono { font-family: var(--f-mono); font-size: 13.5px; letter-spacing: -0.01em; }
.in-wrap { position: relative; }
.in-wrap .in { padding-right: 48px; }
.in-wrap .ibtn { position: absolute; right: 4px; top: 50%; transform: translateY(-50%); }
.field-err { display: flex; align-items: center; gap: 6px; margin: 5px 0 0;
  font-size: 12px; color: var(--bad-text); }
.field-err::before { content: ""; width: 14px; height: 14px; flex: none; background: currentColor;
  -webkit-mask: var(--ico-bad) center / contain no-repeat; mask: var(--ico-bad) center / contain no-repeat; }
```

**Selects.** `select.in` keeps `appearance: none`, `padding-right: 38px`, and uses a mask chevron
instead of the two-gradient arrow:

```css
select.in { appearance: none; padding-right: 38px; cursor: pointer;
  background-image: none; }
select.in::after { /* not available on <select>; use the wrapper instead */ }
.select-wrap { position: relative; }
.select-wrap::after { content: ""; position: absolute; right: 14px; top: 50%; width: 14px; height: 14px;
  transform: translateY(-50%); background: var(--ink-3); pointer-events: none;
  -webkit-mask: var(--ico-chev) center / contain no-repeat; mask: var(--ico-chev) center / contain no-repeat; }
```

Markup: wrap every `<select className="in">` in `<span className="select-wrap">`
(`CheckView` protocol select, `LibraryView` sort select, `RgbCubeCanvas` probe filter,
`Dialogs` enroll mode/protocol/vendor selects). `::after` cannot be used on `<select>` itself.

**Segmented controls** (`.seg`, `.nav`, `.mode-switch`) — one implementation:

```css
.nav, .mode-switch, .seg {
  display: inline-flex; align-items: center; gap: 2px; padding: 3px;
  background: var(--sunken); border-radius: var(--r-pill);
  border: 1px solid transparent; box-shadow: inset 0 0 0 1px var(--line);
}
.nav button, .mode-switch button, .seg button {
  appearance: none; border: 0; background: none;
  height: calc(var(--ctl-h-sm) - 4px); padding: 0 16px;
  border-radius: var(--r-pill);
  font-size: 14px; font-weight: 500; color: var(--ink-2); white-space: nowrap;
  transition: color var(--dur-1) var(--ease), background-color var(--dur-2) var(--ease);
}
.nav button:hover, .mode-switch button:hover, .seg button:hover { color: var(--ink); }
.nav button[aria-current="page"], .mode-switch button[aria-pressed="true"], .seg button[aria-pressed="true"] {
  background: var(--panel); color: var(--ink); font-weight: 600; box-shadow: var(--shadow-1);
}
.seg { display: flex; width: 100%; }
.seg button { flex: 1 1 0; min-width: 0; padding: 0 10px; font-size: 13px;
  overflow: hidden; text-overflow: ellipsis; }
.seg.is-inline { display: inline-flex; width: auto; }
.seg.is-inline button { flex: none; padding: 0 14px; }
```

The `overflow: hidden; text-overflow: ellipsis` on `.seg button` is required so the real
en-US label "Edge relay (no cache)" (`strings.check.transportRelay`, 20 characters) cannot push
the control wider than its container at 360 px; the full label stays in `aria-label` on the
`role="group"` wrapper.

**Choice chips** (`.chips button`, `.chip-btn`) — used instead of a segmented bar whenever there
are more than three options that may wrap (provider presets, fallback model pills):

```css
.chips button, .chip-btn {
  appearance: none; border: 1px solid transparent; height: 32px; padding: 0 13px;
  border-radius: var(--r-pill); background: var(--panel); color: var(--ink-2);
  font-size: 13px; font-weight: 500; box-shadow: inset 0 0 0 1px var(--line);
}
.chips button:hover, .chip-btn:hover { color: var(--ink); box-shadow: inset 0 0 0 1px var(--line-strong); }
.chips button[aria-pressed="true"], .chip-btn[aria-pressed="true"] {
  background: var(--accent-soft); color: var(--accent-text); box-shadow: inset 0 0 0 1.5px var(--accent-line);
}
```

The real DOM uses `.easy-pill-row > .btn.sm` for provider presets and fallback pills; those
buttons get `className="btn sm chip-btn"` (no markup restructure).

**Switch.**

```css
.switch-row { display: flex; align-items: center; justify-content: space-between; gap: 12px;
  margin-top: 16px; font-size: 13.5px; color: var(--ink); }
.switch {
  appearance: none; position: relative; flex: none; width: 42px; height: 26px; margin: 0;
  border-radius: var(--r-pill); background: var(--line); cursor: pointer;
  transition: background-color var(--dur-2) var(--ease);
}
.switch::after { content: ""; position: absolute; top: 3px; left: 3px; width: 20px; height: 20px;
  border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgb(0 0 0 / 0.25);
  transition: transform var(--dur-2) var(--ease-spring); }
.switch:checked { background: var(--accent); }
.switch:checked::after { transform: translateX(16px); }
.switch:focus-visible { outline: 2px solid var(--focus-color); outline-offset: 2px; }
```

**Checkboxes and radios.** The real DOM uses native inputs inside `.easy-check-inline`
(`<label class="easy-check-inline"><input type="checkbox"> …</label>`) and `.chk` in the cube
panel. Style the native input instead of adding markup:

```css
.easy-check-inline input[type="checkbox"], .chk input[type="checkbox"] {
  appearance: none; width: 16px; height: 16px; margin: 0; flex: none;
  border: 1px solid var(--line); border-radius: 5px; background: var(--panel);
  display: inline-grid; place-items: center; cursor: pointer;
}
.easy-check-inline input[type="checkbox"]:checked, .chk input[type="checkbox"]:checked {
  background: var(--accent); border-color: var(--accent);
}
.easy-check-inline input[type="checkbox"]:checked::after, .chk input[type="checkbox"]:checked::after {
  content: ""; width: 12px; height: 12px; background: var(--accent-ink);
  -webkit-mask: var(--ico-ok) center / contain no-repeat; mask: var(--ico-ok) center / contain no-repeat;
}
.easy-check-inline input[type="checkbox"]:focus-visible, .chk input[type="checkbox"]:focus-visible {
  outline: 2px solid var(--focus-color); outline-offset: 2px;
}
```

The check glyph inside a checkbox reuses `--ico-ok`'s tick; that is the only place a verdict
icon is reused for a non-verdict purpose, and it is inside a filled accent box, so it cannot be
read as a verdict.

**Disclosure** (`details.adv`): summary 13 px `--ink-2`, `list-style: none`, a `--ico-chev` mask
on the right that rotates 180° when open, `border-top: 1px dashed var(--line-2)`. Delete the
`content: "+"` / `content: "−"` rules.

**Badges, pills, status tags and the verdict stamp** — one shape, four sizes:

```css
.easy-pill, .badge, .tag {
  display: inline-flex; align-items: center; gap: 6px;
  height: 26px; padding: 0 11px 0 9px;
  border-radius: var(--r-pill);
  background: var(--info-soft); color: var(--info-text);
  font-size: 12.5px; font-weight: 600; white-space: nowrap;
}
.easy-pill::before, .badge::before, .stamp::before, .tag::before {
  content: ""; width: 14px; height: 14px; flex: none; background: currentColor;
  -webkit-mask: var(--ico-info) center / contain no-repeat; mask: var(--ico-info) center / contain no-repeat;
}
.easy-pill.is-ok, .badge.ok, .tag.ok { background: var(--ok-soft); color: var(--ok-text);
  box-shadow: inset 0 0 0 1px var(--ok-line); }
.easy-pill.is-warn, .badge.warn, .tag.warn { background: var(--warn-soft); color: var(--warn-text);
  box-shadow: inset 0 0 0 1px var(--warn-line); }
.easy-pill.is-bad, .badge.bad, .tag.bad { background: var(--bad-soft); color: var(--bad-text);
  box-shadow: inset 0 0 0 1px var(--bad-line); }
.easy-pill.is-ok::before, .badge.ok::before, .stamp.ok::before, .tag.ok::before { mask-image: var(--ico-ok); -webkit-mask-image: var(--ico-ok); }
.easy-pill.is-warn::before, .badge.warn::before, .stamp.warn::before, .tag.warn::before { mask-image: var(--ico-warn); -webkit-mask-image: var(--ico-warn); }
.easy-pill.is-bad::before, .badge.bad::before, .stamp.bad::before, .tag.bad::before { mask-image: var(--ico-bad); -webkit-mask-image: var(--ico-bad); }
.easy-pill .n, .badge .n { font: 650 12px/1 var(--f-sans); font-variant-numeric: tabular-nums;
  padding-left: 7px; margin-left: 1px; border-left: 1px solid color-mix(in oklab, currentColor 30%, transparent); }

.stamp {
  display: inline-flex; align-items: center; gap: 8px;
  height: 34px; padding: 0 14px 0 10px;
  border-radius: var(--r-pill);
  font-size: 15px; font-weight: 650;
  background: var(--info-soft); color: var(--info-text);
}
.stamp::before { width: 18px; height: 18px; }
.stamp .en { font: 600 11px/1 var(--f-sans); letter-spacing: 0.08em; opacity: 0.62; margin-left: 2px; }
.stamp.ok { background: var(--ok-soft); color: var(--ok-text); box-shadow: inset 0 0 0 1px var(--ok-line); }
.stamp.warn { background: var(--warn-soft); color: var(--warn-text); box-shadow: inset 0 0 0 1px var(--warn-line); }
.stamp.bad { background: var(--bad-soft); color: var(--bad-text); box-shadow: inset 0 0 0 1px var(--bad-line); }
```

`ProofSheet.tsx` currently renders `{stampMeta.text}` as one string ("MATCH  一致"). Change it to
`<span className="zh">一致</span><span className="en">MATCH</span>` (and the en-US variants) so the
stamp is icon + Chinese label + quiet English label. `stampMeta.cls` keeps `ok|warn|bad|stamped`.

**Cards.** `--panel` + `--shadow-1` + `--r-lg` (inner) or `--r-xl` (panel). There are no
coloured cards anywhere; the only tinted surfaces in the system are tone **badges** and
**notices**, never a surface that can hold a swatch.

**Section headers.**

```css
.sec { margin-top: 44px; }
.sec-h { display: flex; align-items: flex-end; justify-content: space-between; gap: 20px;
  flex-wrap: wrap; padding-bottom: 12px; border-bottom: 1px solid var(--line-2); }
.sec-h h2, .sec-h h3 { margin: 0; font-size: var(--fs-h2); line-height: var(--lh-h2);
  font-weight: var(--fw-h2); display: flex; gap: 10px; align-items: baseline; }
.sec-h h2 small, .sec-h h3 small { display: none; }   /* English micro-labels retire */
.sec-h p { margin: 4px 0 0; color: var(--ink-3); font-size: var(--fs-small); max-width: 72ch; }
```

The `<small>COLOR DNA</small>`, `<small>NEAREST</small>` and `<em>ENDPOINT / CLAIMED / SAMPLING /
DEMO</em>` elements stay in the DOM (i18n and aria are untouched) and are hidden by CSS:
`.sec-h h2 small, .sec-h h3 small, .rs-h em { display: none; }`.

**Empty state** (used by the library, the probe log, the Easy model list and Expert idle):

```css
.empty { display: grid; justify-items: center; gap: 8px; padding: 28px 20px;
  text-align: center; color: var(--ink-2); }
.empty svg { width: 28px; height: 28px; color: var(--ink-4); }
.empty b { font-size: 15px; font-weight: 600; color: var(--ink); }
.empty p { font-size: 13.5px; line-height: 1.6; max-width: 46ch; }
.empty .btn { margin-top: 6px; }
```

**Progress.**

```css
.prog-track { position: relative; height: 8px; border-radius: var(--r-pill);
  background: var(--sunken); box-shadow: inset 0 0 0 1px var(--line-2); overflow: hidden; }
.prog-fill {
  position: absolute; inset: 0 auto 0 0; border-radius: inherit;
  background: var(--spectrum);
  background-size: calc(100% * 100 / 44) 100%; background-position: left center;
  background-repeat: no-repeat;
  transition: width var(--dur-2) var(--ease-out);
}
.prog-fill::after {                       /* one sheen sweep; killed under reduced motion */
  content: ""; position: absolute; inset: 0;
  background: linear-gradient(90deg, transparent, rgb(255 255 255 / 0.55), transparent) -40% 0 / 40% 100% no-repeat;
  animation: mp-sheen 1.8s var(--ease-in-out) infinite;
}
@keyframes mp-sheen { to { background-position: 140% 0; } }
```

The fill is the **spectrum pinned to the full track width**, so the bar reveals more of the
gradient as it advances (this is the fourth and last place the brand spectrum appears). It is a
progress element, never adjacent to a swatch.

**Dialog shell** (`dialogs.css`). Opaque, no blur:

```css
dialog.app-dialog {
  padding: 0; border: 1px solid var(--line-2); border-radius: var(--r-xl);
  background: var(--panel); color: var(--ink);
  box-shadow: var(--shadow-float);
  width: min(860px, calc(100vw - 32px)); max-height: calc(100vh - 48px);
}
dialog.app-dialog.is-narrow { width: min(520px, calc(100vw - 32px)); }
dialog.app-dialog.is-settings { width: min(900px, calc(100vw - 32px)); max-height: min(800px, calc(100vh - 40px)); }
dialog.app-dialog[open] { display: flex; flex-direction: column; }
dialog:modal { overscroll-behavior: contain; }
dialog::backdrop { background: var(--scrim); overflow: hidden; overscroll-behavior: contain; }
.dialog-header { display: flex; align-items: center; justify-content: space-between; gap: 16px;
  padding: 18px 20px 14px 26px; }
.dialog-title { margin: 0; font-size: 19px; font-weight: 650; letter-spacing: -0.01em; }
.dialog-header .ibtn { background: var(--sunken); width: 32px; height: 32px; }
.dialog-body { padding: 4px 26px 8px; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; }
.dialog-foot { display: flex; align-items: center; justify-content: flex-end; gap: 10px;
  padding: 14px 20px 16px 28px; border-top: 1px solid var(--line-2); }
.dialog-foot .foot-note { margin-right: auto; font-size: 12.5px; color: var(--ink-3); }
```

`::backdrop` is a **flat dim** (`--scrim`): no `backdrop-filter`, no `saturate()`. The library
wall and the DNA table are visible behind the settings dialog, and a blur would be a filter over
measured colour. This also removes the most expensive paint in the app.

---

## C. Easy Mode

Files: `src/web/styles/easy.css`, `components/EasyWizardView.tsx`, `components/EasyStepCards.tsx`,
`components/EasyReportView.tsx`.

### C1 Page frame and hero

```css
.easy-wrap { max-width: var(--page-max); margin: 0 auto; padding: 28px 24px 80px; }
@media (max-width: 720px) { .easy-wrap { padding: 18px 14px 64px; } }
```

**Hero — step 1 only.** `EasyWizardView.tsx` renders `<EasyHero />` as the **first child of
`.easy-wrap`**, before `.easy-stepper`, when `step === 1`. It must end at ~375 px from the top at
1440×900 so the stepper, the three cards and the primary action stay above the fold.

```tsx
<section className="easy-hero">
  <div className="easy-hero-copy">
    <p className="easy-eyebrow"><i className="spec-dot" aria-hidden="true" />{strings.easy.hero.eyebrow}</p>
    <h1>
      {strings.easy.hero.title[0]}
      <span className="spec-ul">{strings.easy.hero.title[1]}</span>
      {strings.easy.hero.title[2]}
    </h1>
    <p className="easy-hero-sub">{strings.easy.hero.sub}</p>
    <ul className="easy-hero-facts">
      <li>{strings.easy.hero.factKey}</li>
      <li>{strings.easy.hero.factLocal}</li>
      <li>{strings.easy.hero.factLibrary(libraryCountLabel)}</li>
    </ul>
  </div>
  <div className="easy-hero-art" aria-hidden="true">{/* prism illustration, see below */}</div>
</section>
```

```css
.easy-hero { position: relative; isolation: isolate; display: grid;
  grid-template-columns: minmax(0, 1.12fr) minmax(0, 0.88fr); align-items: center; gap: 28px;
  padding: 30px 8px 26px; }
.easy-hero::before {            /* aurora: page-background zone only, stops above the wizard card */
  content: ""; position: absolute; z-index: -1; inset: -64px -120px 0 40%;
  background:
    radial-gradient(closest-side, var(--aurora-1), transparent) 70% 0 / 60% 70% no-repeat,
    radial-gradient(closest-side, var(--aurora-2), transparent) 100% 10% / 55% 60% no-repeat,
    radial-gradient(closest-side, var(--aurora-3), transparent) 40% 30% / 50% 55% no-repeat;
}
.easy-eyebrow { display: inline-flex; align-items: center; gap: 8px; height: 28px;
  padding: 0 12px 0 10px; border-radius: var(--r-pill); background: var(--panel);
  box-shadow: inset 0 0 0 1px var(--line-2); font-size: 12.5px; color: var(--ink-2); margin: 0; }
.spec-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--spectrum-conic); }
.easy-hero h1 { margin-top: 20px; font-size: var(--fs-hero); line-height: var(--lh-hero);
  font-weight: var(--fw-hero); letter-spacing: -0.01em; }
.spec-ul { background: linear-gradient(90deg, var(--spec-1), var(--spec-7)) 0 100% / 100% 3px no-repeat;
  padding-bottom: 2px; }
.easy-hero-sub { margin-top: 14px; max-width: 36em; font-size: 16px; line-height: 1.7; color: var(--ink-2); }
.easy-hero-facts { display: flex; flex-wrap: wrap; gap: 8px 22px; margin: 20px 0 0; padding: 0;
  list-style: none; font-size: 13.5px; color: var(--ink-2); }
.easy-hero-facts li { display: inline-flex; align-items: center; gap: 7px; }
.easy-hero-facts li::before { content: ""; width: 5px; height: 5px; border-radius: 50%;
  background: var(--ink-3); flex: none; }
.easy-hero-art { position: relative; height: 224px; }
.easy-hero-art svg.prism-art { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.art-cap { position: absolute; bottom: 0; font-size: 12px; color: var(--ink-3); }
.art-cap.l { left: 0; } .art-cap.r { right: 0; text-align: right; }
@media (max-width: 720px) {
  .easy-hero { grid-template-columns: minmax(0, 1fr); gap: 0; padding: 10px 0 18px; }
  .easy-hero::before { inset: -40px -16px 30% -16px; }
  .easy-hero-art { order: -1; height: 92px; margin: 0 -8px 4px; }
  .easy-hero-art .art-cap { display: none; }
  .easy-hero h1 { margin-top: 14px; font-size: 28px; line-height: 1.28; }
  .easy-hero-sub { font-size: 14.5px; margin-top: 10px; }
  .easy-hero-facts { gap: 6px 14px; margin-top: 12px; font-size: 12.5px; }
}
```

**Hero illustration** (520×236 viewBox, `aria-hidden`): a white beam enters a glass triangle from the
left, a seven-stop fan leaves to the right and fades out, with two captions
(`art-cap l` = 接口的回答 / 看起来都一样, `art-cap r` = 折射后的光谱 / 每个模型都不同). The same
sentence is in `.easy-hero-sub`, so the art is decoration. The triangle uses `--prism-a/b/c`,
`--prism-edge`, `--beam-core`, `--beam-halo`; the fan uses `--spec-1` … `--spec-7`.
The aurora and the fan are the only brand colour on the page and both stop above the wizard card.

**Spectrum budget.** The brand spectrum appears in exactly five places in the whole app: the logo,
the hero illustration, the hero eyebrow dot, the hero headline underline, and the progress fill.
Nothing else may use `--spectrum*`.

### C2 Stepper

`EasyWizardView.tsx` already emits `.easy-step-btn` with `is-current` / `is-done` and
`aria-current="step"`. Only the styling changes.

```css
.easy-stepper { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px;
  margin-bottom: 20px; }
.easy-step-btn { display: flex; align-items: center; gap: 10px; padding: 10px 14px;
  border-radius: var(--r-pill); border: 1px solid transparent; background: var(--panel);
  color: var(--ink-3); font-size: 13.5px; text-align: left;
  box-shadow: inset 0 0 0 1px var(--line-2);
  transition: background-color var(--dur-1) var(--ease), box-shadow var(--dur-1) var(--ease); }
.easy-step-btn:disabled { cursor: default; }
.easy-step-btn.is-done { color: var(--ink-2); box-shadow: inset 0 0 0 1px var(--line); cursor: pointer; }
.easy-step-btn.is-done:hover { background: var(--raised); color: var(--ink); }
.easy-step-btn.is-current { background: var(--accent-soft); color: var(--accent-text);
  font-weight: 600; box-shadow: inset 0 0 0 1.5px var(--accent-line); }
.easy-step-num { width: 22px; height: 22px; flex: none; display: grid; place-items: center;
  border-radius: 50%; font: 600 11.5px/1 var(--f-sans); font-variant-numeric: tabular-nums;
  color: var(--ink-3); box-shadow: inset 0 0 0 1px var(--line); }
.easy-step-btn.is-current .easy-step-num { background: var(--accent); color: var(--accent-ink);
  box-shadow: none; }
.easy-step-btn.is-done .easy-step-num { background: var(--ink-3); color: var(--panel); box-shadow: none; }
.easy-step-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (max-width: 720px) {
  .easy-stepper { display: flex; gap: 6px; }
  .easy-step-btn { flex: 0 0 auto; padding: 8px 10px; }
  .easy-step-btn:not(.is-current) .easy-step-label { display: none; }
  .easy-step-btn.is-current { flex: 1 1 auto; }
}
```

The current step is marked by fill **and** weight **and** the number's colour, so it does not rely on
the accent alone.

### C3 Step 1 — scenario cards, demo entry, primary action

```css
.easy-panel { background: var(--panel); border-radius: var(--r-xl); box-shadow: var(--shadow-1);
  padding: 28px; }
.easy-head { margin-bottom: 22px; }
.easy-head h2 { margin: 0 0 6px; font-size: var(--fs-h2); line-height: var(--lh-h2);
  font-weight: var(--fw-h2); letter-spacing: -0.01em; }
.easy-head p { margin: 0; font-size: 13.5px; color: var(--ink-2); }
.easy-grid { display: grid; gap: 12px; }
.easy-grid.cols-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.easy-grid.cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }

.easy-card { position: relative; display: flex; flex-direction: column; align-items: flex-start;
  gap: 8px; padding: 18px; text-align: left;
  border-radius: var(--r-lg); border: 1px solid transparent; background: var(--panel);
  box-shadow: inset 0 0 0 1px var(--line);
  transition: background-color var(--dur-1) var(--ease), box-shadow var(--dur-1) var(--ease); }
.easy-card:hover { background: var(--raised); box-shadow: inset 0 0 0 1px var(--line-strong); }
.easy-card.is-selected { background: var(--accent-soft); box-shadow: inset 0 0 0 2px var(--accent); }
.easy-card:focus-visible { outline: 2px solid var(--focus-color); outline-offset: 2px; }
.easy-card b { font-size: 15px; font-weight: 600; color: var(--ink); }
.easy-card p { margin: 0; font-size: 13px; color: var(--ink-2); line-height: 1.55; }
.easy-card-top { width: 100%; display: flex; align-items: center; justify-content: space-between; }
.easy-card-idx { font: 600 11px/1 var(--f-mono); letter-spacing: 0.04em; color: var(--ink-3); }
.easy-radio { width: 18px; height: 18px; border-radius: 50%; border: 1.5px solid var(--line);
  position: relative; flex: none; }
.easy-card.is-selected .easy-radio { border-color: var(--accent); }
.easy-card.is-selected .easy-radio::after { content: ""; position: absolute; inset: 3px;
  border-radius: 50%; background: var(--accent); }
.easy-checkbox { width: 18px; height: 18px; border-radius: 6px; border: 1.5px solid var(--line);
  display: grid; place-items: center; flex: none; }
.easy-card.is-selected .easy-checkbox { background: var(--accent); border-color: var(--accent);
  color: var(--accent-ink); }

.easy-actions { margin-top: 24px; padding-top: 18px; border-top: 1px solid var(--line-2);
  display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.easy-demo-area { flex: 1; min-width: 0; }
.easy-link-btn { display: inline-flex; align-items: center; gap: 6px; padding: 6px 0;
  border: 0; background: none; color: var(--accent-text); font-size: 13px;
  text-decoration: underline; text-underline-offset: 3px; }
.easy-link-btn::before { content: ""; width: 14px; height: 14px; background: currentColor;
  -webkit-mask: var(--ico-play) center / contain no-repeat; mask: var(--ico-play) center / contain no-repeat; }
.easy-link-btn:hover { color: var(--accent-hover); }
.easy-demo-tray { margin-top: 10px; padding: 14px; border-radius: var(--r-lg); background: var(--sunken); }
.easy-hint { margin: 0 0 8px; font-size: 12.5px; color: var(--ink-3); }
.easy-pill-row { display: flex; flex-wrap: wrap; gap: 6px; }
@media (max-width: 720px) {
  .easy-panel { padding: 18px; }
  .easy-grid.cols-3, .easy-grid.cols-2 { grid-template-columns: 1fr; }
  .easy-actions { flex-direction: column; align-items: stretch; }
  .easy-actions > .btn.primary { order: -1; width: 100%; height: 50px; font-size: 16px; }
}
```

**Markup (`EasyStepCards.tsx`).** `.easy-card-top` keeps `.easy-card-idx` + `.easy-radio`; no icon
tile is added (see J, rejected grafts). `.easy-card` keeps `aria-pressed`. The demo pills in
`.easy-pill-row` become `className="btn sm chip-btn"`. The primary action is
`<button className="btn primary lg">下一步</button>` on desktop.

### C4 Step 2 — suspicion cards (not mocked; specified here)

Same `.easy-card` as C3 with `.easy-checkbox` instead of `.easy-radio`. Six cards in
`.easy-grid.cols-3` for the single-endpoint flow, three cards in `.easy-grid.cols-2` for the
compare flow (`strings.easy.compareSuspicions`).

```css
.easy-caveat { width: 100%; margin-top: 4px; padding: 8px 10px;
  border-left: 2px solid var(--line-strong); background: var(--raised);
  border-radius: 0 var(--r) var(--r) 0; font-size: 12.5px; color: var(--ink-2); line-height: 1.5; }
.easy-warn-text { margin: 12px 0 0; font-size: 13px; color: var(--warn-text); }
```

* `.easy-warn-text` changes from `--warn` to `--warn-text` (3.04:1 → 5.7:1). It is text.
* The `cheap_swap` caveat is the only card with `.easy-caveat`; it must stay inside the card so the
  note is read with the option it qualifies.
* `.easy-actions` holds 返回上一步 (`.btn`) on the left and 下一步 (`.btn.primary`, disabled while
  `count === 0`) on the right. On a phone the primary button is full width and first (C3).

### C5 Step 3 — endpoint, model discovery, budget (not mocked; specified here)

```css
.easy-form-row { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between;
  gap: 14px; margin-bottom: 16px; }
.easy-label { display: flex; align-items: baseline; justify-content: space-between; gap: 8px;
  font-size: 12.5px; font-weight: 500; color: var(--ink-2); margin: 0 0 6px; }
.easy-inline-hint { font-size: 11.5px; font-weight: 400; color: var(--ink-3); }
.easy-creds-grid { display: grid; grid-template-columns: 1fr 1fr auto; gap: 12px; align-items: end; }
.easy-fetch-col { display: flex; align-items: flex-end; }
.easy-fetch-col .btn { height: var(--ctl-h); }

.easy-discovery-box { margin-top: 16px; border-radius: var(--r-lg); background: var(--panel);
  border: 1px solid transparent; box-shadow: inset 0 0 0 1px var(--line); overflow: hidden; }
.easy-discovery-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px;
  padding: 10px 12px; border-bottom: 1px solid var(--line-2); }
.easy-discovery-bar input[type="search"] { flex: 1; min-width: 180px; }
.easy-count-pill { font: 600 11.5px/1 var(--f-mono); color: var(--ink-2); padding: 5px 9px;
  border-radius: var(--r-pill); box-shadow: inset 0 0 0 1px var(--line-2); }
.easy-model-list { max-height: 320px; overflow-y: auto; scrollbar-width: thin; }
.easy-model-row { display: flex; align-items: center; gap: 10px; padding: 10px 14px;
  border-bottom: 1px solid var(--line-2); cursor: pointer; font-size: 13px; }
.easy-model-row:last-child { border-bottom: 0; }
.easy-model-row:hover { background: var(--raised); }
.easy-model-row.is-selected { background: var(--accent-soft); }
.easy-model-row.is-disabled { opacity: 0.55; cursor: not-allowed; }
.easy-model-id { font-size: 12.5px; color: var(--ink); word-break: break-all; }
.easy-model-bound { font-size: 11.5px; color: var(--ink-3); }
.easy-tier-badge { margin-left: auto; display: inline-flex; align-items: center; gap: 5px;
  padding: 3px 8px 3px 6px; border-radius: var(--r-pill); font-size: 11.5px; font-weight: 500;
  white-space: nowrap; box-shadow: inset 0 0 0 1px var(--line-2); color: var(--ink-2); }
.easy-tier-badge i { width: 10px; height: 10px; flex: none; background: currentColor;
  -webkit-mask: var(--ico-circle) center / contain no-repeat; mask: var(--ico-circle) center / contain no-repeat; }
.easy-tier-badge.is-library_stealth { color: var(--ok-text); box-shadow: inset 0 0 0 1px var(--ok-line); }
.easy-tier-badge.is-library_stealth i { mask-image: var(--ico-diamond-fill); -webkit-mask-image: var(--ico-diamond-fill); }
.easy-tier-badge.is-library_standard i { mask-image: var(--ico-diamond); -webkit-mask-image: var(--ico-diamond); }
.easy-manual-box { margin-top: 16px; }
.easy-manual-row { display: flex; gap: 8px; }
.easy-manual-row input { flex: 1; }
.easy-fallback-pills { margin-top: 10px; display: flex; flex-direction: column; gap: 6px; }
.easy-deep-toggle { margin-top: 14px; padding: 10px 12px; border-radius: var(--r-lg);
  background: var(--sunken); }
.easy-deep-toggle span { display: flex; flex-direction: column; }
.easy-deep-toggle small { font-size: 11.5px; color: var(--ink-3); }
.easy-budget { margin-top: 18px; padding: 14px 16px; border-radius: var(--r-lg);
  background: var(--raised); box-shadow: inset 0 0 0 1px var(--line-2); font-size: 13px; }
.easy-budget-tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.easy-budget-tag { display: inline-flex; align-items: center; gap: 8px; padding: 4px 10px;
  border-radius: var(--r-pill); background: var(--panel); box-shadow: inset 0 0 0 1px var(--line-2);
  font-size: 11.5px; color: var(--ink-2); }
.easy-compare-box { padding: 16px; border-radius: var(--r-lg); background: var(--sunken);
  display: flex; flex-direction: column; gap: 10px; }
.easy-compare-box h3 { margin: 0; font-size: 14px; font-weight: 600; }
.easy-cmp-model-row { display: flex; align-items: flex-end; gap: 8px; }
@media (max-width: 720px) {
  .easy-creds-grid { grid-template-columns: 1fr; }
  .easy-manual-row { flex-direction: column; align-items: stretch; }
}
```

**Markup changes (`EasyStepCards.tsx`)**

| Now | Becomes |
| --- | --- |
| `<div className="easy-notice-warn" role="status">` (fetch failure) | `<div className="notice-bar is-warn" role="status">` |
| `<span className={`easy-tier-badge is-${entry.tier}`}>{tierLabel}</span>` | `<span className={`easy-tier-badge is-${entry.tier}`}><i aria-hidden="true" />{tierLabel}</span>` |
| `<div className="easy-empty-row">{strings.library.emptyState}</div>` | `<div className="empty"><p>{strings.library.emptyState}</p></div>` |
| provider preset / fallback pills `.btn.sm` | `.btn.sm.chip-btn` (B5) |
| `.easy-model-row` checkbox | unchanged markup; style the native input with the B5 checkbox rules (selector `.easy-model-row input[type="checkbox"]`) |

The three tier badges become **shape + text**, not colour: filled diamond (已收录 / 支持隐蔽),
outline diamond (已收录 / 仅常规), circle (未收录 / 仅盲测). `--ico-diamond-fill` and `--ico-circle`
are in tokens.css.

### C6 Step 4 — progress card and the five states

```css
.easy-report { display: flex; flex-direction: column; gap: 16px; }
.easy-progress-card { padding: 18px 20px; border-radius: var(--r-xl); background: var(--panel);
  box-shadow: var(--shadow-1); }
.easy-progress-head { display: flex; align-items: center; justify-content: space-between; gap: 12px;
  margin-bottom: 12px; font-size: 13.5px; }
.easy-progress-num { margin-top: 8px; font-size: 12px; color: var(--ink-3); }
.easy-ledger { display: grid; gap: 8px; margin-top: 14px; padding-top: 14px;
  border-top: 1px solid var(--line-2); }
.easy-ledger-row { display: grid; grid-template-columns: 18px minmax(0, 1fr) auto; gap: 10px;
  align-items: center; font-size: 13px; }
.easy-ledger-row .id { font: 500 12.5px var(--f-mono); overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap; }
.easy-ledger-row.is-running .id { color: var(--ink); }
.easy-ledger-row.is-queued { color: var(--ink-3); }
```

| State | What is on screen | Markup / class |
| --- | --- | --- |
| **empty** (nothing selected yet) | `.easy-panel` with `.empty`: icon, `strings.easy.budgetSelectPrompt`, and a 返回上一步 button | `.empty` (B5) |
| **running** | `.easy-progress-card` (`role="status"`, `aria-live="polite"`): `.easy-progress-head` with `strings.easy.runningQueueProgress(...)` and 停止剩余检测 (`.btn.sm`), the `.prog-track` / `.prog-fill` bar, `.easy-progress-num` `14 / 32（44%）`, then the per-model ledger | see below |
| **partial** (user stopped, or a model failed) | `.notice-bar.is-warn` with `strings.easy.abortedNotice`; completed models keep their cards; a failed model shows `.easy-model-card.is-failed` with 重试此模型 | `.notice-bar.is-warn` |
| **error** (request failed) | `.notice-bar.is-error` with `strings.common.errorPrefix` + message and a 重试 button; the progress card stays visible with the last known count | `.notice-bar.is-error` |
| **offline** | `.notice-bar.is-offline` with `--ico-offline`: `strings.common.offline`; the run pauses, recovered samples are kept, and the button becomes 继续检测 | new class + new string |

**Running ledger (graft).** While `running`, list every planned model with its live state:
已完成 (score chip) / 检测中 (probe n of m + a filling `.prog-track`) / 排队中 (hatched wells).
`EasyReportView` needs one new **optional** prop `plannedModelIds?: readonly string[]`; when it is
absent the ledger is not rendered and only the progress card shows. States are derived from
`modelOutcomes` (done), `progressText` (running) and the remainder (queued).

**Offline detection.** Add `src/web/utils/online.ts` exporting `useOnline(): boolean`
(`navigator.onLine` + `online`/`offline` listeners, ~15 lines, no dependency) and use it in
`EasyWizardView`, `CheckView` and `CompareView`. No other new file is introduced.

### C7 The report — 站点体检总单

**Verdict summary: neutral surface, coloured edge, tone badge** (requirement 7). The glass
mockup's large red wash is replaced:

```css
.easy-verdict { --tone: var(--info); display: grid; gap: 14px; padding: 18px 20px;
  border-radius: var(--r-lg); background: var(--panel); box-shadow: var(--shadow-1);
  border-left: 4px solid var(--tone); }
.easy-verdict.is-ok { --tone: var(--ok); }
.easy-verdict.is-warn { --tone: var(--warn); }
.easy-verdict.is-bad { --tone: var(--bad); }
.easy-verdict-lede { font-size: 15px; line-height: 1.6; color: var(--ink); max-width: 62ch; }
.easy-verdict-note { font-size: 13px; color: var(--ink-2); max-width: 62ch; }
```

```tsx
<section className={`easy-verdict is-${tone}`}>
  <div>
    <span className={`badge ${tone}`}>{verdictLabel}</span>
    <p className="easy-verdict-lede">{lede}</p>
    <p className="easy-verdict-note">{advice}</p>
  </div>
  <ol className="cover-index" aria-label={strings.easy.coverIndexLabel}>
    {outcomes.map((o, i) => (
      <li key={o.requestModelId}>
        <a href={`#easy-model-${o.requestModelId}`}>
          <span className="no">{String(i + 1).padStart(2, "0")}</span>
          <span className="id"><span className="vp">{vendor}/</span>{shortName}</span>
          <span className="hl">{o.headline}</span>
          <span className={`easy-pill is-${tone}`}>{statusLabel}</span>
          <span className="sc">{score}<small>/100</small></span>
        </a>
      </li>
    ))}
  </ol>
</section>
```

**Cover index (graft — the answer before the evidence).** One row per model, worst first, each row
a link to its card:

```css
.cover-index { list-style: none; margin: 0; padding: 0; display: grid; }
.cover-index li + li { border-top: 1px solid var(--line-2); }
.cover-index a { display: grid; grid-template-columns: 28px minmax(0, 1.1fr) minmax(0, 2fr) auto 64px;
  gap: 12px; align-items: center; padding: 10px 12px; border-radius: var(--r);
  color: inherit; text-decoration: none; }
.cover-index a:hover { background: var(--raised); }
.cover-index .no { font: 600 11.5px/1 var(--f-mono); color: var(--ink-3); }
.cover-index .id { font: 500 13px/1.3 var(--f-mono); overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap; }
.cover-index .id .vp { color: var(--ink-3); font-weight: 400; }
.cover-index .hl { font-size: 13px; color: var(--ink-2); overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap; }
.cover-index .sc { text-align: right; font: 650 20px/1 var(--f-sans); letter-spacing: -0.03em;
  font-variant-numeric: tabular-nums; }
.cover-index .sc small { font-size: 11.5px; font-weight: 500; color: var(--ink-3); margin-left: 1px; }
@media (max-width: 720px) {
  .cover-index a { grid-template-columns: 24px minmax(0, 1fr) auto; row-gap: 4px; }
  .cover-index .hl { grid-column: 2 / -1; white-space: normal; }
  .cover-index .easy-pill { grid-column: 2; justify-self: start; }
  .cover-index .sc { grid-column: 3; grid-row: 1; }
}
```

`.easy-summary-pills` stays as the count line above the cover index (验证一致 1 / 不符或异常 1).
The glass mini-ring scoreboard is **not** implemented: the cover index already carries the score.

**Checklist** — `你的疑点核验清单`:

```css
.easy-subsec { margin-top: 22px; }
.easy-subsec h3 { margin: 0 0 12px; font-size: 14px; font-weight: 600; color: var(--ink); }
.easy-checklist, .easy-models-stack { display: flex; flex-direction: column; gap: 10px; }
.easy-checklist.grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
@media (max-width: 900px) { .easy-checklist.grid-2 { grid-template-columns: 1fr; } }
.easy-check-item, .easy-model-card { padding: 14px 16px; border-radius: var(--r-lg);
  background: var(--panel); border: 1px solid transparent; box-shadow: inset 0 0 0 1px var(--line-2); }
.easy-check-head, .easy-model-top { display: flex; flex-wrap: wrap; align-items: center;
  justify-content: space-between; gap: 8px; margin-bottom: 6px; }
.easy-check-item p, .easy-model-desc { margin: 0; font-size: 13px; color: var(--ink-2); line-height: 1.55; }
```

* `EasyReportView.checkTone("note")` must return `"info"`, not `"ok"`: 提示说明 is a scope note, not a
  pass. Its pill is `.easy-pill` (info tone, `--ico-info`).
* The four checklist statuses map to 实锤检出 (bad) / 存在迹象 (warn) / 未发现异常 (ok) /
  提示说明 (info) — each pill carries an icon **and** the label.
* 接入特征与客观提示 reuses `.easy-check-item` with an info glyph and `.mono.easy-inline-hint` for the
  affected model IDs; it is explicitly neutral (`strings.easy.accessNotesTitle`).

**Model cards**

```css
.easy-model-card.is-open { box-shadow: var(--shadow-1); }
.easy-model-card.is-failed { box-shadow: inset 0 0 0 1px var(--bad-line); }
.easy-model-title { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.easy-model-title b { font: 500 13px var(--f-mono); word-break: break-all; }
.easy-score-group { display: flex; flex-wrap: wrap; gap: 6px; }
.easy-score-chip { display: inline-flex; align-items: baseline; gap: 6px; padding: 4px 10px;
  border-radius: var(--r-pill); background: var(--panel); box-shadow: inset 0 0 0 1px var(--line-2);
  font-size: 12px; color: var(--ink-2); }
.easy-score-chip .v { font: 650 14px/1 var(--f-sans); font-variant-numeric: tabular-nums; color: var(--ink); }
.easy-score-chip small { font-size: 11px; color: var(--ink-3); }
.easy-model-headline { font-size: 14px; font-weight: 600; color: var(--ink); margin-bottom: 4px; }
.easy-model-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.easy-evidence-box { margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--line-2);
  display: flex; flex-direction: column; gap: 16px; }
```

* The score chip markup changes from `<span className="easy-score-chip mono">常规分 88/100</span>` to
  `<span className="easy-score-chip"><span className="k">常规分</span><span className="v">88</span><small>/100</small></span>`,
  so only the number is numeric and the label stays sans.
* `.vdot` in `.easy-model-title` becomes a shape glyph (D2), so the card's tone is never colour-only.
* Buttons: 显示 TOP-5 / 收起证据 (`.btn.sm`, `aria-expanded`), 在专业模式中深度查看 (`.btn.sm`),
  重试此模型 (`.btn.sm`, only when `outcome.error`).

**Expanded evidence, in order**

1. **声称应有 / 实测 / 最像 comparison (graft).** All three signatures already exist on the payload:
   `payload.report.claimedModelResolved?.signatureSwatches`, `payload.report.queryStats.signatureSwatches`,
   `payload.report.topCandidate?.signatureSwatches`. No new props, no new data plumbing.

```tsx
<div className="sig-compare">
  <div className="sig-row">
    <span className="sig-k">{strings.easy.sigClaimed}</span>
    <span className="sig" aria-hidden="true">{claimed.map((hx) => <i key={hx} style={{ backgroundColor: safeCssHex(hx) }} data-hex={hx} data-tip={claimedId} />)}</span>
    <code className="sig-id">{claimedId}</code>
  </div>
  <div className="sig-row">
    <span className="sig-k">{strings.easy.sigMeasured}</span>
    <span className="sig" aria-hidden="true">{measured.map(/* … */)}</span>
    <code className="sig-id">{strings.easy.sigThisRun}</code>
  </div>
  <div className="sig-row">
    <span className="sig-k">{strings.easy.sigClosest}</span>
    <span className="sig" aria-hidden="true">{closest.map(/* … */)}</span>
    <code className="sig-id">{closestId}</code>
  </div>
  <p className="sig-verdict"><span className={`badge ${tone}`}>{verdictWord}</span>{verdictSentence}</p>
</div>
```

```css
.sig-compare { display: grid; gap: 8px; padding: 12px 14px; border-radius: var(--r-lg);
  background: var(--sunken); }
.sig-row { display: grid; grid-template-columns: 72px auto minmax(0, 1fr); gap: 10px; align-items: center; }
.sig-k { font-size: 12px; color: var(--ink-3); }
.sig-id { font: 450 12px var(--f-mono); color: var(--ink-2); overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap; }
.sig-compare .sig i { width: 14px; height: 22px; border-radius: var(--r-chip); box-shadow: var(--swatch-ring); }
.sig-verdict { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--ink); }
```

2. **Compact Color DNA strip.** Render `<ColorDnaStrip variant="verify" phase="done" compact … />` with
   the same props `CheckView` passes (D4), plus a new optional `compact` prop that adds
   `is-compact` to `.sec.dna`. `.dna.is-compact` uses `--band: 24px`, `--rowpad: 8px` and a
   6-slot grid. `EasyReportView.tsx` must import `ColorDnaStrip` (it currently imports only
   `MatchRanking`).
3. **Top-5 as cards.** `<MatchRanking … variant="cards" />` (new optional prop) renders `.rk-cards`:
   five cards in a row, the closest candidate ringed (`.rk.top`), model IDs wrapping instead of
   clipping. Below 720 px: two columns; below 380 px: one column.

**Colophon (graft).** The last element of `.easy-report` (and of the library page):

```tsx
<footer className="colophon">
  <span className="colophon-brand"><span className="mp-logo" aria-hidden="true"><svg viewBox="0 0 32 32"><use href="#mp-mark" /></svg></span>ModelPrism 棱镜</span>
  <span>{strings.common.colophonCredit}</span>
  <span className="mono">rgb100_v1</span>
  <span>{strings.common.colophonLicense}</span>
</footer>
```

```css
.colophon { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 18px; margin-top: 32px;
  padding-top: 16px; border-top: 1px solid var(--line-2); font-size: 12.5px; color: var(--ink-3); }
.colophon-brand { display: inline-flex; align-items: center; gap: 8px; color: var(--ink-2);
  font-weight: 600; }
.colophon .mp-logo { width: 20px; height: 20px; border-radius: 5px; }
.colophon .mp-logo svg { width: 20px; height: 20px; }
.colophon .mono { font-size: 11.5px; }
```

The four items are separate spans — **never** joined with U+00B7.

---

## D. Expert Check

Files: `src/web/styles/check.css`, `components/CheckView.tsx`, `components/ProofSheet.tsx`,
`components/ColorDnaStrip.tsx`, `components/MatchRanking.tsx`, `components/TechnicalDrawer.tsx`,
`components/SwatchBook.tsx`, `components/RgbCubeCanvas.tsx`.

### D1 Shell and rail

```css
.shell { display: grid; grid-template-columns: var(--rail) minmax(0, 1fr); gap: 24px;
  max-width: 1600px; margin: 0 auto; padding: 20px 24px 48px; align-items: start; }
.rail { position: sticky; top: calc(var(--header-h) + 20px);
  max-height: calc(100vh - var(--header-h) - 40px); overflow-y: auto; scrollbar-width: thin;
  background: var(--panel); border-radius: var(--r-xl); box-shadow: var(--shadow-1); padding: 6px 0; }
.canvas { min-width: 0; display: flex; flex-direction: column; gap: 24px; }
@media (max-width: 1100px) {
  .shell { grid-template-columns: 1fr; }
  .rail { position: static; max-height: none; }
}
@media (max-width: 720px) { .shell { padding: 12px 12px 40px; gap: 12px; } }
```

The rail is a card, not a bordered column: the old `border-right` + `height: calc(100vh - 57px)`
is replaced by the sticky card above. It keeps its own scrollbar so the run button stays reachable
while the canvas scrolls.

### D2 Rail sections 01–04

The real DOM per section is: `.rs > h3.rs-h` (`span.idx` + title + `em` English label),
`.fl` label rows, `.seg`, `.in` fields, `.in-wrap` + `.ibtn`, `.libhit-btn`, `.modes`,
`.switch-row`, `details.adv`, `.btn-run`, `.demos`.

```css
.rs { padding: 18px 20px; border-bottom: 1px solid var(--line-2); }
.rs:last-child { border-bottom: 0; }
.rs-h { margin: 0 0 14px; display: flex; align-items: baseline; gap: 10px;
  font-size: 13px; font-weight: 600; letter-spacing: 0.01em; }
.rs-h .idx { font: 600 11px/1 var(--f-mono); color: var(--ink-3); }
.rs-h em { display: none; }              /* ENDPOINT / CLAIMED / SAMPLING / DEMO retire */

.fl { display: flex; justify-content: space-between; align-items: baseline; gap: 8px;
  margin: 14px 0 6px; font-size: 12.5px; color: var(--ink-2); }
.fl:first-of-type { margin-top: 0; }
.fl .hint { color: var(--ink-3); font-size: 11.5px; font-family: var(--f-sans); }  /* prose, not mono */
.fl-link { border: 0; background: none; padding: 0; font-size: 12px; color: var(--accent-text);
  text-decoration: underline; text-underline-offset: 3px; }
.fl-link:hover { color: var(--accent-hover); }

.libhit, .libhit-btn { display: flex; align-items: center; gap: 8px; margin: 8px 0 0;
  font-size: 12.5px; color: var(--ink-2); min-height: 22px; }
.libhit-btn { width: 100%; padding: 6px 8px; margin: 6px -8px 0; border-radius: var(--r);
  border: 1px solid transparent; background: none; text-align: left; }
.libhit-btn:hover { background: var(--raised); color: var(--ink); }
.libhit .sig, .libhit-btn .sig { display: flex; margin-left: auto; flex-shrink: 0; }
.libhit .sig i, .libhit-btn .sig i { width: 11px; height: 20px; border-radius: var(--r-chip);
  box-shadow: var(--swatch-ring); }
.libhit.miss { color: var(--ink-3); }

/* verdict dot -> shape glyph: the tone is never colour-only */
.vdot { width: 10px; height: 10px; flex: none; display: inline-block; background: var(--ink-3);
  -webkit-mask: var(--ico-info) center / contain no-repeat; mask: var(--ico-info) center / contain no-repeat; }
.vdot.ok { background: var(--ok); mask-image: var(--glyph-ok); -webkit-mask-image: var(--glyph-ok); }
.vdot.warn { background: var(--warn); mask-image: var(--glyph-warn); -webkit-mask-image: var(--glyph-warn); }
.vdot.bad { background: var(--bad); mask-image: var(--glyph-bad); -webkit-mask-image: var(--glyph-bad); }

.modes { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.mode { position: relative; display: grid; grid-template-columns: 1fr auto; row-gap: 2px;
  padding: 10px 12px; border-radius: var(--r-lg); border: 1px solid transparent;
  background: var(--panel); box-shadow: inset 0 0 0 1px var(--line); cursor: pointer;
  transition: box-shadow var(--dur-1) var(--ease), background-color var(--dur-1) var(--ease); }
.mode input { position: absolute; opacity: 0; pointer-events: none; }
.mode b { font-size: 13.5px; font-weight: 600; }
.mode .n { font: 650 20px/1 var(--f-sans); font-variant-numeric: tabular-nums; text-align: right;
  letter-spacing: -0.02em; }
.mode small { grid-column: 1 / -1; font-size: 11.5px; color: var(--ink-3); }
.mode:hover { box-shadow: inset 0 0 0 1px var(--line-strong); }
.mode:has(input:checked) { background: var(--accent-soft); box-shadow: inset 0 0 0 2px var(--accent); }
.mode:has(input:focus-visible) { outline: 2px solid var(--focus-color); outline-offset: 2px; }

.btn-run { appearance: none; width: 100%; height: 54px; margin-top: 18px; display: flex;
  align-items: center; justify-content: space-between; gap: 12px; padding: 0 8px 0 22px;
  border: 1px solid transparent; border-radius: var(--r-pill);
  background: var(--accent); color: var(--accent-ink); font-size: 15.5px; font-weight: 600;
  box-shadow: var(--shadow-accent), inset 0 1px 0 rgb(255 255 255 / 0.16);
  transition: background-color var(--dur-1) var(--ease), transform var(--dur-1) var(--ease); }
.btn-run:hover { background: var(--accent-hover); }
.btn-run:active { transform: scale(0.985); }
.btn-run span:last-child { height: 38px; display: inline-flex; align-items: center; gap: 6px;
  padding: 0 14px; border-radius: var(--r-pill); background: rgb(255 255 255 / 0.16);
  font-size: 13px; font-weight: 500; }
.btn-run span:last-child .mono { font-size: 13px; font-weight: 600; }
.btn-run.is-stop { background: var(--panel); color: var(--bad-text);
  box-shadow: inset 0 0 0 1.5px var(--bad-line); }
.btn-run[disabled] { background: var(--sunken); color: var(--ink-4); box-shadow: none; cursor: not-allowed; }

.demos { display: grid; gap: 2px; }
.demo { display: grid; grid-template-columns: 14px minmax(0, 1fr); column-gap: 10px;
  align-items: baseline; text-align: left; padding: 10px 8px; margin: 0 -8px;
  border: 1px solid transparent; border-radius: var(--r); background: none; }
.demo:hover { background: var(--raised); }
.demo[aria-pressed="true"] { background: var(--raised); box-shadow: inset 2px 0 0 var(--accent); }
.demo .t { font-size: 13px; color: var(--ink); font-weight: 500; }
.demo .s { grid-column: 2; font: 400 11.5px var(--f-mono); color: var(--ink-3); margin-top: 1px; }
```

**Markup changes (`CheckView.tsx`)**

| Now | Becomes |
| --- | --- |
| `<em>ENDPOINT</em>`, `<em>CLAIMED</em>`, `<em>SAMPLING</em>`, `<em>DEMO</em>` | keep in the DOM, hidden by `.rs-h em { display: none }` |
| `<label className="mode"><input type="radio"><b>快速</b><span className="n">30</span><small>英文核心</small></label>` | unchanged markup; the call budget `.n` becomes the largest element in the tile |
| `<button className="btn-run"><span>{startBtn}</span><span>{n} 次调用</span></button>` | unchanged; the budget span becomes a pill (CSS above) |
| `<span className="vdot ok" />` in `.libhit-btn` and `.demo` | unchanged markup; `.vdot` is now a shape glyph |
| `<select className="in">` (protocol) | wrap in `<span className="select-wrap">` (B5) |
| `<div className="notice-bar is-error" role="alert">` | unchanged; add a 重试 `.btn.sm` next to the message |

### D3 ProofSheet — idle, running, result

```css
.proof { position: relative; display: grid;
  grid-template-columns: minmax(0, 1fr) 188px;
  grid-template-areas: "main readout" "gauge gauge" "facts facts" "actions actions";
  column-gap: 40px; padding: 28px 32px 26px;
  background: var(--panel); border-radius: var(--r-xl); box-shadow: var(--shadow-1); }
.proof > div:first-of-type { grid-area: main; min-width: 0; }
.proof.is-idle { grid-template-areas: "main main" "gauge gauge" "facts facts" "actions actions"; }
.proof.is-idle .readout { display: none; }
.proof.is-idle .headline { color: var(--ink-2); }
.proof > .reg { display: none; }         /* the four corner registration marks are deleted */
.headline { margin: 16px 0 8px; font-size: var(--fs-h1); line-height: var(--lh-h1);
  font-weight: var(--fw-h1); letter-spacing: -0.01em; }
.summary { margin: 0; max-width: 66ch; color: var(--ink-2); font-size: 14.5px; line-height: 1.65; }
.anomaly-list { margin: 12px 0 0; padding: 0; list-style: none; display: grid; gap: 6px;
  font-size: 13px; color: var(--ink-2); }
.anomaly-list li { display: grid; grid-template-columns: 12px minmax(0, 1fr); gap: 8px; }
.anomaly-list li::before { content: ""; width: 12px; height: 12px; margin-top: 4px;
  background: var(--warn); -webkit-mask: var(--glyph-warn) center / contain no-repeat;
  mask: var(--glyph-warn) center / contain no-repeat; }
.gauge { grid-area: gauge; margin-top: 26px; }
.facts { grid-area: facts; display: flex; flex-wrap: wrap; gap: 6px 28px; margin: 20px 0 0;
  padding-top: 16px; border-top: 1px solid var(--line-2); }
.facts div { display: flex; gap: 8px; align-items: baseline; }
.facts dt { font-size: 12px; color: var(--ink-3); }
.facts dd { margin: 0; font: 500 13px var(--f-mono); color: var(--ink); }
.actions { grid-area: actions; display: flex; flex-wrap: wrap; gap: 8px; margin-top: 20px; }
.actions:empty { display: none; }
```

**Score ring.** Pure CSS on `--score` (0–1), tone from the verdict:

```css
.readout { --tone: var(--ok); grid-area: readout; align-self: start; justify-self: end;
  position: relative; width: 176px; height: 176px; display: grid; place-items: center;
  align-content: center; text-align: center; }
.readout::before { content: ""; position: absolute; inset: 0; border-radius: 50%;
  background: conic-gradient(from 0deg, var(--tone) calc(var(--score, 0) * 1%), var(--sunken) 0);
  -webkit-mask: radial-gradient(circle, transparent 60px, #000 61px);
  mask: radial-gradient(circle, transparent 60px, #000 61px); }
.readout .big-row { display: flex; align-items: baseline; gap: 2px; }
.readout .big { font: var(--fw-display) 60px/1 var(--f-sans); letter-spacing: var(--tracking-display);
  font-variant-numeric: tabular-nums; }
.readout .unit { font-size: 14px; font-weight: 500; color: var(--ink-3); margin-top: 2px; }
.readout .cap { margin-top: 6px; font-size: 12.5px; font-weight: 500; color: var(--ink-2); }
.proof:has(.stamp.warn) .readout { --tone: var(--warn); }
.proof:has(.stamp.bad) .readout { --tone: var(--bad); }
.readout.is-count { --tone: var(--accent); }     /* a progress ring is never read as a verdict */
```

`ProofSheet.tsx` markup: `<div className={`readout ${phase === "running" ? "is-count" : ""}`} style={{ "--score": animatedScore / 100 }}>`,
and `.big` / `.unit` wrapped in `<div className="big-row">`. The cap text drops its English
micro-label: 匹配度 / Match score, 相似度 / Similarity, 已回收样本 / Samples collected.
The count-up (`requestAnimationFrame`, 640 ms) and the `prefers-reduced-motion` short-circuit stay
exactly as they are.

**Distance ruler.** `renderLinearRuler` keeps `b1 = pct(tau)`, `b2 = pct(tau * 1.35)`,
`pinLeft = pct(d)` and the tick loop **unchanged** — only the styling and the legend are new.

```css
.ruler { position: relative; height: var(--ruler-h); margin: 0 6px; }
.ruler .track { position: absolute; left: 0; right: 0; top: 8px; height: 10px; display: flex;
  gap: 2px; border-radius: var(--r-pill); overflow: hidden; }
.ruler .z { display: block; height: 100%; }
.ruler .z.ok { background: color-mix(in oklab, var(--ok) 34%, var(--panel)); }
.ruler .z.warn { background: color-mix(in oklab, var(--warn) 38%, var(--panel)); }
.ruler .z.bad { background: color-mix(in oklab, var(--bad) 30%, var(--panel)); }
.ruler .z.is-active { box-shadow: inset 0 -2px 0 var(--ink); }   /* the zone holding the reading */
.ruler .tick { position: absolute; top: 24px; width: 1px; height: 6px; background: var(--line-strong); }
.ruler .tl { position: absolute; top: 34px; transform: translateX(-50%);
  font: 450 11.5px/1 var(--f-mono); color: var(--ink-3); }
.ruler .tl:first-of-type { transform: none; }
.ruler .tau { position: absolute; top: -2px; width: 2px; height: 30px; border-radius: 1px;
  background: var(--ink); transform: translateX(-1px); }
.ruler .tau-l { position: absolute; top: 34px; transform: translateX(-50%); padding: 3px 7px;
  border-radius: var(--r-pill); background: var(--ink); color: var(--ink-inv);
  font: 600 11.5px/1 var(--f-mono); white-space: nowrap; }
.ruler .pin { position: absolute; top: 13px; width: 22px; height: 22px; border-radius: 50%;
  background: var(--panel); box-shadow: inset 0 0 0 5px var(--c), 0 2px 6px rgb(0 0 0 / 0.22);
  transform: translate(-50%, -50%); transition: left var(--dur-4) var(--ease-out); }
.ruler .pin-l { position: absolute; top: -26px; transform: translateX(-50%); padding: 4px 8px;
  border-radius: var(--r-pill); background: color-mix(in oklab, var(--c) 16%, var(--panel));
  color: var(--ink); font: 600 12px/1 var(--f-mono); white-space: nowrap; }
.ruler-zones { display: flex; flex-wrap: wrap; gap: 6px 18px; margin-top: 6px; font-size: 12px;
  color: var(--ink-3); }
.ruler-zones span { display: inline-flex; align-items: center; gap: 6px; }
.ruler-zones i { width: 10px; height: 10px; flex: none; background: currentColor;
  -webkit-mask: var(--glyph-ok) center / contain no-repeat; mask: var(--glyph-ok) center / contain no-repeat; }
.ruler-zones .warn i { mask-image: var(--glyph-warn); -webkit-mask-image: var(--glyph-warn); }
.ruler-zones .bad i { mask-image: var(--glyph-bad); -webkit-mask-image: var(--glyph-bad); }
.ruler-cap { margin: 6px 0 0; font-size: 12px; color: var(--ink-3); }
```

`ProofSheet.tsx` adds, after the ruler:

```tsx
<div className="ruler-zones" aria-hidden="true">
  <span className="ok"><i />{strings.results.gaugeSafe} ≤ τ</span>
  <span className="warn"><i />{strings.results.gaugeBorderline} ≤ 1.35 τ</span>
  <span className="bad"><i />{strings.results.gaugeMismatch} &gt; 1.35 τ</span>
</div>
<p className="ruler-cap">{strings.results.gaugeSubtitle}</p>
```

and sets `is-active` on the zone that contains `d` (`d <= tau` → ok, `<= tau*1.35` → warn, else bad).
The zones are tints on `--panel`, never under a swatch; the legend gives shape + word + numeric
bound, and the active zone carries a 2 px ink underline, so the ruler is not colour-only.
The `role="img"` `aria-label` on `.ruler` stays.

**Idle.** `ProofSheet` adds `is-idle` when `phase === "idle"`; the readout is hidden, the gauge shows
`.ticks.is-idle` (16 hatched cells, no data), and the facts row shows 状态 / 协议 / 参考库.
The idle headline and summary change from 影色舞 / HuePrint to 棱镜 / ModelPrism (see I).

**Running.** `ProofSheet` adds `is-running`; the stamp becomes `.stamp.run`:

```css
.stamp.run { gap: 9px; padding-left: 13px; color: var(--accent-text); background: var(--accent-soft);
  box-shadow: inset 0 0 0 1px var(--accent-line); }
.stamp.run::before { width: 8px; height: 8px; border-radius: 50%; -webkit-mask: none; mask: none;
  background: var(--accent); box-shadow: 0 0 0 4px color-mix(in oklab, var(--accent) 22%, transparent);
  animation: mp-pulse 1.4s var(--ease-in-out) infinite; }
@keyframes mp-pulse { 50% { opacity: 0.35; } }
```

The live strip is the **acquisition strip (graft)** with an explicit legend:

```css
.ticks { display: flex; gap: var(--slot-gap); height: 30px; margin-top: 6px; }
.ticks i { flex: 1; border-radius: var(--r-chip);
  background: repeating-linear-gradient(135deg, var(--hatch) 0 1px, transparent 1px 5px); }
.ticks i.on { background-image: none; box-shadow: var(--swatch-ring); }
.ticks i.bad { background: var(--bad-soft); box-shadow: inset 0 0 0 1.5px var(--bad-line); }
.ticks i.fly { background: none; box-shadow: inset 0 0 0 1.5px var(--accent-line);
  animation: mp-pulse 1.4s var(--ease-in-out) infinite; }
.acq-legend { display: flex; flex-wrap: wrap; gap: 6px 16px; margin-top: 8px; font-size: 12px;
  color: var(--ink-3); }
.acq-legend span { display: inline-flex; align-items: center; gap: 6px; }
.acq-legend i { width: 12px; height: 12px; border-radius: var(--r-chip); flex: none; }
```

`ProofSheet` renders `.ticks` with four cell states — `on` (recovered, `data-hex` + `data-tip`
unchanged), `bad` (invalid), `fly` (in flight), and the default hatched cell (not yet sent) —
plus the legend 已回收 / 无效 / 在途 / 待发送 (`strings.probing.acqRecovered`, `acqInvalid`,
`acqInFlight`, `acqPending`). `ProofSheet` takes one new optional prop `inFlight?: number`;
`CheckView` passes `running ? Math.min(concurrency, Math.max(0, totalExpected - samples.length)) : 0`.
`concurrency` is already a `CheckView` prop, so no new state is invented. Under
`prefers-reduced-motion` the `fly` pulse stops (A3).

The stats row (`runningFacts` from `CheckView`) keeps 端点 / 通道 / 模式 and adds 有效率 /
平均延迟 / 估算 Token when they are not already passed — all three are derivable from `samples`
and `usageSummary`.

### D4 Color DNA table

`ColorDnaStrip` renders `<section class="sec dna">` with a head row and `.dna-row.body` rows
(a `<button>` per probe, `aria-pressed` for the 3D filter). Column order is unchanged.

```css
.dna { container-type: inline-size; }
.dna-row { appearance: none; display: grid;
  grid-template-columns: 148px minmax(0, 1fr) 138px minmax(0, 1fr) 164px;
  column-gap: 18px; align-items: center; position: relative;
  width: calc(100% + 24px); margin: 0 -12px; padding: var(--rowpad) 12px;
  border: 1px solid transparent; border-radius: var(--r); background: none; text-align: left; }
.dna-row.is-compare { grid-template-columns: 148px minmax(0, 1fr) minmax(0, 1fr) 164px; }
.dna-row.is-single { grid-template-columns: 164px minmax(0, 1fr) 88px; }
.dna-row.body + .dna-row.body::before { content: ""; position: absolute; left: 12px; right: 12px;
  top: 0; height: 1px; background: var(--line-2); }
.dna-row.body:hover { background: var(--raised); }
.dna-row.body:hover::before, .dna-row.body:hover + .dna-row.body::before { opacity: 0; }
.dna-row.sel { background: var(--raised); box-shadow: inset 2px 0 0 var(--accent); }
.dna-row.head { padding-top: 0; padding-bottom: 10px; margin-bottom: 4px; align-items: end;
  font-size: 12px; font-weight: 500; color: var(--ink-3); border-bottom: 1px solid var(--line-2);
  border-radius: 0; cursor: default; }
.dna-row.head code { display: block; margin-top: 2px; font-size: 12px; color: var(--ink);
  font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dna-row.head code.plain { font-family: var(--f-sans); font-weight: 400; color: var(--ink-3); }

.probe .n { font-size: 13px; color: var(--ink); display: flex; gap: 8px; align-items: baseline; }
.probe .n code { font-size: 10px; color: var(--ink-3); letter-spacing: 0.06em; }
.probe .k { font: 400 10.5px var(--f-mono); color: var(--ink-3); }

.band { position: relative; display: flex; gap: var(--swatch-gap); height: var(--band);
  min-width: 0; border-radius: var(--r-band); overflow: hidden; }
.band::after { content: ""; position: absolute; inset: 0; border-radius: inherit;
  box-shadow: var(--swatch-ring); pointer-events: none; }
.band i { flex: var(--n, 1) 1 0; min-width: 4px; }
.band.empty { background: repeating-linear-gradient(135deg, var(--hatch) 0 1px, transparent 1px 6px); }
.slots { display: grid; grid-template-columns: repeat(var(--slot-cols, 3), minmax(0, 1fr));
  gap: var(--slot-gap); }
.slot { position: relative; height: var(--band); border-radius: var(--r-chip);
  background: repeating-linear-gradient(135deg, var(--hatch) 0 1px, transparent 1px 6px); }
.slot.on { background-image: none; box-shadow: var(--swatch-ring); }
.slot.bad { background: var(--bad-soft); box-shadow: inset 0 0 0 1.5px var(--bad-line); }
.slot.bad::after { content: ""; position: absolute; inset: 0; margin: auto; width: 13px; height: 13px;
  background: var(--bad); -webkit-mask: var(--ico-bad) center / contain no-repeat;
  mask: var(--ico-bad) center / contain no-repeat; }
.slot .hx { display: none; }
:root[data-labels="always"] .slot .hx { display: block; position: absolute; inset: auto 0 -16px;
  font: 450 9.5px/1 var(--f-mono); color: var(--ink-3); text-align: center; }
:root[data-labels="always"] .dna-row.body { padding-bottom: calc(var(--rowpad) + 13px); }

.dist { display: grid; grid-template-columns: 26px minmax(0, 1fr) 40px; gap: 8px; align-items: center;
  font-size: 11.5px; color: var(--ink-3); }
.dist + .dist { margin-top: 5px; }
.dist .bar { position: relative; height: 6px; border-radius: var(--r-pill); background: var(--line-2); }
.dist .bar i { position: absolute; left: 0; top: 0; bottom: 0; border-radius: inherit;
  background: var(--zc, var(--ink-3)); transition: width var(--dur-4) var(--ease-out); }
.dist b { font: 500 12px/1 var(--f-mono); color: var(--ink); text-align: right;
  font-variant-numeric: tabular-nums; }
.dist.dim b { color: var(--ink-3); }
.dist.dim .bar i { opacity: 0.55; }
/* zone glyph: the distance is never colour-only */
.dist .zg { width: 10px; height: 10px; flex: none; background: var(--zc, var(--ink-3));
  -webkit-mask: var(--glyph-ok) center / contain no-repeat; mask: var(--glyph-ok) center / contain no-repeat; }
.dist .zg.warn { mask-image: var(--glyph-warn); -webkit-mask-image: var(--glyph-warn); }
.dist .zg.bad { mask-image: var(--glyph-bad); -webkit-mask-image: var(--glyph-bad); }
```

**Markup changes (`ColorDnaStrip.tsx`)**

1. In the `DistanceBar` component, add the zone glyph before the number:
   `<i className={`zg ${zone}`} aria-hidden="true" />` where `zone` is the same value already used
   for `--zc` (`ok` ≤ 0.14, `warn` ≤ 0.28, `bad` > 0.28). The `<b>` keeps its `title` with the
   full-precision value.
2. The legend in `.sec-h` becomes glyph + word + bound:
   `<span><i className="zg ok" aria-hidden="true" />≤ 0.14 {closenessMatch}</span>` etc.
   `.legend i` must therefore be `10px` with the glyph masks, not a 16×5 bar.
3. Header `<code>` elements that hold prose (`3 × 每探针`, `vs 声称 / vs 候选`, `（= 声称）`) get
   `className="plain"`.
4. New optional prop `compact?: boolean` → `<section className={`sec dna${compact ? " is-compact" : ""}`}>`.
   `.dna.is-compact .dna-row` uses `124px minmax(0,1fr) 176px minmax(0,1fr) 150px`,
   `--band: 24px`, `--rowpad: 8px`.

**Reflow.** Keep the real container query and add the phone rules:

```css
@supports (container-type: inline-size) {
  @container (max-width: 820px) {
    .dna-row { grid-template-columns: 1fr 1fr 1fr; row-gap: 8px; }
    .dna-row.is-compare { grid-template-columns: 1fr 1fr; row-gap: 8px; }
    .dna-row .probe { grid-column: 1 / -1; }
    .dna-row .dcol { grid-column: 1 / -1; display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .dna-row.is-compare .dcol { grid-template-columns: 1fr; }
    .dna-row .dcol .dist + .dist { margin-top: 0; }
    .dna-row.head .probe, .dna-row.head .dcol { display: none; }
  }
}
@media (max-width: 720px) {
  .dna-row { grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr); row-gap: 8px; }
  .dna-row .dcol { grid-column: 1 / -1; }
  .dna.is-compact .dna-row { grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr); row-gap: 8px; }
  .dna.is-compact .dna-row .dcol { grid-column: 1 / -1; }
}
@media (max-width: 380px) {
  .dna-row, .dna.is-compact .dna-row { grid-template-columns: minmax(0, 1fr); }
}
```

The `@media (max-width: 860px)` block in the current `check.css` is **deleted**: it hides
`.dna-row.head .probe` and `.dcol` at 860 px, which loses the measured-interface column on
phones. The container query above replaces it.

### D5 Top-5 ranking and distance readouts

```css
.two { display: grid; grid-template-columns: minmax(0, 1.08fr) minmax(0, 1fr); gap: 32px;
  align-items: start; }
.rk { appearance: none; position: relative; width: calc(100% + 20px); margin: 0 -10px;
  display: grid; grid-template-columns: 26px minmax(0, 1fr) auto 64px; gap: 14px; align-items: center;
  padding: 14px 10px; border: 1px solid transparent; border-radius: var(--r); background: none;
  text-align: left; }
.rk + .rk::before { content: ""; position: absolute; left: 10px; right: 10px; top: 0; height: 1px;
  background: var(--line-2); }
.rk:hover { background: var(--raised); }
.rk:hover::before, .rk:hover + .rk::before { opacity: 0; }
.rk .no { font: 600 12px/1 var(--f-sans); color: var(--ink-3); font-variant-numeric: tabular-nums; }
.rk.top .no { color: var(--ink); }
.rk .id { font: 500 13.5px/1.35 var(--f-mono); letter-spacing: -0.01em; white-space: nowrap;
  overflow: hidden; text-overflow: ellipsis; }
.rk .id span { color: var(--ink-3); font-weight: 400; }
.rk.top .id { font-weight: 650; }
.rk .meta { display: flex; align-items: center; gap: 6px; margin-top: 4px; font-size: 12px;
  color: var(--ink-3); flex-wrap: wrap; }
.rk .meta .tag { padding: 2px 8px; border-radius: var(--r-pill); background: var(--info-soft);
  color: var(--info-text); font-size: 11.5px; font-weight: 500; }
.rk .meta .tag::before { content: none; }
.rk .meta .tag.claimed { background: var(--panel); color: var(--ink); font-weight: 650;
  box-shadow: inset 0 0 0 1px var(--line); }
.rk .meta .tag.twin { color: var(--ink); }
.rk .meta .tag.twin::before { content: "≈"; font-family: var(--f-mono); color: var(--warn-text);
  margin-right: 4px; }
.rk .sc { text-align: right; font: 650 19px/1 var(--f-sans); letter-spacing: -0.03em;
  font-variant-numeric: tabular-nums; }
.rk .sc small { font-size: 11.5px; font-weight: 500; color: var(--ink-3); letter-spacing: 0;
  margin-left: 1px; }
.rk .sc::after { content: ""; display: block; height: 4px; margin-top: 7px; border-radius: var(--r-pill);
  background: linear-gradient(90deg, var(--ink-3) calc(var(--w, 0) * 100%), var(--line-2) 0); }
.rk.top .sc::after { background: linear-gradient(90deg, var(--ink) calc(var(--w, 0) * 100%), var(--line-2) 0); }
.rk-note { display: flex; gap: 10px; margin: 12px 0 0; padding: 10px 12px; border-radius: var(--r);
  background: var(--info-soft); font-size: 12.5px; color: var(--ink-2); }
.rk-note-mark { width: 14px; height: 14px; flex: none; margin-top: 2px; background: var(--ink-3);
  -webkit-mask: var(--ico-info) center / contain no-repeat; mask: var(--ico-info) center / contain no-repeat; }
.sig { display: inline-flex; gap: var(--swatch-gap); flex: none; }
.sig i { display: block; width: 14px; height: 22px; border-radius: var(--r-chip);
  box-shadow: var(--swatch-ring); }
```

* `MatchRanking.tsx`: remove `<small>NEAREST</small>` from the `.sec-h h2` (or leave it; CSS hides
  `.sec-h h2 small`). Add `className="tag claimed"` to the 声称 tag and `className="tag closest"`
  to the top non-claimed candidate. `--w` on `.rk` is unchanged.
* The `◆` `::before` on every tag is removed; tags are neutral pills, and only 量化同源 keeps a
  glyph (`≈`).
* `.rk-cards` (Easy evidence, C7) overrides the row grid with
  `grid-template-areas: "no sc" "sig sig" "id id"`.

**Distance readouts** (`DistanceReadoutTable` inside `SwatchBook.tsx`, class `.ro`):

```css
.ro { width: 100%; border-collapse: collapse; }
.ro th, .ro td { padding: 10px 0; border-bottom: 1px solid var(--line-2); text-align: left;
  font-weight: 400; vertical-align: baseline; }
.ro th { font-size: 12.5px; color: var(--ink-2); }
.ro th code { display: block; font-size: 10.5px; color: var(--ink-3); }
.ro td { font: 500 14px var(--f-mono); text-align: right; white-space: nowrap; color: var(--ink);
  font-variant-numeric: tabular-nums; }
.ro tr.key td { font-size: 18px; }
.ro tr.key th { color: var(--ink); }
.ro tr.key td .badge { margin-left: 10px; vertical-align: 2px; height: 22px; font-size: 11.5px;
  padding: 0 8px 0 6px; }
```

**Boxed primary readout with a verdict pill (graft).** In the `tr.key` row (the `u_reg_clipped`
statistic) add a pill that states the threshold relation in words:
`<span className={`badge ${tone}`}>{tone === "ok" ? strings.results.belowTau : tone === "warn" ? strings.results.nearTau : strings.results.aboveTau}</span>`
with `tone` from `d <= tauMid` / `<= tauMid * 1.35` / above. `tauMid` is already a prop of
`DistanceReadoutTable`.

### D6 Deep inspection: tabs, cube, swatch book, probe log

```css
.tabs { display: inline-flex; align-items: center; gap: 2px; padding: 3px; background: var(--sunken);
  border-radius: var(--r-pill); border: 1px solid transparent; box-shadow: inset 0 0 0 1px var(--line); }
.tabs button { appearance: none; border: 0; background: none; height: calc(var(--ctl-h-sm) - 4px);
  padding: 0 16px; border-radius: var(--r-pill); font-size: 13.5px; font-weight: 500;
  color: var(--ink-2); white-space: nowrap; }
.tabs button:hover { color: var(--ink); }
.tabs button[aria-selected="true"] { background: var(--panel); color: var(--ink); font-weight: 600;
  box-shadow: var(--shadow-1); }
.cube-hint { font-size: 12px; color: var(--ink-3); }

.cube-wrap { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) 224px;
  gap: 24px; margin-top: 18px; }
.cube-canvas { width: 100%; height: 430px; display: block; cursor: grab; touch-action: none;
  background: var(--panel);              /* FLAT: the old radial vignette + graticule is removed */
  border-radius: var(--r-lg); box-shadow: inset 0 0 0 1px var(--line-2); }
.cube-canvas.is-compact { height: 300px; }
.cube-canvas:active { cursor: grabbing; }
.cube-side { font-size: 12.5px; color: var(--ink-2); display: grid; align-content: start; gap: 18px; }
.cube-side h4 { margin: 0 0 8px; font-size: 12px; font-weight: 500; color: var(--ink-3); }
.chk { display: flex; align-items: center; gap: 10px; padding: 4px 0; cursor: pointer; }
.glyph { width: 12px; height: 12px; flex: none; }
.glyph.ring { border-radius: 50%; box-shadow: inset 0 0 0 1.5px var(--ink-2); }
.glyph.sq { border-radius: 3px; background: var(--ink-2); }
.glyph.dot { width: 5px; height: 5px; margin: 0 3.5px; border-radius: 50%; background: var(--ink-2); }
```

* **The cube canvas background must be flat.** The current rule paints
  `radial-gradient(... var(--bg) ...)` plus a `repeating-linear-gradient` graticule behind the
  point cloud; that is a tinted surface under data and is removed. `RgbCubeCanvas.tsx` needs **no
  change**: it reads `--line`, `--ink` and `--ink-3`, which are literal hex in every theme block.
* `.cube-side h4` loses `text-transform: uppercase` and the mono micro-label treatment.
* The probe filter `<select className="in">` gets the `.select-wrap` wrapper (B5).

**Swatch book** (`SwatchBook.tsx`, `.book` / `.chip`):

```css
.book { display: grid; grid-template-columns: repeat(auto-fill, minmax(116px, 1fr));
  gap: 18px 14px; margin-top: 20px; }
.chip { margin: 0; border-radius: var(--r); background: var(--panel);
  box-shadow: inset 0 0 0 1px var(--line-2); overflow: hidden; }
.chip .c { aspect-ratio: 1 / 0.78; background: repeating-linear-gradient(135deg, var(--hatch) 0 1px, transparent 1px 5px); }
.chip .c[data-hex] { background-image: none; }
.chip .l { padding: 8px 9px 9px; border-top: 1px solid var(--line-2); }
.chip .l b { display: block; font: 500 12px var(--f-mono); letter-spacing: 0.02em; color: var(--ink); }
.chip .l span { display: block; font-size: 11px; color: var(--ink-2); margin-top: 2px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.chip .l small { display: block; font: 400 10.5px var(--f-mono); color: var(--ink-3); margin-top: 1px; }
```

The chip's colour area is a plain rectangle (no radius of its own, no border on the colour
itself); the 1 px frame is drawn by the figure, outside the colour area.

**Probe log** (`TechnicalDrawer.tsx`):

```css
.table-region { margin-top: 18px; overflow-x: auto; border-top: 1px solid var(--line-2); }
.probe-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.probe-table th, .probe-table td { padding: 9px 10px; border-bottom: 1px solid var(--line-2);
  text-align: left; vertical-align: middle; }
.probe-table th { font-size: 12px; font-weight: 500; color: var(--ink-3);
  border-bottom-color: var(--line-2); }
.swatch-inline { display: inline-flex; align-items: center; gap: 8px; font: 400 12px var(--f-mono); }
.swatch-inline i { width: 14px; height: 14px; border-radius: var(--r-chip);
  box-shadow: var(--swatch-ring); display: inline-block; forced-color-adjust: none; }
```

`.probe-table th` loses `text-transform: uppercase` and the mono micro-label treatment.
`.idle-note` (`strings.results.noSamples`) becomes `<div className="empty"><p>…</p></div>`.

### D7 Expert states

| State | What is on screen |
| --- | --- |
| **idle** | `.proof.is-idle`: 待命 stamp (info tone, `--ico-info`), the explanatory headline and summary, `.ticks.is-idle` (16 hatched cells), facts 状态 等待输入 / 协议 rgb100_v1 / 参考库 200 个模型, no readout, no actions. The rail's run button is enabled only when Base URL and model ID are valid. |
| **running** | `.proof.is-running`: 采样中 stamp (`.stamp.run`), `.readout.is-count` with 已回收样本 n / total, the acquisition strip + legend, the stats row, and 中止采样 (`.btn.danger`). The DNA table below renders in `phase="running"` with hatched slots filling in. |
| **partial** | A result exists but `validResponses / totalResponses < 0.8`, or `recommendStage2` is true: a `.notice-bar.is-warn` above the proof sheet reads `strings.results.partialWarn(valid, total)`, and the 深度复核 primary action is present. |
| **error** | `.notice-bar.is-error` above the canvas (`role="alert"`): `strings.common.errorPrefix` + message + a 重试 `.btn.sm`. The proof sheet stays in idle; recovered samples are kept. |
| **offline** | `.notice-bar.is-offline` (`--ico-offline`): `strings.common.offline`. The run aborts, samples are kept, and the run button reads 继续检测 (`strings.common.resumeBtn`). |

### D8 Expert Check on a phone (360–390 px)

```css
@media (max-width: 720px) {
  .proof { grid-template-columns: minmax(0, 1fr);
    grid-template-areas: "readout" "main" "gauge" "facts" "actions"; padding: 22px 18px; }
  .readout { justify-self: start; width: 148px; height: 148px; }
  .readout .big { font-size: 50px; }
  .rs { padding: 16px; }
  .modes { gap: 6px; }
  .two { grid-template-columns: 1fr; }
  .cube-wrap { grid-template-columns: 1fr; }
  .cube-canvas { height: 300px; }
  .ruler .tl:nth-of-type(even) { display: none; }   /* tick labels stop colliding */
  .ruler .pin-l { display: none; }                   /* the value moves into .ruler-readout */
  .ruler-readout { display: block; }
}
@media (max-width: 380px) {
  .modes { grid-template-columns: 1fr; }
  .facts { gap: 4px 16px; }
}
```

```css
.ruler-readout { display: none; margin: 8px 0 0; font: 500 12px/1.4 var(--f-mono); color: var(--ink-2); }
```

`.ruler-readout` **does not exist in the code today** — there is no `ruler-readout` anywhere in
`src/web` (verified), so this is new markup, not a restyle. Add it in `renderLinearRuler()` as a
**sibling** of `.ruler` (`.ruler` is `role="img"`, so anything inside it is hidden from assistive
tech), built from two spans — never a separator glyph:

```tsx
<>
  <div className="ruler" role="img" aria-label={…}>…</div>
  <p className="ruler-readout" aria-hidden="true">
    <span>d {d.toFixed(4)}</span>
    <span>τ {tau.toFixed(4)}</span>
  </p>
</>
```
Add `.ruler-readout span + span { margin-inline-start: 12px; }` to the rule above. `aria-hidden` is
correct because the `role="img"` `aria-label` on `.ruler` already carries both numbers.

On a phone the rail is a full-width card above the canvas, the mode tiles stay two-up until
380 px, and the DNA table reflows per D4. Nothing may exceed the viewport: `.app-main` keeps
`overflow-x: clip` and every long model ID uses `overflow-wrap: anywhere` or `word-break: break-all`.

## E — Expert Compare

### E1 What the real code is (verified)

* `src/web/components/CompareView.tsx` (850 lines) has **no stylesheet of its own**. Nothing in
  `src/web/styles` matches `.cmp*`, `.compare*`, `.side*` or `.vs*` — every rule it uses comes from
  `check.css` + `primitives.css`. So this section is (a) one new file, (b) a short list of TSX edits.
* DOM: `div.shell` → `aside.rail[aria-label={strings.compare.heroTitle}]` + `div.canvas`.
* Rail = three `section.rs`, each with `h3.rs-h` (`span.idx` `01`/`02`/`03` + title + `em` English tag):
  * **01 / 02** — the two endpoints: `.fl` row → `.seg` of five provider buttons (`aria-pressed`),
    `label.fl` + `input.in.mono` (Base URL), `label.fl` + `.in-wrap` (`input.in.mono` + `.ibtn` eye),
    `label.fl` + `input.in.mono` (model), `details.adv` (protocol `select.in`, conditional Cloudflare
    account ID). Section 02 additionally carries a `.fl-link` swap button inside its first `.fl` row.
  * **03** — sampling: transport `.seg`, `p.fl > span.hint`, `.modes[role="radiogroup"]` with four
    `label.mode` (radio + `b` + `span.n` + `small`), then `.btn-run` / `.btn-run.is-stop`.
* Canvas = optional `.notice-bar.is-error[role="alert"]` (with an `.ibtn` dismiss),
  `ProofSheet mode="compare"`, `ColorDnaStrip variant="compare"`, and — only when
  `result && !running` — `div.reveal` containing `DistanceReadoutTable` (`.sec` > `.sec-h` >
  `table.ro`) plus a second `section.sec` whose `.sec-h` holds `.tabs[role="tablist"]` (three buttons,
  `role="tab"`, `aria-selected`) and `span.cube-hint`, followed by three `div[hidden]` panels
  (`RgbCubeCanvas`, `SwatchBook`, `TechnicalDrawer`).
* Real data already in scope — nothing below needs a new prop: `samplesA`, `samplesB`, `totalPerSide`,
  `combinedSamples`, `totalExpected = totalPerSide * 2`, `comparedLabels`, `runningFacts`, `doneFacts`,
  `result.report.metrics`, `result.report.thresholdTauMid`, `result.report.permutationPValue`,
  `result.report.cellDistancesByCell`, `result.pointsAByCell`, `result.pointsBByCell`,
  `expectedSlotsPerCell`, `taggedCompareSamples`, `perSideCalls`, and the `concurrency` prop.
* **The page `h1` already exists**: `ProofSheet.tsx:381` renders `<h1 className="headline">`. Do **not**
  add a second `h1` in `CompareView`; the rail's `aria-label` is the landmark name and stays.
* Compare verdicts are inline bilingual literals in `ProofSheet.tsx` (`same_model` → SAME MODEL /
  `ok stamped`, `drifted` → DRIFTED / `warn stamped`, `different_model` → DIFFERENT / `bad stamped`,
  `insufficient_data` → INSUFFICIENT / `stamped`). They already carry words, so "never colour-only" is
  satisfied; D3 adds the glyph.
* Compare uses **no brand spectrum at all**. A/B identity is a letter plus a shape (the 3D legend already
  says `◎` for A and `◆` for B — `strings.compare.cubeSubtitle`). Keep it that way; do not colour-code
  the two sides.

### E2 New file `src/web/styles/compare.css`

`main.tsx` gains one import, immediately after `check.css` (order matters — `compare.css` only
overrides, it never re-declares):

```ts
import "./styles/check.css";
import "./styles/compare.css";   // new
import "./styles/library.css";
```

```css
/* ModelPrism — Expert Compare. Extends check.css + primitives.css; re-declares nothing. */

/* two endpoint forms need a wider rail than Check */
.shell.is-compare { grid-template-columns: minmax(360px, 420px) minmax(0, 1fr); }

/* A / B identity: a letter in a bordered chip — never a hue */
.side-badge {
  display: inline-grid; place-items: center;
  inline-size: 20px; block-size: 20px;
  border: 1px solid var(--line);
  border-radius: var(--r-chip);
  background: var(--panel);
  color: var(--ink);
  font: 600 11px/1 var(--f-mono);
}
.rs-h .side-badge { align-self: center; }

/* provider preset row must wrap inside a 420 px rail */
.rs .seg { flex-wrap: wrap; row-gap: 6px; }
.rs .seg button { min-height: 32px; }

/* mode tiles: 2 × 2 in the rail */
.shell.is-compare .modes { grid-template-columns: 1fr 1fr; }

/* swap control — a text link, so it needs 4.5:1 text, not a border */
.fl-link {
  color: var(--ink-2);
  text-decoration: underline;
  text-decoration-color: var(--line);
  text-underline-offset: 3px;
}
.fl-link:hover { color: var(--ink); text-decoration-color: currentColor; }
.fl-link[disabled] { color: var(--ink-4); text-decoration: none; cursor: default; }

/* per-side acquisition rows (running / partial) */
.acq-pair { display: grid; gap: 10px; margin: 0 0 18px; }
.acq-row {
  display: grid;
  grid-template-columns: auto auto minmax(0, 1fr) auto;
  gap: 10px; align-items: center;
}
.acq-row .acq-l { font-size: 12px; color: var(--ink-2); }
.acq-row .acq-n {
  font: 500 12px/1 var(--f-mono);
  color: var(--ink-2);
  font-variant-numeric: tabular-nums;
}
.acq-row .acq-strip {
  display: grid; grid-auto-flow: column; grid-auto-columns: 1fr;
  gap: 1px; block-size: 10px;
}

/* zone glyph beside the primary distance value (glyph itself is defined in B5) */
.ro td .glyph { margin-inline-start: 8px; vertical-align: 1px; }
```

The acquisition **cells** are D3's `.acq-c` (`on` / `bad` / `fly` / `wait`) and the four-state legend
(已回收 / 无效 / 在途 / 待发送) is D3's — do not define a second variant here.

### E3 `CompareView.tsx` — seven edits

1. **Shell class.** `<div className="shell">` → `<div className="shell is-compare">`.

2. **Section titles use the dead keys instead of inline ternaries.** `strings.compare.sideALabel`,
   `sideBLabel`, `sideAProgress`, `sideBProgress`, `permLabel` and `cubeSubtitle` exist in both
   locales and are referenced nowhere today. Wire them up:
   * `locale === "zh-CN" ? "端点 A" : "Endpoint A"` → `strings.compare.sideALabel`
     (接口 A 参考基准 / Endpoint A Reference)
   * `locale === "zh-CN" ? "端点 B" : "Endpoint B"` → `strings.compare.sideBLabel`
     (接口 B 待测接口 / Endpoint B Candidate)
   * `locale === "zh-CN" ? "采样" : "Sampling"` → `strings.compare.samplingTitle` (**new key**,
     采样设置 / Sampling Setup)
   * In the two endpoint `h3.rs-h`, **replace `span.idx` with `span.side-badge`** (`A` / `B`). Two
     sides do not need numbering, and the badge is what the canvas, the DNA strip and the cube legend
     refer to. Section 03 keeps `span.idx` `03`. This overrides D2 for these two headings only.

3. **Per-side acquisition rows** — new block in `.canvas`, above `ProofSheet`, rendered while
   `running || (samplesA.length + samplesB.length > 0 && !result)`:

```tsx
<div className="acq-pair">
  {([["A", strings.compare.sideAProgress, samplesA], ["B", strings.compare.sideBProgress, samplesB]] as const).map(
    ([side, label, samples]) => {
      const inflight = Math.min(concurrency, Math.max(0, totalPerSide - samples.length));
      return (
        <div className="acq-row" key={side}>
          <span className="side-badge">{side}</span>
          <span className="acq-l">{label}</span>
          <span className="acq-strip" aria-hidden="true">
            {Array.from({ length: totalPerSide }).map((_, i) => {
              const s = samples[i];
              if (!s) {
                return <i key={i} className={i < samples.length + inflight ? "acq-c fly" : "acq-c wait"} />;
              }
              const hx =
                s.parsed?.status === "valid" && s.parsed.rgb
                  ? (s.parsed.canonical_hex ?? rgb255ToHex(s.parsed.rgb))
                  : null;
              return hx ? (
                <i key={i} className="acq-c on" style={{ backgroundColor: safeCssHex(hx) }} />
              ) : (
                <i key={i} className="acq-c bad" />
              );
            })}
          </span>
          <span className="acq-n">{samples.length}/{totalPerSide}</span>
        </div>
      );
    }
  )}
  <AcqLegend />
</div>
```

   `concurrency` is the real prop already passed into `CompareView`, so the in-flight count is measured,
   not invented. `safeCssHex` must be added to the existing `import { rgb255ToHex } from "../utils/color.js"`.
   `AcqLegend` is the D3 legend component (extract it once and use it in Check too). The existing
   `onActiveSwatchesChange` effect that feeds A+B hexes to the header colour bar is unchanged.

4. **`DistanceReadoutTable`** (`SwatchBook.tsx`) gains two things, both used by Check as well:
   * optional `permLabel?: string`; when passed it replaces `strings.results.permPValue` for the
     permutation row. `CompareView` passes `strings.compare.permLabel` (双端置换检验 p 值 /
     Two-sample permutation p-value).
   * a zone glyph in the primary row's value cell, using the **same cutoffs as the ruler**
     (`ProofSheet.tsx:277-279`: `b1 = τ`, `b2 = τ × 1.35`):

```tsx
const d0 = metrics.u_reg_clipped;
const zone =
  tauMid == null || d0 == null ? null : d0 < tauMid ? "ok" : d0 < tauMid * 1.35 ? "warn" : "bad";
// …
<td>
  {r.value}
  {r.primary && zone && <span className={`glyph ${zone}`} aria-hidden="true" />}
</td>
```

   `aria-hidden` is correct: the verdict stamp above already states the zone in words, so the glyph must
   not be announced a second time.

5. **Deep-inspection section gets a heading and real tabs.** Today that `.sec-h` has no heading at all:
   * add `<h2>{strings.compare.deepTitle}</h2>` (**new key**, 深度检视 / Deep Inspection);
   * add `<p className="sec-sub">{strings.compare.cubeSubtitle}</p>` (dead key) under it;
   * give each tab `id={`cmp-tab-${k}`}` + `aria-controls={`cmp-panel-${k}`}`, and each panel
     `id={`cmp-panel-${k}`}` + `role="tabpanel"` + `aria-labelledby={`cmp-tab-${k}`}` + `tabIndex={0}`;
   * add Left/Right/Home/End handling on the tablist (`setDeepTab` already exists, so this is a ~10-line
     `onKeyDown`).
   * `span.cube-hint` keeps `strings.results.cubeDragHint`.

6. **Idle copy is already right** — `ProofSheet.tsx:219/232` uses `strings.compare.heroTitle` /
   `heroDesc`. No change.

7. **Error / abort tone.** Track `const [aborted, setAborted] = useState(false)`; set it in the
   `AbortError` branch and render `notice-bar is-info` instead of `is-error` when it is set. An abort is
   not an error, and today `strings.common.aborted` is styled as one. Apply the same in `CheckView` if it
   renders `common.aborted` inside an error notice.

### E4 Compare states

| State | Real trigger | What renders |
|---|---|---|
| idle | `!result && !running` | `ProofSheet` idle: `h1` = `compare.heroTitle`, summary = `compare.heroDesc`, the three idle facts (状态 / 协议 / 参考库) |
| running | `running` | `.acq-pair` + `ProofSheet` running (`runningHeadline`, `runningFacts`) + `ColorDnaStrip` live samples |
| done | `result && !running` | `.reveal` block |
| **partial** | one side produced samples, then `onError` fired → `errorMsg`, `result` stays `null` | notice **and** the `.acq-pair` rows **and** the DNA strip stay visible, so recovered samples are not thrown away. Today only the notice renders — that is the gap this row closes. |
| aborted | `err.name === "AbortError"` → `errorMsg = strings.common.aborted` | same as partial, tone `is-info` (E3.7) |
| offline | **not detectable today** | nothing in `src/web` reads `navigator.onLine` (verified). Do not fake this state in Compare; it arrives with the `useOnline()` hook in H3. |

### E5 Compare on a phone

```css
@media (max-width: 1080px) {
  .shell.is-compare { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 720px) {
  .acq-row { grid-template-columns: auto minmax(0, 1fr) auto; }
  .acq-row .acq-l { display: none; }          /* the badge carries the side */
  .shell.is-compare .modes { gap: 6px; }
  .ro th code { display: block; }             /* metric key drops under its label */
}
@media (max-width: 380px) {
  .shell.is-compare .modes { grid-template-columns: 1fr; }
}
```

The three `.rs` sections already stack inside one rail. `.in-wrap .ibtn` keeps its 44 × 44 touch target
(B5). Long model IDs from `comparedLabels` use `overflow-wrap: anywhere`.

## F — Library

### F1 Page (`LibraryView.tsx` + `library.css`)

Real DOM: `.canvas-wide` > `.lib-top` (`div` > `h1` + `small` + `p`; `.lib-controls` > search
`.in`, stealth `.btn` (`◇` + `small` count), sort `select.in`, enroll `.btn.primary`) +
`.lib-pills` (`.pill-filter` × N, `aria-pressed`) + per-vendor `section.vg` > `h3.vg-h` (two spans) >
`.vg-list` > `button.lm` (`.sig` with six `i`, `.id` with `.vp`, `.n` with `.imp`).

1. **Use the dead parameterised key for the title and retire the English micro-label.**
   `strings.library.heroTitle(countLabel)` / `library.heroDesc` exist in both locales and are used
   nowhere. `h1` becomes `{strings.library.heroTitle(countLabel)}` (参考指纹库（200 模型） /
   Fingerprint Library (200 Models)); delete `<small>{countLabel} MODELS</small>`. Keep the
   `countLabel` fallback (`models.length > 0 ? String(models.length) : "200"`) and the `p` switched to
   `strings.library.heroDesc`.

2. **Legend (graft).** Today `◇` and `◆` are `title` tooltips only — invisible on touch and unreadable
   by keyboard. Add a visible legend under `.lib-top`, before `.lib-pills`:

```tsx
<ul className="lib-legend">
  <li>
    <span className="sig" aria-hidden="true">
      {Array.from({ length: 6 }).map((_, i) => (
        <i key={i} style={{ backgroundColor: "var(--hatch)" }} />
      ))}
    </span>
    {strings.library.legendSwatches}
  </li>
  <li><span className="n">12c  480p</span>{strings.library.legendCounts}</li>
  <li><span className="imp">◇</span>{strings.library.canaryBadge}</li>
  <li><span className="imp">◆</span>{strings.library.customBadge}</li>
</ul>
```

   **New keys:** `library.legendSwatches` (6 色为代表签名色 / 6 swatches = modal signature colors),
   `library.legendCounts` (单元数 / 样本点数 · cells / sample points). `canaryBadge` and `customBadge`
   already exist and keep their tooltips.

3. **Swatches become data chips (mandatory fix).** `.lm .sig i` is 8 × 20 px today — a chrome-shaped
   strip. Make it a discrete square-ish chip on the neutral row: `inline-size: 10px; block-size: 10px;
   border-radius: var(--r-chip); box-shadow: var(--swatch-ring);` with `.sig { gap: 2px; }`. `--hatch`
   stays as the "no swatch" fill. The same rule applies to the inspector's `.sig i` (F2).

4. **Row and group headers.**
   * `.lm`: `min-height: 44px` under `@media (pointer: coarse)`; hover stays `--raise`; the global
     focus ring applies.
   * `.lm .n`: add `font-variant-numeric: tabular-nums`; the two-space gap in `12c  480p` stays (no
     separator glyph).
   * `.vg-h`: drop `text-transform: uppercase` and `letter-spacing: 0.16em` (the English micro-label
     treatment is retired). Vendor name `13px/600 var(--ink)`, count `12px var(--f-mono) var(--ink-3)`.

5. **Controls.** `.pill-filter` 28 → 32 px high and `border: 1px solid var(--line)` (3:1), not
   `--line-2`; pressed state unchanged (`--ink` fill). `.lib-controls .in` `260px` →
   `min(260px, 100%)`. Move the two inline `style={{ height: "36px" }}` off the buttons into
   `.lib-controls .btn { height: 36px; }`.

6. **Empty state gains a reset.** Keep `.idle-note` + `strings.library.emptyState`, and when a filter is
   active offer the way out — **new key** `library.resetFilters` (清除筛选 / Clear filters):

```tsx
{groupedVendors.length === 0 && (
  <div className="idle-note">
    <p>{strings.library.emptyState}</p>
    <button
      type="button"
      className="btn"
      onClick={() => { setSearch(""); setVendor("all"); setStealthOnly(false); }}
    >
      {strings.library.resetFilters}
    </button>
  </div>
)}
```

7. **Colophon — reuse the block already specified in §C; do not define a second one.** §C fixes the
   markup (`.colophon-brand` with the `#mp-mark` logo, `common.colophonCredit`, the mono `rgb100_v1`
   tag, `common.colophonLicense`) and its CSS. The library page renders that same block as the last
   element of `.canvas-wide`, exactly as `.easy-report` does. `rgb100_v1` is the real protocol tag
   already shown in `ProofSheet`'s idle facts; the method credit is `common.colophonCredit` (I4).

```css
.lib-legend {
  display: flex; flex-wrap: wrap; gap: 8px 22px;
  margin: 14px 0 0; padding: 0; list-style: none;
  font-size: 12px; color: var(--ink-2);
}
.lib-legend li { display: inline-flex; align-items: center; gap: 8px; }
```

### F2 Library inspector dialog

Real DOM (`Dialogs.tsx`): `NativeModal` (not narrow → 860 px) titled `model.id`; loading branch is
`p.idle-note` + `strings.common.loading`; then a header row with `.sig` (`i` 16 × 26 inline) and a mono
meta line `{vendor}  ◆  {family}  ◆  {n} {cellsUnit}{"  ◇ Stealth"}`, a `.seg` for standard/stealth
(only when both exist), `.btn.primary` verify, `.btn.danger` delete (+ confirm/cancel), then
`RgbCubeCanvas compact` and `ColorDnaStrip variant="single"`.

1. **Meta line: `◆` stops being a separator.** `◆`/`◇` are badges; separators are layout:

```tsx
<p className="insp-meta">
  <span>{model.vendor}</span>
  <span>{model.family}</span>
  <span>{Object.keys(displayCells).length} {strings.library.cellsUnit}</span>
  {hasStealth && (
    <span className="badge"><span className="imp">◇</span>{strings.library.inspectorStealthTab}</span>
  )}
  {model.isCustom && (
    <span className="badge"><span className="imp">◆</span>{strings.library.customBadge}</span>
  )}
</p>
```

```css
.insp-meta {
  display: flex; flex-wrap: wrap; gap: 4px 14px;
  margin: 0;
  font: 400 12px/1.5 var(--f-mono);
  color: var(--ink-2);
}
.insp-meta .badge { display: inline-flex; align-items: center; gap: 5px; }
```

   This also removes the untranslated `◇ Stealth` literal.

2. **Swatch caption + chip shape.** `i` 16 × 26 → 22 × 22 with `--r-chip` + `--swatch-ring`; add the dead
   key as a caption: `<span className="insp-cap">{strings.library.inspectorSwatches}</span>`
   (代表色带 / Signature Swatches).

3. **Long mono title.** `NativeModal` gains an optional `className` prop (it only supports `narrow`
   today); the inspector passes `is-inspector`, and
   `.app-dialog.is-inspector .dialog-title { font: 500 15px/1.4 var(--f-mono); overflow-wrap: anywhere; }`.

4. **No-cells case.** When `Object.keys(displayCells).length === 0`, skip the cube and the strip and
   render `<p className="idle-note">{strings.results.noSamples}</p>` (暂无样本数据 / No samples yet —
   existing key, no new copy).

5. **States.** loading · ready · custom-delete-confirm · no-cells. No offline state — the dialog reads
   local data only.

### F3 Enroll dialog

Real DOM: `EnrollBaselineDialog`, `narrow` (520 px), `dismissible={!running}`; transport `.seg`;
`label.fl` + `input.in.mono` (URL, `aria-invalid`); `label.fl` + `.in-wrap` (key + eye `.ibtn`);
model; baseline ID; a two-column grid (display name, vendor); a two-column grid (mode `select.in`,
protocol `select.in`); conditional Cloudflare account ID; `.notice-bar.is-error[role="alert"]`; a
progress block (`.fl` with `probing.progressLabel` + mono `n/total`, then `.ticks` with
`i` / `i.on` / `i.bad`); then `.btn-run` / `.btn-run.is-stop`.

1. **Add the missing family field — this is a bug, not a restyle.** `family` state exists, is submitted
   (`family: family.trim() || "custom"`), and `strings.library.enrollFamilyLabel` exists, but there is no
   input for it. Add it beside vendor in the two-column grid, with the same `label.fl` + `input.in`
   pattern and `placeholder="custom"`.

2. **Progress strip becomes the acquisition strip.** The `i` / `i.on` / `i.bad` classes are already
   correct; restyle `.ticks` per D3 (`--r-chip`, 1 px gaps, `--hatch` for empty) and add in-flight
   cells: `inflight = Math.min(concurrency, total - samples.length)` — `concurrency` is already a prop of
   this dialog — rendered as `<i className="acq-c fly" />`. Add the same four-state legend under the
   strip.

3. **Validation messages.** `aria-invalid` is already wired from `validity.valid`. Add
   `.in[aria-invalid="true"] { border-color: var(--bad); }`, an `--ico-bad` glyph in the `.fl` row, and
   `aria-describedby` pointing at a `.fl-err` message. Reuse `check.validationUrl` and
   `check.validationModel`; **new key** `library.enrollIdInvalid` (请填写基准 ID / Enter a baseline ID) —
   the ID input is `type="text" required`, so emptiness is the only invalid state it can reach. Do not
   invent a format rule.

4. **Close during a run.** `handleClose` aborts the sweep, and `dismissible={!running}` already blocks
   the backdrop/ESC path. Leave the `×` enabled — aborting is the honest action — and give it
   `title={strings.check.stopBtn}` while `running` so the behaviour is discoverable.

## G — Settings and About

### G1 Dialog shell (`dialogs.css`)

Real rules today: `dialog.app-dialog` (`padding: 0`, `border: 1px solid var(--line)`,
`border-radius: var(--r)`, `background: var(--panel)`, `box-shadow: var(--shadow-float)`,
`width: min(860px, calc(100vw - 32px))`, `max-height: calc(100vh - 48px)`), `.is-narrow` at 520 px,
`[open]` as a flex column, `dialog:modal { overscroll-behavior: contain }`,
`dialog::backdrop { background: var(--backdrop-scrim); overflow: hidden; overscroll-behavior: contain }`,
`.dialog-header` (16 px 22 px, `border-bottom: 1px solid var(--line)`), `.dialog-title` (16 px / 600),
`.dialog-body` (20 px 22 px 24 px, `overflow-y: auto`), `.dlg-sec`, `.dlg-row`, `.dlg-row .lbl`.

Deltas only:

```css
dialog.app-dialog { border-radius: var(--r-xl); }              /* 22 px chrome radius */
dialog::backdrop { background: var(--scrim); }                /* flat dim; --backdrop-scrim still aliases it */
.dialog-header { padding: 18px 24px; border-bottom-color: var(--line-2); }
.dialog-title { font: 600 17px/1.35 var(--f-sans); }
.dialog-body { padding: 20px 24px 26px; }
.dlg-row .lbl { font-size: var(--fs-small); color: var(--ink-2); }
.dlg-row .lbl small { font-size: var(--fs-micro); color: var(--ink-3); }
```

The dialog is already opaque (`--panel`) and there is no `backdrop-filter` — keep both. The scrim is a
flat dim, not a blur.

Move the inline styles out of `Dialogs.tsx` into classes — the privacy block, the About block and the
seven `style={{ padding: "0 10px" }}` on `.seg` buttons all become:

```css
.dlg-row .seg { min-height: var(--ctl-h-sm); }
.dlg-row .seg button { padding: 0 12px; }
.dlg-row .in[type="number"] { width: 78px; }

.dlg-h { margin: 0 0 6px; font: 600 var(--fs-small)/1.4 var(--f-sans); color: var(--ink); }
.dlg-note { margin: 0 0 10px; font-size: var(--fs-small); line-height: 1.6; color: var(--ink-2); }
.dlg-inline-row {
  display: flex; align-items: center; justify-content: space-between;
  gap: 10px; flex-wrap: wrap;
  padding: 8px 0;
  border-top: 1px solid var(--line-2);
}
.dlg-code {
  display: block; margin: 6px 0 0;
  padding: 6px 10px;
  border: 1px solid var(--line-2); border-radius: var(--r);
  font: 400 var(--fs-mono-sm)/1.5 var(--f-mono);
  color: var(--ink-2);
  word-break: break-all;
}
```

### G2 Appearance row — three theme thumbnails (mandatory fix)

The dark-theme thumbnail is the judge-flagged failure: a near-black swatch on a near-black dialog
disappears. Replace the plain three-button `.seg` with three `.theme-opt` buttons that each carry a
thumbnail **and a text label** (never thumbnail-only):

```tsx
<div className="seg is-theme" role="group" aria-label={strings.settings.appearanceLabel}>
  {(["system", "dark", "light"] as ThemePreference[]).map((opt) => (
    <button
      key={opt}
      type="button"
      className={`theme-opt is-${opt}`}
      aria-pressed={theme === opt}
      onClick={() => onThemeChange(opt)}
    >
      <span className="thumb" aria-hidden="true">
        <i className="t-bar" /><i className="t-dot" /><i className="t-line" />
      </span>
      <span className="t-label">
        {opt === "system"
          ? `${strings.settings.appearanceSystem}${systemSchemeSuffix}`
          : opt === "light"
            ? strings.settings.appearanceLight
            : strings.settings.appearanceDark}
      </span>
    </button>
  ))}
</div>
```

The thumbnails use **literal hex**, not tokens: each one has to depict a theme that is not the
current one, so `var(--bg)` would be wrong. Values are copied from `tokens.css`.

```css
.seg.is-theme {
  display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px;
  height: auto; border: 0; border-radius: 0; background: none; overflow: visible;
}
.theme-opt {
  display: grid; gap: 6px; justify-items: center;
  padding: 8px;
  border: 1px solid var(--line); border-radius: var(--r-lg);
  background: var(--panel); color: var(--ink-2);
  font-size: var(--fs-micro);
}
.theme-opt[aria-pressed="true"] {
  border-color: var(--ink); color: var(--ink);
  box-shadow: inset 0 0 0 1px var(--ink);
}
.theme-opt .thumb {
  position: relative;
  inline-size: 56px; block-size: 38px;
  border: 1px solid var(--line);          /* the frame is what keeps the dark thumb visible */
  border-radius: var(--r-chip);
  overflow: hidden;
}
.theme-opt .t-bar  { position: absolute; inset: 7px 9px auto 9px; block-size: 6px; border-radius: 2px; }
.theme-opt .t-dot  { position: absolute; inset: 17px 9px auto auto; inline-size: 8px; block-size: 8px; border-radius: 50%; }
.theme-opt .t-line { position: absolute; inset: auto 9px 8px 9px; block-size: 3px; border-radius: 2px; }

.theme-opt.is-light .thumb  { background: #f5f5f8; }
.theme-opt.is-light .t-bar   { background: #19191c; }
.theme-opt.is-light .t-dot   { background: #3757df; }
.theme-opt.is-light .t-line  { background: #86868b; }

.theme-opt.is-dark .thumb    { background: #0a0a0b; }
.theme-opt.is-dark .t-bar    { background: #f3f3f5; }
.theme-opt.is-dark .t-dot    { background: #4366e8; }
.theme-opt.is-dark .t-line   { background: #6e6e73; }

.theme-opt.is-system .thumb  { background: linear-gradient(105deg, #f5f5f8 0 50%, #0a0a0b 50% 100%); }
.theme-opt.is-system .t-bar   { background: linear-gradient(105deg, #19191c 0 50%, #f3f3f5 50% 100%); }
.theme-opt.is-system .t-dot   { background: #3757df; }
.theme-opt.is-system .t-line  { background: linear-gradient(105deg, #86868b 0 50%, #6e6e73 50% 100%); }
```

`systemSchemeSuffix`（暗房）/（样张纸） stays: it is the only place the UI says which theme "system"
currently resolves to. `systemDark` and its `matchMedia` listener stay.

### G3 About — ModelPrism above the pinned HuePrint lines

`aboutTitle`, `aboutAuthor`, `aboutDoi`, `aboutLicense` and `aboutVersion` are **pinned by
`tests/easyMode.test.ts`** — do not edit their values. The rebrand is additive: a ModelPrism block
first, the HuePrint credit block below it.

```tsx
<div className="dlg-about">
  <div className="dlg-about-mp">
    <b>{strings.settings.aboutProductName}</b>
    <span>{strings.brandSubtitle}</span>
  </div>
  <div className="dlg-about-hp">
    <div className="dlg-h">{strings.settings.aboutTitle}</div>
    <div>{strings.settings.aboutAuthor}</div>
    <div>{strings.settings.aboutDoi}</div>
    <div>{strings.settings.aboutLicense}</div>
    <div className="mono">{strings.settings.aboutVersion}</div>
  </div>
</div>
```

**New key** `settings.aboutProductName` (棱镜 ModelPrism / ModelPrism). `brandSubtitle` already exists in
both locales and carries the one-line description.

```css
.dlg-about { display: grid; gap: 14px; }
.dlg-about-mp { display: grid; gap: 2px; }
.dlg-about-mp b { font: 600 14px/1.4 var(--f-sans); color: var(--ink); }
.dlg-about-mp span { font-size: var(--fs-small); color: var(--ink-2); }
.dlg-about-hp {
  display: grid; gap: 3px;
  padding-top: 12px;
  border-top: 1px solid var(--line-2);
  font-size: var(--fs-small); color: var(--ink-2);
}
.dlg-about-hp .mono { font: 400 var(--fs-mono-sm)/1.5 var(--f-mono); color: var(--ink-3); }
```

### G4 Localisation gaps in Settings (real bugs, not polish)

Three rows build their visible label from an inline `locale === "zh-CN" ? … : …` **and** hard-code an
English `aria-label`, so a zh-CN screen-reader user hears English. Move all of it to keys — nine new
keys, listed in §I:

| Row | New keys (zh / en) |
|---|---|
| Hex labels | `settings.labelsLabel` 色值标签 / Hex Labels · `labelsHover` 悬停显示 / Hover · `labelsAlways` 始终显示 / Always |
| Row density | `settings.densityLabel` 行距密度 / Row Density · `densityComfy` 舒适 / Comfy · `densityCompact` 紧凑 / Compact |
| Press colour bar | `settings.colorbarLabel` 顶部印刷色条 / Press Color Bar · `colorbarOn` 开 / On · `colorbarOff` 关 / Off |

Use the same key for the visible `.lbl` and the `aria-label`.

### G5 What does not change in Settings

* `role="group"` + `aria-pressed` on every `.seg`; the concurrency `input[type=number]` (`min=1`,
  `max=12`) — add `inputMode="numeric"`.
* The CLI hint and `npx --allow-git=all github:SoraStr/HuePrintTool` verbatim: that is the real
  upstream tool, not this app's brand.
* The clear-baselines confirm flow; the confirm row must reserve its height so the dialog does not
  jump.

## H — Responsive and motion

### H1 Breakpoint contract

Existing breakpoints (verified): `chrome.css` 1080 / 640 · `check.css` 860 / 1080 / 640 plus
`@container (max-width: 820px)` for `.dna-row` · `easy.css` 760 · `base.css`
`prefers-reduced-motion` · `tokens.css` dark, `forced-colors`, `prefers-contrast`.
This spec adds **only** 720, 380 and `@media (pointer: coarse)`. No other width may appear.

| Width | What it does |
|---|---|
| ≤ 1080 | `.shell` → one column; `.rail` static with a bottom border; `.canvas` / `.canvas-wide` padding 28 / 20 / 80; `.two` and `.cube-wrap` → one column; `.proto` hidden; `.brand` loses its right border; `.shell.is-compare` → one column; the colophon inherits the page gutter (it has no horizontal padding of its own) |
| ≤ 860 | `.dna-row` and `.dna-row.is-compare` → two columns; `.probe` / `.dcol` full width; the head row's cells hidden |
| ≤ 820 (container) | `.dna-row` → three columns |
| ≤ 760 | Easy: `.easy-wrap` and `.easy-panel` padding; stepper, `.cols-3`, `.cols-2`, `.easy-creds-grid` → one column; `.easy-actions` and `.easy-manual-row` stack |
| ≤ 720 | Expert phone (D8, E5): `.proof` areas stack; `.readout` 148 px; ruler tick labels thin out; `.ruler-readout` appears; `.acq-row` drops its text label |
| ≤ 640 | header becomes two rows with the nav below; `.brand span` hidden; `.proof` one column; `.readout` left-aligned |
| ≤ 380 | `.modes` → one column; `.facts` gap 4 / 16 |
| coarse pointer | every interactive target ≥ 44 px (`.lm`, `.in-wrap .ibtn`, `.seg button`, `.pill-filter`) |

Two cross-checks that are easy to miss:

* `.app-main { min-height: calc(100vh - 57px) }` (`chrome.css:160`) is hard-coded to the old 52 px
  header + 5 px bar. With `--header-h: 64px` it becomes `calc(100vh - var(--header-h) - var(--bar-h))`.
* `overflow-x: clip` on `.app-main` stays; every long model ID needs `overflow-wrap: anywhere`.

### H2 Motion

What exists today (verified) and what it becomes:

| Effect | Where | Today | Spec |
|---|---|---|---|
| `blink 1s steps(2) infinite` | `.stamp.live::before`, `check.css:275` | infinite | keep; static dot under reduced motion |
| `stampIn 0.36s` | `.stamp.stamped` | one-shot | keep |
| `rise 0.45s both` | `.reveal`, `check.css:602` | one-shot | `--dur-3` |
| `ink 0.32s` / `0.34s` | `check.css:493`, `743` | one-shot | keep (its `filter: blur(2px)` is the only filter animation allowed) |
| ruler pin `left 0.85s` | `check.css:462`, `474` | one-shot | `--dur-4` |
| progress `width 0.7s` / `0.85s` | `check.css:797`, `901` | one-shot | `--dur-4` |
| colour-bar cell `background-color 0.45s` | `chrome.css:13` | one-shot | `--dur-4`; idle cells never animate |
| loupe `opacity` / `transform 0.12s` | `chrome.css:144` | one-shot | `--dur-1` |
| `.seg` / `.btn` transforms | `primitives.css:187`, `243` | one-shot | `--dur-1` / `--dur-2` |
| score count-up (rAF, 640 ms) | ProofSheet / CheckView | JS | `--dur-4`, short-circuited under reduced motion (D5) |
| **new** `.acq-c.fly` pulse | Check + Compare + Enroll | — | 1.2 s infinite, `opacity` only; border + legend carry the meaning |

Rules:

* Animate only `opacity`, `transform`, `background-color`, `width`, `left`. Never `height`, `top`,
  `margin`, and never a second `filter` animation.
* Durations come only from `--dur-1` … `--dur-4`; easings only `--ease-out`, `--ease-in-out`, and
  `--ease-spring` (spring: switch thumb and check pop, nowhere else).
* Infinite animations are allowed for exactly two things — the running dot and the in-flight cell —
  and both must survive with `animation: none`.
* No scroll-linked animation, no parallax, no auto-advancing anything.
* Reduced motion is the single global block in `base.css` (A3) plus the count-up short-circuit. No
  component may add its own `prefers-reduced-motion` block.

### H3 Offline — the one piece of new code this spec requires

Nothing in `src/web` reads `navigator.onLine` (verified), so the offline state in D7 / E4 cannot be
styled into existence. Add 20 lines, no dependency:

```ts
// src/web/useOnline.ts
import { useEffect, useState } from "react";

export function useOnline(): boolean {
  const [online, setOnline] = useState(() =>
    typeof navigator === "undefined" ? true : navigator.onLine
  );
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}
```

* `App.tsx` calls it once and passes `online` to `CheckView`, `CompareView` and `EasyView`.
* When `!online`: render `.notice-bar.is-offline` with `--ico-offline` and `strings.common.offline`
  (**new key**, 网络已断开，采样无法继续 / Network disconnected — sampling cannot continue); the run
  button reads `strings.common.resumeBtn` (**new key**, 继续检测 / Resume) and is `disabled` until
  `online` returns. In-flight samples and results are kept — never reset state on offline.
* `navigator.onLine` is advisory. A run can still fail with a network error while it reports `true`,
  so the offline notice is **additive**: the existing error notice stays.

## I — Copy and rename map

### I1 Rules

1. **No U+00B7 in UI text.** `tests/easyMode.test.ts` fails the build if any web or core string
   contains it. Separators are layout: two spans with a gap. Verified that `renderMidifiedText`
   (`src/web/utils/color.ts:162`) does **not** insert one — it wraps `vendor/model` identifiers in
   `<code className="mid">`. Keep it; if `.mid` is unstyled, give it
   `font: 500 0.92em/1 var(--f-mono); color: var(--ink);` with no background or border.
2. **Monospace only for technical tokens** — model IDs, hex values, metric keys, numbers. Prose is
   sans. `font-variant-numeric: tabular-nums` on every number column.
3. **English micro-labels beside Chinese headings are retired**, not deleted: keep the DOM, hide it
   (`.rs-h em`, `.sec-h h2 small`, `.sec-h h3 small`). Where the English *is* the content (en-US
   locale) it stays visible.
4. **Do not touch `src/core/**`.** `docs/superpowers/specs/2026-12-02-easy-mode-design.md:31` requires
   the core files to stay aligned with the upstream HuePrint repository. Consequence, stated plainly:
   a few sentences the UI renders still say "HuePrint" — `src/core/i18n.ts:222`, `227`, `393`, `398`
   (anomaly / billing telemetry) and `appName` (`src/core/i18n.ts:261`, `432`). Renaming them is a
   coordinated upstream change and is out of scope for this rebrand.

### I2 Brand rename (user-visible)

| Where | Today | New |
|---|---|---|
| `components/Header.tsx:76-77` | `<b>影色舞</b><span>HuePrint</span>` | `<b>棱镜</b><span>ModelPrism</span>` |
| `components/Header.tsx:81` | `<b>HuePrint</b>` | `<b>ModelPrism</b>` |
| `index.html:8` | `影色舞 HuePrint — 基于色彩偏好的模型一致性检测工具` | `棱镜 ModelPrism — 基于色彩偏好的模型一致性检测工具` |
| `App.tsx:254-255` (runtime `document.title`) | `影色舞 HuePrint — …` / `HuePrint — …` | `棱镜 ModelPrism — …` / `ModelPrism — Color-Preference Model Consistency Detection Tool` |
| `components/ProofSheet.tsx:230` | `影色舞向目标接口发送 30–60 次轻量色彩探针…` | `棱镜向目标接口发送 30–60 次轻量色彩探针…` |
| `components/ProofSheet.tsx:231` | `HuePrint sends 30–60 compact color probes…` | `ModelPrism sends 30–60 compact color probes…` |
| `i18n/webI18n.ts:956` `easy.step1Subtitle` (en) | `…so HuePrint selects sensible…` | `…so ModelPrism selects sensible…` |
| `i18n/webI18n.ts:974` `easy.step2Subtitle` (en) | `…so HuePrint plans standard…` | `…so ModelPrism plans standard…` |
| `styles/base.css:4` (file comment) | `影色舞 HuePrint — Darkroom Proof …` | `ModelPrism — Spectral Glass production stylesheet` |

The zh `step1Subtitle` / `step2Subtitle` already say 系统 and need no change.

**暗房 is a theme name, not a mode name.** `settings.appearanceDark` = 暗房 / Darkroom and
`appearanceLight` = 样张纸 / Proof Paper; `uiMode.expert` = 专业模式 / Expert. Three Easy buttons
currently use the theme name to mean the mode:

| Key | Today | New |
|---|---|---|
| `easy.openInExpertBtn` | 在专业暗房中深度查看 / Inspect in Darkroom | 在专业模式中深度查看 / Inspect in Expert Mode |
| `easy.openStandardInExpertBtn` | 暗房查看常规轮 / Open Standard in Darkroom | 专业模式查看常规轮 / Open Standard in Expert Mode |
| `easy.openStealthInExpertBtn` | 暗房查看隐蔽轮 / Open Stealth in Darkroom | 专业模式查看隐蔽轮 / Open Stealth in Expert Mode |

The `Header.tsx` theme-toggle aria-labels and `Dialogs.tsx`'s `systemSchemeSuffix`（暗房）/（样张纸）
are theme names and stay.

### I3 Must not change

* **Pinned by `tests/easyMode.test.ts`** — `settings.aboutTitle` (关于影色舞 HuePrint / About HuePrint),
  `aboutAuthor`, `aboutDoi` (影色舞 HuePrint 预印本 DOI: 10.5281/zenodo.24340930 / HuePrint Preprint
  DOI: 10.5281/zenodo.24340930), `aboutLicense`, `aboutVersion`; `easy.demoEntryLabel` must still
  contain 看个乐呵; `easy.checkingClearLabel` exactly 检测中：暂未发现异常 / Checking: No anomaly so far;
  `easy.singleSuspicions.cheap_swap.note` must still contain 思考预算 and reasoning_effort.
* **Identifiers and contracts** — `package.json` / `package-lock.json` name `hueprint-web`;
  `wrangler.jsonc` worker name; the `hueprint-dev-edge-relay` Vite plugin; every localStorage key
  (`hueprint-locale`, `hueprint-concurrency`, `hueprint-ui-mode`, `hueprint-transport`,
  `hueprint-public-baselines-v1`, `color-scheme`, `hp-labels`, `hp-density`, `hp-colorbar`); export
  filenames (`hueprint-report-*.json`, `hueprint-compare-*.json`, `hueprint-site-audit-*.json`); the
  relay `User-Agent: HuePrint-WebRelay/1.0` (`worker/probeHandler.ts:459`); the CLI command
  `npx --allow-git=all github:SoraStr/HuePrintTool`; `tests/publicWeb.test.ts`'s ORIGIN.
* **`src/core/**`** (I1.4). README, LICENSE and `docs/` are out of scope.

### I4 New i18n keys — the complete list (39)

All are additions to `WebStrings` in `src/web/i18n/webI18n.ts`; none replaces an existing key.

**`common` (4)**

| Key | zh-CN | en-US |
|---|---|---|
| `colophonCredit` | 色彩指纹方法与论文：影色舞 HuePrint | Method & paper: HuePrint |
| `colophonLicense` | MIT 协议 · 公开无状态版 | MIT License · public stateless edition |
| `offline` | 网络已断开，采样无法继续 | Network disconnected — sampling cannot continue |
| `resumeBtn` | 继续检测 | Resume |

**`probing` (4)** — the acquisition legend

| Key | zh-CN | en-US |
|---|---|---|
| `acqRecovered` | 已回收 | Recovered |
| `acqInvalid` | 无效 | Invalid |
| `acqInFlight` | 在途 | In flight |
| `acqPending` | 待发送 | Pending |

**`results` (4)**

| Key | zh-CN | en-US |
|---|---|---|
| `belowTau` | 低于阈值 τ | Below τ |
| `nearTau` | 接近阈值 τ | Near τ |
| `aboveTau` | 高于阈值 τ | Above τ |
| `partialWarn(valid, total)` | `有效回答 ${valid} / ${total}，低于 80%，建议深度复核` | `Only ${valid} of ${total} responses parsed — below 80%, a deeper re-check is recommended` |

**`compare` (2)** — `samplingTitle` 采样设置 / Sampling Setup · `deepTitle` 深度检视 / Deep Inspection

**`library` (4)**

| Key | zh-CN | en-US |
|---|---|---|
| `legendSwatches` | 6 色为代表签名色 | 6 swatches = modal signature colors |
| `legendCounts` | 单元数 / 样本点数 | cells / sample points |
| `resetFilters` | 清除筛选 | Clear filters |
| `enrollIdInvalid` | 请填写基准 ID | Enter a baseline ID |

**`settings` (10)** — `aboutProductName` 棱镜 ModelPrism / ModelPrism, plus the nine from G4:
`labelsLabel` 色值标签 / Hex Labels · `labelsHover` 悬停显示 / Hover · `labelsAlways` 始终显示 /
Always · `densityLabel` 行距密度 / Row Density · `densityComfy` 舒适 / Comfy · `densityCompact` 紧凑 /
Compact · `colorbarLabel` 顶部印刷色条 / Press Color Bar · `colorbarOn` 开 / On · `colorbarOff` 关 / Off

**`easy` (11)** — `hero` is a new nested group, so the interface gains:

```ts
hero: {
  eyebrow: string;
  title: readonly [string, string, string];   // [0] plain, [1] spectrum-underlined, [2] tail (may be "")
  sub: string;
  factKey: string;
  factLocal: string;
  factLibrary: (countLabel: string) => string;
};
```

| Key | zh-CN | en-US |
|---|---|---|
| `hero.eyebrow` | 模型一致性检测 | Model consistency check |
| `hero.title` | `["看清接口背后的", "真实模型", ""]` | `["See the model", "behind the API", ""]` |
| `hero.sub` | 发送 30–60 次轻量色彩探针，把回答投影到 RGB100 空间，与内置参考模型比对能量距离。 | Send 30–60 compact color probes, project the answers into RGB100 space, and measure energy distance against the built-in reference models. |
| `hero.factKey` | API Key 只驻留当前标签页内存 | API key stays in tab memory only |
| `hero.factLocal` | 统计检验与 3D 计算都在浏览器本地完成 | All statistics and 3D geometry run locally |
| `hero.factLibrary(n)` | `内置 ${n} 个参考模型` | `${n} built-in reference models` |
| `coverIndexLabel` | 逐模型结果索引 | Per-model result index |
| `sigClaimed` | 声称应有 | Claimed |
| `sigMeasured` | 本次实测 | Measured |
| `sigClosest` | 最像的候选 | Closest match |
| `sigThisRun` | 本次运行 | this run |

### I5 Dead keys this spec wires up

`compare.sideALabel`, `sideBLabel`, `sideAProgress`, `sideBProgress`, `permLabel`, `cubeSubtitle`
(E3) · `library.heroTitle`, `heroDesc`, `inspectorSwatches`, `enrollFamilyLabel` (F1, F2, F3). All
exist in both locales today and are referenced nowhere — prefer them over new inline ternaries.

## J — Grafts taken and rejected

**Taken**

| Graft | Source | Why |
|---|---|---|
| Forced-colors block + `prefers-contrast: more` tier | optical | The only direction that treated Windows High Contrast as a first-class theme. Kept whole, including literal `--line`/`--ink`/`--ink-3` so `RgbCubeCanvas` keeps painting. |
| Acquisition strip with a four-state legend | spectrometer | It is the only design that makes "in flight" and "not yet sent" distinguishable, and `concurrency` is a real prop in `CheckView`, `CompareView` and the enroll dialog — so the in-flight count is measured, not invented. |
| 声称应有 / 实测 / 最像 comparison tiles | spectrometer | `claimedModelResolved.signatureSwatches`, `queryStats.signatureSwatches` and `topCandidate.signatureSwatches` all already exist; the graft costs markup only. |
| Report cover index | gallery | The Easy report is a list of models; an index with anchor links is the fastest way to read it and it carries the score, which is why the glass mini-ring scoreboard was dropped. |
| Library legend | gallery | `◇` and `◆` are `title` tooltips today — invisible on touch and unreachable by keyboard. |
| Colophon with method credit + protocol tag | gallery | One quiet line that says what the tool is, where the method comes from, and which protocol version produced the numbers (`rgb100_v1` is real). |
| Opaque loupe carrying a data chip | glass (corrected) | The loupe hovers over data, so translucency is wrong; the chip is what makes it useful. |
| Three theme preview thumbnails | glass | The dark theme is otherwise invisible in the settings dialog. |
| Running / idle / notice specimen discipline | glass | The state matrix is the reason the redesign has an answer for empty, partial, error and offline rather than only the happy path. |

**Rejected**

| Graft | Source | Why |
|---|---|---|
| Icon tiles on the Easy scenario cards | glass | Needs new SVG assets per card; the design system already has `--ico-*` masks for verdicts and notices, and inventing a second icon family for decoration is not worth the bundle. |
| Brand spectrum in the top colour bar | glass | The bar is measured data. A spectrum gradient next to real hex values implies the colours are decorative and breaks the "brand spectrum in exactly five places" rule. |
| Translucent / blurred chrome | glass | The judge case is decisive: a saturation-boosted blur over a data canvas changes how the data reads. Zero `backdrop-filter` in the final system. |
| Three-lamp verdict bar as its own widget | spectrometer | The verdict already has a stamp (icon + words) and the ruler already has shape-coded zones. A third verdict surface is redundant. |
| Serif numerals and the plate convention | gallery | Needs a second font package. Inter Variable at wght 600 with `tabular-nums` carries the display numerals; the opsz axis was not adopted either, to keep the bundle small. |

## K — Verification

**Automated**

1. `npm run typecheck` (`tsc --noEmit`) — must pass. This spec adds props (`inFlight`, `permLabel`,
   `compact`, `variant="cards"`, `plannedModelIds`, `online`, `className` on `NativeModal`) and 39
   i18n keys, so the compiler enforces most of the contract.
2. `npm test` (`vitest run`) — `tests/easyMode.test.ts` enforces the no-U+00B7 invariant across every
   web and core string, and pins the strings listed in I3. If one of those fails, the copy change is
   wrong, not the test.
3. `rg -n '\x{00B7}' src/` → zero hits (the repo's own documented check).
4. `rg -n 'backdrop-filter|saturate\(' src/web` → zero.
5. `rg -n 'oklch\(' src/web/components/Header.tsx` → zero (the colour bar must stop emitting an
   `oklch()` wedge and gain `is-idle`).
6. Token resolution: `rg -o 'var\(--[a-z0-9-]+' src/web | sort -u` — every name must be defined in
   `tokens.css` **or** set inline by a component. At spec time 29 distinct names are used: 24 are
   tokens and all resolve; five are component-local and must not be renamed: `--c` (`ProofSheet.tsx:319`), `--n` (`ColorDnaStrip.tsx:69`), `--slot-cols`
   (`ColorDnaStrip.tsx:90`), `--zc` (`ColorDnaStrip.tsx:156`), `--w` (`MatchRanking.tsx:129`).
7. `--line`, `--ink` and `--ink-3` must be literal colours in every theme block — no `var()`, no
   `color-mix()` — because `RgbCubeCanvas.tsx:181-184` reads them with `getComputedStyle`.
8. Brand-spectrum audit: `rg -n 'var\(--spec-|var\(--spectrum' src/web` must return only the five
   sanctioned call sites (logo, hero illustration, eyebrow dot, headline underline, progress fill).

**Contrast (already computed in A1 — re-check after any token edit)**

| Pair | Light | Dark |
|---|---|---|
| `--line` on panel / bg / sunken | 3.62 / 3.33 / 3.26 | 3.47 / 3.88 / 3.69 |
| `--ink-3` (= `--placeholder`) on panel | 5.07 | 5.61 |
| `--accent` with `--accent-ink` | 5.84 | 4.89 |

**Manual**

9. Windows High Contrast (`forced-colors: active`): every control keeps a visible border, the ruler
   zones keep their shape coding, and the 3D canvas still paints.
10. `prefers-contrast: more`: `--line` rises to 5.30:1 (light) / `#8e8e93` (dark).
11. `prefers-reduced-motion: reduce`: the running dot and the in-flight cell still read as such with
    every animation removed; the count-up does not run.
12. Both themes × 1440 / 1024 / 390 px, plus 200 % zoom, plus a keyboard-only pass (tab order, visible
    focus ring, arrow keys on the deep-inspection tabs).
13. Screen-reader pass over the Expert verdict, the ruler and the distance table: the zone is announced
    once, in words.
14. Screenshot the full state matrix before sign-off — Easy (empty / running / partial / error /
    offline), Expert (idle / running / partial / error / offline), Compare (idle / running / done /
    partial / aborted).
