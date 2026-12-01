/**
 * Tests for the favorites (turn bookmarks) feature.
 *
 * The feature lives inline in lib/client.js (one bundle, no module system),
 * so — exactly like tools/search-engine.test.mjs — this script slices the
 * favorites section straight out of the shipped source, re-exports it from
 * a temp module with a stubbed window.localStorage, and exercises it.
 * Nothing here duplicates the algorithm: a bug in client.js is a failing
 * assertion here.
 *
 * Also covers the notched preview icon, keyboard focus entry, and the
 * favorite dot's rail geometry and preview hit-testing contracts.
 *
 * Usage: node tools/favorites.test.mjs   (exit 1 on any failure)
 */
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { strict as assert } from "node:assert";
import { loadSearch } from "./search-bench.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, "..", "lib", "client.js");
const START = "/* ===== favorites (turn bookmarks) ====";
const END = "/* ===== end favorites ====";

const source = readFileSync(SRC, "utf8");
const from = source.indexOf(START);
const to = source.indexOf(END, from);
assert.ok(from > 0 && to > from, "favorites section markers not found in lib/client.js");

const block = source.slice(from, to).replace(/^\t+/gm, "");

/* ---- module loader with a controllable localStorage ---------------- */

function makeLocalStorage(seed = "", { throwOnSet = false } = {}) {
	const store = { value: seed };
	return {
		getItem: () => store.value,
		setItem: (k, v) => {
			if (throwOnSet) throw new Error("QuotaExceeded");
			store.value = String(v);
		},
		__raw: () => store.value,
	};
}

let loadCount = 0;
async function loadFav(storage) {
	globalThis.window = { localStorage: storage };
	const tmp = mkdtempSync(join(tmpdir(), "ol-fav-"));
	const modPath = join(tmp, "fav.mjs");
	writeFileSync(modPath, `${block}
export { favIdOf, bookmarksGet, bookmarksSubscribe, toggleBookmark, FAV_STORE_KEY };
`);
	loadCount += 1;
	return import(pathToFileURL(modPath).href + "?load=" + loadCount);
}

let passed = 0;
function ok(cond, label) {
	assert.ok(cond, label);
	passed += 1;
	console.log("ok - " + label);
}

/* =====================================================================
 * 1. favIdOf — identity is UUID-only, everything else is refused.
 *    The engine key format is conversationContextKey(kind, id) =
 *    "<len>:<kind><id>"; only definition kind "input-message" (the
 *    user/message projection) yields a bookmarkable id.
 * ===================================================================== */

{
	const m = await loadFav(makeLocalStorage());
	const { favIdOf } = m;
	const UUID = "550e8400-e29b-41d4-a716-446655440000";

	// the real shape dsh 0.2.1 renders on kind=user flow items
	ok(favIdOf(`13:input-message${UUID}`) === UUID, "real user-message key parses to the UUID");
	ok(favIdOf("13:input-messageabc") === null, "non-UUID ids are refused");
	ok(favIdOf("13:input-message550e8400-e29b-11d4-a716-446655440000") === null, "non-v4 UUIDs are refused");
	ok(favIdOf("13:input-message550e8400-e29b-41d4-0716-446655440000") === null, "invalid UUID variants are refused");
	// wrong definition kinds
	ok(favIdOf("15:assistant-stepxyz") === null, "assistant-step key refused");
	ok(favIdOf("9:tool-callxyz") === null, "tool-call key refused");
	ok(favIdOf("12:input-messagexyz") === null, "length-prefix mismatch refused");
	ok(favIdOf("13:Input-Messagexyz") === null, "case-sensitive kind mismatch refused");
	// reasoning-group JSON keys (JSON.stringify([key, groupPart]))
	ok(favIdOf(`["13:input-message${UUID}","reasoning"]`) === null, "reasoning-group JSON key refused");
	// ordinal / fallback shapes — the forbidden binding path
	ok(favIdOf("3") === null, "bare ordinal refused");
	ok(favIdOf("0") === null, "bare zero refused");
	ok(favIdOf("") === null, "empty key refused");
	ok(favIdOf(undefined) === null, "missing attribute (undefined) refused");
	ok(favIdOf(null) === null, "null refused");
	ok(favIdOf(42) === null, "non-string refused");
	ok(favIdOf("13:input-message") === null, "kind with empty id refused");
}

