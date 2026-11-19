/**
 * dsh-ui-outline — browser half (zero-build: hand-maintained source AND
 * shipped artifact, in the window.__ModuleLoader__ handoff format).
 *
 * Registers one entry into the `shell.overlay` seat: a turn navigation rail
 * over the current conversation that follows the OFFICIAL dsh TurnNavigator
 * design (packages/client/ui-chat TurnNavigator) and extends it with the
 * options the GitHub issue asked for:
 *
 *   side     right | left   — which edge of the conversation column the rail
 *                            hugs (default right, official parity)
 *   material none | frost | liquid (default frost) — surface of the per-turn
 *                            preview card ONLY (the official hover tooltip:
 *                            prompt + response, two short lines each,
 *                            anchored beside the hovered mark); the resting
 *                            rail is bare marks in every mode, exactly like
 *                            the official rail (no pill, no background)
 *   layout   compact | loose | custom — one shared, rippling mark language with a
 *                            forgiving hit strip; the choice is vertical
 *                            density, not a second visual system:
 *     compact the official rhythm: 20px lines at a fixed 10px pitch.
 *             Overflow scrolls inside the frame (never compressed), with a
 *             24px edge fade, capped at min(reading band−64px, 420px)
 *     loose   the same lines at a 30px pitch — an intentionally airy reading
 *             index, with 44×30px targets, the same internal scroll and
 *             24px fade, capped at min(reading band−64px, 70vh, 640px)
 *     custom  any integer pitch 10–36px (设置: 刻度间距 → 自定义); the rail
 *             height ceiling interpolates between the compact and loose
 *             caps across 10–30px. Every geometry site (mark heights,
 *             internal scrolling, click/drag mapping) reads the same
 *             railPitch(cfg) — there is no second pitch arithmetic.
 *
 * While this rail is actually painted, the official TurnNavigator is hidden
 * (CSS by its aria-label — "Turn navigation"/"轮次导航", the only two locales
 * ui-chat ships) so the two never stack into a double navbar. Standing down
 * (off-chat, too few turns, or the user hid the narrow-column rail) lets the
 * official one return. A column under 900px is where the official rail hides
 * itself; staying up there is the point of this plugin (narrow defaults to
 * show). The edge switch and the settings row write the same field.
 *
 * Geometry comes from the live conversation scrollport instead of the window:
 * the rail hugs the conversation column edge (not the viewport edge — the
 * right edge moves when the details panel opens, the left when the sidebar
 * drags), and its vertical band is `--dsh-conversation-viewport-height −
 * --dsh-composer-height` — both published inline on the
 * [data-conversation-scroll] element by ui-conversation's ConversationRoot,
 * so a getComputedStyle read reproduces the official math without owning a
 * ResizeObserver pipeline of our own (a small one still tracks the column
 * rect through sidebar/details drag animations).
 *
 * Turn discovery stays DOM-based (the conversation flow's stable data
 * attributes) and the scroll path keeps its zero-cost profile: one container
 * rect + a binary search over cached content offsets per frame, cache
 * refilled only on content mutation, host swap or resize.
 *
 * Since 0.1.3 there is also a Spotlight-style conversation search: Cmd/Ctrl+F
 * opens a centered glass overlay (material follows the preview-card setting;
 * enter .18s / exit .12s spring, reduced-motion aware). Typing searches every
 * turn's full prompt + final response — index built in idle slices on first
 * open, snippet-prefix-validated per turn (streaming tail always re-read),
 * 4ms sliced newest-first scan behind a 60ms debounce and IME guard, first
 * 50 hits with token-highlighted context windows, ↑↓/↵/esc keyboard model,
 * Enter closes and lands on the turn with the rail's own landing flash. The
 * index survives close by five minutes and is disposed on conversation swap
 * or plugin teardown.
 *
 * Preferences ride the official plugin-settings path since 0.0.2 (the
 * deepdiving pattern, dsh 0.2.0): the Host half (lib/index.js) declares
 * the row's volatile Config schema, this half binds the shared configForms
 * controller and serves cards under the keyed plugins.bundle.config /
 * plugins.row.config slots — bilingual copy through the locale service.
 */
