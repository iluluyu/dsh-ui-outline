// Run from outline/: node tools/search-bench.mjs /path/to/baseline/lib/client.js
// Runs the actual search wiring and engine against synthetic text-node fixtures.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";

export const currentSource = fileURLToPath(new URL("../lib/client.js", import.meta.url));

export function loadSearch(path = currentSource, now = () => performance.now()) {
	const source = readFileSync(path, "utf8");
	const section = (from, to) => {
		const a = source.indexOf(from);
		const b = source.indexOf(to, a + from.length);
		assert.ok(a >= 0 && b > a, `missing markers: ${from} / ${to}`);
		return source.slice(a, b);
	};
	let id = 0;
	const timers = new Map();
	const schedule = (fn, delay = 0) => (timers.set(++id, { fn, delay }), id);
	const cancel = (key) => timers.delete(key);
	const navBridge = { turns: [], host: null, active: 0 };
	const document = {
		querySelector: () => navBridge.host,
		createTreeWalker(el) {
			let unread = true;
			return { nextNode() { if (!unread) return null; unread = false; return { nodeValue: el.text }; } };
		},
	};
	const load = new Function("navBridge", "document", "NodeFilter", "setTimeout", "clearTimeout",
		"requestIdleCallback", "cancelIdleCallback", "performance", `
		${section('const SEARCH_MAX_RESULTS = ', '/* Bilingual copy')}
		${section('const PREVIEW_LIMIT = ', '/** One turn for the rail:')}
		${section('const searchState = ', 'function OutlineNav()')}
		return { searchGet, searchSubscribe, searchOpenRequested, searchCloseRequested, searchSubmit,
			searchRevalidate, searchDisposeHard, normalizeSearchText, displaySearchText,
			parseQuery, planSatisfiable, matchFields, spansIn, pickSnippetField, buildSnippet, fieldSnippet,
			searchIndex, snippet };
	`);
	const api = load(navBridge, document, { SHOW_TEXT: 4 }, schedule, cancel,
		(fn) => schedule(fn), cancel, { now });
	const node = (kind, text) => ({
		dataset: { chatFlowKind: kind }, text, querySelector: () => null,
		get textContent() { return this.text; },
	});
	const install = (turns, active = turns.length - 1) => {
		const nodes = [];
		navBridge.turns = turns.map(([text, ...steps], i) => {
			const el = node("user", text);
			const stepNodes = steps.map((s) => node("assistant-step", s));
			nodes.push(el, ...stepNodes);
			return { key: String(i), el, text: api.snippet(el), response: stepNodes.map(api.snippet).filter(Boolean).at(-1) ?? "" };
		});
		navBridge.active = active;
		navBridge.host = { querySelectorAll: () => nodes };
		return nodes;
	};
	const step = () => {
		let choice;
		for (const pair of timers) {
			if (choice === undefined || pair[1].delay < choice[1].delay) choice = pair;
			if (pair[1].delay === 0) break;
		}
		if (choice === undefined) return false;
		timers.delete(choice[0]);
		choice[1].fn();
		return true;
	};
	const drain = () => {
		for (let n = 0; step(); n++) assert.ok(n < 10000, "search never became idle");
	};
	return { ...api, navBridge, install, step, drain };
}

function corpus(count, heavy) {
	const tags = ["settings", "integration", "layout", "network", "storage", "telemetry"];
	return Array.from({ length: count }, (_, i) => {
		const tag = tags[i % tags.length];
		const excerpt = ("INFO Reading " + tag + " configuration; reconciled entries " + i + ".\n").repeat(heavy ? 2800 : 17 + i % 31);
		const rare = i % 101 === 3 ? " WARN: socket_e772 retry exhausted." : "";
		const cjk = i % 13 === 6 ? "预览卡的高度需要更新。" : "继续检查预览框，下一步核实配置。";
		return [
			`请检查 ${tag} (${i}) 的更新，并确认本次改动。`,
			"Running diagnostics against requested inputs…", excerpt + rare,
			`Review (${i}): ${cjk} The ${tag} report is ready.`,
		];
	});
}

function sample(api, corpus, queries) {
	api.searchDisposeHard();
	api.install(corpus);
	const start = performance.now();
	api.searchOpenRequested();
	api.drain();
	const times = { cold: [performance.now() - start] };
	assert.equal(api.searchGet().indexed, corpus.length);
	for (const [label, q, total] of queries) {
		const prior = api.searchGet().results;
		const start = performance.now();
		let first = 0;
		const unsubscribe = api.searchSubscribe(() => {
			const results = api.searchGet().results;
			if (!first && results !== prior && results.length > 0) first = performance.now() - start;
		});
		api.searchSubmit(q);
		api.drain();
		unsubscribe();
		const view = api.searchGet();
		assert.equal(view.matchTotal, total, label);
		assert.equal(view.results.length, Math.min(total, 50), label);
		assert.equal(view.capped, total > 50, label);
		assert.ok(view.settled, label);
		times[label] = [performance.now() - start, first, JSON.stringify(view.results)];
	}
	return times;
}

function run(baseline) {
	const apis = [loadSearch(baseline), loadSearch()];
	const rounds = 15;
	console.log(`Node ${process.version}; ${rounds} paired samples, 3 warmups; milliseconds (median / p90)`);
	const scenarios = [["mixed", corpus(620, false), [
		["rare literal", "socket_e772", 7], ["common latest step", "report", 620],
		["cross-field + exclude", 'settings "report is ready" -socket_e772', 103],
		["CJK tolerant", "预览卡高度", 48],
	]], ["long logs", corpus(85, true), [
		["rare late log", "socket_e772", 1], ["common long log", '"reconciled entries"', 85],
		["common prompt", '"请检查"', 85], ["exclusions only", "-socket_e772", 84],
	]], ["dense repetitive output", Array.from({ length: 120 }, (_, i) => [
		`Inspect output ${i}`, `output ${i}: ` + "aaa aaaa aa ".repeat(22),
	]), [["dense overlapping clauses", "aa aaa aaaa", 120]]]];
	const stats = (xs) => {
		const s = xs.sort((a, b) => a - b);
		return `${s[Math.floor(s.length / 2)].toFixed(2)} / ${s[Math.ceil(s.length * 0.9) - 1].toFixed(2)}`;
	};
	for (const [name, records, queries] of scenarios) {
		const chars = records.flat().reduce((sum, part) => sum + part.length, 0);
		console.log(`\n${name}: ${records.length} turns, ${(chars / 2 ** 20).toFixed(2)} Mi UTF-16 units`);
		const data = [[], []];
		for (let i = -3; i < rounds; i++) {
			const startingWith = i & 1;
			const pair = [];
			for (const k of [startingWith, 1 - startingWith]) pair[k] = sample(apis[k], records, queries);
			for (const [label] of queries) assert.equal(pair[0][label][2], pair[1][label][2], `different rows: ${label}`);
			if (i >= 0) for (const k of [0, 1]) data[k].push(pair[k]);
		}
		for (const label of ["cold", ...queries.map(([label]) => label)]) {
			const columns = data.map((samples) => stats(samples.map((s) => s[label][0])));
			const first = label === "cold" ? "" : `; first publish ${data.map((samples) => stats(samples.map((s) => s[label][1]))).join(" → ")}`;
			console.log(`${label}: ${columns.join(" → ")}${first}`);
		}
	}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	if (!process.argv[2]) throw Error("Pass the path to an unchanged baseline lib/client.js");
	run(process.argv[2]);
}