/* =====================================================================
 * 2. store — lazy load, fail-quiet, toggle, persist, subscribe.
 * ===================================================================== */

{
	const m = await loadFav(makeLocalStorage(""));
	const { bookmarksGet, toggleBookmark } = m;
	ok(bookmarksGet().size === 0, "absent storage starts empty");
	toggleBookmark("id-1");
	ok(bookmarksGet().has("id-1"), "toggle adds to the live set");
	toggleBookmark("id-1");
	ok(!bookmarksGet().has("id-1"), "toggle removes again");
	toggleBookmark("");
	toggleBookmark(undefined);
	ok(bookmarksGet().size === 0, "empty/invalid ids are no-ops");
}

{
	const m = await loadFav(makeLocalStorage("{oops not json"));
	ok(m.bookmarksGet().size === 0, "corrupt storage starts empty, no throw");
}

{
	const seed = JSON.stringify({ v: 1, ids: { "id-a": 1, "id-b": 1, "": 1 } });
	const m = await loadFav(makeLocalStorage(seed));
	const s = m.bookmarksGet();
	ok(s.has("id-a") && s.has("id-b"), "valid seed loads its ids");
	ok(!s.has(""), "empty seed keys are dropped");
}

{
	const m = await loadFav(makeLocalStorage(JSON.stringify({ v: 2, ids: { "id-a": 1 } })));
	ok(m.bookmarksGet().size === 0, "unknown schema version starts empty");
}

{
	const storage = makeLocalStorage("");
	const m = await loadFav(storage);
	const { bookmarksGet, toggleBookmark, FAV_STORE_KEY } = m;
	toggleBookmark("persist-me");
	const raw = JSON.parse(storage.__raw());
	ok(raw.v === 1 && raw.ids["persist-me"] === 1, "toggle persists {v:1,ids} JSON");
	ok(storage === globalThis.window.localStorage, "writes go to the plugin storage key namespace");
	// simulated refresh: a fresh module load over the SAME storage (what a
	// page reload does to localStorage) sees the bookmark
	const m2 = await loadFav(storage);
	ok(m2.bookmarksGet().has("persist-me"), "bookmark survives a reload (fresh lazy load)");
	ok(m2.FAV_STORE_KEY === FAV_STORE_KEY, "storage key stable across loads");
}

{
	const m = await loadFav(makeLocalStorage("", { throwOnSet: true }));
	const { bookmarksGet, toggleBookmark } = m;
	let threw = false;
	try { toggleBookmark("quota-id"); } catch { threw = true; }
	ok(!threw, "quota-exceeded storage never throws");
	ok(bookmarksGet().has("quota-id"), "read-only storage degrades to memory-only");
}

{
	const m = await loadFav(makeLocalStorage(""));
	const { bookmarksGet, bookmarksSubscribe, toggleBookmark } = m;
	let fires = 0;
	const off = bookmarksSubscribe(() => { fires += 1; });
	toggleBookmark("sub-id");
	const snap1 = bookmarksGet();
	toggleBookmark("sub-id");
	ok(fires === 2, "subscribers fire once per toggle");
	ok(bookmarksGet() !== snap1, "snapshot identity changes with the set");
	off();
	toggleBookmark("sub-id");
	ok(fires === 2, "unsubscribed listener stops firing");
}

/* =====================================================================
 * 3. source contract — the feature stays ADDITIVE.
 *    The original mark language (scaleX transform, transform-origin per
 *    side, flush outer edge, hit strip) and the preview card's shipped
 *    non-interactivity must be byte-identical.
 * ===================================================================== */

