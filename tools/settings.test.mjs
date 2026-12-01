import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const source = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
const schema = readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
const patch = readFileSync(new URL("../cordis.yml", import.meta.url), "utf8");
const line = (name) => {
	const match = source.match(new RegExp(`const ${name}\\s*=.*?;`));
	assert.ok(match, `${name} definition exists`);
	return match[0];
};
const defaults = source.match(/const DEFAULTS = \{[\s\S]*?\n\s*\};/)[0];
const clamp = source.match(/const clampNum = [\s\S]*?\n\s*\);/)[0];
const functions = source.slice(source.indexOf("function prefsFrom("), source.indexOf("/* ===== favorites (turn bookmarks)"));
const build = new Function(`${["COMPACT_PITCH", "COMPACT_RAIL_MAX", "LOOSE_PITCH", "LOOSE_RAIL_MAX", "PITCH_MIN",
	"MARK_LINE_W", "PREVIEW_GAP", "FROST_PRESETS", "LIQUID_PRESETS"].map(line).join("\n")}
${defaults}
${["SIDES", "MATERIALS", "LAYOUTS", "T_MIN", "LIQUID_T_MIN"].map(line).join("\n")}
${clamp}
${functions}
return { prefsFrom, railPitch, railMaxFor, glassStyle, previewWidth, FROST_PRESETS, LIQUID_PRESETS };`);
const { prefsFrom, railPitch, railMaxFor, glassStyle, previewWidth, FROST_PRESETS, LIQUID_PRESETS } = build();
const ready = (value) => prefsFrom({ status: "ready", value });
const standardFrost = { "--ol-veil": "20%", "--ol-blur": "14px" };
for (const [caseName, cfg] of [
	["before first snapshot", prefsFrom()],
	["missing snapshot", prefsFrom(null)],
	["pending config", prefsFrom({ status: "loading", value: { material: "native" } })],
	["unavailable config", prefsFrom({ status: "unavailable" })],
	["read-only without a resolved value", prefsFrom({ status: "ready", writable: false })],
	["missing config value", ready(undefined)],
	["no override", ready({})],
	["invalid material", ready({ material: "bad" })],
]) {
	assert.equal(cfg.material, "frost", caseName);
	assert.equal(cfg.frostTransparency, 80, caseName);
	assert.equal(cfg.frostBlur, 6, caseName);
	assert.deepEqual(glassStyle(cfg), standardFrost, caseName);
}
for (const material of ["native", "frost", "liquid"]) {
	const saved = Object.freeze({ material });
	assert.equal(ready(saved).material, material);
}
assert.deepEqual(glassStyle(ready({ material: "frost" })), standardFrost);
const legacy = Object.freeze({ ...prefsFrom(), material: "none", pitch: 31,
	frostTransparency: 83, frostBlur: 9, liquidTransparency: 92, liquidBlur: 3 });