window.__ModuleLoader__.load({
	id: "dsh-ui-outline",
	factory: (require) => {
		const React = require("react");
		const h = React.createElement;
		const { Pill, SegmentedControl } = require("@deepseek-ai/dsh-client-ui-primitives");
		const { useCallback, useEffect, useLayoutEffect, useRef, useState, memo, useSyncExternalStore } = React;

		const NAV_ID = "dsh-outline-root";
		/* Live media query: WAAPI (el.animate) ignores the CSS
		   prefers-reduced-motion blocks, so the landing flash gates on this. */
		const REDUCED_MOTION = window.matchMedia("(prefers-reduced-motion: reduce)");
		/* Compact matches the official rail: a fixed 10px pitch that scrolls
		   instead of compressing. Loose keeps the same marks at a 30px pitch;
		   custom reads the stored pitch (PITCH_MIN–PITCH_MAX).
		   The 44px strip is only the hit target; the painted line stays 20px. */
		const COMPACT_PITCH = 10; // official TURN_SPACING_PX
		const RAIL_INSET = 6; // official RAIL_INSET_PX
		const FADE_PX = 24; // official fade band
		const COMPACT_RAIL_MAX = 420;
		const LOOSE_PITCH = 30;
		const LOOSE_RAIL_MAX = 640;
		/* Custom mark pitch (设置: 刻度间距 → 自定义). 10 equals compact,
		   36 stays a calm reading index; prefsFrom clamps to this span. */
		const PITCH_MIN = 10, PITCH_MAX = 36;
		const RAIL_SAFE_MARGIN = 64;
		const EDGE_GAP = 12; // official gutter between rail and column edge
		const MARK_LINE_W = 20;
		const RAIL_HIT_W = 44;
		const REST_GROW = 0.3; // aligned ~6px idle line of the 20px mark
		const DRAG_START_DISTANCE = 5;
		/* Wheel stepping (sol-adjudicated numbers): 100 normalized delta
		   units per turn, remainder voided after 150ms of wheel silence (done
		   lazily from event timestamps — no timer ever lives), and hover wins
		   the cursor back only after 4px of real pointer travel, so a resting
		   hand's micro-moves cannot flicker the selection away. */
		const WHEEL_STEP_DELTA = 100;
		const WHEEL_IDLE_RESET_MS = 150;
		const WHEEL_HOVER_RELEASE_PX = 4;
		/* Preview card height: two 20px prompt lines + two 19px response lines
		   + padding + border, kept exact in one place for the CSS var and the
		   JS clamps. */
		const PREVIEW_H = 106;
		/* Both layouts stand up from two turns — the official minimum. (The
		   desktop app's rail waits for four; matching it made a 2-3 turn
		   conversation look like the loose setting "did nothing".) */
		const MIN_TURNS = 2;
		
		/** Namespace defaults — mirror of the Host-half schema (lib/index.js);
		   both track the STANDARD preset of each material (the balance point,
		   iOS-regular-anchored — see the preset tables below). */
		const DEFAULTS = {
			side: "right", material: "frost", layout: "compact", narrow: "show",
			pitch: 20,
			frostTransparency: 80, frostBlur: 6,
			liquidTransparency: 75, liquidBlur: 4,
		};
		/* Official TurnNavigator hides at @container (width<=900px). We stay. */
		const NARROW_MAX = 900;
		const SIDES = ["right", "left"];
		const MATERIALS = ["none", "frost", "liquid"];
		const LAYOUTS = ["compact", "loose", "custom"];
		/* Glass parameters: one transparency (%, higher = more see-through,
		   the veil is 100-t%) and one blur radius (px) per material. The card
		   serves a preset row plus the two sliders only while that material is
		   selected (KISS + progressive disclosure); presets are reference
		   points that snap BOTH values, dragging a slider is the custom path.
		   Background dimming is deliberately not a third knob: in light theme
		   the white veil IS the wash, in dark theme the dark veil IS the dim
		   — a separate brightness control would duplicate the veil's job. */
		const T_MIN = 20, T_MAX = 95, B_MIN = 0, B_MAX = 24;
		const clampNum = (x, min, max, dflt) => (
			typeof x === "number" && Number.isFinite(x)
				? Math.min(max, Math.max(min, x))
				: dflt
		);
		/* [id, transparency, blur] — two crossing axes, not one sliding
		   density dial: 清透/airy maximizes TRANSPARENCY (see-through glass,
		   gentle defocus), 朦胧/misty maximizes BLUR (fog that still glows —
		   the veil stays ≤45% so it can never collapse into the opaque
		   milk-wall the old t30 ladder ended at), 标准/standard is the balance
		   point. It originally anchored on Apple's iOS `regular` material
		   (~t72 / b5.4 / saturate 1.8 — reverse-engineered), which both review
		   rounds scored above every shipped preset; the live user then called
		   that anchor "too conservative" and the 0.0.4 taste round moved it
		   airier to 80/6 — background color temperature shows through while
		   text stays planted. Liquid uses the same see-through axis with no
		   veil floor: standard is the Apple-like 25% veil, airy is the extreme,
		   misty keeps the words readable. */
		const FROST_PRESETS = [["airy", 85, 3], ["standard", 80, 6], ["misty", 55, 18]];
		const LIQUID_T_MIN = 20, LIQUID_T_MAX = 95;
		const LIQUID_PRESETS = [["airy", 95, 2], ["standard", 75, 4], ["misty", 65, 12]];


		/* ===== search overlay (Cmd/Ctrl+F) budget knobs =====================
		   Spotlight-style conversation search over the current conversation:
		   numbers live here so the engine's slices stay self-documenting.
		   Index build = idle slices (≤2ms / ≤32Ki chars); scan = 4ms slices
		   between keystrokes; 60ms input debounce; results capped at 50 with
		   an honest "nearest 50" notice; index survives close by 5 minutes. */
		const SEARCH_MAX_RESULTS = 50;
		const SEARCH_DEBOUNCE_MS = 60;
		const SEARCH_SLICE_MS = 4;
		const SEARCH_EXTRACT_MS = 2;
		const SEARCH_EXTRACT_CHARS = 32768;
		const SEARCH_CTX_PAD = 30;
		const SEARCH_CTX_MAX = 120;
		const SEARCH_KEEPALIVE_MS = 300000;
		/* Revalidate reads dirty turns synchronously; past this many dirty
		   turns it degrades to the sliced idle rebuild instead (the whole
		   conversation is never re-read inside one task). */
		const SEARCH_REVALIDATE_SYNC_MAX = 8;

		/* Bilingual copy for the preferences card, selected off the locale
		 * service's active id. */
		const COPY = {
			zh: {
				title: "Outline",
				description: "轮次导航轨道。",
				sideLabel: "位置",
				sideRight: "右侧",
				sideLeft: "左侧",
				materialLabel: "材质",
				matNone: "无材质",
				matFrost: "毛玻璃",
				matLiquid: "液态玻璃",
				layoutLabel: "刻度间距",
				layoutCompact: "紧凑",
				layoutLoose: "宽松",
				layoutCustom: "自定义",
				glassLabel: "质感",
				pitchLabel: "刻度间距",
				narrowLabel: "窄列保持显示",
				narrowShow: "显示",
				narrowHide: "隐藏",
				frostGlassLabel: "毛玻璃",
				liquidGlassLabel: "液态玻璃",
				presetAiry: "清透",
				presetCustom: "自定义",
				presetStandard: "标准",
				presetMisty: "朦胧",
				transparencyLabel: "透明度",
				blurLabel: "虚化半径",
				unavailable: "设置服务不可用，暂时只读。",
			},
			en: {
				title: "Outline",
				description: "Turn navigation rail.",
				sideLabel: "Side",
				sideRight: "Right",
				sideLeft: "Left",
				materialLabel: "Material",
				matNone: "None",
				matFrost: "Frosted",
				matLiquid: "Liquid glass",
				layoutLabel: "Mark spacing",
				layoutCompact: "Compact",
				layoutLoose: "Loose",
				layoutCustom: "Custom",
				glassLabel: "Finish",
				pitchLabel: "Mark spacing",
				narrowLabel: "Show in narrow columns",
				narrowShow: "Show",
				narrowHide: "Hide",
				frostGlassLabel: "Frosted glass",
				liquidGlassLabel: "Liquid glass",
				presetAiry: "Airy",
				presetCustom: "Custom",
				presetStandard: "Standard",
				presetMisty: "Misty",
				transparencyLabel: "Transparency",
				blurLabel: "Blur radius",
				unavailable: "Settings service unavailable — read-only for now.",
			},
		};
		function copyFor(active) { return COPY[active === "en" ? "en" : "zh"]; }

		/* =====================================================================
		 * Cmd+F search overlay — UI layer (Worker B deliverable, spec §3).
		 *
		 * Paste-order contract into client.js module scope: COPY_SEARCH,
		 * SEARCH_CSS (append its joined text inside the CSS template literal),
		 * then the helpers/components below. Names assumed in scope, provided by
		 * the engine (Worker A) or the existing module: searchGet,
		 * searchSubscribe, searchCloseRequested, searchSubmit, searchRevalidate,
		 * searchLastQuery, jumpToKey, navBridge, prefsGet, prefsSubscribe,
		 * REDUCED_MOTION, h, React, useState/useEffect/useLayoutEffect/useRef,
		 * useSyncExternalStore. searchOpenRequested is owned by the integration
		 * (its document keydown interceptor), never by this component.
		 * ===================================================================== */

		/* ===== bilingual copy ==============================================
		   Same {zh,en} shape as COPY so the two dictionaries can be merged and
		   served through copyFor() if the integration prefers; searchCopy()
		   below keeps this file self-contained either way. */
		const COPY_SEARCH = {
			zh: {
				searchLabel: "搜索对话",
				searchPlaceholder: "搜索当前对话…",
				searchNoResults: "无匹配结果",
				/* [lead, tail]: the indexed counter is spliced as React children
				   between the halves (zh and en word orders differ, and the spec
				   rules out a template-replace helper). */
				searchIndexing: ["已索引 ", " 轮"],
				/* [lead, tail] around the number, spliced as children so zh/en
				   word order stays honest. */
				searchCount: ["共 ", " 条命中"],
				searchNearest: "显示最近 50",
				searchFooter: "↑↓ 选择 · ↵ 跳转 · esc 关闭",
			},
			en: {
				searchLabel: "Search conversation",
				searchPlaceholder: "Search this conversation…",
				searchNoResults: "No matches",
				searchIndexing: ["", " turns indexed"],
				searchCount: ["", " matches"],
				searchNearest: "showing the 50 nearest",
				searchFooter: "↑↓ select · ↵ jump · esc close",
			},
		};

		/* Language probe mirrors railLabel(): shell.overlay entries get no
		   locale-service handle, and the document's lang attribute is this
		   plugin's established fallback for exactly that case. */
		function searchCopy() {
			const lang = (document.documentElement.lang || "").startsWith("en") ? "en" : "zh";
			return COPY_SEARCH[lang];
		}

		/* ===== overlay CSS (kiro-opus final values, spec §B.3) =============
		   Joined plain string — no backticks and no ${ sequences anywhere in the
		   CSS text, so it can be spliced verbatim into client.js's CSS template
		   literal. Enter/exit keyframes must carry translateX(-50%) alongside
		   scale: the panel is centered by that transform. */
		const SEARCH_CSS = [
			"/* ===== Cmd+F search overlay ===================================== */",
			"",
			"/* Full-screen transparent plate below the panel: an outside",
			"   pointer-down closes the overlay without any page-level listener",
			"   juggling. shell.overlay is click-through, so input is restored",
			"   here explicitly (same reason the rail root does it). */",
			".ol-searchCatcher {",
			"\tposition: fixed;",
			"\tinset: 0;",
			"\tz-index: 9998;",
			"\tbackground: transparent;",
			"\tpointer-events: auto;",
			"}",
			"",
			".ol-searchOverlay {",
			"\tposition: fixed;",
			"\ttop: 23vh;",
			"\tleft: 50%;",
			"\ttransform: translateX(-50%);",
			"\twidth: min(640px, 90vw);",
			"\tmax-height: min(520px, 70vh);",
			"\tdisplay: flex;",
			"\tflex-direction: column;",
			"\tz-index: 9999;",
			"\tbox-sizing: border-box;",
			"\t/* Rounded + clipped so the scrolling list obeys the squircle; the",
			"\t   material rules below only swap the surface recipe. 26px in BOTH",
			"\t   states — exactly half the folded 52px bar, so the capsule ends",
			"\t   meet as continuous half-superellipses and the morph is a pure",
			"\t   height growth: the radius never changes, which is what makes it",
			"\t   read as one surface stretching (the preview card keeps its own",
			"\t   18.4px — family unity comes from the corner language, not from",
			"\t   sharing every number). */",
			"\tborder-radius: 26px;",
			"\tcorner-shape: superellipse(1.5);",
			"\toverflow: hidden;",
			"\tcolor: var(--dsw-alias-label-primary, #0f1115);",
			"\tfont-family: var(--dsw-font-family, \"quote-cjk-patch\", \"Inter\", system-ui,",
			"\t\t-apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, sans-serif);",
			"\tpointer-events: auto;",
			"\tanimation: ol-search-enter .18s cubic-bezier(.23, 1, .32, 1);",
			"}",
			"@keyframes ol-search-enter {",
			"\tfrom { opacity: 0; transform: translateX(-50%) scale(.92); }",
			"\tto { opacity: 1; transform: translateX(-50%) scale(1); }",
			"}",
			"/* Exit fade: same centering transform, scale down to .96; the state",
			"   flag also drops the panel out of hit-testing while it fades. */",
			".ol-searchOverlay[data-exiting] {",
			"\tanimation: ol-search-exit .12s cubic-bezier(.2, .8, .2, 1) forwards;",
			"\tpointer-events: none;",
			"}",
			"@keyframes ol-search-exit {",
			"\tfrom { opacity: 1; transform: translateX(-50%) scale(1); }",
			"\tto { opacity: 0; transform: translateX(-50%) scale(.96); }",
			"}",
			"/* ===== input row ================================================= */",
			"/* The row carries the mac magnifier glyph; the field itself gives up",
			"   its left padding to the icon margin so the text starts where mac",
			"   starts it (~41px in). */",
			".ol-searchFieldRow {",
			"\tflex: none;",
			"\tdisplay: flex;",
			"\talign-items: center;",
			"\tmin-width: 0;",
			"}",
			".ol-searchIcon {",
			"\tflex: none;",
			"\tmargin: 0 9px 0 15px;",
			"\tcolor: var(--dsw-alias-label-tertiary, #81858c);",
			"\tpointer-events: none;",
			"}",
			".ol-searchInput {",
			"\tflex: 1;",
			"\tmin-width: 0;",
			"\tdisplay: block;",
			"\theight: 52px;",
			"\tbox-sizing: border-box;",
			"\tmargin: 0;",
			"\tpadding: 0 16px 0 0;",
			"\tborder: 0;",
			"\tbackground: transparent;",
			"\tfont: var(--dsw-font-m-regular, 400 15px/52px inherit);",
			"\t/* The 52px leading is the row's vertical metric, not typography:",
			"\t   keep it even when the host font token supplies its own. */",
			"\tline-height: 52px;",
			"\tcolor: var(--dsw-alias-label-primary, #0f1115);",
			"\tcaret-color: var(--dsw-alias-brand-primary, #4d6bfe);",
			"}",
			".ol-searchInput::placeholder { color: var(--dsw-alias-label-tertiary, #81858c); }",
			"/* mac centers the placeholder but left-aligns typed text; the",
			"   empty field is the only time this applies (a blank query keeps",
			"   the panel collapsed). padding-right compensates the icon zone",
			"   so the centered string sits at the capsule's true midline. */",
			".ol-searchInput:placeholder-shown {",
			"\ttext-align: center;",
			"\tpadding-right: 26px;",
			"}",
			"/* Deliberately no focus ring (Spotlight omnibar idiom): the panel",
			"   is open and autofocused, the brand caret already signals input,",
			"   and an inset rectangle would fight both the superellipse clip and",
			"   the glass rim at the top corners. */",
			".ol-searchInput:focus {",
			"\toutline: none;",
			"}",
			"",
			"",
			"/* ===== reveal (thin bar -> card morph) =========================== */",
			"/* mac Spotlight idiom: an empty query shows the field row alone (the",
			"   panel IS a 52px capsule); the first keystroke grows the card under",
			"   it. grid-template-rows 0fr->1fr is the auto-height transition that",
			"   needs no JS measurement; the drop (the one grid child) requires",
			"   min-height:0 to squeeze to zero, and the reveal being a flex item",
			"   keeps the capped panel max-height feeding the scrolling list.",
			"   Expand rides the enter bezier, a touch slower than the panel enter",
			"   (.22s) so the growth reads as one gesture; collapse is quicker",
			"   (.16s) — down is always faster than up. Divider and footer live",
			"   INSIDE the drop so they fold away with it instead of popping. */",
			".ol-searchReveal {",
			"\tflex: 1 1 auto;",
			"\tmin-height: 0;",
			"\tmin-width: 0;",
			"\tdisplay: grid;",
			"\t/* A single definite column: the default auto track sizes itself to",
			"\t   the nowrap result lines' max-content width, which pushed the drop",
			"\t   past the 640px overlay and clipped every row instead of letting",
			"\t   its ellipsis land at the card edge. */",
			"\tgrid-template-columns: minmax(0, 1fr);",
			"\tgrid-template-rows: 0fr;",
			"\toverflow: hidden;",
			"\ttransition: grid-template-rows .16s cubic-bezier(.23, 1, .32, 1);",
			"}",
			".ol-searchReveal[data-expanded] {",
			"\tgrid-template-rows: 1fr;",
			"\ttransition-duration: .22s;",
			"}",
			".ol-searchDrop {",
			"\tmin-height: 0;",
			"\tmin-width: 0;",
			"\tdisplay: flex;",
			"\tflex-direction: column;",
			"\ttransition: opacity .15s ease-out;",
			"}",
			".ol-searchReveal:not([data-expanded]) .ol-searchDrop { opacity: 0; }",
			"",
			"/* ===== results body ============================================== */",
			".ol-searchBody {",
			"\tflex: 1;",
			"\tmin-height: 0;",
			"\tdisplay: flex;",
			"\tflex-direction: column;",
			"\tborder-top: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .1));",
			"}",
			".ol-searchScroll {",
			"\tflex: 1;",
			"\tmin-height: 0;",
			"\toverflow-y: auto;",
			"\toverscroll-behavior: contain;",
			"\tscrollbar-width: thin;",
			"\t/* Horizontal inset floats the rounded rows clear of the glass",
			"\t   wall so a hover/selected row reads as one pill, not a radius",
			"\t   clipped against the panel edge (the rail's preview keeps its",
			"\t   own geometry; this list is Spotlight-shaped). */",
			"\tpadding: 6px 8px;",
			"}",
			".ol-resultList { margin: 0; padding: 0; }",
			"",
			".ol-resultItem {",
			"\tdisplay: flex;",
			"\talign-items: center;",
			"\tgap: 10px;",
			"\tpadding: 0 10px 0 12px;",
			"\tmin-height: 48px;",
			"\tbox-sizing: border-box;",
			"\tborder-radius: 8px;",
			"\tcursor: pointer;",
			"}",
			".ol-resultItem:hover {",
			"\tbackground: color-mix(in srgb, var(--dsw-alias-brand-primary, #4d6bfe) 3%, transparent);",
			"}",
			"/* Selection is the rounded tint pill alone (mac Spotlight idiom):",
			"   the old 3px left indicator bar read as an unrelated vertical",
			"   stroke fighting the pill radius, so it is gone. Both steps moved",
			"   down one notch — hover 3%, selected 6% — so the tint reads as a",
			"   surface change rather than a patch, and the selected row's own",
			"   turn number plus one weight step carries the selection. Dark",
			"   theme doubles both (6% / 12%) because a dark glass eats the low",
			"   end. */",
			".ol-resultItem[data-selected] {",
			"\tbackground: color-mix(in srgb, var(--dsw-alias-brand-primary, #4d6bfe) 6%, transparent);",
			"}",
			"body[data-ds-dark-theme] .ol-resultItem[data-selected] {",
			"\tbackground: color-mix(in srgb, var(--dsw-alias-brand-primary, #4d6bfe) 12%, transparent);",
			"}",
			"",
			"/* Turn number as a gutter label, not a pill: no fill, no padding.",
			"   Left-aligned inside a fixed 30px slot so every '#' sits on one",
			"   vertical line (a right-aligned column would make the hashes",
			"   ragged, which at this size reads as noise) while the text column",
			"   stays put — only the space inside the slot varies. The slot fits",
			"   '#100', and 12px secondary keeps 5.6:1 on white; tertiary would",
			"   fail at this size. */",
			".ol-resultNo {",
			"\tflex: none;",
			"\twidth: 30px;",
			"\ttext-align: left;",
			"\tfont-size: 12px;",
			"\tline-height: 16px;",
			"\tfont-weight: 500;",
			"\tfont-variant-numeric: tabular-nums;",
			"\tcolor: var(--dsw-alias-label-secondary, #61666b);",
			"}",
			"/* The '#' is the symbol, the digits are the anchor: one step quieter. */",
			".ol-resultNo .ol-hash {",
			"\tfont-size: 11px;",
			"\topacity: .72;",
			"\tmargin-right: 1px;",
			"}",
			"/* Selection is carried by the row tint plus one weight step, the same",
			"   way the rail marks the current turn by color rather than length. */",
			".ol-resultItem[data-selected] .ol-resultNo {",
			"\tfont-weight: 600;",
			"\tcolor: var(--dsw-alias-label-primary, #0f1115);",
			"}",
			"body[data-ds-dark-theme] .ol-resultNo { color: var(--dsw-alias-label-secondary, #c8c8c8); }",
			"body[data-ds-dark-theme] .ol-resultItem[data-selected] .ol-resultNo {",
			"\tcolor: var(--dsw-alias-label-primary, #f9fafb);",
			"}",
			"",
			"/* Two stacked one-line snippets per row; min-width:0 lets the flex",
			"   child actually ellipsize. */",
			".ol-resultTexts {",
			"\tflex: 1;",
			"\tmin-width: 0;",
			"\tdisplay: flex;",
			"\tflex-direction: column;",
			"\tgap: 2px;",
			"}",
			".ol-resultLine {",
			"\tmin-width: 0;",
			"\tfont-size: 13.5px;",
			"\tline-height: 20px;",
			"\twhite-space: nowrap;",
			"\toverflow: hidden;",
			"\ttext-overflow: ellipsis;",
			"}",
			".ol-resultPrompt { color: var(--dsw-alias-label-primary, #0f1115); }",
			".ol-resultResponse { color: var(--dsw-alias-label-secondary, #61666b); }",
			"/* Tiered + light: row tint < hit < the selected row's hit, so the",
			"   three layers never compete. 10% is the floor where a 13px CJK",
			"   mark still reads on white (~1.16:1 luminance); a 2:1 step keeps",
			"   the active row's hit unmistakable (~1.40:1) without the 24%",
			"   patch the first pass shipped. */",
			".ol-resultLine mark {",
			"\tbackground: color-mix(in srgb, var(--dsw-alias-brand-primary, #4d6bfe) 10%, transparent);",
			"\t/* Primary, not inherit: response lines sit on secondary gray, and",
			"\t   a gray word on a blue tint barely reads — the hit is the point. */",
			"\tcolor: var(--dsw-alias-label-primary, #0f1115);",
			"\tborder-radius: 3px;",
			"\tpadding: 0 2px;",
			"\tfont-weight: 500;",
			"\t}",
			".ol-resultItem[data-selected] .ol-resultLine mark {",
			"\tbackground: color-mix(in srgb, var(--dsw-alias-brand-primary, #4d6bfe) 20%, transparent);",
			"}",
			"body[data-ds-dark-theme] .ol-resultLine mark {",
			"\tbackground: color-mix(in srgb, var(--dsw-alias-brand-primary, #4d6bfe) 20%, transparent);",
			"\tcolor: var(--dsw-alias-label-primary, #f9fafb);",
			"\t}",
			"",
			"/* Screen-reader only: the settled count is announced, not painted",
			"   (the footer already carries it visually). */",
			".ol-searchStatus {",
			"\tposition: absolute;",
			"\twidth: 1px;",
			"\theight: 1px;",
			"\toverflow: hidden;",
			"\tclip-path: inset(50%);",
			"\twhite-space: nowrap;",
			"}",
			".ol-searchEmpty {",
			"\tflex: 1;",
			"\tmin-height: 160px;",
			"\tbox-sizing: border-box;",
			"\t/* mac puts the no-results line in the upper third of the card:",
			"\t   a list whose rows are missing, not an empty bucket. */",
			"\tpadding: 72px 24px 56px;",
			"\tdisplay: flex;",
			"\tjustify-content: center;",
			"\tfont-size: 13.5px;",
			"\tline-height: 20px;",
			"\tcolor: var(--dsw-alias-label-tertiary, #81858c);",
			"}",
			".ol-searchFooter {",
			"\tflex: none;",
			"\t/* Mirrors the input/body divider so the panel reads head-list-foot;",
			"\t   without it, scrolled rows bleed straight into the hint line. */",
			"\tborder-top: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .1));",
			"\tpadding: 8px 16px;",
			"\tfont-size: 11.5px;",
			"\tline-height: 16px;",
			"\tfont-variant-numeric: tabular-nums;",
			"\tcolor: var(--dsw-alias-label-tertiary, #81858c);",
			"\tuser-select: none;",
			"\t}",
			"",
			"/* ===== materials =================================================",
			"   Same recipe family as the preview card: one backdrop-filter per",
			"   glass, inset rim instead of a border (cannot gap from the",
			"   superellipse clip), 'none' is the official opaque treatment. */",
			".ol-searchOverlay[data-material=\"none\"] {",
			"\t/* Inset ring, not a border: a real border grows the auto-height",
			"\t   panel to 54px and breaks the 26px capsule tangency with 2px",
			"\t   straight seams; the ring paints inside, so every material keeps",
			"\t   the same 52px folded height. */",
			"\tborder: 0;",
			"\tbackground: var(--dsw-alias-bg-layer-1, #ffffff);",
			"\tbox-shadow:",
			"\t\tinset 0 0 0 1px var(--dsw-alias-border-l2, rgba(0, 0, 0, .1)),",
			"\t\tvar(--dsw-shadow-lv2, 0 0 1px rgba(0, 0, 0, .2), 0 8px 24px rgba(0, 0, 0, .08));",
			"}",
			"/* Token-absent dark fallback: both glasses carry one; without this a",
			"   missing token would flash a white panel in a dark shell. */",
			"body[data-ds-dark-theme] .ol-searchOverlay[data-material=\"none\"] {",
			"\tbackground: var(--dsw-alias-bg-layer-1, #232324);",
			"}",
			".ol-searchOverlay[data-material=\"liquid\"] {",
			"\t--ol-glass-base: #fff;",
			"\t--ol-glass-edge: rgb(255 255 255 / .62);",
			"\tborder: 0;",
			"\tbox-shadow:",
			"\t\tinset 0 0 24px rgb(255 255 255 / .78),",
			"\t\tinset 0 0 0 1px rgb(15 17 21 / .07),",
			"\t\tinset 0 0 .5px .75px var(--ol-glass-edge),",
			"\t\t0 10px 28px rgb(0 0 0 / .12);",
			"\tbackground: transparent;",
			"}",
			/* same oversized-filter trick as the preview card: without it the
			   outer 20px of the panel keeps the backdrop sharp through the veil */
			".ol-searchOverlay[data-material=\"liquid\"]::before {",
			"\tcontent: \"\";",
			"\tposition: absolute;",
			"\tinset: -28px;",
			"\tz-index: -1;",
			"\tpointer-events: none;",
			"\tbackground: color-mix(in srgb, var(--ol-glass-base) var(--ol-veil, 25%), transparent);",
			"\t/* Liquid's airy presets go down to 2px blur — right for the small",
			"\t   preview card, too thin here: 640px of glass straight over dense",
			"\t   transcript text needs a readability floor the veil alone cannot",
			"\t   provide. Values above the floor stay user-chosen. */",
			"\t-webkit-backdrop-filter: blur(max(10px, var(--ol-blur, 4px))) saturate(1.8);",
			"\tbackdrop-filter: blur(max(10px, var(--ol-blur, 4px))) saturate(1.8);",
			"}",
			"body[data-ds-dark-theme] .ol-searchOverlay[data-material=\"liquid\"] {",
			"\t--ol-glass-base: #232324;",
			"\t--ol-glass-edge: rgb(255 255 255 / .34);",
			"\tbox-shadow:",
			"\t\tinset 0 0 .5px .75px var(--ol-glass-edge),",
			"\t\t0 10px 28px rgb(0 0 0 / .36);",
			"}",
			".ol-searchOverlay[data-material=\"frost\"] {",
			"\t--ol-glass-base: #fff;",
			"\t--ol-glass-edge: rgb(255 255 255 / .62);",
			"\tborder: 0;",
			"\tbox-shadow:",
			"\t\tinset 0 0 24px rgb(255 255 255 / .78),",
			"\t\tinset 0 0 0 1px rgb(15 17 21 / .07),",
			"\t\tinset 0 0 .5px .75px var(--ol-glass-edge),",
			"\t\t0 10px 28px rgb(0 0 0 / .12);",
			"\tbackground: transparent;",
			"}",
			".ol-searchOverlay[data-material=\"frost\"]::before {",
			"\tcontent: \"\";",
			"\tposition: absolute;",
			"\tinset: -28px;",
			"\tz-index: -1;",
			"\tpointer-events: none;",
			"\tbackground: color-mix(in srgb, var(--ol-glass-base) calc(var(--ol-veil, 20%) + 16%), transparent);",
			"\t-webkit-backdrop-filter: blur(var(--ol-blur, 14px)) saturate(1.15);",
			"\tbackdrop-filter: blur(var(--ol-blur, 14px)) saturate(1.15);",
			"}",
			"body[data-ds-dark-theme] .ol-searchOverlay[data-material=\"frost\"] {",
			"\t--ol-glass-base: #232324;",
			"\t--ol-glass-edge: rgb(255 255 255 / .34);",
			"\tbox-shadow:",
			"\t\tinset 0 0 .5px .75px var(--ol-glass-edge),",
			"\t\t0 10px 28px rgb(0 0 0 / .36);",
			"}",
			"",
			"@media (prefers-reduced-motion: reduce) {",
			"\t.ol-searchOverlay, .ol-resultItem, .ol-searchReveal, .ol-searchDrop {",
			"\t\tanimation: none !important; transition: none !important;",
			"\t}",
			"}",
		].join("\n");

		const CSS = `
		/* ===== official-rail hiding ======================================
		   While our rail is up, the shipped TurnNavigator stands down, so the
		   two never stack into a double navbar. Matched on the aria-label the
		   official nav carries (ui-chat locale.ts ships exactly zh + en). */
		body[data-ol-active] nav[aria-label="Turn navigation"],
		body[data-ol-active] nav[aria-label="轮次导航"] { display: none !important; }

		/* ===== rail root ==================================================
		   Fixed inside the click-through shell.overlay layer: a deliberate,
		   44px transparent hit strip surrounds the 20px marks without becoming
		   a visible panel. Fixed positioning keeps it out of every
		   scroll/overflow context (no page overflow, no second scrollbar).
		   Left/right/top arrive as
		   inline styles from the measured conversation column. */
		#${NAV_ID} {
			position: fixed;
			z-index: 6;
			display: flex;
			align-items: stretch;
			/* shell.overlay can be click-through; restore input on this rail and
			   keep its 44px hit strip independent of the 20px visual line. */
			pointer-events: auto;
			user-select: none;
			--ol-mark-w: ${MARK_LINE_W}px;
			font-family: var(--dsw-font-family, "quote-cjk-patch", "Inter", system-ui,
				-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif);
			transition: opacity .15s cubic-bezier(.23, 1, .32, 1);
			animation: ol-enter .15s cubic-bezier(.23, 1, .32, 1);
		}
		@keyframes ol-enter { from { opacity: 0; } to { opacity: 1; } }
		/* Narrow-column switch. Sits in the rail's edge slot when the user has
		   hidden the rail; the collapse control hangs under a rail that is only
		   up because the column is under 900px. */
		.ol-narrowSwitch {
			position: fixed;
			z-index: 6;
			width: 28px;
			height: 28px;
			margin: 0;
			padding: 0;
			display: grid;
			place-items: center;
			border-radius: 999px;
			border: 1px solid var(--dsw-alias-border-l2, rgba(255, 255, 255, .16));
			background: var(--dsw-alias-button-floating-fill, var(--dsw-alias-bg-layer-1, #232324));
			color: var(--dsw-alias-label-secondary, #c8c8c8);
			box-shadow: var(--dsw-elevation-panel, 0 8px 24px rgba(0, 0, 0, .28));
			cursor: pointer;
			pointer-events: auto;
		}
		.ol-narrowSwitch:hover { color: var(--dsw-alias-label-primary, #fff); }
		.ol-narrowSwitch:focus-visible {
			outline: 2px solid var(--dsw-alias-brand-primary, #4d6bfe);
			outline-offset: 2px;
		}
		#${NAV_ID} .ol-narrowHide {
			position: absolute;
			bottom: calc(100% + 6px);
			left: 50%;
			transform: translateX(-50%);
			width: 22px;
			height: 22px;
			margin: 0;
			padding: 0;
			display: grid;
			place-items: center;
			border-radius: 999px;
			border: 1px solid var(--dsw-alias-border-l2, rgba(255, 255, 255, .16));
			background: var(--dsw-alias-button-floating-fill, var(--dsw-alias-bg-layer-1, #232324));
			color: var(--dsw-alias-label-tertiary, #8b9096);
			cursor: pointer;
			pointer-events: auto;
		}
		#${NAV_ID} .ol-narrowHide:hover { color: var(--dsw-alias-label-primary, #fff); }
		#${NAV_ID} .ol-narrowHide:focus-visible {
			outline: 2px solid var(--dsw-alias-brand-primary, #4d6bfe);
			outline-offset: 2px;
		}

		/* ===== shared mark language =====================================
		   The line and the interaction are identical in both layouts: idle
		   marks sit aligned at one short rest length and the current turn is
		   highlighted by color alone; under the pointer the target sweeps to
		   full length with a pronounced neighbor wave. Compact and loose
		   differ only in vertical density. The parent .ol-marks is the
		   generous hit strip; it snaps a nearby click to the closest physical
		   mark in JS, so users need not land on the two-pixel visual line. */
		#${NAV_ID} .ol-marks {
			--ol-idle-opacity: .22;
			--ol-current-opacity: .65;
			--ol-wave-1: .65;
			--ol-wave-2: .42;
			--ol-wave-3: .28;
			position: relative;
			height: var(--ol-rail-h);
			width: 100%;
			flex: none;
			box-sizing: border-box;
			padding: ${RAIL_INSET}px 0;
			overflow-y: auto;
			scrollbar-width: none;
			overscroll-behavior: contain;
			cursor: pointer;
			pointer-events: auto;
			/* The strip owns its gestures: touch drags scrub instead of
			   scrolling the page (and pointercancel never preempts). */
			touch-action: none;
		}
		#${NAV_ID} .ol-marks::-webkit-scrollbar { display: none; }
		body[data-ds-dark-theme] #${NAV_ID} .ol-marks {
			--ol-idle-opacity: .24;
			--ol-current-opacity: .68;
			--ol-wave-1: .68;
			--ol-wave-2: .45;
			--ol-wave-3: .30;
		}
		#${NAV_ID} .ol-markBtn {
			--ol-line-base: var(--ol-idle-opacity);
			--ol-wave-opacity: var(--ol-idle-opacity);
			position: relative;
			display: flex;
			align-items: center;
			width: 100%;
			flex: none;
			padding: 0;
			border: 0;
			background: transparent;
			cursor: pointer;
			outline: none;
			pointer-events: none;
		}
		#${NAV_ID} .ol-line {
			width: var(--ol-mark-w);
			height: 2px;
			flex: none;
			border-radius: 2px;
			background-color: currentColor;
			/* One ink color; position and the hover wave control intensity. */
			color: var(--dsw-alias-label-primary, #0f1115);
			opacity: max(var(--ol-line-base), var(--ol-wave-opacity));
			transition: transform .16s linear(0, .398 10%, .682 20%, .843 30%,
				.925 40%, .972 50%, 1.004 60%, 1.008 70%, 1.003 80%, 1),
				color .16s ease, opacity .16s ease;
		}
		/* A favorite is encoded only by its dot. Keep the current mark at
		   least as bright as the wave when it passes nearby. */
		#${NAV_ID} .ol-markBtn[data-on="1"] { --ol-line-base: var(--ol-current-opacity); }
		#${NAV_ID} .ol-markBtn[data-lit="1"] { --ol-wave-opacity: var(--ol-wave-1); }
		#${NAV_ID} .ol-markBtn[data-lit="2"] { --ol-wave-opacity: var(--ol-wave-2); }
		#${NAV_ID} .ol-markBtn[data-lit="3"] { --ol-wave-opacity: var(--ol-wave-3); }
		#${NAV_ID} .ol-markBtn[data-near="1"] .ol-line { opacity: 1; }
		body[data-ds-dark-theme] #${NAV_ID} .ol-line {
			color: var(--dsw-alias-label-primary, #f9fafb);
		}

		/* Pitch is the only difference between the two densities. */
		#${NAV_ID}[data-layout="compact"] .ol-markBtn { height: ${COMPACT_PITCH}px; }
		#${NAV_ID}[data-layout="loose"] .ol-markBtn { height: ${LOOSE_PITCH}px; }
		#${NAV_ID}[data-layout="custom"] .ol-markBtn { height: var(--ol-pitch); }
		#${NAV_ID}[data-side="right"] .ol-markBtn { justify-content: flex-end; }
		#${NAV_ID}[data-side="left"] .ol-markBtn { justify-content: flex-start; }
		#${NAV_ID}[data-side="right"] .ol-line {
			transform: scaleX(var(--ol-grow, ${REST_GROW}));
			transform-origin: right;
		}
		#${NAV_ID}[data-side="left"] .ol-line {
			transform: scaleX(var(--ol-grow, ${REST_GROW}));
			transform-origin: left;
		}
		/* Official 24px fade, only once the frame is tall enough to keep a
		   readable middle. */
		#${NAV_ID}[data-clipped] .ol-marks {
			mask-image: linear-gradient(transparent 0, #000 ${FADE_PX}px, #000 calc(100% - ${FADE_PX}px), transparent 100%);
			-webkit-mask-image: linear-gradient(transparent 0, #000 ${FADE_PX}px, #000 calc(100% - ${FADE_PX}px), transparent 100%);
		}

		/* A scrub is deliberately instantaneous: animation would make the
		   selected turn lag behind the pointer. */
		#${NAV_ID}[data-scrubbing] .ol-line,
		#${NAV_ID}[data-scrubbing] .ol-markBtn { transition: none; }
		@media (prefers-reduced-motion: reduce) {
			#${NAV_ID}, #${NAV_ID} .ol-markBtn, #${NAV_ID} .ol-line,
			#${NAV_ID} .ol-previewWrap, #${NAV_ID} .ol-preview { transition: none; animation: none; }
		}


		/* ===== per-turn preview card =====================================
		   The official TurnNavigator preview, adapted: shown while a mark is
		   hovered / focused / scrubbed, anchored beside the rail (left of a
		   right rail, right of a left rail), vertically centered on that mark
		   and held clear of both rail ends. Prompt + response, two short
		   lines each. Material surface: 'none' is the official treatment
		   (bg-layer-1 + border-l2 + the token shadow). Both glasses share one
		   bright rim. Liquid is a thin lens; frost is fog with extra blur.
		   No reflection, no side-colored border, no hairline ring. The rail
		   itself stays bare marks in every mode. */
		/* 106px leaves two 20px prompt lines plus two 19px response lines
		   fully intact after padding/borders; 100px clipped the response's
		   descenders by four pixels. */
		#${NAV_ID} { --ol-preview-h: ${PREVIEW_H}px; }
		/* Vertical placement rides translateY on this wrapper so hover sweeps
		   stay on the compositor: animating the top property would relayout the card
		   (and the fixed rail subtree) every frame. */
		#${NAV_ID} .ol-previewWrap {
			position: absolute;
			top: 0; left: 0;
			width: 100%;
			pointer-events: none;
			transform: translateY(var(--ol-preview-top, 0px));
			transition: transform .14s cubic-bezier(.2, .8, .2, 1);
			will-change: transform;
		}
		#${NAV_ID} .ol-preview {
			position: absolute;
			width: min(300px, calc(100vw - 200px));
			max-height: var(--ol-preview-h);
			overflow: hidden;
			padding: 10px 12px;
			/* The 1px border is the opaque official card's outline only; the
			   glass materials zero it and rim themselves with an inset shadow
			   ring painted on the fill (see glass below). History: a transparent
			   border + outer ring-shadow gapped from the glass clip, so a real
			   border was reinstated — but a solid stroke on superellipse(1.5)
			   stair-steps at the corners under compositor subpixel offsets and
			   fractional DPR. An inset ring cannot gap by construction and
			   rasterizes coverage-antialiased. */
			border: 1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, .1));
			border-radius: 18.4px;
			corner-shape: superellipse(1.5);
			color: var(--dsw-alias-label-primary, #0f1115);
			background: var(--dsw-alias-bg-layer-1, #ffffff);
			pointer-events: none;
			box-sizing: border-box;
			animation: ol-preview-enter .12s ease-out;
		}
		/* The root is deliberately wider than the painted mark for hit slop;
		   anchor the card to the visual 20px line, not the invisible strip. */
		/* Opaque official card only. The token shadow's 0 0 1px hairline
		   must not stack on a glass border. */
		#${NAV_ID}[data-material="none"] .ol-preview {
			box-shadow: var(--dsw-shadow-lv2, 0 0 1px rgba(0, 0, 0, .2), 0 8px 24px rgba(0, 0, 0, .08));
		}
		#${NAV_ID}[data-side="right"] .ol-preview { right: calc(var(--ol-mark-w) + 10px); }
		#${NAV_ID}[data-side="left"] .ol-preview { left: calc(var(--ol-mark-w) + 10px); }
		@keyframes ol-preview-enter {
			from { opacity: 0; transform: translateX(4px); }
			to { opacity: 1; transform: translateX(0); }
		}
		#${NAV_ID}[data-side="left"] .ol-preview { animation-name: ol-preview-enter-left; }
		@keyframes ol-preview-enter-left {
			from { opacity: 0; transform: translateX(-4px); }
			to { opacity: 1; transform: translateX(0); }
		}
		.ol-prompt,
		.ol-response {
			display: -webkit-box;
			overflow: hidden;
			-webkit-box-orient: vertical;
			-webkit-line-clamp: 2;
		}
		.ol-prompt {
			font: var(--dsw-font-xs-strong-13, 500 13px/20px inherit);
			color: var(--dsw-alias-label-primary, #0f1115);
			word-break: break-word;
		}
		.ol-response {
			margin-top: 4px;
			/* Response text is supporting, not disabled: use the readable
			   secondary token and one extra pixel of leading. Separate font
			   declarations preserve these metrics even if a host font token is
			   unavailable (an inherit fallback is invalid in that shorthand). */
			color: var(--dsw-alias-label-secondary, #61666b);
			font-size: 12.5px;
			font-weight: 400;
			line-height: 19px;
			word-break: break-word;
		}
		/* ===== glass =====================================================
		   Two materials, one backdrop-filter each, no extra nodes.
		   Liquid is a thin lens: bright rim, small blur, high saturation.
		   Frost is the same rim over fog: extra blur, muted saturation, a
		   milkier fill. The +8px is why a saved frost blur of 3px does not
		   look like liquid. No reflection gradient.
		   Shared rim: an inset ring (.75px spread + .5px blur, about the old
		   1px solid's ink) instead of a border. It rides the glass fill, so it
		   cannot gap from the edge the way the old outer ring-shadow did, and
		   its fractional spread rasterizes with per-pixel coverage, smoothing
		   the squircle corners where a 1px solid stroke stair-steps. Edge
		   alpha is unchanged - coverage, not more ink, is the antialiasing. */
		#${NAV_ID}[data-material="liquid"] .ol-preview {
			--ol-glass-base: #fff;
			--ol-glass-edge: rgb(255 255 255 / .62);
			border: 0;
			box-shadow:
				inset 0 0 24px rgb(255 255 255 / .78),
				inset 0 0 0 1px rgb(15 17 21 / .07),
				inset 0 0 .5px .75px var(--ol-glass-edge),
				0 10px 28px rgb(0 0 0 / .12);
			background: transparent;
		}
		/* The filter rides a pseudo-element 24px larger than the card and is
		   clipped by the card. A backdrop-filter on the card itself can only
		   sample the backdrop inside its own bounds, so the outer half of the
		   blur kernel is missing and the last ~20px of the edge shows the
		   backdrop sharp through the veil (visible as an unblurred strip on a
		   pale page). The oversized ::before gives the kernel room. */
		#${NAV_ID}[data-material="liquid"] .ol-preview::before {
			content: "";
			position: absolute;
			inset: -24px;
			z-index: -1;
			pointer-events: none;
			background: color-mix(in srgb, var(--ol-glass-base) var(--ol-veil, 25%), transparent);
			-webkit-backdrop-filter: blur(var(--ol-blur, 4px)) saturate(1.8);
			backdrop-filter: blur(var(--ol-blur, 4px)) saturate(1.8);
		}
		body[data-ds-dark-theme] #${NAV_ID}[data-material="liquid"] .ol-preview {
			--ol-glass-base: #232324;
			--ol-glass-edge: rgb(255 255 255 / .34);
			box-shadow:
				inset 0 0 .5px .75px var(--ol-glass-edge),
				0 10px 28px rgb(0 0 0 / .36);
		}
		#${NAV_ID}[data-material="frost"] .ol-preview {
			--ol-glass-base: #fff;
			--ol-glass-edge: rgb(255 255 255 / .62);
			border: 0;
			box-shadow:
				inset 0 0 24px rgb(255 255 255 / .78),
				inset 0 0 0 1px rgb(15 17 21 / .07),
				inset 0 0 .5px .75px var(--ol-glass-edge),
				0 10px 28px rgb(0 0 0 / .12);
			background: transparent;
		}
		#${NAV_ID}[data-material="frost"] .ol-preview::before {
			content: "";
			position: absolute;
			inset: -24px;
			z-index: -1;
			pointer-events: none;
			background: color-mix(in srgb, var(--ol-glass-base) calc(var(--ol-veil, 20%) + 16%), transparent);
			-webkit-backdrop-filter: blur(var(--ol-blur, 14px)) saturate(1.15);
			backdrop-filter: blur(var(--ol-blur, 14px)) saturate(1.15);
		}
		body[data-ds-dark-theme] #${NAV_ID}[data-material="frost"] .ol-preview {
			--ol-glass-base: #232324;
			--ol-glass-edge: rgb(255 255 255 / .34);
			box-shadow:
				inset 0 0 .5px .75px var(--ol-glass-edge),
				0 10px 28px rgb(0 0 0 / .36);
		}

				/* ===== settings card (deepdiving chrome replica) ================= */
		.ol-card {
			list-style: none;
			border: 1px solid var(--dsw-alias-border-l2);
			border-radius: 12px;
			background: var(--dsw-alias-bg-layer-3);
			transition: border-color .16s, background .16s;
		}
		.ol-card:hover { border-color: var(--dsw-alias-label-dimmed); }
		.ol-card.ol-card-open { background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-label-dimmed); }
		.ol-head {
			width: 100%; appearance: none; border: 0; background: none;
			font: inherit; color: inherit; text-align: left; cursor: pointer;
			display: flex; align-items: center; gap: 12px;
			padding: 14px 16px; border-radius: 12px;
		}
		.ol-head:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
		.ol-headText { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
		.ol-name { font-size: 15px; font-weight: 600; line-height: 1.4; color: var(--dsw-alias-label-primary); }
		/* Supporting copy remains quiet, but it is not disabled UI: secondary
		   contrast survives a bright settings surface much better than tertiary. */
		.ol-desc { font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary, #61666b); }
		.ol-chev { flex: none; color: var(--dsw-alias-label-secondary, #61666b); transition: transform .16s; }
		.ol-chev.ol-chevOpen { transform: rotate(180deg); }
		.ol-body { border-top: 1px solid var(--dsw-alias-border-l2); margin: 0 16px; padding-bottom: 8px; }
		.ol-field { padding: 12px 0; }
		.ol-field + .ol-field { border-top: 1px solid var(--dsw-alias-border-l2); }
		.ol-field.ol-glass { border-top: 0; padding-top: 0; }
		.ol-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 264px); align-items: center; gap: 12px; }
		.ol-switch { justify-self: end; width: 42px; height: 26px; border: 0; border-radius: 13px; padding: 3px; background: var(--dsw-alias-border-l2, #b0b6c1); cursor: pointer; }
		.ol-switch[aria-checked="true"] { background: var(--dsw-alias-brand-primary, #4d6bfe); }
		.ol-switch::after { content: ''; display: block; width: 20px; height: 20px; border-radius: 50%; background: var(--dsw-alias-switch-thumb, #fff); transition: transform .15s; }
		.ol-switch[aria-checked="true"]::after { background: var(--dsw-alias-label-primary-foreground, #fff); }
		.ol-switch[aria-checked="true"]::after { transform: translateX(16px); }
		.ol-switch:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary, #4d6bfe); outline-offset: 2px; }
		.ol-switch:disabled { opacity: .5; cursor: not-allowed; }
		@media (max-width: 480px) { .ol-row { grid-template-columns: 1fr; } .ol-switch { justify-self: start; } }
		.ol-label { font-size: 14px; font-weight: 600; line-height: 20px; color: var(--dsw-alias-label-primary); }
		.ol-hint { margin: 0; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-secondary, #61666b); }
		/* Use the host's segmented control; the fallback is for older hosts. */
		.ol-scale { width: 100%; min-width: 0; }
		.ol-scale > [role="tablist"] { width: 100%; box-sizing: border-box; }
		.ol-scale [role="tab"] { min-width: 0; padding: 0 4px; }
		.ol-scale.ol-scale-fallback {
			display: flex; gap: 2px; box-sizing: border-box; padding: 4px;
			border-radius: var(--dsw-radius-md, 12px);
			background: var(--dsw-alias-interactive-bg-hover, #f5f6f7);
		}
		.ol-scale-fallback > button {
			flex: 1 1 0;
			min-width: 0;
			justify-content: center;
			height: 32px;
			padding: 0 4px;
			border: 0;
			border-radius: 8px;
			font-size: 13px;
			line-height: 20px;
			font-weight: 500;
			white-space: nowrap;
			color: var(--dsw-alias-label-secondary, #61666b);
			background: transparent;
			box-shadow: none;
		}
		.ol-scale-fallback > button[aria-pressed="true"] {
			font-weight: 600;
			color: var(--dsw-alias-label-primary, #0f1115);
			background: var(--dsw-alias-bg-layer-1, #fff);
			box-shadow: 0 1px 3px rgba(0, 0, 0, .12);
		}
		.ol-scale-fallback > button:focus-visible {
			outline: 2px solid var(--dsw-alias-label-primary, #0f1115);
			outline-offset: -2px;
		}
		/* Glass parameter sliders: the preset chips above snap both values;
		   these are the custom path. Native range + accent-color stays
		   theme-aware without a second widget system. */
		.ol-sliders { display: flex; flex-direction: column; gap: 4px; margin-top: 8px; }
		.ol-sliderRow { display: flex; align-items: center; gap: 10px; }
		.ol-sliderName {
			flex: none; width: 6em;
			font-size: 13px; line-height: 20px;
			color: var(--dsw-alias-label-secondary, #61666b);
		}
		.ol-range {
			flex: 1; min-width: 0; margin: 0;
			accent-color: var(--dsw-alias-brand-primary, #4d6bfe);
			cursor: pointer;
		}
		.ol-sliderValue {
			flex: none; min-width: 3em; text-align: right;
			font-size: 13px; line-height: 20px;
			font-variant-numeric: tabular-nums;
			color: var(--dsw-alias-label-primary, #0f1115);
		}

		/* ===== favorites (additive) =====================================
		   The bookmark dot is ABSOLUTELY positioned inside .ol-markBtn
		   (already position:relative): it never joins the flex flow, so the
		   line's box, its scaleX(var(--ol-grow)) transform, its side-specific
		   transform-origin and its flush outer edge are byte-identical with
		   or without favorites. The dot rides the SAME --ol-grow variable
		   through a pure translateX with the SAME bezier as the line's own
		   transform transition, so it stays glued 3px beyond the line's
		   inner tip at rest, through the hover wave, and at full length:
		     right rail (line flush right, origin right): pinned at
		       right = mark-w + 3px; at rest translateX(+0.7*mark-w).
		     left rail (line flush left, origin left): mirrored pinned
		       left = mark-w + 3px; at rest translateX(-0.7*mark-w). */
		#${NAV_ID} .ol-favDot {
			position: absolute;
			top: calc(50% - 1px);
			width: 2px;
			height: 2px;
			border-radius: 999px;
			background: var(--dsw-alias-brand-primary, #4d6bfe);
			opacity: max(var(--ol-line-base), var(--ol-wave-opacity));
			pointer-events: none;
			transition: transform .16s linear(0, .398 10%, .682 20%, .843 30%,
				.925 40%, .972 50%, 1.004 60%, 1.008 70%, 1.003 80%, 1),
				opacity .16s ease;
		}
		#${NAV_ID}[data-side="right"] .ol-favDot {
			right: calc(var(--ol-mark-w) + 3px);
			transform: translateX(calc((1 - var(--ol-grow, ${REST_GROW})) * var(--ol-mark-w)));
		}
		#${NAV_ID}[data-side="left"] .ol-favDot {
			left: calc(var(--ol-mark-w) + 3px);
			transform: translateX(calc((var(--ol-grow, ${REST_GROW}) - 1) * var(--ol-mark-w)));
		}
		#${NAV_ID} .ol-markBtn[data-near="1"] .ol-favDot { opacity: 1; }
		body[data-ds-dark-theme] #${NAV_ID} .ol-favDot {
			background: var(--dsw-alias-brand-primary, #7d92ff);
		}
		/* Scrub and reduced-motion parity with the line's own rules (parallel
		   rules; the originals are untouched). */
		#${NAV_ID}[data-scrubbing] .ol-favDot { transition: none; }

		/* Keep bookmarkable previews open while moving from the rail to the
		   star; other previews retain their original click-through behavior. */
		#${NAV_ID} .ol-preview[data-bookmarkable] { pointer-events: auto; }
		#${NAV_ID} .ol-preview[data-bookmarkable] .ol-prompt { padding-right: 32px; }
		/* The visible card can be shorter than PREVIEW_H. Keep a transparent
		   path at its anchored position so moving horizontally from a mark
		   still reaches the card, without covering the painted rail. */
		#${NAV_ID} .ol-previewWrap[data-bookmarkable]::before {
			content: "";
			position: absolute;
			top: 0;
			width: min(300px, calc(100vw - 200px));
			height: var(--ol-preview-h);
			pointer-events: auto;
		}
		#${NAV_ID}[data-side="right"] .ol-previewWrap[data-bookmarkable]::before { right: calc(var(--ol-mark-w) + 10px); }
		#${NAV_ID}[data-side="left"] .ol-previewWrap[data-bookmarkable]::before { left: calc(var(--ol-mark-w) + 10px); }
		#${NAV_ID} .ol-previewBar {
			position: absolute;
			top: 5px;
			right: 8px;
			height: 28px;
			pointer-events: auto;
			display: flex;
			align-items: center;
			justify-content: flex-end;
			box-sizing: border-box;
		}
		#${NAV_ID} .ol-favStar {
			flex: none;
			display: grid;
			place-items: center;
			width: 28px;
			height: 28px;
			margin: 0;
			padding: 0;
			border: 0;
			background: transparent;
			cursor: pointer;
			color: var(--dsw-alias-label-tertiary, #81858c);
			transition: color .16s ease;
		}
		#${NAV_ID} .ol-favStar:hover { color: var(--dsw-alias-label-primary, #0f1115); }
		#${NAV_ID} .ol-favStar[data-on="1"] { color: var(--dsw-alias-brand-primary, #4d6bfe); }
		#${NAV_ID} .ol-favStar:focus-visible {
			outline: 2px solid var(--dsw-alias-brand-primary, #4d6bfe);
			outline-offset: 1px;
		}
		body[data-ds-dark-theme] #${NAV_ID} .ol-favStar {
			color: var(--dsw-alias-label-tertiary, #adb2b8);
		}
		body[data-ds-dark-theme] #${NAV_ID} .ol-favStar[data-on="1"] {
			color: var(--dsw-alias-brand-primary, #7d92ff);
		}
		@media (prefers-reduced-motion: reduce) {
			#${NAV_ID} .ol-favDot, #${NAV_ID} .ol-favStar { transition: none; }
		}
		${SEARCH_CSS}
		`;

		/* =====================================================================
		 * Turn discovery + scroll tracking — unchanged in spirit from 0.0.1:
		 * DOM-attribute discovery, memoized scroller probe, content-offset
		 * cache refilled only on mutation/resize, binary-search scroll track.
		 * ===================================================================== */

		const scrollMemo = { host: null, el: null };

		function findScrollEl(host) {
			if (scrollMemo.el !== null && scrollMemo.el.isConnected
				&& scrollMemo.host === host) return scrollMemo.el;
			let el = null;
			if (/(auto|scroll)/.test(getComputedStyle(host).overflowY)
				|| host.scrollHeight > host.clientHeight + 20) el = host;
			if (el === null) el = host.querySelector('div[class*="_scrollBody"]');
			if (el === null) {
				for (const d of host.querySelectorAll("div")) {
					if (d.scrollHeight > d.clientHeight + 20
						&& /(auto|scroll)/.test(getComputedStyle(d).overflowY)) {
						el = d;
						break;
					}
				}
			}
			scrollMemo.host = host;
			scrollMemo.el = el;
			return el;
		}

		/** Preview budget per field — the card clamps two short lines, so
		   anything past this is invisible (official PREVIEW_LIMIT = 160). */
		const PREVIEW_LIMIT = 160;

		function snippet(el) {
			return (el.textContent || "")
				.replace(/\s+/g, " ")
				.replace(/^ +/, "")
				.slice(0, PREVIEW_LIMIT);
		}

		/** Prompt text without the message's action row (timestamp, copy
		 * buttons): the bubble text lives in a *_userStack module class —
		 * hashed prefix, stable suffix (the suffix-match idiom deepdiving
		 * uses for the running label). Falls back to the whole node. */
		function promptText(el) {
			const stack = el.querySelector('[class$="_userStack"]');
			return snippet(stack ?? el);
		}

		/** One turn for the rail: the user element (jump anchor + scroll
		   offset) plus the preview pair — its prompt and the LAST
		   assistant-step text of the same turn (official turnNavigationItem
		   semantics: findLast assistant text, empty string when none).
		   Walks the flow's [data-chat-flow-kind] nodes in document order so
		   a turn's response is whatever assistant text precedes the next
		   user element. Fidelity note: the official response reads only the
		   snapshot's finalized text blocks, while the DOM flattens a
		   rendered reasoning disclosure into the same step — a response may
		   open with its thinking text; no stable DOM seam separates them. */
		/* Turn-text cache: gen-validated per user element. A refresh re-reads
		   only fresh turns and the final (possibly streaming) turn; validated
		   history reuses its snippet pair, so streaming refreshes stop
		   rebuilding every historical string. The content observer bumps the
		   generation whenever a mutation lands outside the tail region
		   (edited prompts, re-rendered blocks) — over-invalidation is safe,
		   staleness is not. */
		let textGen = 0;
		const textCache = new WeakMap();

		function findParts() {
			const host = document.querySelector("[data-conversation-scroll]");
			if (host === null) return null;
			const scrollEl = findScrollEl(host);
			const turns = [];
			/* Steps are collected as elements and snippeted only from the tail;
			   live=false turns (validated cache hits) skip the read entirely. */
			const steps = [];
			let entry = null; // current turn's cache entry
			let live = false; // true → seal may read step text into the entry
			const seal = () => {
				if (entry !== null && live) {
					for (let i = steps.length - 1; i >= 0 && entry.response === ""; i -= 1) {
						const text = snippet(steps[i]);
						if (text !== "") entry.response = text;
					}
					/* The pushed turn holds a copy of the response string — sync it
					   back after the read (the pre-cache code wrote the turn object
					   directly; the cache entry is the new source of truth). */
					if (turns.length > 0) turns[turns.length - 1].response = entry.response;
				}
				steps.length = 0;
			};
			for (const el of host.querySelectorAll("[data-chat-flow-kind]")) {
				const kind = el.dataset.chatFlowKind;
				if (kind === "user") {
					seal();
					const hit = textCache.get(el);
					let next, nextLive;
					if (hit !== undefined && hit.gen === textGen) {
						next = hit;
						nextLive = false; // validated history: text + response reused
					} else {
						next = { gen: textGen, text: promptText(el), response: "" };
						textCache.set(el, next);
						nextLive = true;
					}
					/* Degenerate empty prompt (extraction failed): keep the previous
					   entry so following steps stay with that turn, as before. */
					if (next.text === "") continue;
					entry = next;
					live = nextLive;
					turns.push({ key: el.dataset.chatFlowKey ?? String(turns.length), el, text: entry.text, response: entry.response, favId: favIdOf(el.dataset.chatFlowKey) });
				} else if (kind === "assistant-step" && entry !== null) {
					steps.push(el);
				}
			}
			/* The final turn's response may still be streaming: always re-read
			   it and copy the fresh value back into the pushed turn object. */
			if (entry !== null && turns.length > 0) {
				entry.response = "";
				live = true;
				seal();
				turns[turns.length - 1].response = entry.response;
			}
			if (scrollEl === null || turns.length === 0) return null;
			return { host, scrollEl, turns, users: turns.map((t) => t.el) };
		}

		/* =====================================================================
		 * Geometry: the official rail's math, read off the live scrollport.
		 * ConversationRoot publishes --dsh-composer-height and
		 * --dsh-conversation-viewport-height inline on the
		 * [data-conversation-scroll] element; a getComputedStyle read picks
		 * them up (with the official first-paint fallbacks) plus the column
		 * rect the rail hugs.
		 * ===================================================================== */

		function measure() {
			const host = document.querySelector("[data-conversation-scroll]");
			if (host === null) return null;
			const rect = host.getBoundingClientRect();
			if (rect.width === 0) return null;
			const cs = getComputedStyle(host);
			const composerH = parseFloat(cs.getPropertyValue("--dsh-composer-height")) || 152;
			const vpH = parseFloat(cs.getPropertyValue("--dsh-conversation-viewport-height")) || rect.height;
			return {
				rect,
				composerH,
				band: Math.max(0, Math.min(vpH, rect.height) - composerH),
				colW: rect.width,
			};
		}

		/* =====================================================================
		 * Preferences external store: apply() owns the configForms controller;
		 * every scope change re-resolves the config into this store, which both the
		 * rail and the runtime side-effects subscribe to. Fallback = defaults
		 * until the scope reports ready.
		 * ===================================================================== */

		const prefs = {
			value: { ...DEFAULTS },
			listeners: new Set(),
			set(next) {
				prefs.value = next;
				for (const l of prefs.listeners) l();
			},
		};
		/* Stable unbound functions — React calls getSnapshot/subscribe as
		   bare references, so the store must not rely on `this`. */
		const prefsGet = () => prefs.value;
		const prefsSubscribe = (l) => {
			prefs.listeners.add(l);
			return () => { prefs.listeners.delete(l); };
		};

		function prefsFrom(snap) {
			if (snap !== undefined && snap.status === "ready"
				&& typeof snap.value === "object" && snap.value !== null) {
				const v = snap.value;
				return {
					side: SIDES.includes(v.side) ? v.side : DEFAULTS.side,
					material: MATERIALS.includes(v.material) ? v.material : DEFAULTS.material,
					layout: LAYOUTS.includes(v.layout) ? v.layout : DEFAULTS.layout,
					narrow: v.narrow === "hide" ? "hide" : "show",
					/* Round and clamp hand-edited values; older snapshots use the default. */
					pitch: typeof v.pitch === "number" && Number.isFinite(v.pitch)
						? Math.min(PITCH_MAX, Math.max(PITCH_MIN, Math.round(v.pitch)))
						: DEFAULTS.pitch,
					frostTransparency: clampNum(v.frostTransparency, T_MIN, T_MAX, DEFAULTS.frostTransparency),
					frostBlur: clampNum(v.frostBlur, B_MIN, B_MAX, DEFAULTS.frostBlur),
					liquidTransparency: clampNum(v.liquidTransparency, LIQUID_T_MIN, LIQUID_T_MAX, DEFAULTS.liquidTransparency),
					liquidBlur: clampNum(v.liquidBlur, B_MIN, B_MAX, DEFAULTS.liquidBlur),
				};
			}
			return { ...DEFAULTS };
		}

		/** The live mark pitch in px for a prefs object — the ONE source every
		    geometry site reads (track layout, internal scrolling, click/drag
		    mapping). compact/loose are the fixed named densities; custom reads
		    the stored pitch, re-clamped defensively so even a hand-built prefs
		    object can never produce an out-of-range pitch. */
		function railPitch(cfg) {
			if (cfg.layout === "loose") return LOOSE_PITCH;
			if (cfg.layout === "custom") {
				return clampNum(cfg.pitch, PITCH_MIN, PITCH_MAX, DEFAULTS.pitch);
			}
			return COMPACT_PITCH;
		}

		/** Rail-height ceiling for a layout/pitch. Compact and loose keep
		    their fixed caps (official parity / airy reading index); a custom
		    pitch interpolates between the two caps across the 10–30px span
		    (clamped outside it), so the frame grows with the chosen density. */
		function railMaxFor(layout, pitch) {
			if (layout === "compact") return COMPACT_RAIL_MAX;
			if (layout === "loose") return LOOSE_RAIL_MAX;
			const t = (Math.min(LOOSE_PITCH, Math.max(COMPACT_PITCH, pitch)) - COMPACT_PITCH)
				/ (LOOSE_PITCH - COMPACT_PITCH);
			return COMPACT_RAIL_MAX + t * (LOOSE_RAIL_MAX - COMPACT_RAIL_MAX);
		}

		/* ===== favorites (turn bookmarks) ===================================
		 * Additive feature (2026-11): a bookmark star on the preview card's
		 * top-right corner plus a small dot on the INNER side of the favorited
		 * rail marks. Persistence binds ONLY to the real user-message UUID
		 * embedded in the conversation flow key — dsh 0.2.1 renders
		 * data-chat-flow-key = conversationContextKey('input-message', id) =
		 * "13:input-message<uuid>" on kind=user nodes (verified in
		 * packages/client/ui-chat conversation-nodes/message.ts +
		 * ui-conversation contract/conversation.ts), and that id is minted by
		 * llm/message.ts createMessage() as randomUUID(), frozen immutable.
		 * NO ordinal fallback: a key that does not parse as an input-message
		 * context simply has no bookmark affordance (宁弃勿串 — an edited /
		 * resent turn is a new UUID, so its old bookmark orphans silently and
		 * is never re-bound by position). Storage is localStorage (the only
		 * client-side persistence; browser-local, no sync) — configForms is
		 * deliberately NOT used as a database (turn-annotations-research.md).
		 * ================================================================ */
		const FAV_STORE_KEY = "dsh-ui-outline.favorites.v1";

		/** Parse a conversation flow key into its user-message id.
		 * Accepts only the engine's length-prefixed context-key format with
		 * definition kind "input-message"; everything else (assistant-step
		 * keys, reasoning-group JSON keys, missing attributes) is null. */
		function favIdOf(key) {
			if (typeof key !== "string" || key.length === 0) return null;
			const colon = key.indexOf(":");
			if (colon <= 0) return null;
			const len = Number(key.slice(0, colon));
			if (!Number.isInteger(len) || len <= 0) return null;
			const body = key.slice(colon + 1);
			if (body.length <= len || body.slice(0, len) !== "input-message") return null;
			const id = body.slice(len);
			return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) ? id : null;
		}

		/* External store, prefs pattern. The Set identity is stable between
		 * changes so useSyncExternalStore skips empty renders; load is lazy
		 * and fail-quiet (corrupt/absent storage starts empty, read-only
		 * storage degrades to memory-only for the session). */
		const bookmarks = { value: new Set(), listeners: new Set(), loaded: false };
		function bookmarksLoad() {
			if (bookmarks.loaded) return;
			bookmarks.loaded = true;
			try {
				const raw = window.localStorage.getItem(FAV_STORE_KEY);
				if (typeof raw === "string" && raw !== "") {
					const parsed = JSON.parse(raw);
					if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
						&& parsed.v === 1 && typeof parsed.ids === "object" && parsed.ids !== null
						&& !Array.isArray(parsed.ids)) {
						for (const k of Object.keys(parsed.ids)) {
							if (typeof k === "string" && k !== "") bookmarks.value.add(k);
						}
					}
				}
			} catch { /* unreadable or corrupt: start empty, never throw */ }
		}
		function bookmarksPersist() {
			try {
				window.localStorage.setItem(FAV_STORE_KEY, JSON.stringify({
					v: 1,
					ids: Object.fromEntries([...bookmarks.value].map((k) => [k, 1])),
				}));
			} catch { /* quota / private mode: memory-only this session */ }
		}
		const bookmarksGet = () => { bookmarksLoad(); return bookmarks.value; };
		const bookmarksSubscribe = (l) => {
			bookmarks.listeners.add(l);
			return () => { bookmarks.listeners.delete(l); };
		};
		function toggleBookmark(id) {
			if (typeof id !== "string" || id === "") return;
			bookmarksLoad();
			const next = new Set(bookmarks.value);
			if (next.has(id)) next.delete(id); else next.add(id);
			bookmarks.value = next;
			bookmarksPersist();
			for (const l of bookmarks.listeners) l();
		}

		/* Bilingual star label, same document-lang probe as railLabel(). */
		function favLabel(on) {
			const en = (document.documentElement.lang || "").startsWith("en");
			return on ? (en ? "Unfavorite this turn" : "取消收藏此轮")
				: (en ? "Favorite this turn" : "收藏此轮");
		}
		/* ===== end favorites =============================================== */

		/* =====================================================================
		 * Marks. One memoized row type serves both layouts: the differences
		 * live in CSS keyed off [data-layout], and the neighbor ripple passes
		 * through as a per-row growth value. Hover index drives the ripple;
		 * scrub reuses the same channel while dragging.
		 * ===================================================================== */

		function growthAt(distance) {
			/* One pronounced wave: the target sweeps to full length, then the
			   growth decays by distance — ±3 is already back at rest. */
			if (distance === 0) return 1;
			if (distance === 1) return 0.7;
			if (distance === 2) return 0.4;
			if (distance === 3) return 0.2;
			return REST_GROW;
		}

		function markGrowth(i, near) {
			/* Idle marks sit perfectly aligned at the rest length; the current
			   turn stands out by color alone, never by length. Pointer or
			   keyboard focus drives the distance-decay wave. */
			if (near < 0) return REST_GROW;
			return growthAt(Math.abs(i - near));
		}

		function markLight(i, near) {
			if (near < 0) return null;
			const distance = Math.abs(i - near);
			return distance >= 1 && distance <= 3 ? distance : null;
		}

		/** Preview card top (px within the rail root): centered on the mark's
		 *  live visual position, clamped inside the root — the official clamp,
		 *  numeric form. Pure DOM math, shared by hover placement and the
		 *  loose rail's internal-scroll re-placement. */
		function previewTopFor(root, btn) {
			const rootR = root.getBoundingClientRect();
			const btnR = btn.getBoundingClientRect();
			const center = btnR.top + btnR.height / 2 - rootR.top;
			return Math.max(0, Math.min(center - PREVIEW_H / 2, rootR.height - PREVIEW_H));
		}

		const Row = memo(function Row({ i, on, hot, near, text, onJump, grow, light, fav }) {
			const style = { "--ol-grow": String(grow) };
			return h("button", {
				type: "button",
				className: "ol-markBtn",
				"data-on": on ? "1" : undefined,
				"data-near": hot ? "1" : undefined,
				"data-lit": light === null ? undefined : String(light),
				"aria-current": on ? "true" : undefined,
				"aria-label": text.slice(0, 60) || `turn ${i + 1}`,
				style,
				/* Pointer input is intentionally handled once by the enlarged rail
				   strip. detail === 0 is the keyboard / assistive-technology path. */
				onClick: (e) => { if (e.detail === 0) onJump(i); },
				onFocus: () => near(i),
			}, h("span", { className: "ol-line" }),
				/* Bookmark dot: ABSOLUTELY positioned sibling (see favorites CSS) —
				   never a flex child, so the line's box, scaleX transform,
				   transform-origin and outer-edge anchor are untouched. */
				fav ? h("span", { className: "ol-favDot", "aria-hidden": "true" }) : null);
		});

		/* =====================================================================
		 * The overlay entry.
		 * ===================================================================== */

		/** Device-pixel snap so a 1px rim is not sampled between pixels. */
		function snapPx(n) {
			const dpr = window.devicePixelRatio || 1;
			return Math.round(n * dpr) / dpr;
		}
		/* Flush with the column edge, not centered in the 44px hit strip.
		   A narrow column has ~20px of gutter before the text; a centered
		   22px chip covers the first characters. */
		function edgeBox(side, rect, top, size) {
			const edge = side === "right"
				? { right: `${snapPx(Math.max(0, window.innerWidth - rect.right) + EDGE_GAP)}px` }
				: { left: `${snapPx(rect.left + EDGE_GAP)}px` };
			return {
				...edge,
				top: `${snapPx(top)}px`,
				width: `${size}px`,
				height: `${size}px`,
				transform: "translateY(-50%)",
			};
		}
		/* Favorites: outline star, filled when the turn is bookmarked. */
		function StarGlyph({ on }) {
			return h("svg", {
				width: 14, height: 14, viewBox: "0 0 14 14", "aria-hidden": "true",
			}, h("path", {
				d: "M7 1.9l1.75 3.66 3.95.5-2.9 2.76.75 3.91L7 10.77l-3.55 1.96.75-3.91-2.9-2.76 3.95-.5z",
				fill: on ? "currentColor" : "none",
				stroke: "currentColor", "stroke-width": 1.2,
				"stroke-linejoin": "round",
			}));
		}
		function MarksGlyph() {
			return h("svg", {
				width: 14, height: 14, viewBox: "0 0 14 14", "aria-hidden": "true",
			}, h("path", {
				d: "M2 3.5h10M2 7h7M2 10.5h10",
				fill: "none", stroke: "currentColor", "stroke-width": 1.4, "stroke-linecap": "round",
			}));
		}
		function ChevronGlyph({ side }) {
			const d = side === "left" ? "M9 3.5 5 7l4 3.5" : "M5 3.5 9 7l-4 3.5";
			return h("svg", {
				width: 12, height: 12, viewBox: "0 0 14 14", "aria-hidden": "true",
			}, h("path", {
				d, fill: "none", stroke: "currentColor",
				"stroke-width": 1.6, "stroke-linecap": "round", "stroke-linejoin": "round",
			}));
		}
		let outlineScope = null;
		function writeNarrow(mode) {
			const scope = outlineScope;
			const snap = scope && typeof scope.getSnapshot === "function" ? scope.getSnapshot() : null;
			if (snap && snap.status === "ready" && snap.writable !== false && typeof scope.set === "function") {
				void scope.set("narrow", mode);
				return;
			}
			prefs.set({ ...prefs.value, narrow: mode });
		}
		function railLabel(which) {
			const en = (document.documentElement.lang || "").startsWith("en");
			if (which === "show") return en ? "Show turn navigation" : "显示轮次导航";
			return en ? "Hide turn navigation" : "收起轮次导航";
		}


		/* =====================================================================
		 * Search bridge: OutlineNav publishes its live turn list here (the
		 * refresh path below keeps it current), and jumpToKey is the
		 * search-side twin of the rail's jump() — same smooth scroll, same
		 * quiet landing flash, addressed by turn key, never by stale index.
		 * ===================================================================== */
		const navBridge = { turns: [], host: null, version: 0, active: 0 };

		function jumpToKey(key, n) {
			/* Rows carry the key they were built with; a revalidate can renumber
			   the list under an open panel, so fall back to the turn number. */
			const t = navBridge.turns.find((x) => x.key === key)
				?? (typeof n === "number" ? navBridge.turns[n - 1] : undefined);
			if (t === undefined || !t.el.isConnected) return;
			t.el.scrollIntoView({ behavior: "smooth", block: "start" });
			/* WAAPI is not covered by the CSS reduced-motion block — gate it
			   here exactly like the rail's jump(). */
			if (t.el.animate !== undefined && !REDUCED_MOTION.matches) {
				t.el.animate(
					[
						{ backgroundColor: "color-mix(in srgb, currentColor 14%, transparent)" },
						{ backgroundColor: "color-mix(in srgb, currentColor 14%, transparent)", offset: .35 },
						{ backgroundColor: "color-mix(in srgb, currentColor 5%, transparent)" },
					],
					{ duration: 1400, easing: "cubic-bezier(0.23, 1, 0.32, 1)" },
				);
			}
		}

		/* =====================================================================
		 * Conversation search (Cmd+F) — engine half: index build, sliced scan,
		 * context windows. The React half only touches the searchState store
		 * and the search* entry points; every DOM read lives here behind one
		 * bucketing walk. Splice: directly after the navBridge/jumpToKey
		 * integration block; the SEARCH_* constants live in the constants
		 * section (spec §1). navBridge is that integration global — the engine
		 * never imports, so the node harness can load this very source with
		 * injected host globals and no shipped test seams.
		 *
		 * Invalidation is snippet-prefix validation, not generations: every
		 * navBridge refresh re-reads each turn's PREVIEW_LIMIT snippet anyway,
		 * so sameSnippet(indexed full text, fresh snippet) detects edited
		 * prompts and regenerated responses for free. The tail turn streams by
		 * definition and is re-read on every revalidate regardless.
		 * ===================================================================== */

		/* External store, prefs pattern: stable unbound getters for
		   useSyncExternalStore. set() keeps the old value object when a patch
		   changes nothing — a fresh object per call would churn snapshot
		   identity and schedule empty renders. */
		const searchState = {
			value: {
				open: false, indexed: 0, total: 0, results: [], capped: false,
				anchor: 0, matchTotal: 0, settled: true, pulse: 0,
			},
			listeners: new Set(),
			set(patch) {
				let changed = false;
				for (const k in patch) {
					if (!Object.is(searchState.value[k], patch[k])) { changed = true; break; }
				}
				if (changed) {
					searchState.value = { ...searchState.value, ...patch };
					for (const l of searchState.listeners) l();
				}
			},
		};
		const searchGet = () => searchState.value;
		const searchSubscribe = (l) => {
			searchState.listeners.add(l);
			return () => { searchState.listeners.delete(l); };
		};

		/* Timer discipline (file rule): every setTimeout/idle handle the engine
		   creates is registered here so disposeHard unwinds it all in one sweep —
		   a leaked debounce or an in-flight idle slice would otherwise outlive
		   the plugin and keep reading a torn-down DOM. */
		const searchTimers = { timeout: new Set(), idle: new Set() };
		function searchLater(fn, ms) {
			const id = setTimeout(() => { searchTimers.timeout.delete(id); fn(); }, ms);
			searchTimers.timeout.add(id);
			return id;
		}
		function searchIdle(fn) {
			/* requestIdleCallback keeps index building off the input path; the
			   16ms setTimeout fallback covers Safari and the node harness. */
			if (typeof requestIdleCallback !== "function") return searchLater(fn, 16);
			const id = requestIdleCallback(() => { searchTimers.idle.delete(id); fn(); }, { timeout: 100 });
			searchTimers.idle.add(id);
			return id;
		}
		function searchCancel(id) {
			if (searchTimers.timeout.delete(id)) clearTimeout(id);
			else if (searchTimers.idle.delete(id) && typeof cancelIdleCallback === "function") cancelIdleCallback(id);
		}

		/* Slice clock: performance.now in the browser; kept behind an
		   indirection so the node harness can step time and force
		   deterministic slice boundaries. */
		const searchNow = typeof performance !== "undefined" && typeof performance.now === "function"
			? () => performance.now()
			: () => Date.now();

		/* ===== Search: pure text logic (unit-tested straight from the harness) ==== */

		/* The same whitespace collapse snippet() applies before truncating —
		   the search side just never truncates. Idempotent, so storing
		   already-normalized full text keeps sameSnippet exact. */
		function normText(s) {
			return s.replace(/\s+/g, " ").replace(/^ +/, "");
		}

		/* Validation predicate: a rail snippet is normalize+slice(0,160) of the
		   turn's live text, so the indexed full text is stale exactly when its
		   normalized prefix no longer equals the fresh snippet. An empty
		   snippet matches anything (vacuous prefix) — safe because an empty
		   rail response can only come from a turn the engine also reads as
		   empty, and the tail turn bypasses validation entirely. */
		function sameSnippet(full, snippet) {
			/* Compares only the first ~160 characters (the rail snippet length),
			   so an edit past that window is caught by the keepalive rebuild
			   rather than by this check — a deliberate cost trade. NFKC
			   composition split across the boundary is the same order of
			   rarity; both fail safe (a stale entry, never a wrong jump).
			   `full` must be the field's `norm` (NFKC + lowercase), never its
			   display `text`: the rail snippet is raw case, so the snippet side
			   is normalized here too. Comparing against `text` marks every
			   capitalised turn dirty forever, which turns finish→revalidate
			   into an endless rebuild loop. Same length, same slice, same cost. */
			const want = normalizeSearchText(snippet);
			return full.slice(0, want.length) === want;
		}




		/* ===== Search: DOM extraction (one walk, independent of findParts) ==== */

		/* Full text, untruncated — the index must see past PREVIEW_LIMIT. A
		   TreeWalker over text nodes is the explicit spelling of "all text and
		   nothing else", kept separate from the rail's snippet cache. */
		function readAllText(el) {
			let out = "";
			const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
			for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) out += n.nodeValue;
			return out;
		}

		/* prompt = the *_userStack bubble text (the action row of timestamp
		   and copy buttons lives outside it; whole-node fallback mirrors
		   promptText()). steps = EVERY non-empty assistant step, full text —
		   tool output and error lines live there, and the rail's last-step
		   preview is just the field the snippet usually picks. */
		function extractTurn(el, steps) {
			const prompt = normText(readAllText(el.querySelector('[class$="_userStack"]') ?? el));
			/* Every non-empty assistant step is a searchable field — tool output
			   and error text live there, not in the final answer. They stay
			   separate fields so a phrase can never be manufactured by
			   concatenation. */
			const stepTexts = [];
			for (const step of steps) {
				const text = normText(readAllText(step));
				if (normalizeSearchText(text) !== "") stepTexts.push(text);
			}
			return { prompt, steps: stepTexts };
		}

		/* Steps per turn from ONE element pass over [data-chat-flow-kind].
		   Bucket boundaries are the rail's own user els, so degenerate
		   empty-prompt user elements (which findParts skips) are transparent:
		   steps after one land on the previous rail turn, exactly the
		   attribution the rail preview shows. Element refs only, zero text
		   reads — the budgeted cost is extraction, not bucketing. */
		function bucketSteps(turns, host) {
			const elToIdx = new Map(turns.map((t, i) => [t.el, i]));
			const steps = new Map(turns.map((t) => [t.el, []]));
			if (host === null || typeof host.querySelectorAll !== "function") return steps;
			let cur = -1;
			for (const el of host.querySelectorAll("[data-chat-flow-kind]")) {
				const kind = el.dataset.chatFlowKind;
				if (kind === "user") {
					const idx = elToIdx.get(el);
					if (idx !== undefined) cur = idx;
				} else if (kind === "assistant-step" && cur >= 0) {
					steps.get(turns[cur].el).push(el);
				}
			}
			return steps;
		}

		/* One entry per turn; `fields` keeps the prompt and each assistant step
		   apart (document order). `text` is the transcript's own text (what the
		   snippet renders), `norm` is the search form — the two are separate so
		   a search result never displays a lowercased version of the message. */
		/* Display form: the same folding the search form gets (NFKC, no
		   zero-width characters, collapsed whitespace) minus the case fold, so
		   a span found in `norm` points at the same character in `text` and the
		   row can show the message as written instead of a lowercased copy. */
		function displaySearchText(text) {
			if (typeof text !== "string") return "";
			let out = text.normalize("NFKC").replace(ZERO_WIDTH_RE, "");
			out = out.normalize("NFKC");
			out = out.replace(WHITESPACE_RUN_RE, " ");
			return out.trim();
		}

		function makeField(role, text) {
			const disp = displaySearchText(text);
			const low = disp.toLowerCase();
			return {
				role, text: disp,
				/* Case folding is length-preserving for every realistic input;
				   the few exceptions (Turkish İ) fall back to the plain search
				   form, which fieldSnippet() then renders without highlights. */
				norm: low.length === disp.length ? low : normalizeSearchText(disp),
			};
		}

		function makeEntry(turn, n, prompt, stepTexts) {
			const fields = [makeField("prompt", prompt)];
			for (const text of stepTexts) fields.push(makeField("step", text));
			return { key: turn.key, n, el: turn.el, fields };
		}

		/** Last step field, or undefined for a turn with no assistant text. */
		function lastStepField(entry) {
			for (let i = entry.fields.length - 1; i > 0; i -= 1) {
				if (entry.fields[i].role === "step") return entry.fields[i];
			}
			return undefined;
		}

		/* =====================================================================
		 * Search engine core (3 modules, authored standalone + unit-tested):
		 *   core.js     normalizeSearchText / parseQuery / planSatisfiable
		 *   match.js    spansIn / matchFields / pickSnippetField / createMatcher
		 *   snippet.js  buildSnippet
		 * Pure: no DOM, no host state. Kept side by side here so the bundle stays
		 * one file; the module boundaries live in the section comments below.
		 * ===================================================================== */

		/* ===== core.js ===== */
		/* ======================================================================
		 * Search engine core — query normalization + parsing (part 1 of 3).
		 * Siblings: match.js (Matcher: matchFields/spansIn), overlay UI (part 3).
		 *
		 * Self-contained ES module. No dependencies, no host APIs.
		 *
		 * Shared contract (fixed):
		 *   Entry  = { key, n, fields: [{ role: 'prompt'|'step', text, norm }] }
		 *   Plan   = { positives: Clause[], negatives: Clause[], canonicalKey }
		 *   Clause = { kind: 'literal'|'phrase'|'cjk', text, grams?: string[] }
		 *
		 * Exported API:
		 *   normalizeSearchText(s) -> string
		 *   parseQuery(raw)        -> Plan
		 *   planSatisfiable(plan)  -> boolean
		 * ==================================================================== */

		/* -------------------------------------------------------------------- */
		/* Normalization                                                        */
		/* -------------------------------------------------------------------- */

		// Zero-width / word-joiner characters stripped after NFKC.
		const ZERO_WIDTH_RE = /[\u200B\u200C\u200D\u2060\uFEFF]/g;
		// Any Unicode whitespace run collapses to a single ASCII space.
		const WHITESPACE_RUN_RE = /\s+/g;
		const WHITESPACE_CHAR_RE = /\s/;

		/**
		 * NFKC → strip zero-width chars → toLowerCase() (not locale-aware) →
		 * collapse whitespace runs to one ASCII space → trim. Idempotent.
		 *
		 * The extra `.normalize('NFKC')` after stripping is a no-op on ordinary
		 * input; it only guarantees idempotency in the corner case where removing
		 * a zero-width char joins two canonically composable neighbours
		 * (e.g. "a\u200B\u0308" → "a\u0308", which would recompose to "ä" on a
		 * second pass). Non-string input defensively returns ''.
		 */
		function normalizeSearchText(s) {
		  if (typeof s !== 'string') return '';
		  let t = s.normalize('NFKC').replace(ZERO_WIDTH_RE, '');
		  t = t.normalize('NFKC');
		  t = t.toLowerCase();
		  t = t.replace(WHITESPACE_RUN_RE, ' ');
		  return t.trim();
		}

		/* -------------------------------------------------------------------- */
		/* CJK detection + bigrams                                              */
		/* -------------------------------------------------------------------- */

		/** True for Han / Hiragana / Katakana / Hangul code points — exactly the
		 *  four scripts named in the contract (BMP + supplementary planes). */
		function isCjkCodePoint(cp) {
		  return (cp >= 0x1100 && cp <= 0x11FF)        // Hangul Jamo
		      || (cp >= 0x3040 && cp <= 0x309F)        // Hiragana
		      || (cp >= 0x30A0 && cp <= 0x30FF)        // Katakana
		      || (cp >= 0x31F0 && cp <= 0x31FF)        // Katakana Phonetic Ext.
		      || (cp >= 0x3400 && cp <= 0x4DBF)        // CJK Unified Ext A
		      || (cp >= 0x4E00 && cp <= 0x9FFF)        // CJK Unified Ideographs
		      || (cp >= 0xA960 && cp <= 0xA97F)        // Hangul Jamo Ext-A
		      || (cp >= 0xAC00 && cp <= 0xD7A3)        // Hangul Syllables
		      || (cp >= 0xD7B0 && cp <= 0xD7FF)        // Hangul Jamo Ext-B
		      || (cp >= 0xF900 && cp <= 0xFAFF)        // CJK Compat Ideographs
		      || (cp >= 0x1B000 && cp <= 0x1B2FF)      // Kana Supplement / Ext.
		      || (cp >= 0x20000 && cp <= 0x2FA1F);     // CJK Ext B..G + Compat Sup.
		}

		function isPureCjkRun(cps) {
		  if (cps.length === 0) return false;
		  for (let i = 0; i < cps.length; i++) {
		    if (!isCjkCodePoint(cps[i].codePointAt(0))) return false;
		  }
		  return true;
		}

		/** L−1 distinct overlapping bigrams, first-seen order (code-point based,
		 *  so supplementary-plane Han never splits into lone surrogates). */
		function cjkBigrams(cps) {
		  const seen = new Set();
		  const grams = [];
		  for (let i = 0; i + 1 < cps.length; i++) {
		    const gram = cps[i] + cps[i + 1];
		    if (!seen.has(gram)) { seen.add(gram); grams.push(gram); }
		  }
		  return grams;
		}

		// A bare CJK run becomes kind 'cjk' once bigram matching adds information
		// over a plain literal, i.e. from MIN_CJK_RUN_LENGTH code points up
		// (≥ 2 bigrams). 1–2 code-point runs stay 'literal' — pinned by the
		// correctness table ("预览 卡" → two literals, "-预览" → negative literal,
		// "预览卡" → cjk). Flip to 2 if the prose reading wins instead.
		const MIN_CJK_RUN_LENGTH = 3;

		function bareWordClause(text) {
		  const cps = Array.from(text);
		  if (cps.length >= MIN_CJK_RUN_LENGTH && isPureCjkRun(cps)) {
		    return { kind: 'cjk', text, grams: cjkBigrams(cps) };
		  }
		  return { kind: 'literal', text };
		}

		/* -------------------------------------------------------------------- */
		/* Query parsing (syntax on the RAW string, then normalize each clause) */
		/* -------------------------------------------------------------------- */

		function isWsChar(ch) {
		  return WHITESPACE_CHAR_RE.test(ch);
		}

		/** Scan a quoted phrase from raw[start] === '"'.
		 *  Escapes inside quotes: \" → ", \\ → \; a lone backslash stays literal.
		 *  Unmatched quote → one unfinished phrase consuming the rest (no throw). */
		function scanQuotedToken(raw, start) {
		  let text = '';
		  let i = start + 1;
		  while (i < raw.length) {
		    const ch = raw[i];
		    if (ch === '\\') {
		      const next = raw[i + 1];
		      if (next === '"' || next === '\\') { text += next; i += 2; continue; }
		      text += ch; i += 1; continue;
		    }
		    if (ch === '"') return { quoted: true, text, next: i + 1 };
		    text += ch; i += 1;
		  }
		  return { quoted: true, text, next: i }; // ran to end: unfinished phrase
		}

		/** Scan a bare word: ends at whitespace or a '"' (a quote always opens a
		 *  new phrase token). A '-' inside a word is ordinary text; only a '-'
		 *  at token start can be the negation marker (see parseQuery). */
		function scanWordToken(raw, start) {
		  let text = '';
		  let i = start;
		  while (i < raw.length) {
		    const ch = raw[i];
		    if (ch === '"' || isWsChar(ch)) break;
		    text += ch; i += 1;
		  }
		  return { quoted: false, text, next: i };
		}

		function clauseIdentity(clause) {
		  return clause.kind + '\u0000' + clause.text;
		}

		/** canonicalKey format (stable, order-sensitive):
		 *   "P<pCount>\u0000N<nCount>\u0000" + every clause (positives first,
		 *   then negatives) rendered as "kind:text", joined by "\u0000". */
		function buildCanonicalKey(positives, negatives) {
		  const parts = [];
		  for (let i = 0; i < positives.length; i++) {
		    parts.push(positives[i].kind + ':' + positives[i].text);
		  }
		  for (let i = 0; i < negatives.length; i++) {
		    parts.push(negatives[i].kind + ':' + negatives[i].text);
		  }
		  return 'P' + positives.length + '\u0000'
		       + 'N' + negatives.length + '\u0000'
		       + parts.join('\u0000');
		}

		/**
		 * parseQuery(raw) → { positives, negatives, canonicalKey }.
		 *
		 * Grammar (tokenized on the raw string, clauses normalized afterwards):
		 *   bare word       → literal, or cjk when the NORMALIZED word is a pure
		 *                     Han/Hiragana/Katakana/Hangul run of
		 *                     MIN_CJK_RUN_LENGTH+ code points (mixed-script words
		 *                     like "React中文" stay ONE literal — never split)
		 *   "..."           → phrase (exact substring after normalization);
		 *                     a quoted CJK phrase stays a phrase
		 *   -word / -"..."  → the same kinds, on the negatives side
		 *   \" and \\       → escapes inside quotes only
		 *   unmatched quote → one unfinished phrase consuming the rest
		 *   lone '-'        → literal text '-'
		 *   empty quoted clause → dropped
		 *
		 * Clauses dedupe by kind+text (positives and negatives separately),
		 * keeping first-seen order. Non-string raw → empty plan. Never throws.
		 */
		function parseQuery(raw) {
		  const positives = [];
		  const negatives = [];
		  if (typeof raw !== 'string') {
		    return { positives, negatives, canonicalKey: buildCanonicalKey(positives, negatives) };
		  }
		  const seenPositive = new Set();
		  const seenNegative = new Set();
		  let i = 0;
		  while (i < raw.length) {
		    if (isWsChar(raw[i])) { i += 1; continue; }
		    let negative = false;
		    // A leading '-' negates the immediately following word/phrase, unless
		    // it is a lone '-' (end of query or followed by whitespace).
		    if (raw[i] === '-' && i + 1 < raw.length && !isWsChar(raw[i + 1])) {
		      negative = true;
		      i += 1;
		    }
		    const token = raw[i] === '"'
		      ? scanQuotedToken(raw, i)
		      : scanWordToken(raw, i);
		    i = token.next;
		    const text = normalizeSearchText(token.text);
		    if (text === '') continue; // empty quoted clause / zero-width-only word
		    const clause = token.quoted
		      ? { kind: 'phrase', text }
		      : bareWordClause(text);
		    const seen = negative ? seenNegative : seenPositive;
		    const id = clauseIdentity(clause);
		    if (seen.has(id)) continue; // dedupe by kind+text, stable order
		    seen.add(id);
		    (negative ? negatives : positives).push(clause);
		  }
		  return { positives, negatives, canonicalKey: buildCanonicalKey(positives, negatives) };
		}

		/* -------------------------------------------------------------------- */
		/* Plan satisfiability                                                  */
		/* -------------------------------------------------------------------- */

		/**
		 * False only when the exact same clause (kind+text) is both positive and
		 * negative — such a query can match nothing, so the caller can skip
		 * scanning and return 0 results. Everything else (including empty or
		 * malformed plans) is true; what an empty plan MEANS is the caller's call.
		 */
		function planSatisfiable(plan) {
		  if (!plan || !Array.isArray(plan.positives) || !Array.isArray(plan.negatives)) {
		    return true;
		  }
		  const negativeIds = new Set();
		  for (let i = 0; i < plan.negatives.length; i++) {
		    negativeIds.add(clauseIdentity(plan.negatives[i]));
		  }
		  for (let i = 0; i < plan.positives.length; i++) {
		    if (negativeIds.has(clauseIdentity(plan.positives[i]))) return false;
		  }
		  return true;
		}

		/* ===== match.js ===== */
		/* ===== match.js — plan-based field matching (pure ES module, no host APIs) =====
		 *
		 * Shared contract (fixed; the plan builder lives in core.js):
		 *   Entry  = { key, n, fields: [{ role: 'prompt'|'step', text, norm }] }   // fields in document order
		 *   Plan   = { positives: Clause[], negatives: Clause[], canonicalKey }
		 *   Clause = { kind: 'literal'|'phrase'|'cjk', text, grams?: string[] }    // text already normalized
		 *   Span   = { start, end, clause }   // clause = index into plan.positives; end exclusive
		 *
		 * Exports:
		 *   MAX_SPANS_PER_CLAUSE          emission cap per clause per field (64)
		 *   spansIn(text, plan)           Span[] for ONE normalized field string
		 *   matchFields(fields, plan)     boolean for one turn (fields = Entry.fields)
		 *   pickSnippetField(fields, plan) index into fields for snippet building
		 *   normalizeSearchText           re-exported from './core.js' for downstream
		 *                                 convenience. The matching logic itself only
		 *                                 consumes pre-normalized strings (fields[].norm,
		 *                                 clause.text) — it never normalizes on its own.
		 *
		 * Not here (caller-owned): countMatchingTurns, query parsing, snippet text.
		 *
		 * Offset conventions:
		 *   - Span offsets are UTF-16 indices into the normalized field string, end
		 *     exclusive — directly usable with String.prototype.slice.
		 *   - All length/window/skip limits are counted in CODE POINTS: a
		 *     supplementary-plane char (e.g. 𠮷, U+20BB7) is 1 code point but
		 *     2 UTF-16 units. `codePointLength` does the conversion.
		 *
		 * Span cap:
		 *   Each clause emits at most MAX_SPANS_PER_CLAUSE (64) spans per field and
		 *   then STOPS scanning that clause, so the snippet step never explodes on
		 *   pathological fields (5000 hits in a 200 KB field yield 64 spans).
		 *   Occurrence scanning is O(field + occurrences); literal scans stop at the
		 *   cap, making the common case sublinear in field size.
		 *
		 * Start cap (deliberate bound on pathological fields):
		 *   The cjk bounded-subsequence fallback examines at most MAX_CJK_STARTS
		 *   (4096) EARLIEST candidate starts — occurrences of the clause's first
		 *   code point — and stops as soon as `limit` spans are accepted. No
		 *   positions array is ever allocated (starts are enumerated by indexOf
		 *   stepping), so a 200 KB field whose first code point occurs 100k times
		 *   costs at most 4096 bounded window scans per field instead of ~100k
		 *   array entries per gram. On such fields a tolerant match whose start
		 *   lies beyond the first 4096 occurrences is intentionally missed; exact
		 *   (stage 1) matches are unaffected — indexOf finds them wherever they sit.
		 *
		 * Span order: clause-major (plan.positives order), ascending start within a
		 * clause. Re-sort by `start` if you need global position order for snippets.
		 *
		 * Fast path (heuristic only, no semantic effect):
		 *   matchFields evaluates positive clauses LONGEST-FIRST (text.length desc).
		 *   Clauses with text.length >= 3 reject almost every non-matching field, so
		 *   one long-clause miss rejects the turn before shorter clauses ever run.
		 *   Order cannot change the result: positives are a pure AND across the turn
		 *   (each clause may be satisfied by a different field), negatives a pure ANY.
		 *   That order depends only on the plan, yet matchFields runs per turn per
		 *   keystroke — so the sorted arrays are memoized per plan object (WeakMap):
		 *   the sort happens once per query, not once per turn. Plans are treated as
		 *   immutable once built; mutating a plan's clause arrays in place after the
		 *   first matchFields call is not supported.
		 *
		 * Semantics notes:
		 *   - 'phrase' and 'literal' match identically here (exact substring); the
		 *     kind is kept for semantics decided at plan-build time. Both are matched
		 *     strictly INSIDE one field — never across fields. Same for 'cjk'.
		 *   - 'cjk' matches in two stages:
		 *     1. EXACT: every overlapping occurrence of clause.text (indexOf) —
		 *        fast, and covers most fields.
		 *     2. BOUNDED SUBSEQUENCE, only when stage 1 found nothing: the clause's
		 *        code points must appear IN ORDER in the field, with at most
		 *        CJK_MAX_SKIP (2) skipped FIELD code points in total. So 预览卡高度
		 *        matches 预览卡的高度 / 预览卡的两高度 but not 预览卡的两个高度 (3
		 *        skips) and not 览卡预览高度 (wrong order). Because a span ends at
		 *        the last matched code point, the covered span is exactly
		 *        L + skipped <= L + 2 code points — the +2 window falls out of the
		 *        skip budget. Surrogate pairs are stepped as whole code points on
		 *        both the query and field side; a lone surrogate never matches half
		 *        of a pair.
		 *        Candidate starts are the occurrences of the clause's FIRST code
		 *        point, earliest first, capped at MAX_CJK_STARTS examined starts and
		 *        stopping as soon as `limit` spans are accepted. Per start, one
		 *        greedy forward scan with no backtracking: matching each remaining
		 *        query code point at its EARLIEST position is dominance-optimal, so
		 *        the scan accepts whenever ANY embedding from that start fits the
		 *        budget. A start is abandoned early once the remaining text cannot
		 *        cover L code points (and since starts ascend, the whole fallback
		 *        stops there), each scan dies on the 3rd skip, so the fallback is
		 *        O(min(#starts, MAX_CJK_STARTS) × (L + 3)) with no allocations.
		 *        When the first code point never occurs, the fallback bails after a
		 *        single indexOf.
		 *     Because stage 2 runs only when stage 1 found nothing, an exact match
		 *     is always preferred and a span is never emitted twice for one start.
		 *   - A 'cjk' clause of < 2 code points has no tolerance room; it degenerates
		 *     to exact literal matching of its single code point.
		 *   - clause.grams is not consulted by this matcher (clause.text is the
		 *     source of truth); grams stays in the Clause shape for the plan builder
		 *     and snippet highlighting.
		 *   - An empty clause.text matches nothing (positives never satisfied, such a
		 *     negative never rejects). The plan builder should not emit empty clauses;
		 *     this is defensive.
		 */



		const MAX_SPANS_PER_CLAUSE = 64;

		/* Candidate starts (occurrences of the clause's first code point) examined
		   by the cjk bounded-subsequence fallback before giving up — a deliberate
		   bound on pathological fields; see the header "Start cap" section. */
		const MAX_CJK_STARTS = 4096;

		/* Skipped FIELD code points tolerated by the cjk bounded-subsequence
		   fallback (2 → the covered span can reach L + 2 code points). */
		const CJK_MAX_SKIP = 2;

		/* ---------- code point helpers ---------- */

		function isLowSurrogate(code) {
		        return code >= 0xdc00 && code <= 0xdfff;
		}

		/* Code points in s: every UTF-16 unit except low surrogates (the second half
		   of a supplementary pair). Lone/mispaired surrogates count as their own unit. */
		function codePointLength(s) {
		        let n = 0;
		        for (let i = 0; i < s.length; i += 1) {
		                if (!isLowSurrogate(s.charCodeAt(i))) n += 1;
		        }
		        return n;
		}

		/* Numeric code point starting at UTF-16 index i (callers keep i on code point
		   boundaries). Lone surrogates read as their own unit value, which can never
		   equal a supplementary code point — half a pair never matches. */
		function cpAt(s, i) {
		        const c = s.charCodeAt(i);
		        if (c >= 0xd800 && c <= 0xdbff) {
		                const d = s.charCodeAt(i + 1);
		                if (d >= 0xdc00 && d <= 0xdfff) return (c - 0xd800) * 0x400 + (d - 0xdc00) + 0x10000;
		        }
		        return c;
		}

		/* UTF-16 index just past the code point starting at i. */
		function cpNext(s, i) {
		        const c = s.charCodeAt(i);
		        return c >= 0xd800 && c <= 0xdbff && s.charCodeAt(i + 1) >= 0xdc00 && s.charCodeAt(i + 1) <= 0xdfff
		                ? i + 2
		                : i + 1;
		}

		/* ---------- per-clause span finders ---------- */

		/* literal + phrase: every overlapping occurrence, up to `limit` spans.
		   `from = i + 1` (not i + needle.length) keeps matches overlapping ("aaa"
		   matches "aaaa" at 0 and 1). Also stage 1 of the cjk branch. */
		function literalSpans(hay, needle, clauseIndex, limit) {
		        const spans = [];
		        if (needle.length === 0 || limit <= 0) return spans;
		        let from = 0;
		        while (spans.length < limit) {
		                const i = hay.indexOf(needle, from);
		                if (i === -1) break;
		                spans.push({ start: i, end: i + needle.length, clause: clauseIndex });
		                from = i + 1;
		        }
		        return spans;
		}

		/* cjk stage 2 — bounded-subsequence tolerance. See the header for the policy
		   and the complexity argument. Index-based scan (charCodeAt + cpNext): no
		   Array.from of the field, no allocations inside the loop. */
		function cjkSubsequenceSpans(hay, clause, clauseIndex, limit) {
		        const spans = [];
		        /* query code points (numeric); clause.text is tiny */
		        const qcps = [];
		        for (let i = 0; i < clause.text.length; i = cpNext(clause.text, i)) qcps.push(cpAt(clause.text, i));
		        const L = qcps.length;
		        if (L === 0) return spans;

		        /* Candidate starts = occurrences of the first code point, earliest
		           first, at most MAX_CJK_STARTS examined (deliberate bound on
		           pathological fields — see header). If it never occurs, bail after
		           one indexOf. No positions array is ever allocated. */
		        const first = String.fromCodePoint(qcps[0]);
		        let examined = 0;
		        let start = hay.indexOf(first);
		        while (start !== -1 && spans.length < limit) {
		                if (examined >= MAX_CJK_STARTS) break;
		                examined += 1;
		                /* Early bail: this start (and every later one) lacks the units
		                   to cover L code points at all. */
		                if (hay.length - start < L) break;
		                let p = cpNext(hay, start);      // first code point matched at `start`
		                let qi = 1;                      // next query code point to match
		                let skipped = 0;
		                let lastMatch = start;
		                while (qi < L && p < hay.length) {
		                        if (cpAt(hay, p) === qcps[qi]) {
		                                qi += 1;
		                                lastMatch = p;
		                                p = cpNext(hay, p);
		                        } else if ((skipped += 1) > CJK_MAX_SKIP) {
		                                break;           // 3rd skipped code point → dead start
		                        } else {
		                                p = cpNext(hay, p);
		                        }
		                }
		                if (qi === L) spans.push({ start, end: cpNext(hay, lastMatch), clause: clauseIndex });
		                start = hay.indexOf(first, start + 1);
		        }
		        return spans;
		}

		/* cjk: stage 1 exact contiguous occurrences; stage 2 tolerance only when
		   stage 1 found nothing (so exact hits are preferred and never duplicated). */
		function cjkSpans(hay, clause, clauseIndex, limit) {
		        if (limit <= 0) return [];
		        const exact = literalSpans(hay, clause.text, clauseIndex, limit);
		        if (exact.length > 0) return exact;
		        return cjkSubsequenceSpans(hay, clause, clauseIndex, limit);
		}

		/* Dispatch for one clause against one normalized field string. `limit` is the
		   emission cap (MAX_SPANS_PER_CLAUSE for span collection, 1 for booleans). */
		function clauseSpans(hay, clause, clauseIndex, limit) {
		        if (!clause || typeof clause.text !== 'string' || clause.text.length === 0) return [];
		        if (limit <= 0) return [];
		        if (clause.kind === 'cjk' && codePointLength(clause.text) >= 2) {
		                return cjkSpans(hay, clause, clauseIndex, limit);
		        }
		        /* 'literal', 'phrase', and degenerate 1-code-point 'cjk'. */
		        return literalSpans(hay, clause.text, clauseIndex, limit);
		}

		function fieldNorm(field) {
		        if (!field) return '';
		        if (typeof field.norm === 'string') return field.norm;
		        return typeof field.text === 'string' ? field.text : '';
		}

		function longestFirst(clauses) {
		        return clauses.slice().sort((a, b) => {
		                const al = a && typeof a.text === 'string' ? a.text.length : 0;
		                const bl = b && typeof b.text === 'string' ? b.text.length : 0;
		                return bl - al;
		        });
		}

		/* Longest-first order depends only on the plan, but matchFields runs per turn
		   per keystroke — memoize both sorted arrays per plan object so the sort cost
		   is paid once per query, not once per turn. WeakMap so cached orders die with
		   the plan. Plans are immutable once built (see header). */
		const clauseOrderMemo = new WeakMap();
		function planClauseOrder(plan) {
		        if (!plan || typeof plan !== 'object') return { positives: [], negatives: [] };
		        let cached = clauseOrderMemo.get(plan);
		        if (cached === undefined) {
		                cached = {
		                        positives: longestFirst(Array.isArray(plan.positives) ? plan.positives : []),
		                        negatives: longestFirst(Array.isArray(plan.negatives) ? plan.negatives : []),
		                };
		                clauseOrderMemo.set(plan, cached);
		        }
		        return cached;
		}

		/* ---------- public API ---------- */

		/* Occurrences of every positive clause in ONE normalized field string.
		   Returns Span[] (clause-major, ascending start within a clause); at most
		   MAX_SPANS_PER_CLAUSE spans per clause. */
		function spansIn(text, plan) {
		        const hay = typeof text === 'string' ? text : '';
		        const positives = plan && Array.isArray(plan.positives) ? plan.positives : [];
		        const out = [];
		        for (let ci = 0; ci < positives.length; ci += 1) {
		                const spans = clauseSpans(hay, positives[ci], ci, MAX_SPANS_PER_CLAUSE);
		                for (let i = 0; i < spans.length; i += 1) out.push(spans[i]);
		        }
		        return out;
		}

		/* Turn-level semantics. fields = Entry.fields (document order).
		   - positives: AND across the turn; each positive may be satisfied by a
		     DIFFERENT field. phrase/cjk clauses match strictly inside a single field
		     (never across a field boundary) because matching is per-field.
		   - negatives: any negative matching ANY field rejects the turn.
		   - no positives (exclusions-only plan): true unless a negative hits. */
		function matchFields(fields, plan) {
		        const fs = Array.isArray(fields) ? fields : [];
		        /* Fast path order memoized per plan (sort once per query, not per turn). */
		        const order = planClauseOrder(plan);

		        /* Longest positives first (see header) — a miss on a text.length >= 3
		           clause rejects before shorter clauses run. */
		        for (const clause of order.positives) {
		                let satisfied = false;
		                for (let i = 0; i < fs.length; i += 1) {
		                        if (clauseSpans(fieldNorm(fs[i]), clause, 0, 1).length > 0) { satisfied = true; break; }
		                }
		                if (!satisfied) return false;
		        }
		        for (const clause of order.negatives) {
		                for (let i = 0; i < fs.length; i += 1) {
		                        if (clauseSpans(fieldNorm(fs[i]), clause, 0, 1).length > 0) return false;
		                }
		        }
		        return true;
		}

		/* Index of the field to build the snippet from:
		   1. the LATEST role:'step' field with a positive hit;
		   2. else the latest role:'prompt' field with a positive hit;
		   3. else (exclusions-only plan, or a turn with no positive hits) the latest
		      non-empty step;
		   4. else the prompt field (last one if several);
		   5. else the last field; -1 when there are no fields at all.
		   "Latest" = highest index; "non-empty" = norm has length > 0. */
		function pickSnippetField(fields, plan) {
		        const fs = Array.isArray(fields) ? fields : [];
		        if (fs.length === 0) return -1;
		        const positives = plan && Array.isArray(plan.positives) ? plan.positives : [];

		        const hitMemo = new Map();
		        const hasPositiveHit = (i) => {
		                const memo = hitMemo.get(i);
		                if (memo !== undefined) return memo;
		                const hay = fieldNorm(fs[i]);
		                let hit = false;
		                for (let c = 0; c < positives.length; c += 1) {
		                        if (clauseSpans(hay, positives[c], 0, 1).length > 0) { hit = true; break; }
		                }
		                hitMemo.set(i, hit);
		                return hit;
		        };

		        for (let i = fs.length - 1; i >= 0; i -= 1) {
		                if (fs[i].role === 'step' && hasPositiveHit(i)) return i;
		        }
		        for (let i = fs.length - 1; i >= 0; i -= 1) {
		                if (fs[i].role === 'prompt' && hasPositiveHit(i)) return i;
		        }
		        for (let i = fs.length - 1; i >= 0; i -= 1) {
		                if (fs[i].role === 'step' && fieldNorm(fs[i]).length > 0) return i;
		        }
		        for (let i = fs.length - 1; i >= 0; i -= 1) {
		                if (fs[i].role === 'prompt') return i;
		        }
		        return fs.length - 1;
		}

		/* ===== snippet.js ===== */
		// snippet.js — ranked-window snippet builder (search overlay, stage P1).
		//
		// Self-contained ES module. No dependencies, no host APIs (pure JS + string ops
		// + one Uint8Array). Works in browser and Node 20+.
		//
		// Contract (fixed by caller):
		//   Span   = { start, end, clause }   // end exclusive, UTF-16 offsets into `text`
		//   buildSnippet(text, spans, opts)
		//        -> { segments: [{ t, hit }], head: boolean, tail: boolean } | null
		//   opts  = { pad = 30, cap = 120, clauseCount = <number of positive clauses> }
		//
		// Behaviour:
		//   * Candidate windows are ranked over the *spans*, never by rescanning text:
		//       1. spans are validated (integer offsets, 0 <= start < end <= text.length)
		//          and sorted by (start, end);
		//       2. for each anchor i, j slides forward while the covered span
		//          maxEnd(i..j) - spans[i].start <= cap - 2*pad  (maxEnd is monotone in
		//          j, so the slide can break early) — each (i, j) is one candidate
		//          window [firstStart, maxEnd);
		//       3. candidates are ranked lexicographically by
		//            (a) number of DISTINCT clauses covered            (more is better)
		//            (b) number of non-overlapping occurrences inside  (more is better;
		//                exact greedy-by-earliest-end over the window's spans)
		//            (c) shorter covered span                          (tighter cluster)
		//            (d) earlier firstStart                            (final tie-break)
		//          A window "covers" a span when the span *starts* inside it; spans that
		//          merely straddle an edge still render as hits (see mask below) but do
		//          not feed the ranking. So five repeats of one clause can never outrank
		//          a window that covers two different clauses — (a) dominates (b).
		//   * The winning cluster [firstStart, maxEnd) is expanded by `pad` code points
		//     on each side, clamped to `cap` code points total (an oversized cluster —
		//     only possible via the fallback path or cap < 2*pad — is centered instead:
		//     window = floor(center - cap/2) .. +cap), shifted (not shrunk) at the text
		//     edges, and always clipped at code-point boundaries (never splits a
		//     surrogate pair).
		//   * Empty/absent spans -> plain preview: first `cap` code points, head:false,
		//     tail: text longer than the window. Whole text fits within `cap` -> whole
		//     text, head:false, tail:false. Empty/absent text -> null.
		//   * Hit mask: per UTF-16 unit of the window, 1 where any span overlaps the
		//     unit (clipped at the edges — a hit may straddle a window boundary and be
		//     shown partially). A surrogate pair whose halves ever disagree is promoted
		//     to a full hit so an emoji is never half-marked. Adjacent same-`hit` runs
		//     merge into one segment (comma-free collapse); the segments concatenate to
		//     exactly text.slice(windowStart, windowEnd).
		//   * head: windowStart > 0;  tail: windowEnd < text.length.
		//
		// Complexity (S = spans, upstream-capped at 64; L = text length):
		//   ranking is O(S^3) worst case on span *coordinates only* (~260k integer ops
		//   at S = 64); the text is touched by at most TWO linear code-point scans —
		//   one fused pass (total length + the winning cluster's code-point indices)
		//   and one early-exiting pass (window bounds) — plus O(window) for the mask.
		//   No per-candidate rescan of the text. Stated budget, asserted in
		//   snippet.test.mjs: well under 2 ms per call for a 200 KB text with 64 spans.

		const DEFAULT_PAD = 30;
		const DEFAULT_CAP = 120;

		function isHigh(code) {
		  return code >= 0xd800 && code <= 0xdbff;
		}
		function isLow(code) {
		  return code >= 0xdc00 && code <= 0xdfff;
		}

		// UTF-16 offset of the cpIndex-th code point (text.length if beyond the end).
		// Early-exits at cpIndex, so it is also used for the preview window bound.
		function cpToOffset(text, cpIndex) {
		  let i = 0;
		  let cp = 0;
		  const len = text.length;
		  while (i < len && cp < cpIndex) {
		    if (isHigh(text.charCodeAt(i)) && i + 1 < len && isLow(text.charCodeAt(i + 1))) i += 2;
		    else i += 1;
		    cp += 1;
		  }
		  return i;
		}

		// UTF-16 offsets of two code-point indices in ONE scan from 0 (a < b).
		function cpBoundsToOffsets(text, cpA, cpB) {
		  const len = text.length;
		  let i = 0;
		  let cp = 0;
		  let offA = -1;
		  while (i < len) {
		    if (cp === cpA) offA = i;
		    if (cp === cpB) return [offA, i];
		    if (isHigh(text.charCodeAt(i)) && i + 1 < len && isLow(text.charCodeAt(i + 1))) i += 2;
		    else i += 1;
		    cp += 1;
		  }
		  return [offA < 0 ? len : offA, len];
		}

		function normalizeSpans(text, spans) {
		  if (!Array.isArray(spans)) return [];
		  const out = [];
		  for (let i = 0; i < spans.length; i++) {
		    const s = spans[i];
		    if (s === null || typeof s !== "object") continue;
		    if (!Number.isInteger(s.start) || !Number.isInteger(s.end)) continue;
		    if (s.start < 0 || s.end > text.length || s.end <= s.start) continue;
		    out.push({ start: s.start, end: s.end, clause: s.clause });
		  }
		  out.sort((a, b) => a.start - b.start || a.end - b.end);
		  return out;
		}

		// Exact maximum set of pairwise non-overlapping spans among spans[i..m]
		// (classic greedy by earliest end; end-exclusive offsets, so start >= lastEnd
		// means "touches but does not overlap").
		function countNonOverlap(spans, byEnd, i, m) {
		  let lastEnd = -1;
		  let count = 0;
		  for (let k = 0; k < byEnd.length; k++) {
		    const idx = byEnd[k];
		    if (idx < i || idx > m) continue;
		    const s = spans[idx];
		    if (s.start >= lastEnd) {
		      count += 1;
		      lastEnd = s.end;
		    }
		  }
		  return count;
		}

		// Lexicographic ranking: (a) distinct clauses desc, (b) non-overlapping
		// occurrences desc, (c) covered span asc, (d) earlier firstStart. Full ties keep
		// the incumbent (first found = earliest i, then earliest j) so ranking is
		// deterministic.
		function beats(a, b) {
		  if (a.clauses !== b.clauses) return a.clauses > b.clauses; // (a)
		  if (a.occ !== b.occ) return a.occ > b.occ; // (b)
		  if (a.covered !== b.covered) return a.covered < b.covered; // (c)
		  return a.firstStart < b.firstStart; // (d)
		}

		function buildSegments(text, ws, we, spans) {
		  const n = we - ws;
		  const mask = new Uint8Array(n);
		  for (let i = 0; i < spans.length; i++) {
		    const a = spans[i].start > ws ? spans[i].start : ws;
		    const b = spans[i].end < we ? spans[i].end : we;
		    for (let k = a; k < b; k++) mask[k - ws] = 1;
		  }
		  // Never leave the two halves of a surrogate pair with different hit flags.
		  for (let k = 0; k + 1 < n; k++) {
		    if (
		      mask[k] !== mask[k + 1] &&
		      isHigh(text.charCodeAt(ws + k)) &&
		      isLow(text.charCodeAt(ws + k + 1))
		    ) {
		      mask[k] = 1;
		      mask[k + 1] = 1;
		    }
		  }
		  // Collapse adjacent same-hit runs; segments partition text.slice(ws, we).
		  const segments = [];
		  let runStart = 0;
		  for (let k = 1; k <= n; k++) {
		    if (k === n || mask[k] !== mask[runStart]) {
		      segments.push({ t: text.slice(ws + runStart, ws + k), hit: mask[runStart] === 1 });
		      runStart = k;
		    }
		  }
		  return segments;
		}

		function buildSnippet(text, spans, opts) {
		  if (typeof text !== "string" || text.length === 0) return null;

		  const o = opts || {};
		  const pad = Number.isFinite(o.pad) ? Math.max(0, Math.floor(o.pad)) : DEFAULT_PAD;
		  const cap = Number.isFinite(o.cap) ? Math.max(1, Math.floor(o.cap)) : DEFAULT_CAP;

		  const clean = normalizeSpans(text, spans);

		  // clauseCount is the number of positive clauses of the query; used only to
		  // clamp the distinct-clause score (guards inconsistent upstream input — the
		  // clamp is monotone so it cannot change the ranking of consistent input).
		  // Falls back to the number of distinct clause ids present in the spans.
		  const clauseCount =
		    Number.isFinite(o.clauseCount) && o.clauseCount > 0
		      ? Math.floor(o.clauseCount)
		      : new Set(clean.map((s) => s.clause)).size;

		  // Fast path: UTF-16 length already fits -> code points fit too, no scan.
		  if (text.length <= cap) {
		    return { segments: buildSegments(text, 0, text.length, clean), head: false, tail: false };
		  }

		  // ---- rank candidate windows (span coordinates only; text untouched) ----
		  let best = null;
		  if (clean.length > 0 && cap - 2 * pad > 0) {
		    const n = clean.length;
		    const byEnd = new Array(n);
		    for (let i = 0; i < n; i++) byEnd[i] = i;
		    byEnd.sort((x, y) => clean[x].end - clean[y].end || clean[x].start - clean[y].start);

		    const maxCover = cap - 2 * pad;
		    for (let i = 0; i < n; i++) {
		      const firstStart = clean[i].start;
		      let maxEnd = -1;
		      let m = i - 1; // last index whose span starts inside the window
		      const seenClauses = new Set();
		      let distinct = 0;
		      for (let j = i; j < n; j++) {
		        if (clean[j].end > maxEnd) maxEnd = clean[j].end;
		        if (maxEnd - firstStart > maxCover) break; // maxEnd monotone in j: done
		        // A span counts as inside the window when it starts before maxEnd.
		        while (m + 1 < n && clean[m + 1].start < maxEnd) {
		          m += 1;
		          const c = clean[m].clause;
		          if (!seenClauses.has(c)) {
		            seenClauses.add(c);
		            distinct += 1;
		          }
		        }
		        const cand = {
		          firstStart,
		          lastEnd: maxEnd,
		          clauses: distinct > clauseCount ? clauseCount : distinct,
		          occ: countNonOverlap(clean, byEnd, i, m),
		          covered: maxEnd - firstStart,
		        };
		        if (best === null || beats(cand, best)) best = cand;
		      }
		    }
		  }

		  // Fallback: every span alone exceeds maxCover (or cap < 2*pad). Take the
		  // earliest span as an oversized cluster; expansion below centers it on `cap`.
		  // (If any 2-span cluster fits inside maxCover, each of its singles fits too,
		  // so "no candidate" really means every single span is oversized.)
		  const hasCluster = best !== null;
		  const clusterStart = hasCluster ? best.firstStart : clean.length > 0 ? clean[0].start : 0;
		  const clusterEnd = hasCluster ? best.lastEnd : clean.length > 0 ? clean[0].end : 0;

		  // ---- ONE fused code-point scan: total length + cluster CP indices ----
		  // clusterStartCP / clusterEndCP are the CP indices of the first code point
		  // starting at/after the respective UTF-16 offset (span offsets that split a
		  // surrogate pair simply round to the containing code point).
		  let totalCP = 0;
		  let clusterStartCP = -1;
		  let clusterEndCP = -1;
		  {
		    let i = 0;
		    let cp = 0;
		    const len = text.length;
		    while (i < len) {
		      if (clusterStartCP < 0 && i >= clusterStart) clusterStartCP = cp;
		      if (clusterEndCP < 0 && i >= clusterEnd) clusterEndCP = cp;
		      if (isHigh(text.charCodeAt(i)) && i + 1 < len && isLow(text.charCodeAt(i + 1))) i += 2;
		      else i += 1;
		      cp += 1;
		    }
		    totalCP = cp;
		    if (clusterStartCP < 0) clusterStartCP = cp;
		    if (clusterEndCP < 0) clusterEndCP = cp;
		  }

		  // Whole text fits the cap in code points (astral-dense short text).
		  if (totalCP <= cap) {
		    return { segments: buildSegments(text, 0, text.length, clean), head: false, tail: false };
		  }

		  // No usable spans: plain preview of the first `cap` code points.
		  if (!hasCluster && clean.length === 0) {
		    const we = cpToOffset(text, cap);
		    return { segments: buildSegments(text, 0, we, []), head: false, tail: we < text.length };
		  }

		  // ---- expand by `pad` code points per side, clamp to `cap`, CP-aligned ----
		  let wStart = clusterStartCP - pad;
		  let wEnd = clusterEndCP + pad;
		  if (wEnd - wStart > cap) {
		    // Oversized cluster: keep it centered inside a `cap`-wide window.
		    const center = (clusterStartCP + clusterEndCP) / 2;
		    wStart = Math.floor(center - cap / 2);
		    wEnd = wStart + cap;
		  }
		  // Shift (keep length) at the text edges; length can never exceed totalCP
		  // here because length <= cap < totalCP.
		  if (wStart < 0) {
		    wEnd -= wStart;
		    wStart = 0;
		  }
		  if (wEnd > totalCP) {
		    wStart -= wEnd - totalCP;
		    wEnd = totalCP;
		  }
		  if (wStart < 0) wStart = 0;

		  const [ws, we] = cpBoundsToOffsets(text, wStart, wEnd);
		  return {
		    segments: buildSegments(text, ws, we, clean),
		    head: ws > 0,
		    tail: we < text.length,
		  };
		}





		/* ===== Search: index build (idle slices) ==== */

		const searchIndex = { entries: [], byEl: new Map(), building: false, done: false };
		const build = {
			phase: "idle", turns: [], host: null, stepsArr: [], seq: 0,
			k: 0, stepIdx: 0, prompt: null, stepTexts: [],
		};

		let buildSeq = 0;

		function searchBuildStart() {
			buildSeq += 1;
			build.seq = buildSeq;
			/* Snapshot the rail's list: the build walks this turn set even if
			   navBridge refreshes mid-build — the finish pass re-aligns with
			   the live list (and revalidates) when the slices drain. */
			const turns = navBridge.turns;
			build.turns = turns.map((t, i) => ({ el: t.el, key: t.key ?? String(i) }));
			build.host = navBridge.host ?? document.querySelector("[data-conversation-scroll]");
			build.k = 0;
			build.stepIdx = 0;
			build.prompt = null;
			build.stepTexts = [];
			build.phase = "walk";
			searchIndex.building = true;
			searchState.set({ total: build.turns.length, indexed: 0 });
			searchIdle(searchBuildSlice);
		}

		function searchBuildSlice() {
			/* A queued idle callback from a superseded build must not write into
			   the new one's state (the scan already guards itself this way). */
			if (buildSeq !== build.seq) return;
			if (build.phase === "idle" || build.phase === "done") return; // cleared (keepalive/dispose) between slices
			if (build.phase === "walk") {
				const buckets = bucketSteps(build.turns, build.host);
				build.stepsArr = build.turns.map((t) => buckets.get(t.el) ?? []);
				build.phase = "extract";
			}
			const t0 = searchNow();
			let chars = 0; // per-slice character budget (spec: ≤2ms / ≤32Ki per slice)
			while (build.phase === "extract") {
				const turn = build.turns[build.k];
				const steps = build.stepsArr[build.k] ?? [];
				if (build.prompt === null) {
					build.prompt = normText(readAllText(turn.el.querySelector('[class$="_userStack"]') ?? turn.el));
					chars += build.prompt.length;
				} else if (build.stepIdx < steps.length) {
					/* One step per sub-slice keeps a single enormous step from
					   blowing the frame budget; empty steps are dropped here so
					   the field list never carries noise. */
					const text = normText(readAllText(steps[build.stepIdx]));
					build.stepIdx += 1;
					chars += text.length;
					if (normalizeSearchText(text) !== "") build.stepTexts.push(text);
				} else {
					const entry = makeEntry(turn, build.k + 1, build.prompt, build.stepTexts);
					searchIndex.entries.push(entry);
					searchIndex.byEl.set(turn.el, entry);
					build.k += 1;
					build.stepIdx = 0;
					build.prompt = null;
					build.stepTexts = [];
					if (build.k >= build.turns.length) searchBuildFinish();
				}
				if (build.phase !== "extract") break;
				if (chars >= SEARCH_EXTRACT_CHARS || searchNow() - t0 >= SEARCH_EXTRACT_MS) {
					searchIdle(searchBuildSlice);
					/* Indexed notifies per slice, not per turn: the value is the
					   same at turn granularity, minus one set() per turn. */
					searchState.set({ indexed: searchIndex.entries.length });
					return;
				}
			}
		}

		function searchBuildFinish() {
			build.phase = "done";
			/* Capture before the borrowed arrays are dropped: the published total
			   is the turn count, not the length of a cleared array. */
			const total = build.turns.length;
			/* Drop the element graph the walk borrowed: arrays of step elements
			   per turn and the scroll host would otherwise pin the whole
			   conversation DOM for the keepalive window (and past dispose). */
			build.turns = [];
			build.stepsArr = [];
			build.host = null;
			searchIndex.building = false;
			searchIndex.done = true;
			searchState.set({ indexed: searchIndex.entries.length, total });
			/* The turn list may have moved while we sliced (streaming tail, new
			   turns, edits): one align pass folds the live navBridge in — and,
			   with a standing query, re-runs the scan over the complete index.
			   This also serves revalidates requested mid-build. */
			searchRevalidate();
		}

		/* ===== Search: sliced scan (seq-gated, outward from the reader) =====
		   The scan starts at the turn the reader is looking at and walks
		   outward (one older, one newer) instead of from the newest turn down.
		   Two consequences, both deliberate: the 50-result cap keeps the
		   matches NEAREST the reader rather than the newest ones, and the
		   first hit found is the anchoring hit. Results are always handed to
		   the UI in document order (n ascending) — the list's numbering has
		   to read the same way as the conversation and the rail. */

		let searchSeq = 0;
		let scanState = null;
		let lastQuery = "";
		let submitTimer = null;
		let keepaliveTimer = null;

		function planIsEmpty(plan) {
			return plan.positives.length === 0 && plan.negatives.length === 0;
		}

		/* One result row: both lines are the densest-cluster snippet of the
		   field they come from. The prompt line is null when the prompt itself
		   did not match — the panel then shows the answer alone, which is
		   honest about where the hit lives. */
		function buildResultRow(entry, plan) {
			const opts = { pad: SEARCH_CTX_PAD, cap: SEARCH_CTX_MAX, clauseCount: plan.positives.length };
			const promptField = entry.fields[0];
			const promptSpans = plan.positives.length === 0 ? [] : spansIn(promptField.norm, plan);
			const respIdx = pickSnippetField(entry.fields, plan);
			const respField = entry.fields[respIdx];
			const respSpans = respIdx === 0
				? promptSpans
				: (plan.positives.length === 0 ? [] : spansIn(respField.norm, plan));
			const promptHit = plan.positives.length === 0 || promptSpans.length > 0;
			const respHit = plan.positives.length === 0 || respSpans.length > 0;
			return {
				key: entry.key,
				n: entry.n,
				prompt: promptHit ? fieldSnippet(promptField, promptSpans, opts) : null,
				response: respField.role === "step" && respHit
					? fieldSnippet(respField, respSpans, opts)
					: null,
			};
		}

		/* Spans are computed in `norm` space but the row must show the message
		   as written. When the normalized text is the same length (the normal
		   case: case folding and full-width folding keep code-point counts) the
		   offsets transfer verbatim; otherwise fall back to a plain preview
		   rather than highlight the wrong characters. */
		function fieldSnippet(field, spans, opts) {
			if (field.norm.length === field.text.length) return buildSnippet(field.text, spans, opts);
			return buildSnippet(field.text, [], opts);
		}

		function searchScanNow() {
			const plan = parseQuery(lastQuery);
			searchSeq += 1;
			if (planIsEmpty(plan) || !planSatisfiable(plan)) {
				/* Blank or self-contradictory query: clear synchronously so
				   backspacing never shows stale hits. */
				searchState.set({ results: [], capped: false, anchor: 0, matchTotal: 0, settled: true });
				return;
			}
			const entries = searchIndex.entries;
			const activeN = (navBridge.active ?? 0) + 1;
			/* Nearest start slot: entries are in document order, so the turn
			   number alone locates it (an O(n) compare, no text work). */
			let start = 0;
			let bestD = Infinity;
			for (let i = 0; i < entries.length; i += 1) {
				const d = Math.abs(entries[i].n - activeN);
				if (d < bestD) { bestD = d; start = i; }
			}
			const s = {
				seq: searchSeq, lo: start, hi: start + 1, down: true,
				plan, anchorN: 0, pending: [], rows: [], total: 0,
				capped: false, settled: false,
			};
			scanState = s;
			searchScanSlice(s);
		}

		/* One slice of the outward walk. Selection and counting share the pass:
		   the first SEARCH_MAX_RESULTS verified turns become the rows (they are
		   the nearest by construction) and the walk keeps going for an honest
		   total — cheap, because no row is built past the cap. */
		function searchScanSlice(s) {
			if (s !== scanState || s.seq !== searchSeq) return;
			const t0 = searchNow();
			const entries = searchIndex.entries;
			let changed = false;
			for (;;) {
				/* Row building is the expensive unit (a few ms per row on a
				   200KB field), so pending rows drain one per budget check
				   instead of all 50 riding inside one match slice. */
				if (s.pending.length > 0) {
					const e = s.pending.shift();
					s.rows.push(buildResultRow(e, s.plan));
					changed = true;
					if (searchNow() - t0 >= SEARCH_SLICE_MS) {
						searchPublishScan(s, changed);
						searchLater(() => { searchScanSlice(s); }, 0);
						return;
					}
					continue;
				}
				if (s.lo < 0 && s.hi >= entries.length) {
					s.settled = true;
					searchPublishScan(s, true);
					return;
				}
				/* Alternate sides so both directions advance inside one budget. */
				const i = s.down ? s.lo : s.hi;
				if (s.down) s.lo -= 1; else s.hi += 1;
				s.down = !s.down;
				if (i < 0 || i >= entries.length) continue;
				const e = entries[i];
				if (matchFields(e.fields, s.plan)) {
					s.total += 1;
					if (s.rows.length + s.pending.length < SEARCH_MAX_RESULTS) {
						if (s.anchorN === 0) s.anchorN = e.n;
						s.pending.push(e);
					} else s.capped = true;
				}
				if (searchNow() - t0 >= SEARCH_SLICE_MS) {
					searchPublishScan(s, changed);
					searchLater(() => { searchScanSlice(s); }, 0);
					return;
				}
			}
		}

		/** Rows in document order; the anchor index follows the sort. The total
		 *  only lands once the walk is done: publishing it per slice re-rendered
		 *  all 50 rows on every 4ms tick for a number the user reads once. */
		function searchPublishScan(s, changed) {
			if (s !== scanState || s.seq !== searchSeq) return;
			if (changed !== true && s.settled !== true) return;
			s.rows.sort((a, b) => a.n - b.n);
			let anchor = 0;
			for (let i = 0; i < s.rows.length; i += 1) {
				if (s.rows[i].n === s.anchorN) { anchor = i; break; }
			}
			searchState.set({
				results: s.rows, capped: s.capped, anchor,
				matchTotal: s.settled ? s.total : 0, settled: s.settled,
			});
		}

		/* ===== Search: public entry points (component contract, spec A.1) ==== */

		function searchOpenRequested() {
			if (keepaliveTimer !== null) { searchCancel(keepaliveTimer); keepaliveTimer = null; }
			searchState.set({ open: true, pulse: searchState.value.pulse + 1 });
			/* A kept-alive index may predate a conversation swap, and the
			   overlay's version polling only sees bumps from here on — so a
			   finished index is revalidated on every open: a clean one costs one
			   prefix pass plus the tail read, a swapped one falls into the sliced
			   rebuild. Revalidate rescans a standing query itself. */
			if (searchIndex.done) {
				searchRevalidate();
				return;
			}
			if (!searchIndex.building) searchBuildStart();
			/* The input restores the remembered query (searchLastQuery), but
			   results were dropped on close — re-run the scan so the list
			   matches the restored text. Over a partial index if the build is
			   still slicing; the finish pass re-scans when it completes. */
			if (lastQuery !== "") searchScanNow();
		}

		function searchCloseRequested() {
			/* Results go (the panel is gone); the query stays engine-side for
			   the reopen restore, and the index lingers through the keepalive
			   window so a quick reopen is instant. Pending query work stops:
			   the seq bump retires in-flight slices, the debounce dies. */
			searchSeq += 1;
			scanState = null;
			if (submitTimer !== null) { searchCancel(submitTimer); submitTimer = null; }
			searchState.set({ open: false, results: [], capped: false, anchor: 0, matchTotal: 0, settled: true });
			if (keepaliveTimer !== null) searchCancel(keepaliveTimer);
			keepaliveTimer = searchLater(searchKeepaliveExpire, SEARCH_KEEPALIVE_MS);
		}

		function searchKeepaliveExpire() {
			keepaliveTimer = null;
			/* Index only, never panel state: the query survives for the next
			   restore and open(false) stays as-is — the next open simply
			   rebuilds (searchOpenRequested starts a fresh build). */
			searchSeq += 1;
			scanState = null;
			build.phase = "idle";
			searchIndex.building = false;
			searchIndex.done = false;
			searchIndex.entries = [];
			searchIndex.byEl = new Map();
			build.turns = [];
			build.stepsArr = [];
			build.host = null;
			searchState.set({ indexed: 0, total: 0 });
		}

		function searchDisposeHard() {
			for (const id of searchTimers.timeout) clearTimeout(id);
			searchTimers.timeout.clear();
			for (const id of searchTimers.idle) {
				if (typeof cancelIdleCallback === "function") cancelIdleCallback(id);
			}
			searchTimers.idle.clear();
			submitTimer = null;
			keepaliveTimer = null;
			searchSeq += 1;
			scanState = null;
			build.phase = "idle";
			searchIndex.entries = [];
			searchIndex.byEl = new Map();
			searchIndex.building = false;
			searchIndex.done = false;
			build.turns = [];
			build.stepsArr = [];
			build.host = null;
			lastQuery = "";
			/* Direct value swap, no notify: teardown is unmounting the only
			   subscribers, and a final render burst would race the unmount. */
			searchState.value = {
				open: false, indexed: 0, total: 0, results: [], capped: false,
				anchor: 0, matchTotal: 0, settled: true, pulse: 0,
			};
		}

		function searchSubmit(q) {
			lastQuery = q;
			if (submitTimer !== null) { searchCancel(submitTimer); submitTimer = null; }
			if (planIsEmpty(parseQuery(q))) {
				/* Blank query clears synchronously — backspacing to empty must
				   never show stale hits — and the seq bump drops any in-flight
				   slices of the previous query. */
				searchSeq += 1;
				scanState = null;
				searchState.set({ results: [], capped: false, anchor: 0, matchTotal: 0, settled: true });
				return;
			}
			/* In-flight slices of the previous query die at their next slice
			   boundary; the debounced scan re-reads lastQuery when it fires. */
			searchSeq += 1;
			submitTimer = searchLater(() => { submitTimer = null; searchScanNow(); }, SEARCH_DEBOUNCE_MS);
		}

		/* Re-read what changed: entries whose fresh rail snippet no longer
		   prefixes the indexed full text (edited prompt, regenerated response)
		   plus the tail turn (streaming by definition — validated or not); if
		   every entry validated, that tail read is the only DOM work. Turns
		   that appeared since the build are indexed here too. */
		function searchRevalidate() {
			/* During a build the finish pass re-aligns with the live list
			   anyway; before any build there is nothing to validate. */
			if (searchIndex.building || !searchIndex.done) return;
			const turns = navBridge.turns;
			const dirty = [];
			for (let i = 0; i < turns.length; i += 1) {
				const t = turns[i];
				const e = searchIndex.byEl.get(t.el);
				const last = e === undefined ? undefined : lastStepField(e);
				if (e === undefined || i === turns.length - 1
					|| !sameSnippet(e.fields[0].norm, t.text ?? "")
					|| (last !== undefined && !sameSnippet(last.norm, t.response ?? ""))) dirty.push(i);
			}
			/* Mass invalidation (a whole-page re-render flips every snippet): a
			   synchronous dirty sweep would read the entire conversation inside
			   one task and blow the frame budget — the exact jank this engine
			   exists to prevent. Fall back to the sliced idle builder, which
			   re-reads everything off the input path. */
			if (dirty.length > SEARCH_REVALIDATE_SYNC_MAX) {
				build.phase = "idle";
				searchIndex.building = false;
				searchIndex.done = false;
				searchIndex.entries = [];
				searchIndex.byEl = new Map();
				searchBuildStart();
				return;
			}
			if (dirty.length > 0) {
				const steps = bucketSteps(turns, navBridge.host ?? document.querySelector("[data-conversation-scroll]"));
				for (const i of dirty) {
					const t = turns[i];
					const full = extractTurn(t.el, steps.get(t.el) ?? []);
					searchIndex.byEl.set(t.el, makeEntry(t, i + 1, full.prompt, full.steps));
				}
			}
			/* Re-align order/keys/n with the live list (turns may have been
			   appended or removed since the build); byEl is rebuilt so el
			   references of dropped turns are released. */
			const entries = turns.map((t, i) => {
				const e = searchIndex.byEl.get(t.el);
				e.key = t.key ?? String(i);
				e.n = i + 1;
				return e;
			});
			searchIndex.entries = entries;
			searchIndex.byEl = new Map(entries.map((e) => [e.el, e]));
			searchState.set({ indexed: entries.length, total: turns.length });
			if (lastQuery !== "") searchScanNow();
		}

		/* The panel reads this to seed its input on open (spec B.2). */
		const searchLastQuery = () => lastQuery;

		function OutlineNav() {
			const rootRef = useRef(null);
			const marksRef = useRef(null);
			const partsRef = useRef(null);
			const scrollElRef = useRef(null);
			const rafPending = useRef(0); // queued track() rAF handle, cancelable
			const topsRef = useRef([]);
			const rowsRef = useRef([]);
			const scrubbingRef = useRef(false);
			const draggedRef = useRef(false);
			const dragStartRef = useRef(null);
			const scrubIndexRef = useRef(-1);
			const moveRafRef = useRef(0);
			const movePtRef = useRef(null);
			const scrollRafRef = useRef(0);
			/* Wheel-cursor state lives in refs, not render state: the wave and
			   the preview already re-render off `near`, so a wheel step only has
			   to land there once per frame. nearRef/activeRef/turnsRef mirror
			   the latest state for the stable listener — no stale closures. */
			const wheelAccRef = useRef(0);
			const wheelLastRef = useRef(0);
			const wheelIdxRef = useRef(-1); // -1: the wheel does not own the cursor
			const wheelStepsRef = useRef(0);
			const wheelRafRef = useRef(0);
			const wheelTakeRef = useRef(null); // resting pointer pos at takeover
			const wheelClickRef = useRef(-1); // wheel-selection commit locked by a press
			const lastPtRef = useRef(null);
			const nearRef = useRef(-1);
			const activeRef = useRef(0);
			const turnsRef = useRef([]);
			const previewCardRef = useRef(null);
			const [turns, setTurns] = useState([]); // [{ key, el, text, response }]
			const [active, setActive] = useState(0);
			const [near, setNear] = useState(-1); // hover/focus/scrub index
			const [previewTop, setPreviewTop] = useState(null); // px within the root
			const [geo, setGeo] = useState(null);
			const cfg = useSyncExternalStore(prefsSubscribe, prefsGet);
			const favs = useSyncExternalStore(bookmarksSubscribe, bookmarksGet);
			/* Keep the preview alive while pointer or focus moves onto it. */
			const inPreview = (t) => t instanceof Node && previewCardRef.current !== null
				&& previewCardRef.current.contains(t);
			const marksContains = (t) => t instanceof Node && marksRef.current !== null
				&& marksRef.current.contains(t);
			const layout = cfg.layout, side = cfg.side, pitch = railPitch(cfg);
			const showing = turns.length >= MIN_TURNS;
			const columnNarrow = geo !== null && geo.colW <= NARROW_MAX;
			/* show is the default: a narrow column still paints the rail. hide
			   stands it down and leaves the edge switch. Official hides only
			   while our rail is actually painted. */
			const railUp = showing && geo !== null && !(columnNarrow && cfg.narrow === "hide");

			const track = useCallback(() => {
				const parts = partsRef.current;
				if (parts === null || parts.users.length === 0) return;
				const scRect = parts.scrollEl.getBoundingClientRect();
				const probe = parts.scrollEl.scrollTop
					+ Math.min(scRect.height, window.innerHeight) * 0.35;
				const tops = topsRef.current;
				if (tops.length !== parts.users.length) return;
				let lo = 0, hi = tops.length - 1, idx = 0;
				while (lo <= hi) {
					const mid = (lo + hi) >> 1;
					if (tops[mid] <= probe) { idx = mid; lo = mid + 1; } else hi = mid - 1;
				}
				setActive(idx);
				navBridge.active = idx; // search scan starts from the reading position
			}, []);


			useEffect(() => {
				const st = document.createElement("style");
				st.textContent = CSS;
				document.head.appendChild(st);

				let refreshTimer = null;
				const remeasure = () => {
					/* Measure outside the updater: updaters must stay pure —
					   StrictMode re-invokes them, which would double the DOM reads. */
					const next = measure();
					if (next === null) return;
					setGeo((cur) => (cur !== null && next.rect.width === cur.rect.width
						&& next.rect.height === cur.rect.height
						&& next.rect.x === cur.rect.x && next.rect.y === cur.rect.y
						&& next.composerH === cur.composerH && next.band === cur.band
						? cur : next));
				};
				/* Content offsets (user-turn tops in scroll coordinates) are the
				   binary-search index for scroll tracking; recomputed on content
				   mutation and on resize. */
				const remeasureTops = () => {
					const parts = partsRef.current;
					if (parts === null) { topsRef.current = []; return; }
					const sc = parts.scrollEl;
					const scTop = sc.getBoundingClientRect().top;
					const x0 = sc.scrollTop;
					topsRef.current = parts.users.map((el) => el.getBoundingClientRect().top - scTop + x0);
				};
				/* One rAF-gated scroll callback: coalesces bursts into a single
				   track() per frame. */
				const onScroll = () => {
					if (rafPending.current !== 0) return;
					rafPending.current = requestAnimationFrame(() => { rafPending.current = 0; track(); });
				};
				/* The scroll listener rides the live scroller; swap it when the
				   conversation remounts under a different host. */
				const attachScroll = () => {
					const el = partsRef.current?.scrollEl;
					if (el === undefined || el === scrollElRef.current) return;
					if (scrollElRef.current !== null) {
						scrollElRef.current.removeEventListener("scroll", onScroll);
					}
					el.addEventListener("scroll", onScroll, { passive: true });
					scrollElRef.current = el;
				};
				const refresh = () => {
					const parts = findParts();
					partsRef.current = parts;
					observeHost(parts === null ? null : parts.host);
					if (parts === null) {
						setTurns((cur) => cur.length === 0 ? cur : []);
						navBridge.turns = [];
						navBridge.host = null;
						navBridge.version += 1;
						return;
					}
					remeasure();
					const prev = new Map(rowsRef.current.map((r) => [r.key, r]));
					const next = parts.turns.map((t) => {
						const old = prev.get(t.key);
						return old !== undefined && old.el === t.el
							&& old.text === t.text && old.response === t.response
							? old
							: t;
					});
					const same = next.length === rowsRef.current.length
						&& next.every((r, i) => rowsRef.current[i] === r);
					if (!same) {
						rowsRef.current = next;
						setTurns(next);
					}
					navBridge.turns = next;
					navBridge.host = parts.host;
					navBridge.version += 1;
					remeasureTops();
					track();
					attachScroll();
				};
				const schedule = () => {
					if (refreshTimer !== null) return;
					refreshTimer = setTimeout(() => { refreshTimer = null; refresh(); }, 300);
				};

				const onResize = () => {
					remeasureTops();
					remeasure();
					if (rafPending.current !== 0) return;
					rafPending.current = requestAnimationFrame(() => { rafPending.current = 0; track(); });
				};

				// Column-rect follower: sidebar drag, details-panel toggle and
				// window resize all animate the conversation column — a
				// ResizeObserver on the scroll host keeps the rail glued to
				// the edge through the whole animation (rAF-gated setState). It
				// is re-observed by observeHost, so a remounted host keeps its
				// glue instead of stranding this observer on a detached node.
				let geoRaf = 0;
				const ro = new ResizeObserver(() => {
					if (geoRaf !== 0) return;
					geoRaf = requestAnimationFrame(() => { geoRaf = 0; remeasure(); });
				});
				/* Conversation-scoped observation: the content observer rides the
				   live conversation host's subtree (turn discovery), while a
				   body-level guard observer wakes us only when that host is gone
				   (first mount, session-switch remount) — unrelated app DOM churn
				   (tooltips, other plugins) no longer schedules a full refresh.
				   The content wrapper also validates the turn-text cache: streaming
				   writes land after the last user element, so any mutation outside
				   that tail region (an edited prompt, a re-rendered block) bumps
				   the cache generation. */
				let observedHost = null;
				const onContentMutate = (records) => {
					const users = partsRef.current === null ? undefined : partsRef.current.users;
					const lastUser = users === undefined || users.length === 0 ? null : users[users.length - 1];
					if (lastUser === null) {
						textGen += 1;
					} else {
						const follows = (n) => !!(lastUser.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING);
						for (const r of records) {
							const moved = r.addedNodes.length + r.removedNodes.length > 0
								? [...r.addedNodes, ...r.removedNodes]
								: [r.target];
							if (!moved.every(follows)) { textGen += 1; break; }
						}
					}
					schedule();
				};
				const mo = new MutationObserver(onContentMutate);
				const guard = new MutationObserver(() => {
					if (observedHost === null || !observedHost.isConnected) schedule();
				});
				guard.observe(document.body, { childList: true, subtree: true });
				const observeHost = (host) => {
					if (host === observedHost) return;
					mo.disconnect();
					ro.disconnect();
					observedHost = host;
					if (host === null) return;
					mo.observe(host, { childList: true, subtree: true });
					ro.observe(host);
				};
				const interval = setInterval(() => {
					const parts = partsRef.current;
					if (parts === null || !document.contains(parts.scrollEl)) refresh();
					attachScroll();
				}, 2000);
				window.addEventListener("resize", onResize);
				refresh();

				return () => {
					mo.disconnect();
					guard.disconnect();
					clearInterval(interval);
					if (refreshTimer !== null) clearTimeout(refreshTimer);
					if (rafPending.current !== 0) cancelAnimationFrame(rafPending.current);
					if (geoRaf !== 0) cancelAnimationFrame(geoRaf);
					ro.disconnect();
					window.removeEventListener("resize", onResize);
					if (scrollElRef.current !== null) {
						scrollElRef.current.removeEventListener("scroll", onScroll);
					}
					st.remove();
				};
			}, [track]);

			/* While our rail is painted, the official one hides; when ours
			   stands down (off-chat / too few turns / narrow hidden), it returns. */
			useEffect(() => {
				if (railUp) document.body.setAttribute("data-ol-active", "");
				else document.body.removeAttribute("data-ol-active");
				return () => { document.body.removeAttribute("data-ol-active"); };
			}, [railUp]);

			/* Cancel a queued coalesced move, preview placement, or wheel commit
			   on unmount — one cleanup point for every queued frame. */
			useEffect(() => () => {
				if (moveRafRef.current !== 0) cancelAnimationFrame(moveRafRef.current);
				if (scrollRafRef.current !== 0) cancelAnimationFrame(scrollRafRef.current);
				if (wheelRafRef.current !== 0) cancelAnimationFrame(wheelRafRef.current);
			}, []);


			/* Mirrors for the wheel listener + its unmount cancel rides the
			   existing rAF cleanup point (timer discipline: one place). */
			useEffect(() => { nearRef.current = near; }, [near]);
			useEffect(() => { activeRef.current = active; }, [active]);
			useEffect(() => { turnsRef.current = turns; }, [turns]);

			/* Wheel stepping: preview-only navigation (sol verdict — the wheel is
			   exploration, a click is the commit, and the conversation never
			   scrolls under a moving cursor). A native non-passive listener on
			   the marks element: React's onWheel is passive at the root and
			   cannot preventDefault — the same reason the search overlay locks
			   wheel natively. Interception skips pinch-zoom (ctrl/meta), shifted
			   and horizontal-dominant gestures, and an empty rail; at both ends
			   it holds (still intercepts) so a bounded rail never leaks scroll
			   to the conversation. Quantization: accumulate normalized deltaY,
			   take whole 100-unit steps, keep the remainder; a direction change
			   voids the old remainder first; one commit per animation frame
			   applies all pending steps at once. */
			useEffect(() => {
				if (!railUp) return;
				const rail = marksRef.current;
				if (rail === null) return;
				const commit = () => {
					wheelRafRef.current = 0;
					const n = turnsRef.current.length;
					const steps = wheelStepsRef.current;
					wheelStepsRef.current = 0;
					if (n === 0 || steps === 0) return;
					/* Seed from the wheel cursor; on takeover start at a valid near
					   (hover/focus) else the scrolled active — then step without
					   re-reading either. */
					let idx = wheelIdxRef.current;
					if (idx < 0 || idx >= n) {
						const near0 = nearRef.current;
						idx = near0 >= 0 && near0 < n ? near0 : activeRef.current;
					}
					/* Clamp at the ends and drop the out-of-bound debt: a bounded
					   rail must not bank steps for the way back. */
					idx = Math.max(0, Math.min(n - 1, idx + steps));
					wheelIdxRef.current = idx;
					/* Remember where the pointer was resting when the wheel took
					   over: hover needs 4px of REAL travel from here to return. */
					if (wheelTakeRef.current === null) {
						wheelTakeRef.current = lastPtRef.current;
					}
					setNear(idx);
					/* Keep the cursor mark visible in an internally scrolling rail:
					   reads first, one write, `auto` (never smooth — the wave is the
					   animation), and no scrollIntoView: it would drag the whole
					   conversation along with the ladder. */
					const st = rail.scrollTop;
					const vh = rail.clientHeight;
					const top = RAIL_INSET + idx * pitch;
					const margin = pitch; // ~one row of look-ahead either way
					if (top - margin < st) rail.scrollTop = Math.max(0, top - margin);
					else if (top + 2 * margin > st + vh) {
						rail.scrollTop = top + 2 * margin - vh;
					}
				};
				const onWheel = (e) => {
					if (e.ctrlKey || e.metaKey || e.shiftKey) return;
					if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
					if (turnsRef.current.length === 0) return;
					e.preventDefault();
					/* A drag owns the pointer: intercept the wheel so the page
					   cannot scroll mid-scrub, but never step the cursor. */
					if (scrubbingRef.current) return;
					const now = e.timeStamp;
					if (now - wheelLastRef.current > WHEEL_IDLE_RESET_MS) {
						wheelAccRef.current = 0; // lazy idle reset — no timer lives
					}
					wheelLastRef.current = now;
					/* Normalize to pixel-delta units: 3 lines or 1 page per notch
					   ride the same 100-unit threshold. */
					let d = e.deltaY;
					if (e.deltaMode === 1) d *= WHEEL_STEP_DELTA / 3;
					else if (e.deltaMode === 2) d = Math.sign(d) * WHEEL_STEP_DELTA;
					if (wheelAccRef.current !== 0 && (d < 0) !== (wheelAccRef.current < 0)) {
						wheelAccRef.current = 0; // direction change voids the remainder
					}
					wheelAccRef.current += d;
					const whole = Math.trunc(wheelAccRef.current / WHEEL_STEP_DELTA);
					if (whole !== 0) {
						wheelAccRef.current -= whole * WHEEL_STEP_DELTA;
						wheelStepsRef.current += whole;
						if (wheelRafRef.current === 0) {
							wheelRafRef.current = requestAnimationFrame(commit);
						}
					}
				};
				rail.addEventListener("wheel", onWheel, { passive: false });
				return () => {
					rail.removeEventListener("wheel", onWheel);
					if (wheelRafRef.current !== 0) {
						cancelAnimationFrame(wheelRafRef.current);
						wheelRafRef.current = 0;
						wheelStepsRef.current = 0;
					}
				};
			}, [railUp, pitch, setNear]);

			/* Handing wheel ownership back is cheap: void the accumulator,
			   any queued frame, and the takeover anchor. Shared by press,
			   pointer-exit and real pointer travel. */
			const releaseWheel = useCallback(() => {
				if (wheelRafRef.current !== 0) {
					cancelAnimationFrame(wheelRafRef.current);
					wheelRafRef.current = 0;
				}
				wheelStepsRef.current = 0;
				wheelAccRef.current = 0;
				wheelIdxRef.current = -1;
				wheelTakeRef.current = null;
			}, []);

			/* The hovered mark drives the preview: this effect measures the
			   mark's live (visual) position — so a scrolled loose rail follows
			   too — centers the card on it and holds it inside the rail box:
			   the official clamp, in numeric form. Sits above the render's
			   early return: hooks must run unconditionally. */
			useLayoutEffect(() => {
				const root = rootRef.current;
				const marks = marksRef.current;
				const clear = () => { setPreviewTop((cur) => cur === null ? cur : null); };
				if (root === null || marks === null || near < 0) { clear(); return; }
				const btn = marks.children[near];
				if (btn === undefined) { clear(); return; }
				setPreviewTop(previewTopFor(root, btn));
			}, [near, pitch, turns, geo]);

			const hovered = near >= 0 && near < turns.length ? turns[near] : undefined;

			const jump = useCallback((i, behavior) => {
				const parts = partsRef.current;
				if (parts === null) return;
				const el = parts.users[i];
				if (el === undefined) return;
				if (behavior === "instant" && topsRef.current[i] !== undefined) {
					parts.scrollEl.scrollTop = Math.max(0, topsRef.current[i] - 24);
				} else {
					el.scrollIntoView({ behavior: behavior ?? "smooth", block: "start" });
				}
				/* A quiet landing flash confirms a click/keyboard jump in both
				   densities. Scrubbing skips it so a fast drag never leaves a trail
				   of long-lived animations on every crossed turn. WAAPI is not
				   covered by the CSS reduced-motion block — gate it here too. */
				if (behavior !== "instant" && el.animate !== undefined
					&& !REDUCED_MOTION.matches) {
					el.animate(
						[
							{ backgroundColor: "color-mix(in srgb, currentColor 14%, transparent)" },
							{ backgroundColor: "color-mix(in srgb, currentColor 14%, transparent)", offset: .35 },
							{ backgroundColor: "color-mix(in srgb, currentColor 5%, transparent)" },
						],
						{ duration: 1400, easing: "cubic-bezier(0.23, 1, 0.32, 1)" },
					);
				}
			}, []);

			/* Pointer input belongs to the whole 44px hit strip in both modes.
			   Instead of turning its Y coordinate into a percentage, snap to the
			   closest *rendered* mark center. That remains correct when compact
			   compresses or loose internally scrolls, and gives a near miss a
			   predictable home. A drag begins only after five pixels, so natural
			   hand jitter still behaves as a normal click. */
			const rowAt = (rail, clientY) => {
				if (rail === null) return -1;
				const railR = rail.getBoundingClientRect();
				if (railR.height <= 0) return -1;
				const n = rail.children.length; // the marks column renders rows only
				if (n === 0) return -1;
				/* Marks are the strip's only children at a fixed pitch under a
				   6px padding cap (no border, border-box, padding scrolls away
				   with the content): one rect read plus arithmetic replaces the
				   per-button rect scan, so a scrub across a thousand-turn rail
				   costs one layout read per frame, not one per turn.
				   Nearest-center with the loop's tie-to-lower-index semantics,
				   clamped to the visible window (the loop skipped rows outside
				   the viewport, and a captured pointer above/below must hold the
				   nearest visible row, not freeze the scrub). */
				const st = rail.scrollTop;
				const iMin = Math.max(0, Math.ceil((st - RAIL_INSET - pitch) / pitch));
				const iMax = Math.min(n - 1, Math.floor((railR.height - RAIL_INSET + st) / pitch));
				if (iMin > iMax) return -1;
				const y = clientY - railR.top + st - RAIL_INSET; // 0 at content origin
				let idx = Math.round((y - pitch / 2) / pitch);
				if (idx > 0 && y === idx * pitch) idx -= 1; // exact tie → lower index
				return idx < iMin ? iMin : idx > iMax ? iMax : idx;
			};
			const finishScrub = (rail, pointerId) => {
				scrubbingRef.current = false;
				wheelClickRef.current = -1;
				rootRef.current?.removeAttribute("data-scrubbing");
				rail?.releasePointerCapture?.(pointerId);
				dragStartRef.current = null;
			};
			const onMarksPointerDown = (e) => {
				if (e.button !== 0 || turns.length === 0) return;
				const rail = marksRef.current;
				const idx = rowAt(rail, e.clientY);
				if (idx < 0) return;
				/* A wheel-stepped selection commits what is SHOWN: snapshot the
				   wheel cursor before the press releases it, and suppress the
				   press's default focus — the real button under the pointer would
				   focus to its own mark and repaint the preview onto it mid-press
				   (Row.onFocus writes near unconditionally). Keyboard focus never
				   passes through here, so that path keeps its focus behavior.
				   The lock forms only past the early return, so an edge press
				   can never leak a stale lock into the next click. */
				const widx = wheelIdxRef.current;
				if (widx >= 0 && widx < turns.length) {
					wheelClickRef.current = widx;
					e.preventDefault();
				}
				releaseWheel(); // a press always wins the cursor
				/* Drop a move queued before this press: stale coordinates must
				   not join the new gesture. */
				movePtRef.current = null;
				if (moveRafRef.current !== 0) {
					cancelAnimationFrame(moveRafRef.current);
					moveRafRef.current = 0;
				}
				draggedRef.current = false;
				dragStartRef.current = { x: e.clientX, y: e.clientY };
				/* The locked press keeps the shown selection as its scrub anchor;
				   a plain click targets the pressed mark exactly as before. */
				const commit = wheelClickRef.current >= 0 ? wheelClickRef.current : idx;
				scrubIndexRef.current = commit;
				setNear(commit);
				scrubbingRef.current = true;
				rail?.setPointerCapture?.(e.pointerId);
				rootRef.current?.setAttribute("data-scrubbing", "");
			};
			/* Pointer moves are coalesced to one job per animation frame.
			   Reading mark rects per pointer EVENT would force a synchronous
			   layout after every scrub jump (which writes scrollTop); reading
			   once per frame, right before that frame's write, keeps scrub
			   O(1 layout) regardless of pointing-device frequency. */
			const applyPointerMove = () => {
				moveRafRef.current = 0;
				const pt = movePtRef.current;
				if (pt === null) return;
				movePtRef.current = null;
				const rail = marksRef.current;
				if (rail === null || turns.length === 0) return;
				const idx = rowAt(rail, pt.y);
				/* A locked wheel-click holds the shown selection until the drag
				   threshold crosses — the hover write below runs BEFORE the
				   threshold check, so without this gate sub-5px jitter would
				   repaint the pressed mark and break what-you-see-is-what-you-
				   commit. */
				const locked = scrubbingRef.current && wheelClickRef.current >= 0
					&& !draggedRef.current;
				/* While the wheel owns the cursor, micro-moves of a resting hand
				   must not steal `near` back; 4px of real travel hands it over. */
				if (wheelIdxRef.current >= 0) {
					const take = wheelTakeRef.current;
					if (take === null) {
						wheelTakeRef.current = { x: pt.x, y: pt.y };
					} else if (Math.hypot(pt.x - take.x, pt.y - take.y)
						>= WHEEL_HOVER_RELEASE_PX) {
						releaseWheel();
					}
				}
				if (idx >= 0 && idx !== near && wheelIdxRef.current < 0 && !locked) {
					setNear(idx);
				}
				if (!scrubbingRef.current || idx < 0) return;
				const start = dragStartRef.current;
				if (start === null) return;
				if (!draggedRef.current) {
					if (Math.hypot(pt.x - start.x, pt.y - start.y) < DRAG_START_DISTANCE) return;
					/* Threshold crossed: the pointer now visibly leads along the
				   ladder — unlock the commit and hand the highlight to it. */
					wheelClickRef.current = -1;
					draggedRef.current = true;
					if (idx >= 0 && idx !== near) setNear(idx);
					scrubIndexRef.current = idx;
					jump(idx, "instant");
					return;
				}
				if (idx !== scrubIndexRef.current) {
					scrubIndexRef.current = idx;
					jump(idx, "instant");
				}
			};
			const onMarksPointerMove = (e) => {
				movePtRef.current = { x: e.clientX, y: e.clientY };
				lastPtRef.current = movePtRef.current;
				if (moveRafRef.current === 0) {
					moveRafRef.current = requestAnimationFrame(applyPointerMove);
				}
			};
			const onMarksPointerUp = (e) => {
				const rail = marksRef.current;
				if (!scrubbingRef.current) return;
				const idx = rowAt(rail, e.clientY);
				const start = dragStartRef.current;
				/* A fast fling can release before the queued coalesced move ever
				   ran: judge drag-ness from the release coordinates too, or the
				   flick would read as a click. */
				const dragged = draggedRef.current || (start !== null
					&& Math.hypot(e.clientX - start.x, e.clientY - start.y)
					>= DRAG_START_DISTANCE);
				const lastScrub = scrubIndexRef.current;
				const commit = wheelClickRef.current;
				finishScrub(rail, e.pointerId); // also clears the click lock
				if (commit >= 0) {
					/* The shown selection commits even when the release Y maps to
					   no mark (rail edge); an out-of-range target just cancels —
					   the jump itself no-ops on a missing turn. */
					if (!dragged && commit < turns.length) jump(commit);
					return;
				}
				if (idx < 0) return;
				if (dragged) {
					if (idx !== lastScrub) jump(idx, "instant");
					return;
				}
				jump(idx);
			};
			const onMarksPointerCancel = (e) => {
				if (!scrubbingRef.current) return;
				finishScrub(marksRef.current, e.pointerId);
				draggedRef.current = false;
				scrubIndexRef.current = -1;
			};

			if (!showing || geo === null) return null;
			if (columnNarrow && cfg.narrow === "hide") {
				return h("button", {
					type: "button",
					className: "ol-narrowSwitch",
					"aria-label": railLabel("show"),
					title: railLabel("show"),
					style: edgeBox(side, geo.rect, geo.rect.top - 14, 16),
					onClick: () => writeNarrow("show"),
				}, h(MarksGlyph));
			}

			/* Rail geometry: hug the conversation column (so the desktop titlebar
			   and side panels do not shift it) and center on the reading band.
			   Both densities use a fixed pitch and scroll inside the frame — the
			   official rail never compresses marks to fit. */
			const natural = turns.length * pitch + 2 * RAIL_INSET;
			const readingCap = Math.max(0, geo.band - RAIL_SAFE_MARGIN);
			const railH = Math.min(natural, readingCap, railMaxFor(layout, pitch),
				layout === "compact" ? Infinity : window.innerHeight * 0.7);
			const clipped = natural > railH + 0.5 && railH >= FADE_PX * 2;
			const { rect } = geo;
			const pos = side === "right"
				? { right: `${snapPx(Math.max(0, window.innerWidth - rect.right) + EDGE_GAP)}px` }
				: { left: `${snapPx(rect.left + EDGE_GAP)}px` };
			const railTop = snapPx(rect.top + geo.band / 2 - railH / 2);

			const rail = h("div", {
				id: NAV_ID,
				ref: rootRef,
				"data-side": side,
				"data-layout": layout,
				"data-material": cfg.material,
				"data-clipped": clipped || undefined,
				"data-narrow": columnNarrow ? "" : undefined,
				style: {
					...pos,
					top: `${railTop}px`,
					width: `${RAIL_HIT_W}px`,
					"--ol-rail-h": `${Math.round(railH)}px`,
					"--ol-pitch": `${pitch}px`,
				/* Glass veil for the ACTIVE material only; the CSS consumes these
				   under the matching [data-material] rules. */
				...(cfg.material === "none" ? {} : {
					"--ol-veil": `${100 - (cfg.material === "liquid" ? cfg.liquidTransparency : cfg.frostTransparency)}%`,
					"--ol-blur": `${cfg.material === "liquid" ? cfg.liquidBlur : cfg.frostBlur + 8}px`,
				}),
				},
			},
				h("div", {
					className: "ol-marks",
					ref: marksRef,
					role: "navigation",
					"aria-label": "Turn outline",
					onPointerDown: onMarksPointerDown,
					onPointerMove: onMarksPointerMove,
					onPointerUp: onMarksPointerUp,
					onPointerCancel: onMarksPointerCancel,
					onPointerLeave: (e) => {
						movePtRef.current = null; // a queued move must not resurrect hover
						lastPtRef.current = null;
						releaseWheel();
						/* Favorites (additive guard): a leave whose destination is the
						   preview keeps it open; every other destination clears
						   exactly as before. */
						if (!scrubbingRef.current && !inPreview(e.relatedTarget)) {
							/* A focused mark keeps its preview when the pointer exits;
							   only an unfocused rail goes dark. */
							const marks = marksRef.current;
							const el = marks !== null && marks.contains(document.activeElement)
								? document.activeElement : null;
							setNear(el === null ? -1
								: Array.prototype.indexOf.call(marks.children, el));
						}
					},
					onFocusCapture: () => { wheelIdxRef.current = -1; }, // focus wins
					onBlur: (e) => {
						if (!e.currentTarget.contains(e.relatedTarget) && !inPreview(e.relatedTarget)) setNear(-1);
					},
					onScroll: () => {
						// An internally scrolled loose rail moves the hovered mark,
						// so re-run the preview placement read — coalesced to one
						// job per frame like the pointer path.
						if (near < 0 || scrollRafRef.current !== 0) return;
						scrollRafRef.current = requestAnimationFrame(() => {
							scrollRafRef.current = 0;
							const root = rootRef.current;
							const marks = marksRef.current;
							if (root === null || marks === null || near < 0) return;
							const btn = marks.children[near];
							if (btn === undefined) return;
							setPreviewTop(previewTopFor(root, btn));
						});
					},
				},
					turns.map((t, i) => h(Row, {
						key: t.key,
						i,
						on: i === active,
						hot: i === near,
						near: setNear,
						text: t.text,
						onJump: jump,
						grow: markGrowth(i, near),
						light: markLight(i, near),
						fav: t.favId !== null && favs.has(t.favId),
					})),
				),
				hovered !== undefined && previewTop !== null
					? h("div", {
						className: "ol-previewWrap",
						ref: previewCardRef,
						"data-bookmarkable": hovered.favId !== null ? "" : undefined,
						style: { "--ol-preview-top": `${Math.round(previewTop)}px` },
						onPointerLeave: (e) => {
							if (!marksContains(e.relatedTarget)
								&& !(marksRef.current !== null && marksRef.current.contains(document.activeElement))
								&& !e.currentTarget.contains(document.activeElement)) setNear(-1);
						},
						onBlur: (e) => {
							if (!e.currentTarget.contains(e.relatedTarget)
								&& !marksContains(e.relatedTarget)) setNear(-1);
						},
					},
						h("div", {
							className: "ol-preview",
							role: hovered.favId !== null ? "group" : "tooltip",
							"data-bookmarkable": hovered.favId !== null ? "" : undefined,
						},
							hovered.favId !== null ? h("div", { className: "ol-previewBar" },
									h("button", {
										type: "button",
										className: "ol-favStar",
										"data-on": favs.has(hovered.favId) ? "1" : undefined,
										"aria-pressed": favs.has(hovered.favId) ? "true" : "false",
										"aria-label": favLabel(favs.has(hovered.favId)),
										title: favLabel(favs.has(hovered.favId)),
										onClick: () => toggleBookmark(hovered.favId),
										}, h(StarGlyph, { on: favs.has(hovered.favId) })),
									) : null,
								h("div", { className: "ol-prompt" },
									hovered.text !== "" ? hovered.text : "\u2026"),
								hovered.response !== ""
									? h("div", { className: "ol-response" }, hovered.response)
									: null,
						),
					)
					: null,
			);
			if (!columnNarrow) return rail;
			/* Collapse control sits in the column header, not under the rail,
			   so it does not cover the first line of a narrow transcript. */
			return [
				rail,
				h("button", {
					type: "button",
					className: "ol-narrowSwitch",
					"aria-label": railLabel("hide"),
					title: railLabel("hide"),
					style: edgeBox(side, rect, rect.top - 14, 16),
					onClick: () => writeNarrow("hide"),
				}, h(ChevronGlyph, { side })),
			];
		}


		/* =====================================================================
		 * Search panel body. Remounts per open session (key from OutlineSearch)
		 * so its useState can seed the input from the engine's remembered query
		 * — no render-phase setState, and select() on the mount commit always
		 * sees the restored text (no effect-ordering hazard).
		 * ===================================================================== */

		/* The field-row magnifier (mac Spotlight carries exactly one decorative
		   glyph): 1.5px outline circle + handle, tertiary color, 16px. */
		function SearchGlyph() {
			return h("svg", {
				className: "ol-searchIcon",
				width: 16, height: 16, viewBox: "0 0 16 16", "aria-hidden": "true",
			},
				h("circle", {
					cx: 6.75, cy: 6.75, r: 4.75,
					fill: "none", stroke: "currentColor", "stroke-width": 1.5,
				}),
				h("path", {
					d: "M10.4 10.4L14 14",
					fill: "none", stroke: "currentColor", "stroke-width": 1.5, "stroke-linecap": "round",
				}),
			);
		}

		/* Context segments -> children with explicit head/tail ellipses. The CSS
		   ellipsis stays as the pure-overflow guard; the explicit markers carry
		   the engine's truncation semantics even on a short, non-overflowing
		   window. Spread as separate children (never an array child), so the
		   mark elements need no keys. */
		function snippetChildren(ctx) {
			const kids = [];
			if (ctx.head) kids.push("\u2026");
			for (const seg of ctx.segments) {
				kids.push(seg.hit ? h("mark", null, seg.t) : seg.t);
			}
			if (ctx.tail) kids.push("\u2026");
			return kids;
		}

		/* One result row. Not focusable by design: the keyboard model is the
		   combobox pattern — input owns focus, options speak through
		   aria-activedescendant. */
		const ResultRow = memo(function ResultRow({ r, i, selected, anchor, selRowRef, onHover, onJump }) {
			return h("div", {
				className: "ol-resultItem",
				role: "option",
				id: "ol-search-opt-" + i,
				"aria-selected": selected ? "true" : "false",
				"data-selected": selected || undefined,
				/* Marks the row the panel anchored on; the scroll placement
				   reads it once per result set (see SearchPanel). */
				"data-anchor": anchor ? "1" : undefined,
				ref: selected ? selRowRef : undefined,
				onPointerEnter: () => onHover(i),
				onClick: () => onJump(r.key, r.n),
			},
				h("span", { className: "ol-resultNo" },
					h("span", { className: "ol-hash" }, "#"),
					String(r.n),
				),
				h("div", { className: "ol-resultTexts" },
					r.prompt !== null
						? h("div", { className: "ol-resultLine ol-resultPrompt" }, ...snippetChildren(r.prompt))
						: null,
					r.response !== null
						? h("div", { className: "ol-resultLine ol-resultResponse" }, ...snippetChildren(r.response))
						: null,
				),
			);
		});

		function SearchPanel({ view, copy }) {
			const [query, setQuery] = useState(() => searchLastQuery());
			const [sel, setSel] = useState(0);
			const composingRef = useRef(false);
			const inputRef = useRef(null);
			const selRowRef = useRef(null);
			const scrollRef = useRef(null);
			const results = view.results;
			/* Clamp in render: the reset-to-0 effect below lands after this
			   commit, and a shrunken list must not address a stale index. */
			const selIdx = results.length === 0 ? -1 : Math.min(sel, results.length - 1);

			/* Open mount and every repeat invocation (pulse bump): focus +
			   select-all, so typing over a repeated Cmd+F replaces the previous
			   query instead of appending to it. */
			useEffect(() => {
				const el = inputRef.current;
				if (el === null) return;
				el.focus();
				el.select();
			}, [view.pulse]);

			/* A fresh result set starts on the anchor — the match nearest the
			   turn being read — not on row 0. The engine keeps array identity
			   stable across unrelated patches, so this only fires on real
			   result changes. */
			const anchorIdx = results.length === 0 ? 0 : Math.min(view.anchor ?? 0, results.length - 1);
			useEffect(() => { setSel(anchorIdx); }, [results]);

			/* Keyboard selection stays visible without scrolling the page under
			   the fixed overlay: block:"nearest" is a no-op while the row is
			   already inside the list's scrollport. */
			useLayoutEffect(() => {
				if (selRowRef.current !== null) selRowRef.current.scrollIntoView({ block: "nearest" });
			}, [selIdx, results]);

			/* Anchor placement, once per result set: the anchor row sits 22px
			   below the list's top edge whenever earlier matches exist, so the
			   previous row's bottom half stays visible — that sliver IS the
			   "there is more above" cue (no text, no extra node). Anchor being
			   the first row means no offset at all. Runs after the nearest-
			   scroll effect above, so it wins when both fire. */
			useLayoutEffect(() => {
				const sc = scrollRef.current;
				if (sc === null) return;
				const row = sc.querySelector('[data-anchor="1"]');
				if (row === null) { sc.scrollTop = 0; return; }
				const delta = row.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
				sc.scrollTop = delta > 6 ? Math.max(0, delta - 22) : 0;
			}, [results]);

			/* The anchor row is also the one the keyboard starts from: keep the
			   hover/selection language pointing at the engine's choice. */

			/* Close first, then jump: the overlay fades out while the turn
			   scrolls into view under it, and the catcher is already gone by
			   then, so it cannot eat the landing. */
			/* Stable across renders: ResultRow is memoized, and a fresh closure
			   per render would re-render all 50 rows on every publish. */
			const jump = useCallback((key, n) => {
				searchCloseRequested();
				jumpToKey(key, n);
			}, []);

			const onInputKey = (e) => {
				/* IME first: during composition every key belongs to the IME —
				   arrows walk its candidate list and Enter commits the string,
				   so none of them may navigate, jump, or close here. */
				if (composingRef.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
				const n = results.length;
				if (e.key === "ArrowDown" && n > 0) {
					e.preventDefault();
					setSel((selIdx + 1) % n);
				} else if (e.key === "ArrowUp" && n > 0) {
					e.preventDefault();
					setSel((selIdx - 1 + n) % n);
				} else if (e.key === "Enter") {
					if (selIdx >= 0) jump(results[selIdx].key, results[selIdx].n);
				} else if (e.key === "Escape") {
					searchCloseRequested();
				}
			};

			const list = results.length > 0
				? h("div", { className: "ol-searchScroll", ref: scrollRef },
					h("div", {
						role: "listbox",
						id: "ol-search-list",
						className: "ol-resultList",
						"aria-label": copy.searchLabel,
					},
						results.map((r, i) => h(ResultRow, {
							key: r.key,
							r,
							i,
							selected: i === selIdx,
							anchor: i === anchorIdx,
							selRowRef,
							onHover: setSel,
							onJump: jump,
						})),
					),
				)
				: h("div", { className: "ol-searchEmpty" }, copy.searchNoResults);

			/* Thin-bar morph: an empty query keeps the panel a 52px capsule (the
			   reveal sits at 0fr; the 26px radius is shared by both states, so
			   growth never touches the corners); the first keystroke grows it
			   into the card — mac expands on input, not on
			   first result. A reopen with a remembered query mounts expanded
			   straight away: the attribute is present at first render, so the
			   transition never fires (CSS transitions skip initial resolution). */
			const expanded = query.trim() !== "";
			return h(React.Fragment, null,
				h("div", { key: "fieldRow", className: "ol-searchFieldRow" },
					h(SearchGlyph),
					h("input", {
						ref: inputRef,
						className: "ol-searchInput",
						type: "text",
						value: query,
						placeholder: copy.searchPlaceholder,
						/* Combobox wiring completes the listbox contract: options live
						   below this field and are not focusable themselves. */
						role: "combobox",
						"aria-expanded": results.length > 0 ? "true" : "false",
						"aria-controls": results.length > 0 ? "ol-search-list" : undefined,
						"aria-autocomplete": "list",
						"aria-activedescendant": selIdx >= 0 ? "ol-search-opt-" + selIdx : undefined,
						"aria-label": copy.searchLabel,
						spellCheck: false,
						autoComplete: "off",
						onChange: (e) => {
							const v = e.currentTarget.value;
							setQuery(v);
							/* IME guard: mid-composition keystrokes must update the
							   field but never search; compositionend flushes the
							   committed string immediately. */
							if (!composingRef.current) searchSubmit(v);
						},
						onCompositionStart: () => { composingRef.current = true; },
						onCompositionEnd: (e) => {
							composingRef.current = false;
							searchSubmit(e.currentTarget.value);
						},
						onKeyDown: onInputKey,
						}),
				),
				h("div", {
					key: "reveal",
					className: "ol-searchReveal",
					"data-expanded": expanded || undefined,
				},
					h("div", { className: "ol-searchDrop" },
						h("div", { className: "ol-searchBody" }, list),
						/* Indexing status rides as a footer prefix instead of a row under
						   the field: a dedicated row would unmount on completion and jump
						   the whole panel mid-typing, while the footer's geometry is
						   constant. tabular-nums keeps the counter from wiggling. */
						h("div", { className: "ol-searchFooter" },
							view.total > view.indexed
								? [copy.searchIndexing[0], view.indexed, "/", view.total, copy.searchIndexing[1], " · ", copy.searchFooter]
								: view.matchTotal > 0
									/* The exact total, plus where the 50 rows come from. */
									? [copy.searchCount[0], view.matchTotal, copy.searchCount[1],
										view.capped ? " · " + copy.searchNearest : "", " · ", copy.searchFooter]
									: copy.searchFooter,
							),
						/* Count announcements for screen readers: one settled
						   message per query, never per slice. */
						h("div", {
							className: "ol-searchStatus",
							role: "status",
							"aria-live": "polite",
							"aria-atomic": "true",
						}, view.settled && view.matchTotal > 0
							? [copy.searchCount[0], view.matchTotal, copy.searchCount[1],
								view.capped ? " · " + copy.searchNearest : ""]
							: ""),
					),
				),
			);
		}

		/* =====================================================================
		 * The overlay entry: store consumption, exit animation, document-level
		 * listeners. The panel subtree is keyed per open session (see
		 * SearchPanel) and receives a frozen snapshot during the exit fade.
		 * ===================================================================== */
		function OutlineSearch() {
			const s = useSyncExternalStore(searchSubscribe, searchGet);
			const cfg = useSyncExternalStore(prefsSubscribe, prefsGet);
			const [exiting, setExiting] = useState(false);
			const [session, setSession] = useState(0);
			const exitTimerRef = useRef(0); // pending 120ms exit-fade timeout, cancelable
			/* Last open-frame snapshot: the engine clears results the moment
			   close is requested, but the fade must paint the real content, not
			   a flash of the empty state. Written only while open, so the
			   closing commit (already cleared) cannot overwrite it. */
			const lastOpenRef = useRef(null);

			useEffect(() => { if (s.open) lastOpenRef.current = s; });

			/* Open/close transitions. Open: cancel any pending fade and remount
			   the panel (session key). Close: play the 120ms exit fade to match
			   the CSS exit animation — immediately skipped under reduced motion,
			   which the CSS media block already disarms. Layout effect on
			   purpose: the closing commit must not paint — exiting=true has to
			   land before the browser renders, or the panel unmounts for one
			   frame and remounts to fade (a visible flash). */
			useLayoutEffect(() => {
				if (s.open) {
					if (exitTimerRef.current !== 0) {
						clearTimeout(exitTimerRef.current);
						exitTimerRef.current = 0;
					}
					setExiting(false);
					setSession((n) => n + 1);
					return;
				}
				if (lastOpenRef.current === null) return; // never opened: nothing painted
				if (REDUCED_MOTION.matches) { lastOpenRef.current = null; return; }
				setExiting(true);
				exitTimerRef.current = setTimeout(() => {
					exitTimerRef.current = 0;
					setExiting(false);
					lastOpenRef.current = null;
				}, 120);
			}, [s.open]);

			/* Timer discipline: one cleanup point for the exit handle. */
			useEffect(() => () => {
				if (exitTimerRef.current !== 0) clearTimeout(exitTimerRef.current);
			}, []);

			/* Document-level Escape: covers focus lost into the page. Capture,
			   so a page widget that swallows keydown cannot trap the overlay;
			   the input's own handler closes too — the request is idempotent.
			   The composition guards match the input's own handler: an IME
			   Escape cancels the candidate string, never the overlay. */
			useEffect(() => {
				if (!s.open) return;
				const onKey = (e) => {
					if (e.key === "Escape" && !e.isComposing && e.keyCode !== 229) searchCloseRequested();
				};
				document.addEventListener("keydown", onKey, true);
				return () => document.removeEventListener("keydown", onKey, true);
			}, [s.open]);

			/* Background scroll lock while open (Spotlight behavior): wheel
			   events over anything but the results list are cancelled, so the
			   page behind cannot scroll away mid-search. The list itself keeps
			   native scrolling — its overscroll-behavior:contain stops the
			   chain at its own edge. Non-passive on purpose; React's synthetic
			   onWheel is passive at the root and cannot preventDefault. */
			useEffect(() => {
				if (!s.open) return;
				const inScroll = (n) => {
				for (; n !== null && n !== document.body; n = n.parentNode) {
					if (n.classList !== undefined && n.classList.contains("ol-searchScroll")) return true;
				}
					return false;
				};
				const onWheel = (e) => { if (!e.defaultPrevented && !inScroll(e.target)) e.preventDefault(); };
				document.addEventListener("wheel", onWheel, { passive: false, capture: true });
				return () => document.removeEventListener("wheel", onWheel, { capture: true });
			}, [s.open]);

			/* navBridge is a plain module object with no listener surface (the
			   integration keeps it dependency-free), so diff its version counter
			   on a slow tick while open — the 300ms cadence doubles as the
			   revalidate throttle. Host swaps dispose/rebuild inside the engine;
			   this side only revalidates. */
			useEffect(() => {
				if (!s.open) return;
				let seen = navBridge.version;
				const timer = setInterval(() => {
					if (navBridge.version === seen) return;
					seen = navBridge.version;
					searchRevalidate();
				}, 300);
				return () => clearInterval(timer);
			}, [s.open]);

			if (!s.open && !exiting) return null;
			const view = exiting && lastOpenRef.current !== null ? lastOpenRef.current : s;
			const copy = searchCopy();
			return [
				/* Click-catcher stands down during the fade so the page is
				   interactive for those 120ms. Closes on click, not pointerdown:
				   unmounting mid-gesture would let the release land on the page
				   under it — an accidental click-through. */
				!exiting && h("div", {
					key: "catcher",
					className: "ol-searchCatcher",
					onClick: () => searchCloseRequested(),
				}),
				h("div", {
					key: "panel",
					className: "ol-searchOverlay",
					role: "dialog",
					"aria-modal": "true",
					"aria-label": copy.searchLabel,
					"data-material": cfg.material,
					"data-exiting": exiting || undefined,
					style: {
						/* Glass veil for the ACTIVE material only; the CSS consumes
						   these under the matching [data-material] rules — the same
						   recipe the rail root injects. */
						...(cfg.material === "none" ? {} : {
							"--ol-veil": `${100 - (cfg.material === "liquid" ? cfg.liquidTransparency : cfg.frostTransparency)}%`,
							"--ol-blur": `${cfg.material === "liquid" ? cfg.liquidBlur : cfg.frostBlur + 8}px`,
						}),
					},
				},
					h(SearchPanel, { key: session, view, copy }),
				),
			];
		}

		/* Chevron replica (14px outline chevron, the shipped Icon idiom). */
		function Chevron({ open }) {
			return h("svg", {
				className: "ol-chev" + (open ? " ol-chevOpen" : ""),
				width: 14, height: 14, viewBox: "0 0 14 14", fill: "none",
				"aria-hidden": true,
			},
				h("path", {
					d: "M3.5 5.25L7 8.75L10.5 5.25",
					stroke: "currentColor", "stroke-width": 1.2,
					"stroke-linecap": "round", "stroke-linejoin": "round",
				}),
			);
		}

		/** A labeled range control. Local state keeps the thumb at pointer
		 * speed; the prefs snapshot re-syncs it only on external changes
		 * (preset clicks), where the synced value equals the last local one. */
		function Slider({ label, value, min, max, step, unit, disabled, onChange }) {
			const [local, setLocal] = useState(value);
			useEffect(() => { setLocal(value); }, [value]);
			return h("div", { className: "ol-sliderRow" },
				h("span", { className: "ol-sliderName" }, label),
				h("input", {
				type: "range", className: "ol-range",
				min: String(min), max: String(max), step: String(step),
				value: String(local), disabled,
				"aria-label": label,
				onInput: (e) => {
					const v = Number(e.target.value);
					setLocal(v);
					onChange(v);
				},
				}),
				h("span", { className: "ol-sliderValue" }, `${local}${unit}`),
			);
		}

		/** One glass material's parameter field: three named presets plus a
		 * fourth “custom” chip. A preset snaps BOTH values and keeps the row
		 * collapsed; “custom” expands the two sliders (the sliders also
		 * self-expand when the stored values match no preset, so a custom
		 * value is always visible/editable). Served only while its material
		 * is the active choice. */
		function GlassParams({ copy, p, presets, keys, writable, setPair, setDebounced, tMin = T_MIN, tMax = T_MAX, tStep = 5 }) {
			const t = (k) => copy[k];
			const [tKey, bKey] = keys;
			const match = presets.find(([, tv, bv]) => p[tKey] === tv && p[bKey] === bv);
			/* intent holds the click until both fields land together. Without it
			   the first of two writes matches no preset and the custom row flashes. */
			const [intent, setIntent] = useState(null);
			useEffect(() => {
				if (intent !== null && intent !== "custom" && match !== undefined && match[0] === intent) setIntent(null);
			}, [intent, match]);
			const showSliders = intent === "custom" || (intent === null && match === undefined);
			const activeId = intent === "custom" ? null : (intent !== null ? intent : (match === undefined ? null : match[0]));
			return h("div", { className: "ol-field ol-glass" },
				h("div", { className: "ol-row" },
					h("span", { className: "ol-label" }, t("glassLabel")),
					h(Scale, {
						label: t("glassLabel"), value: showSliders ? "custom" : activeId, disabled: !writable,
						options: [...presets.map(([id]) => [id, t("preset" + id[0].toUpperCase() + id.slice(1))]), ["custom", t("presetCustom")]],
						onChange: (id) => {
							setIntent(id);
							if (id !== "custom") {
								const [, tv, bv] = presets.find(([name]) => name === id);
								setPair(tKey, tv, bKey, bv);
							}
						},
					}),
				),
				showSliders ? h("div", { className: "ol-sliders" },
					h(Slider, {
						label: t("transparencyLabel"), value: p[tKey],
						min: tMin, max: tMax, step: tStep, unit: "%", disabled: !writable,
						onChange: (v) => setDebounced(tKey, v),
					}),
					h(Slider, {
						label: t("blurLabel"), value: p[bKey],
						min: B_MIN, max: B_MAX, step: 1, unit: "px", disabled: !writable,
						onChange: (v) => setDebounced(bKey, v),
					}),
				) : null,
			);
		}

		/** Shared host control, with a visual fallback for older DSh versions. */
		function Scale({ label, value, options, onChange, disabled }) {
			const id = React.useId();
			if (SegmentedControl) return h("div", { className: "ol-scale" },
				h(SegmentedControl, { id, label, value, disabled, onChange,
					options: options.map(([value, label]) => ({ value, label })),
				}),
			);
			return h("div", { className: "ol-scale ol-scale-fallback", role: "group", "aria-label": label },
				options.map(([id, label]) =>
					h(Pill, {
						key: id, active: id === value, disabled,
						onClick: () => { onChange(id); },
						"aria-pressed": String(id === value),
					}, label)),
			);
		}

		/** The preferences card: fold-out chrome + three segmented fields.
		 * Preference state is the configForms snapshot; writes are
		 * revision-fenced scope.set calls (the deepdiving controller shape). */
		function OutlineCard({ copy, scope, defaultOpen = false }) {
			const t = (key) => copy[key];
			const [cardOpen, setCardOpen] = useState(defaultOpen);
			/* Stable store references: a fresh arrow per render would tear down
			   and resubscribe on every keystroke and fold toggle. */
			const subscribe = useCallback((listener) => scope.subscribe(listener), [scope]);
			const getSnapshot = useCallback(() => scope.getSnapshot(), [scope]);
			const snap = useSyncExternalStore(subscribe, getSnapshot);
			const writable = snap.status === "ready" && snap.writable !== false;
			const p = prefsFrom(snap);
			const set = (k) => (v) => { if (writable) void scope.set(k, v); };
			/* Slider drags fire per input tick; coalesce them into one trailing
			   settings write per pause so a scrub is one RPC, not forty. */
			const debTimers = useRef({}); // key -> { timer, v }
			const writableRef = useRef(writable);
			writableRef.current = writable;
			useEffect(() => () => {
				/* Navigating away mid-drag: flush the trailing value instead of
			   silently dropping the last ≤140ms of the scrub. */
				for (const k in debTimers.current) {
					const pending = debTimers.current[k];
					clearTimeout(pending.timer);
					if (writableRef.current) void scope.set(k, pending.v);
				}
			}, []);
			const setNow = (k, v) => { if (writable) void scope.set(k, v); };
			/* One revision for both knobs. Two scope.set calls leave a frame
			   that matches no preset. */
			const setPair = (a, av, b, bv) => {
				if (!writable) return;
				if (typeof scope.mutate === "function") {
					void scope.mutate([
						{ op: "set", path: [a], value: av },
						{ op: "set", path: [b], value: bv },
					]);
					return;
				}
				void scope.set(a, av);
				void scope.set(b, bv);
			};
			const setDebounced = (k, v) => {
				const cur = debTimers.current[k];
				if (cur !== undefined) clearTimeout(cur.timer);
				debTimers.current[k] = { timer: setTimeout(() => { delete debTimers.current[k]; setNow(k, v); }, 140), v };
			};
			return h("li", { className: "ol-card" + (cardOpen ? " ol-card-open" : "") },
				h("button", {
					type: "button", className: "ol-head", "aria-expanded": cardOpen,
					onClick: () => { setCardOpen(!cardOpen); },
				},
					h("span", { className: "ol-headText" },
						h("span", { className: "ol-name" }, t("title")),
						h("span", { className: "ol-desc" }, t("description")),
					),
					h(Chevron, { open: cardOpen }),
				),
				cardOpen ? h("div", { className: "ol-body" },
					h("div", { className: "ol-field ol-row" },
						h("span", { className: "ol-label" }, t("sideLabel")),
						h(Scale, {
							label: t("sideLabel"), value: p.side,
							options: [["left", t("sideLeft")], ["right", t("sideRight")]],
							onChange: set("side"), disabled: !writable,
						}),
					),
					h("div", { className: "ol-field ol-row" },
						h("span", { className: "ol-label" }, t("materialLabel")),
						h(Scale, {
							label: t("materialLabel"), value: p.material,
							options: [["none", t("matNone")], ["frost", t("matFrost")], ["liquid", t("matLiquid")]],
							onChange: set("material"), disabled: !writable,
						}),
					),
					/* Show only the active material's settings. */
					p.material === "frost" ? h(GlassParams, {
						key: "frost", copy, p,
						presets: FROST_PRESETS, keys: ["frostTransparency", "frostBlur"],
						writable, setPair, setDebounced,
					}) : null,
					p.material === "liquid" ? h(GlassParams, {
						key: "liquid", copy, p,
						presets: LIQUID_PRESETS, keys: ["liquidTransparency", "liquidBlur"],
						tMin: LIQUID_T_MIN, tMax: LIQUID_T_MAX, tStep: 1,
						writable, setPair, setDebounced,
					}) : null,
					h("div", { className: "ol-field ol-row" },
						h("span", { className: "ol-label" }, t("narrowLabel")),
						h("button", {
							type: "button", className: "ol-switch", role: "switch",
							"aria-label": t("narrowLabel"), "aria-checked": p.narrow === "show",
							disabled: !writable, onClick: () => set("narrow")(p.narrow === "show" ? "hide" : "show"),
						}),
					),
					h("div", { className: "ol-field" },
						h("div", { className: "ol-row" },
							h("span", { className: "ol-label" }, t("layoutLabel")),
							h(Scale, {
								label: t("layoutLabel"), value: p.layout, disabled: !writable,
								options: [["compact", t("layoutCompact")], ["loose", t("layoutLoose")], ["custom", t("layoutCustom")]],
								onChange: set("layout"),
							}),
						),
						p.layout === "custom" ? h("div", { className: "ol-sliders" },
							h(Slider, { label: t("pitchLabel"), value: p.pitch, min: PITCH_MIN, max: PITCH_MAX, step: 1, unit: "px", disabled: !writable, onChange: (v) => setDebounced("pitch", v) }),
						) : null,
					),
					snap.status === "unavailable" ? h("p", { className: "ol-hint" }, t("unavailable")) : null,
				) : null,
			);
		}

		/** Services required: the slot registry, the locale service for
		 * bilingual card copy, and the settings domain's shared form transport
		 * (dsh 0.2.0: configForms replaces the 0.1.x settingsScope binder;
		 * same controller face and snapshot shape). */
		const inject = ["slots", "locale", "configForms"];

		function apply(ctx) {
			const scope = ctx.configForms.get("outline");
			/* (Re)activation may have missed conversation mutations while this
			   plugin was inactive (no observer ran to bump the generation), so
			   the turn-text cache starts invalid on every apply. */
			textGen += 1;

			/* Runtime projection: every scope change re-resolves the config
			 * into the prefs store the rail reads. Stable snapshot identity:
			 * a revision that resolves to the same values keeps the old
			 * object, so useSyncExternalStore subscribers skip a pointless
			 * re-render. */
			const samePrefs = (a, b) => {
				for (const k in DEFAULTS) { if (a[k] !== b[k]) return false; }
				return true;
			};
			const project = () => {
				const next = prefsFrom(scope.getSnapshot());
				if (samePrefs(prefs.value, next)) return;
				prefs.set(next);
			};
			ctx.effect(() => {
				const off = scope.subscribe(project);
				project();
				outlineScope = scope;
				return () => { off(); outlineScope = null; prefs.set({ ...DEFAULTS }); };
			}, "outline: settings projection");

			ctx.effect(() => ctx.slots.inject("shell.overlay", () =>
				ctx.slots.register({ name: "shell.overlay", id: "outline", order: 20 }, OutlineNav)),
			"outline: rail registration");


			ctx.effect(() => ctx.slots.inject("shell.overlay", () =>
				ctx.slots.register({ name: "shell.overlay", id: "outline-search", order: 21 }, OutlineSearch)),
			"outline: search overlay registration");

			/* Cmd/Ctrl+F interception: capture phase so the browser's native
			   find-in-page never opens over a conversation, gated on the
			   conversation host so non-chat pages keep the native behavior.
			   e.code (physical key) keeps the binding stable across layouts;
			   either modifier flavor opens it (mac ⌘F / win-linux Ctrl+F). */
			ctx.effect(() => {
				const onKey = (e) => {
					if (e.code !== "KeyF" || e.altKey || e.shiftKey
						|| !(e.metaKey || e.ctrlKey)) return;
					if (document.querySelector("[data-conversation-scroll]") === null) return;
					e.preventDefault();
					searchOpenRequested();
				};
				document.addEventListener("keydown", onKey, { capture: true });
				return () => {
					document.removeEventListener("keydown", onKey, { capture: true });
					searchDisposeHard();
				};
			}, "outline: search hotkey");

			/* The card, with a tiny external-store bridge so it re-renders on
			 * locale flips (same shape as deepdiving's). */
			ctx.effect(() => {
				const locale = ctx.get("locale");
				let copy = copyFor(locale === undefined ? "zh" : locale.getSnapshot().active);
				let disposer = null;
				if (locale !== undefined) {
					disposer = locale.subscribe(() => { copy = copyFor(locale.getSnapshot().active); notify(); });
				}
				const listeners = new Set();
				const subscribe = (l) => { listeners.add(l); return () => { listeners.delete(l); }; };
				const notify = () => { for (const l of listeners) l(); };
				const getCopy = () => copy;
				function LocaleBridge({ subscribe: sub, getCopy: gc, scope: sc, defaultOpen = false }) {
					const c = useSyncExternalStore(sub, gc);
					return h(OutlineCard, { copy: c, scope: sc, defaultOpen });
				}
				const renderConfig = (props, defaultOpen = false) => {
					if (props && props.view === "summary") {
						return copy.description;
					}
					return h(LocaleBridge, { subscribe, getCopy, scope, defaultOpen });
				};

				/* 1. Bundle-level configuration: rendered on the bundle's page in Plugins panel */
				const unregisterBundle = ctx.slots.inject("plugins.bundle.config", () =>
					ctx.slots.register({ name: "plugins.bundle.config", key: "dsh-ui-outline" }, (props) => renderConfig(props, true)));

				/* 2. Row-level configuration: row gains a Configure control */
				const unregisterRow = ctx.slots.inject("plugins.row.config", () =>
					ctx.slots.register({ name: "plugins.row.config", key: "dsh-ui-outline#outline" }, (props) => renderConfig(props, true)));

				return () => {
					if (disposer !== null) disposer();
					unregisterBundle();
					unregisterRow();
				};
			}, "outline: settings card");
		}

		return { inject, apply };
	},
});