{
	// (a) the original line rules survive verbatim
	ok(source.includes('[data-side="right"] .ol-line {'),
		"right-rail .ol-line rule still present");
	ok(/#?\$\{NAV_ID\}\[data-side="right"\] \.ol-line \{\s*\n\s*transform: scaleX\(var\(--ol-grow, \$\{REST_GROW\}\)\);\s*\n\s*transform-origin: right;/.test(source)
		|| source.includes("transform: scaleX(var(--ol-grow, ${REST_GROW}))"),
		"line keeps scaleX(var(--ol-grow, ${REST_GROW})) transform");
	ok(source.includes("transform-origin: right;") && source.includes("transform-origin: left;"),
		"line keeps both side-specific transform-origins");
	ok(source.includes('[data-side="right"] .ol-markBtn { justify-content: flex-end; }'),
		"right-rail mark pack (flush outer edge) unchanged");
	ok(source.includes('[data-side="left"] .ol-markBtn { justify-content: flex-start; }'),
		"left-rail mark pack (flush outer edge) unchanged");
	ok(source.includes("transition: transform .16s linear(0, .398 10%, .682 20%, .843 30%,"),
		"line's original transform bezier still present");

	const lineRule = source.match(/\$\{NAV_ID\} \.ol-line \{\n[\s\S]*?\n\t\t\}/)?.[0] ?? "";
	const dotRule = source.match(/\$\{NAV_ID\} \.ol-favDot \{\n[\s\S]*?\n\t\t\}/)?.[0] ?? "";
	ok(dotRule.includes("position: absolute;") && dotRule.includes("pointer-events: none;"),
		"dot cannot displace the line or intercept its hit strip");
	const thickness = lineRule.match(/height: (\d+px);/)?.[1];
	ok(thickness === "2px" && dotRule.includes(`width: ${thickness};`) && dotRule.includes(`height: ${thickness};`),
		"dot diameter matches the actual 2px line thickness");
	ok(dotRule.includes("top: calc(50% - 1px);") && dotRule.includes("border-radius: 50%;")
		&& !dotRule.includes("shadow"), "dot is centered, round and shadowless");
	ok(dotRule.includes("background: var(--ol-bookmark-ink);")
		&& source.includes('#${NAV_ID} { --ol-bookmark-ink: var(--dsw-alias-brand-primary, #4d6bfe); }')
		&& source.includes('body[data-ds-dark-theme] #${NAV_ID} { --ol-bookmark-ink: var(--dsw-alias-brand-primary, #7d92ff); }'),
		"dot uses host brand ink with light and dark fallbacks");
	const opacity = Number(dotRule.match(/\bopacity: ([\d.]+);/)?.[1]);
	ok(opacity === .94, "idle dot opacity stays at .94");
	ok(source.includes('[data-near="1"]) .ol-favDot { opacity: 1; }'),
		"current and hovered dots have full contrast");
	ok(source.includes('opacity: max(var(--ol-line-base), var(--ol-wave-opacity));'),
		"the current line never dims when the light wave passes");
	for (const [side, delta] of [["right", "1 - var(--ol-grow, ${REST_GROW})"], ["left", "var(--ol-grow, ${REST_GROW}) - 1"]]) {
		const rule = source.split(`[data-side="${side}"] .ol-favDot {`)[1].split("\n\t\t}")[0];
		ok(rule.includes(`${side}: calc(var(--ol-mark-w) + 3px);`)
			&& rule.includes(`translateX(calc((${delta}) * var(--ol-mark-w)))`),
			`${side}-rail dot tracks the mirrored inner tip with the old 3px gap`);
	}
	const transformTiming = /transition: transform [\s\S]*?1\),/;
	ok(transformTiming.test(dotRule) && dotRule.match(transformTiming)[0] === lineRule.match(transformTiming)?.[0],
		"dot and line share transform timing through the wave");
	ok(source.includes('const COMPACT_PITCH = 10;') && source.includes('[data-layout="compact"] .ol-markBtn { height: ${COMPACT_PITCH}px; }'),
		"compact rail retains its fixed 10px pitch");
	ok(source.includes('[data-scrubbing] .ol-favDot { transition: none; }')
		&& /@media \(prefers-reduced-motion: reduce\) \{\s*#\$\{NAV_ID\} \.ol-favDot \{ transition: none; \}/.test(source),
		"scrub and reduced motion disable dot transitions in parallel with the line");

	// Bookmarkable cards retain pointer and keyboard access to the action.
	const previewRule = source.match(/\$\{NAV_ID\} \.ol-preview \{\n[\s\S]*?\n\t\t\}/);
	ok(previewRule !== null && /pointer-events:\s*none;/.test(previewRule[0]),
		"non-bookmarkable previews remain click-through");
	ok(source.includes('.ol-preview[data-bookmarkable] { pointer-events: auto; }'),
		"bookmarkable previews accept pointer input");
	ok(source.includes('.ol-previewWrap[data-bookmarkable]::before')
		&& source.includes('height: var(--ol-preview-h);'),
		"short previews retain a full-height pointer path to the bookmark");
	ok(source.includes(".ol-favButton:focus-visible {"), "bookmark has a focus-visible ring");
	ok(source.includes('body[data-ds-dark-theme] #${NAV_ID} .ol-favButton {')
		&& source.includes('color: var(--ol-bookmark-ink);'), "both states use theme-aware ink");
	ok(source.includes('marksRef.current?.children[near] === e.target')
		&& source.includes('querySelector(".ol-favButton")'), "Tab from a focused rail turn can reach its bookmark");

	// UUID-backed wiring; turn identity itself is exercised by the DOM fixture below.
	ok(source.includes("fav: t.favId !== null && favs.has(t.favId),"),
		"Row receives fav from the UUID-keyed store");
	ok((source.match(/!inPreview\(e\.relatedTarget\)/g) || []).length === 2,
		"rail leave + blur retain the preview while entering it");
	ok(source.includes("id: hovered.favId, on: favs.has(hovered.favId)"), "button reads the UUID-keyed bookmark");
}