assert.deepEqual(ready(legacy), { ...legacy, material: "native" });
assert.equal(legacy.material, "none");
assert.deepEqual(glassStyle(ready(legacy)), {});
assert.deepEqual(glassStyle(ready({ material: "native" })), {});
assert.deepEqual(FROST_PRESETS, [["airy", 85, 3], ["standard", 80, 6], ["misty", 55, 18]]);
assert.deepEqual(LIQUID_PRESETS, [["airy", 95, 2], ["standard", 75, 4], ["misty", 65, 12]]);
for (const [, frostTransparency, frostBlur] of FROST_PRESETS) {
	assert.deepEqual(glassStyle(ready({ material: "frost", frostTransparency, frostBlur })), {
		"--ol-veil": `${100 - frostTransparency}%`, "--ol-blur": `${frostBlur + 8}px`,
	});
}
for (const [, liquidTransparency, liquidBlur] of LIQUID_PRESETS) {
	assert.deepEqual(glassStyle(ready({ material: "liquid", liquidTransparency, liquidBlur })), {
		"--ol-veil": `${100 - liquidTransparency}%`, "--ol-blur": `${liquidBlur}px`,
	});
}
assert.deepEqual(glassStyle(ready({ material: "frost", frostTransparency: 81, frostBlur: 7 })), {
	"--ol-veil": "19%", "--ol-blur": "15px",
});
assert.match(schema, /material: z\.union\(\["native", "frost", "liquid", "none"\]\)\.default\("frost"\)/);
assert.match(schema, /settings\.configure\(\{ auto: false \}/);
assert.match(schema, /frostTransparency: z\.number\(\)\.default\(80\)/);
assert.match(schema, /frostBlur: z\.number\(\)\.default\(6\)/);
assert.match(patch, /material: frost\b/);
assert.match(patch, /frostTransparency: 80\b/);
assert.match(patch, /frostBlur: 6\b/);
assert.equal(previewWidth(1280, 12), 300);
assert.equal(previewWidth(240, 12), 190);
assert.equal(previewWidth(500, 380), 82);
assert.equal(previewWidth(500, 490), 0);

const previewRule = source.split("\n\t\t#${NAV_ID} .ol-preview {\n")[1].split("\n\t\t}")[0];
assert.match(previewRule, /overflow: hidden;/);
assert.match(previewRule, /border-radius: 18\.4px;\s*corner-shape: superellipse\(1\.5\);/);
const rimRule = source.split("#${NAV_ID} .ol-preview::after {")[1].split("\n\t\t}")[0];
assert.match(rimRule, /inset: 0;\s*border-radius: inherit;\s*corner-shape: inherit;/);
const nativeRule = source.split('[data-material="native"] .ol-preview,')[1].split("\n\t\t}")[0];
assert.match(nativeRule, /\.ol-searchOverlay\[data-material="native"\] \{/);
assert.match(nativeRule, /linear-gradient\(color-mix\(in srgb, var\(--ol-native-fill\) 98%, transparent\),\s*color-mix\(in srgb, var\(--ol-native-fill\) 94%, transparent\)\)/);
assert.doesNotMatch(nativeRule, /filter:/);
assert.match(source, /\[data-material="frost"\] \.ol-preview \{[^}]*--ol-glass-veil: calc\(var\(--ol-veil, 20%\) \+ 16%\);[^}]*--ol-glass-filter: blur\(var\(--ol-blur, 14px\)\) saturate\(1\.15\);/);
assert.match(source, /\[data-material="liquid"\], \[data-material="frost"\]\) \.ol-preview::before \{[^}]*inset: -24px;[^}]*backdrop-filter: var\(--ol-glass-filter\);/);
assert.match(source, /const rail = h\("div", \{\s*id: NAV_ID,[\s\S]*?"data-material": cfg\.material,[\s\S]*?\.\.\.glassStyle\(cfg\)/);
const searchCss = new Function(`${source.match(/const SEARCH_CSS = \[[\s\S]*?\]\.join\("\\n"\);/)[0]}\nreturn SEARCH_CSS;`)();
assert.match(searchCss, /\.ol-searchOverlay\[data-material="frost"\]::before \{[^}]*inset: -28px;[^}]*background: color-mix\(in srgb, var\(--ol-glass-base\) calc\(var\(--ol-veil, 20%\) \+ 16%\), transparent\);[^}]*backdrop-filter: blur\(var\(--ol-blur, 14px\)\) saturate\(1\.15\);/);
assert.match(source, /className: "ol-searchOverlay",[^}]*"data-material": cfg\.material,[^}]*style: glassStyle\(cfg\)/);