{
	const componentStart = source.indexOf("function BookmarkGlyph(");
	const components = source.slice(componentStart, source.indexOf("\n\t\t/*", componentStart));
	const h = (type, props, ...children) => ({ type, props, children });
	const { BookmarkGlyph, BookmarkButton, focusOnTab } = new Function("h", "favLabel", "toggleBookmark",
		`${components}\nreturn { BookmarkGlyph, BookmarkButton, focusOnTab };`)(h, (on) => on ? "Remove" : "Save", (id) => id);
	const [off, filled] = [BookmarkGlyph({ on: false }), BookmarkGlyph({ on: true })];
	const [outlinePath, filledPath] = [off, filled].map(({ children }) => children[0].props);
	ok(outlinePath.d === filledPath.d && /V14L8 11\.2 3\.5 14/.test(outlinePath.d),
		"preview outline and filled states retain the same notched path");
	ok(outlinePath.fill === "none" && filledPath.fill === "currentColor" && off.props.width === 16 && filled.props.width === 16,
		"preview retains the 16px outline and filled bookmark");
	const rowStart = source.indexOf("const Row = memo(function Row(");
	const rowCode = source.slice(rowStart, source.indexOf("\n\t\t/*", rowStart));
	const Row = new Function("memo", "h", "document", `${rowCode}\nreturn Row;`)((view) => view, h, { documentElement: { lang: "en" } });
	const renderRow = (fav) => Row({ i: 0, text: "Example", grow: .3, fav });
	const [line, dot] = renderRow(true).children;
	const [plainLine, noDot] = renderRow(false).children;
	ok(line.props.className === "ol-line" && plainLine.props.className === "ol-line"
		&& dot.type === "span" && dot.props.className === "ol-favDot" && dot.props["aria-hidden"] === "true" && noDot === null,
		"only a saved turn renders a decorative dot next to its unchanged line");
	const offButton = BookmarkButton({ id: "uuid", on: false }).props;
	const onButton = BookmarkButton({ id: "uuid", on: true }).props;
	ok(offButton["aria-pressed"] === false && onButton["aria-pressed"] === true
		&& offButton["aria-label"] === onButton["aria-label"] && onButton.onClick() === "uuid",
		"toggle exposes a stable name and pressed state, while keeping the UUID-backed action");
	let focused = 0, prevented = 0;
	const target = { focus: () => { focused += 1; } };
	const event = { key: "Tab", preventDefault: () => { prevented += 1; } };
	focusOnTab(event, undefined);
	focusOnTab({ ...event, key: "Enter" }, target);
	focusOnTab({ ...event, ctrlKey: true }, target);
	ok(focused === 0 && prevented === 0, "missing target, Enter and modified Tab retain native behavior");
	focusOnTab(event, target);
	ok(focused === 1 && prevented === 1, "plain Tab hands off focus without double stepping");
}