// An alpha animation on a filter's ancestor can cut it off from the transcript
// for the whole animation, even at .999 opacity. Test the selected keyframes,
// not merely the presence of backdrop-filter (which still computes in that case).
const keyframes = (css, name) => {
	const rule = css.match(new RegExp(`@keyframes ${name} \\{\\s*from \\{([^}]*)\\}\\s*to \\{([^}]*)\\}\\s*\\}`));
	assert.ok(rule, `${name} keyframes exist`);
	return rule.slice(1).map((step) => step.trim());
};
assert.match(previewRule, /animation: var\(--ol-preview-enter, ol-preview-enter\) \.12s/);
assert.match(source, /\[data-material="liquid"\], \[data-material="frost"\]\) \.ol-preview \{\s*--ol-preview-enter: ol-preview-glass-enter;/);
assert.deepEqual(keyframes(source, "ol-preview-glass-enter"), [
	"transform: translateX(var(--ol-preview-enter-x, 4px));", "transform: translateX(0);",
]);
assert.match(source, /\[data-side="left"\] \.ol-preview \{\s*left: var\(--ol-preview-offset\);\s*--ol-preview-enter-x: -4px;/);
assert.match(keyframes(source, "ol-preview-enter")[0], /opacity: 0;/, "native preview still fades in");
assert.match(source, /#\$\{NAV_ID\}:where\(\[data-material="native"\]\),\s*#\$\{NAV_ID\}:where\(\[data-material="frost"\], \[data-material="liquid"\]\) \.ol-marks \{\s*animation: ol-enter/);
const railCss = source.slice(source.indexOf("const CSS = `"), source.indexOf("${SEARCH_CSS}")).replaceAll("${NAV_ID}", "rail");
const railRoot = railCss.split("#rail {")[1].split("\n\t\t}")[0];
const previewWrap = railCss.split("#rail .ol-previewWrap {")[1].split("\n\t\t}")[0];
assert.doesNotMatch(railRoot, /animation:|will-change:|opacity:/);
assert.doesNotMatch(previewWrap, /animation:|opacity:|will-change:[^;]*(?:opacity|filter)/);
const reducedRail = /@media \(prefers-reduced-motion: reduce\) \{\s*#rail, #rail \.ol-marks,[^{}]*\.ol-previewWrap,[^{}]*\.ol-preview \{ transition: none; animation: none; \}/;
assert.ok(railCss.search(reducedRail) > railCss.indexOf(previewRule), "reduced-motion overrides follow the preview motion rules");
assert.match(searchCss, /\.ol-searchOverlay:is\(\[data-material="frost"\], \[data-material="liquid"\]\) \{\s*--ol-search-enter: ol-search-glass-enter;\s*--ol-search-exit: ol-search-glass-exit;/);
assert.match(searchCss, /animation: var\(--ol-search-enter, ol-search-enter\) \.18s/);
assert.match(searchCss, /\[data-exiting\] \{\s*animation: var\(--ol-search-exit, ol-search-exit\) \.12s[^;]*;\s*pointer-events: none;/);
assert.deepEqual(keyframes(searchCss, "ol-search-glass-enter"), [
	"transform: translateX(-50%) scale(.92);", "transform: translateX(-50%) scale(1);",
]);
assert.deepEqual(keyframes(searchCss, "ol-search-glass-exit"), [
	"transform: translateX(-50%) scale(1);", "transform: translateX(-50%) scale(.96);",
]);
assert.match(keyframes(searchCss, "ol-search-enter")[0], /opacity: 0;/, "native search still fades in");
assert.match(keyframes(searchCss, "ol-search-exit")[1], /opacity: 0;/, "native search still fades out");
assert.match(searchCss, /@media \(prefers-reduced-motion: reduce\) \{\s*\.ol-searchOverlay,[^{}]*\{\s*animation: none !important; transition: none !important;/);

// Exercise the actual entry handler with no scheduler: only a fresh glass
// hover can read the rail and select a mark synchronously.
const pointerEnter = new Function("{ cfg, near, scrubbingRef, wheelIdxRef, marksRef, rowAt, setNear }",
	`${source.match(/const onMarksPointerEnter = [\s\S]*?\n\t\t\t\};/)[0]}\nreturn onMarksPointerEnter;`);
const rail = {};
function firstHover({ cfg = prefsFrom(), near = -1, scrubbing = false, wheel = -1, pointerType = "mouse", idx = 4 } = {}) {
	const writes = [], reads = [];
	pointerEnter({ cfg, near, scrubbingRef: { current: scrubbing }, wheelIdxRef: { current: wheel },
		marksRef: { current: rail }, rowAt: (element, y) => { reads.push([element, y]); return idx; },
		setNear: (n) => writes.push(n),
	})({ pointerType, clientY: 42 });
	return { reads, writes };
}
assert.deepEqual(firstHover(), { reads: [[rail, 42]], writes: [4] }, "fallback frost can open before prefs resolve");
assert.deepEqual(firstHover({ cfg: ready({ material: "liquid" }), pointerType: "pen" }), { reads: [[rail, 42]], writes: [4] });
assert.deepEqual(firstHover({ idx: -1 }), { reads: [[rail, 42]], writes: [] });
for (const state of [{ cfg: ready({ material: "native" }) }, { pointerType: "touch" }, { near: 2 }, { scrubbing: true }, { wheel: 1 }]) {
	assert.deepEqual(firstHover(state), { reads: [], writes: [] });
}
assert.match(source, /onPointerEnter: onMarksPointerEnter/);
assert.match(source, /moveRafRef\.current = requestAnimationFrame\(applyPointerMove\);/, "sweeps remain coalesced");
assert.match(source, /useLayoutEffect\(\(\) => \{\s*const root = rootRef\.current;[\s\S]*?setPreviewTop\(previewTopFor\(root, btn\)\);\s*\}, \[near, pitch, turns, geo, railUp\]\);/);
assert.match(source, /hovered !== undefined && previewTop !== null\s*\? h\("div", \{\s*className: "ol-previewWrap"/);
console.log("outline glass: transform-only glass motion, native fades, reduced motion, cold hover and placement passed");

const options = source.match(/label: t\("materialLabel"\), value: p\.material,\s*options: ([^\n]+),/)[1];
const copy = new Function(`${source.match(/const COPY = \{[\s\S]*?\n\t\t\};/)[0]}\nreturn COPY;`)();
const materialOptions = new Function("t", `return ${options};`);
assert.deepEqual(materialOptions((key) => copy.en[key]), [["native", "Native"], ["frost", "Frosted"], ["liquid", "Liquid"]]);
assert.deepEqual(materialOptions((key) => copy.zh[key]), [["native", "原生"], ["frost", "毛玻璃"], ["liquid", "液态玻璃"]]);
assert.doesNotMatch(source, /matNone|data-material=\\?"none/);
const saved = prefsFrom({ status: "ready", value: { side: "left", material: "liquid", layout: "loose", narrow: "hide" } });
assert.equal(saved.side, "left");
assert.equal(saved.material, "liquid");
assert.equal(saved.narrow, "hide");
assert.equal(prefsFrom().narrow, "show");
const railVisibility = new Function("turns", "geo", "cfg", `${["MIN_TURNS", "NARROW_MAX", "showing", "columnNarrow", "railUp"].map(line).join("\n")}
return railUp;`);
assert.equal(railVisibility([1, 2], { colW: 899 }, prefsFrom()), true);
assert.equal(railVisibility([1, 2], { colW: 900 }, saved), false);
assert.equal(railVisibility([1, 2], { colW: 901 }, saved), true);
assert.equal(railVisibility([1], { colW: 901 }, saved), false);
assert.equal(railVisibility([1, 2], null, prefsFrom()), false);
assert.match(source, /if \(!railUp\) return null;\s*\/\* Rail geometry/);
assert.doesNotMatch(source, /ol-narrowSwitch|ol-narrowHide|writeNarrow/);
assert.match(source, /role: "switch",\s*"aria-label": t\("narrowLabel"\), "aria-checked": p.narrow === "show"/);
assert.equal([...source.matchAll(/set\("narrow"\)/g)].length, 1);
assert.match(source, /navBridge\.turns = next;[\s\S]*?if \(!railUp\) return null;/);
assert.match(source, /id: "outline-search", order: 21 \}, OutlineSearch/);
assert.equal(railPitch(saved), 30);
assert.equal(railPitch(prefsFrom({ status: "ready", value: { layout: "compact" } })), 10);
assert.equal(railPitch(prefsFrom({ status: "ready", value: { layout: "custom", pitch: 23 } })), 23);
assert.equal(railPitch(prefsFrom({ status: "ready", value: { layout: "custom", pitch: 99 } })), 36);
assert.equal(railPitch(prefsFrom({ status: "ready", value: { layout: "custom", pitch: 2 } })), 10);
assert.equal(railPitch(prefsFrom({ status: "ready", value: { layout: "custom", pitch: "bad" } })), 20);
assert.equal(railMaxFor("compact", 10), 420);
assert.equal(railMaxFor("loose", 30), 640);
assert.equal(railMaxFor("custom", 20), 530);
assert.match(source, /data-layout="custom"\] \.ol-markBtn \{ height: var\(--ol-pitch\)/);
assert.match(source, /const layout = cfg\.layout, side = cfg\.side, pitch = railPitch\(cfg\)/);
assert.match(source, /"--ol-pitch": `\$\{pitch\}px`/);
assert.match(schema, /z\.union\(\["compact", "loose", "custom"\]\)/);
assert.match(schema, /pitch: z\.number\(\)\.default\(20\)/);
assert.match(source, /options: \[\["left", t\("sideLeft"\)\], \["right", t\("sideRight"\)\]\]/);
assert.doesNotMatch(source, /ol-scale-fallback|typeof scope\.mutate/);
assert.match(source, /--dsw-alias-label-primary-foreground/);

// Invoke the shipped factory with the baseline platform modules and exercise
// settings callbacks without mounting the unrelated rail and search entries.
const SegmentedControl = Symbol("host SegmentedControl");
const effects = [], cleanups = [], notifications = [], warnings = [], writes = [];
const timers = new Map(), entries = new Map();
let nextTimer = 0, plugin;
const React = {
	createElement: (type, props, ...children) => ({ type, props, children }),
	memo: (fn) => fn,
	useId: () => "scale",
	useState: (initial) => [initial, () => {}],
	useRef: (current) => ({ current }),
	useCallback: (fn) => fn,
	useEffect: (effect) => { const off = effect(); if (off) cleanups.push(off); },
	useSyncExternalStore: (subscribe, getSnapshot) => {
		cleanups.push(subscribe(() => { notifications.push(getSnapshot()); }));
		return getSnapshot();
	},
};
const modules = new Map([["react", React], ["@deepseek-ai/dsh-client-ui-primitives", { SegmentedControl }]]);
new Function("window", "setTimeout", "clearTimeout", "console", source)({
	matchMedia: () => ({ matches: false }),
	__ModuleLoader__: { load: ({ factory }) => { plugin = factory((name) => {
		assert.ok(modules.has(name), `unexpected platform module: ${name}`);
		return modules.get(name);
	}); } },
}, (fn, delay) => {
	assert.equal(delay, 140);
	timers.set(++nextTimer, fn);
	return nextTimer;
}, (id) => timers.delete(id), { warn: (msg) => warnings.push(msg) });
function store(snapshot) {
	const listeners = new Set();
	return {
		listeners,
		getSnapshot() { return snapshot; },
		subscribe(l) { listeners.add(l); return () => listeners.delete(l); },
		publish(next) { snapshot = next; for (const l of listeners) l(); },
	};
}
const locale = store({ active: "en" });
const scope = store({ status: "loading", writable: false });
let rejectWrites = false;
const record = (write) => {
	writes.push(write);
	return rejectWrites ? Promise.reject(new Error("transport failed")) : Promise.resolve(true);
};
scope.set = (key, value) => record(["set", key, value]);
scope.mutate = (ops) => record(["mutate", ops]);
const bundleKey = "dsh-ui-outline", rowKey = "dsh-ui-outline#outline";
let injecting;
assert.deepEqual(plugin.inject, ["slots", "locale", "configForms"]);
plugin.apply({
	locale, configForms: { get: (ns) => { assert.equal(ns, "outline"); return scope; } },
	effect: (setup, label) => { if (label === "outline: settings projection") effects.push(setup()); },
	slots: {
		inject: (name, setup) => {
			injecting = name;
			const off = setup();
			effects.push(off); // The host ties slots.inject to its caller's effect scope.
			return off;
		},
		register: ({ name, key }, entry) => {
			assert.equal(name, injecting);
			assert.equal(name, key === bundleKey ? "plugins.bundle.config" : "plugins.row.config");
			entries.set(key, entry);
			return () => entries.delete(key);
		},
	},
});
assert.deepEqual([...entries.keys()], [bundleKey, rowKey]);
assert.equal(locale.listeners.size, 0, "locale is observed only while a view is mounted");
assert.equal(entries.get(rowKey)({ view: "summary" }), copy.en.description);
locale.publish({ active: "zh" });
assert.deepEqual(notifications, [copy.zh]);
assert.equal(entries.get(rowKey)({ view: "summary" }), copy.zh.description);
while (cleanups.length) cleanups.pop()();
assert.equal(locale.listeners.size, 0);
locale.publish({ active: "en" });

function* rendered(node) {
	if (node == null || typeof node !== "object") return;
	if (typeof node.type === "function") yield* rendered(node.type(node.props));
	else {
		yield node;
		for (const child of node.children) yield* rendered(child);
	}
}
const page = (key = bundleKey) => [...rendered(entries.get(key)({ view: "page" }))];
const control = (nodes, label) => nodes.find((n) => n.type === SegmentedControl && n.props.label === label).props;
const range = (nodes, label) => nodes.find((n) => n.type === "input" && n.props["aria-label"] === label).props;
const drag = (input, value) => input.onInput({ target: { value: String(value) } });
const flushTimers = () => { for (const [id, fn] of timers) { timers.delete(id); fn(); } };
const closePage = () => { while (cleanups.length) cleanups.pop()(); };
const loading = page();
assert.equal(control(loading, copy.en.materialLabel).value, "frost");
assert.equal(control(loading, copy.en.glassLabel).value, "standard");
assert.equal(control(loading, copy.en.materialLabel).disabled, true);
control(loading, copy.en.materialLabel).onChange("native");
assert.deepEqual(writes, []);
closePage();

const custom = { status: "ready", writable: true, value: { material: "frost", frostTransparency: 70, frostBlur: 9 } };
const airy = ["mutate", [{ op: "set", path: ["frostTransparency"], value: 85 }, { op: "set", path: ["frostBlur"], value: 3 }]];
scope.publish(custom);
const writable = page(rowKey);
const transparency = range(writable, copy.en.transparencyLabel);
assert.equal(control(writable, copy.en.glassLabel).value, "custom");
assert.equal(transparency.disabled, false);
drag(transparency, 75);
drag(range(writable, copy.en.blurLabel), 12);
assert.equal(timers.size, 2);
control(writable, copy.en.glassLabel).onChange("airy");
assert.equal(timers.size, 0);
assert.deepEqual(writes.splice(0), [airy], "one atomic write; no trailing scrub can override it");
closePage();

const readOnly = { ...custom, writable: false };
const delayed = page();
drag(range(delayed, copy.en.transparencyLabel), 60);
scope.publish(readOnly);
control(delayed, copy.en.glassLabel).onChange("airy");
control(delayed, copy.en.materialLabel).onChange("liquid");
flushTimers();
assert.deepEqual(writes, [], "writes already scheduled or captured by a stale render stay blocked");
closePage();
scope.publish({ ...readOnly, value: { material: "none" } });
const inherited = page();
assert.equal(control(inherited, copy.en.materialLabel).value, "native");
assert.equal(control(inherited, copy.en.materialLabel).disabled, true);
closePage();

scope.publish(custom);
const trailing = range(page(), copy.en.transparencyLabel);
drag(trailing, 60);
drag(trailing, 65);
assert.equal(timers.size, 1);
closePage();
assert.deepEqual(writes.splice(0), [["set", "frostTransparency", 65]], "unmount flushes the latest writable drag once");
assert.equal(timers.size, 0);
const refused = page();
rejectWrites = true;
control(refused, copy.en.glassLabel).onChange("airy");
control(refused, copy.en.materialLabel).onChange("native");
await Promise.resolve();
assert.deepEqual(writes.splice(0), [airy, ["set", "material", "native"]]);
assert.equal(warnings.length, 2, "both write paths handle a transport rejection without a fallback write");
closePage();
while (effects.length) effects.pop()();
assert.equal(scope.listeners.size, 0);
assert.equal(entries.size, 0);
console.log("outline settings: defaults, materials, rail geometry, native controls, atomic writes and settings lifecycle passed");