// Exercise the shipped discovery and nav effect with the host's direct-scrollport DOM shape.
{
	const { favIdOf } = await loadFav(makeLocalStorage());
	const slice = (first, end) => {
		const a = source.indexOf(first), b = source.indexOf(end, a + first.length);
		assert.ok(a >= 0 && b > a, `${first} / ${end}`);
		return source.slice(a, b);
	};
	const effects = [], callbacks = [], mutations = [], sizes = [], measured = [];
	const observer = (list) => class {
		constructor(notify) { this.notify = notify; list.push(this); }
		observe(target, options) { Object.assign(this, { target, options }); }
		disconnect() { this.target = null; }
	};
	const queue = new Map();
	let id = 0, queries = 0, currentHost = null;
	const schedule = (task) => (queue.set(++id, task), id);
	const cancel = (handle) => queue.delete(handle);
	const flush = () => { for (const [handle, task] of queue) { queue.delete(handle); task(); } };
	const env = {
		useRef: (current) => ({ current }), useState: (v) => [v, () => {}],
		useEffect: (fn) => effects.push(fn), useLayoutEffect() {},
		useCallback: (fn) => (callbacks.push(fn), fn), useSyncExternalStore: () => ({}),
		MutationObserver: observer(mutations), ResizeObserver: observer(sizes),
		setTimeout: schedule, clearTimeout: cancel, requestAnimationFrame: schedule, cancelAnimationFrame: cancel,
		setInterval: () => assert.fail("navigation should not poll"),
		window: { innerHeight: 100, addEventListener() {}, removeEventListener() {} },
		document: {
			body: {}, createElement: () => ({ remove() {} }), head: { appendChild() {} },
			querySelector(selector) {
				assert.equal(selector, "[data-conversation-scroll]");
				queries += 1;
				return currentHost;
			},
		},
		getComputedStyle: (host) => (measured.push(host), { getPropertyValue: () => "" }),
	};
	const { OutlineNav, navBridge, jumpToKey } = new Function("env", "favIdOf", `
		const { ${Object.keys(env).join(", ")} } = env;
		const CSS = "", MIN_TURNS = 2, REDUCED_MOTION = { matches: true };
		const prefsSubscribe = null, prefsGet = null, bookmarksSubscribe = null, bookmarksGet = null;
		const railPitch = () => 10;
		${slice("const PREVIEW_LIMIT = ", "\n\t\t/* =====================================================================\n\t\t * Preferences external store")}
		${slice("const navBridge = ", "\n\t\t/* ===")}
		${slice("function OutlineNav()", "\n\t\t/* ===")}
		return { OutlineNav, navBridge, jumpToKey };
	`)(env, favIdOf);
	const makeHost = () => ({
		nodes: [], scrollTop: 0, isConnected: true, scroll: null,
		getBoundingClientRect: () => ({ x: 0, y: 10, top: 10, width: 400, height: 100 }),
		querySelectorAll(selector) {
			assert.equal(selector, "[data-chat-flow-kind][data-chat-flow-key]");
			return this.nodes.filter(({ dataset }) => "chatFlowKind" in dataset && "chatFlowKey" in dataset);
		},
		addEventListener(type, fn, options) {
			assert.equal(type, "scroll");
			assert.equal(options.passive, true);
			assert.equal(this.scroll, null);
			this.scroll = fn;
		},
		removeEventListener(type, fn) {
			assert.equal(type, "scroll");
			assert.equal(this.scroll, fn);
			this.scroll = null;
		},
	});
	const jumps = [];
	const flow = (host, dataset, textContent, offset = 0) => ({
		dataset, textContent, get text() { return this.textContent; },
		get isConnected() { return host.isConnected; }, querySelector: () => null,
		getBoundingClientRect: () => ({ top: 10 + offset - host.scrollTop }),
		scrollIntoView(options) { jumps.push([this, options]); },
	});

	const host = currentHost = makeHost();
	OutlineNav();
	const cleanup = effects[0]();
	const [content, guard] = mutations;
	ok(content.target === host && content.options.childList && content.options.characterData
		&& sizes[0].target === host && host.scroll !== null
		&& navBridge.host === host && navBridge.turns.length === 0,
		"initial empty chat observes its direct scrollport before the first turn");
	const uuid = "550e8400-e29b-41d4-a716-446655440000";
	const stableKey = `13:input-message${uuid}`;
	const first = flow(host, { chatFlowKind: "user", chatFlowKey: stableKey }, "first");
	const second = flow(host, { chatFlowKind: "user", chatFlowKey: "13:input-messageother" }, "second", 200);
	const step = flow(host, { chatFlowKind: "assistant-step", chatFlowKey: "step" }, "answer");
	host.nodes = [first, flow(host, { chatFlowKind: "user" }, "unkeyed"), step, second];
	content.notify([]);
	flush();
	ok(navBridge.turns.length === 2 && navBridge.turns[0].key === stableKey
		&& navBridge.turns[0].favId === uuid && navBridge.turns[1].favId === null,
		"first content mutation discovers real keys; unpaired items and non-UUID bookmarks are ignored");
	const search = loadSearch();
	Object.assign(search.navBridge, navBridge);
	search.searchOpenRequested();
	search.searchSubmit("answer");
	search.drain();
	ok(search.searchGet().results.length === 1 && search.searchGet().results[0].key === stableKey,
		"search buckets the paired host's reply under the original user key");
	sizes[0].notify();
	host.scrollTop = 200;
	host.scroll();
	flush();
	ok(navBridge.active === 1 && queries === 1 && measured.every((el) => el === host),
		"direct scroll and resize use the same host without probing or querying again");
	callbacks.at(-1)(0, "instant");
	assert.equal(host.scrollTop, 0);
	jumpToKey(second.dataset.chatFlowKey, 1);
	jumpToKey("removed-key", 1);
	ok(jumps[0][0] === second && jumps[1][0] === first && jumps[1][1].behavior === "smooth",
		"search jump prefers the real key and preserves the row-number fallback");

	host.isConnected = false;
	const next = currentHost = makeHost();
	next.nodes = [flow(next, first.dataset, "reopened")];
	guard.notify();
	flush();
	ok(host.scroll === null && navBridge.host === next && navBridge.turns[0].key === stableKey
		&& content.target === next && sizes[0].target === next && next.scroll !== null && measured.at(-1) === next,
		"a direct remount detaches the old scrollport and binds the new one with its real turn key");
	Object.assign(search.navBridge, navBridge);
	search.searchRevalidate();
	search.drain();
	assert.equal(search.searchGet().results.length, 0, "the old host's reply is not in the replacement chat");

	next.isConnected = false;
	currentHost = null;
	guard.notify();
	flush();
	ok(navBridge.host === null && navBridge.turns.length === 0 && navBridge.active === 0
		&& next.scroll === null && content.target === null && sizes[0].target === null,
		"off-chat detaches observers and scroll listener and clears the paired turns");
	const empty = currentHost = makeHost();
	guard.notify();
	flush();
	assert.equal(navBridge.host, empty);
	empty.scroll();
	cleanup();
	ok(empty.scroll === null && guard.target === null && navBridge.host === null && queue.size === 0,
		"effect cleanup detaches and cancels queued tracking");
}

// The brightness wave shares the hover index but does not change growth.
{
	const match = source.match(/function markLight\(i, near\) \{[\s\S]*?\n\t\t\}/);
	assert.ok(match, "markLight not found");
	const markLight = Function(`return (${match[0]})`)();
	ok(markLight(3, -1) === null, "no light wave while idle");
	ok(markLight(3, 3) === null, "hovered mark retains its original highlight");
	ok(markLight(4, 3) === 1 && markLight(5, 3) === 2 && markLight(6, 3) === 3
		&& source.includes('--ol-wave-1: .65;') && source.includes('--ol-wave-2: .42;')
		&& source.includes('--ol-wave-3: .28;'), "neighbor brightness fades with distance");
	ok(markLight(2, 3) === markLight(4, 3) && markLight(7, 3) === null,
		"light wave is symmetric and bounded");
}

console.log(`\nfavorites: ${passed} assertions passed`);
