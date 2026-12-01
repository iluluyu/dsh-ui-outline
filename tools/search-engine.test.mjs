/**
 * Regression tests for the conversation-search engine.
 *
 * Load the shipped search engine and wiring from lib/client.js. The harness
 * substitutes a tiny DOM fixture and deterministic scheduler, not search logic.
 *
 * Usage: node tools/search-engine.test.mjs   (exit 1 on any failure)
 */
import { strict as assert } from "node:assert";
import { loadSearch } from "./search-bench.mjs";

const {
	normalizeSearchText, parseQuery, planSatisfiable,
	spansIn, matchFields, pickSnippetField, buildSnippet, fieldSnippet, displaySearchText,
} = loadSearch();

/* ---- helpers ------------------------------------------------------- */

const norm = normalizeSearchText;
const field = (role, text) => ({ role, text, norm: text });
const entry = (prompt, steps = []) => ({
	key: "k", n: 1,
	fields: [field("prompt", norm(prompt)), ...steps.map((s) => field("step", norm(s)))],
});
const hits = (prompt, steps, q) => matchFields(entry(prompt, steps).fields, parseQuery(q));
const plain = (snip) => (snip === null ? null : snip.segments.map((s) => s.t).join(""));

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

/* ---- normalization ------------------------------------------------- */

test("NFKC + full-width folding on both sides", () => {
	assert.equal(norm("ＡＢＣ　１２３"), "abc 123");
	assert.equal(hits("ｐｒｅｖｉｅｗ height", [], "PREVIEW"), true);
	assert.equal(hits("preview height", [], "ＰＲＥＶＩＥＷ"), true);
});

test("zero-width characters never break a match", () => {
	assert.equal(hits("预览卡高度", [], "预\u200B览卡高度"), true);
	assert.equal(norm("a\u200Bb\uFEFFc"), "abc");
});

test("idempotent and locale-independent casing", () => {
	for (const s of ["ＡＢＣ", "  mü  ", "预览 卡", "İstanbul"]) {
		assert.equal(norm(norm(s)), norm(s));
	}
	assert.equal(norm("I"), "i");
});

/* ---- query grammar ------------------------------------------------- */

test("phrase vs bare vs exclusion", () => {
	assert.deepEqual(parseQuery('"a b" -c').positives.map((c) => c.kind), ["phrase"]);
	assert.equal(hits("x a b y", [], '"a b"'), true);
	assert.equal(hits("x a y b", [], '"a b"'), false);
	assert.equal(hits("alpha beta", [], "alpha -beta"), false);
	assert.equal(hits("alpha gamma", [], "alpha -beta"), true);
	assert.equal(hits("alpha gamma", [], "-beta"), true);
	assert.equal(planSatisfiable(parseQuery("foo -foo")), false);
});

test("an unterminated quote consumes the rest instead of throwing", () => {
	assert.deepEqual(parseQuery('"unclosed tail').positives.map((c) => c.text), ["unclosed tail"]);
});

/* ---- CJK adjacency ------------------------------------------------- */

test("a CJK query tolerates up to two inserted characters (L+2 span)", () => {
	// L = 5 code points → a match window of at most 7 is accepted.
	assert.equal(hits("预览卡高度被裁掉一截", [], "预览卡高度"), true);   // 0 inserted
	assert.equal(hits("预览卡的高度被裁掉", [], "预览卡高度"), true);     // 1 inserted
	assert.equal(hits("预览卡的两高度被裁掉", [], "预览卡高度"), true);   // 2 inserted (boundary)
	assert.equal(hits("预览卡的两个高度被裁掉", [], "预览卡高度"), false); // 3 inserted → rejected
	assert.equal(hits("览卡预览高度", [], "预览卡高度"), false);         // reordered grams
});

test("repeated code points need distinct positions", () => {
	assert.equal(hits("哈哈哈哈", [], "哈哈哈"), true);
	assert.equal(hits("哈哈", [], "哈哈哈"), false);
});

test("CJK fallback sees late tolerant matches and exclusions after frequent starts", () => {
	const prefix = "预".repeat(5100);
	const text = prefix + "预览🙂卡的高度";
	const q = "预览卡高度";
	assert.equal(hits("prompt", [text], q), true);
	assert.equal(hits("prompt", [text], `-${q}`), false);
	assert.deepEqual(spansIn(text, parseQuery(q)), [{ start: prefix.length, end: text.length, clause: 0 }]);
	assert.deepEqual(spansIn(text + q, parseQuery(q)), [{ start: text.length, end: text.length + q.length, clause: 0 }]);
});

test("CJK fallback supports astral Han and never spreads across fields", () => {
	const han = String.fromCodePoint(0x30000);
	const q = `${han}高低`;
	assert.equal(parseQuery(q).positives[0].kind, "cjk");
	assert.equal(hits(`${han}🙂高低`, [], q), true);
	assert.equal(hits(`${han}🙂高`, ["低"], q), false);
	assert.equal(hits(`${han}🙂高低`, [], `"${q}"`), false);
});

test("CJK skipped-start pruning agrees with a bounded-window oracle", () => {
	const chars = ["甲", "乙", "𠮷", "🙂"];
	let rng = 0x543f21;
	const draw = (m) => ((rng = (Math.imul(1664525, rng) + 1013904223) >>> 0) >>> 8) % m;
	for (let k = 0; k < 1800; k++) {
		const needle = Array.from({ length: 3 + draw(5) }, () => chars[draw(3)]);
		const hay = Array.from({ length: 7 + draw(60) }, () => chars[draw(4)]);
		const q = needle.join("");
		const text = hay.join("");
		const exact = [];
		const fuzzy = [];
		let offset = 0;
		for (let i = 0; i < hay.length; i++) {
			if (hay[i] === needle[0]) {
				if (text.startsWith(q, offset)) exact.push({ start: offset, end: offset + q.length, clause: 0 });
				let matched = 1;
				for (let j = i + 1; j < hay.length && j < i + needle.length + 2; j++) {
					if (hay[j] === needle[matched] && ++matched === needle.length) {
						fuzzy.push({ start: offset, end: offset + hay.slice(i, j + 1).join("").length, clause: 0 });
						break;
					}
				}
			}
			offset += hay[i].length;
		}
		const expected = exact.length > 0 ? exact : fuzzy;
		assert.deepEqual(spansIn(text, parseQuery(q)), expected.slice(0, 64), `${q} / ${text}`);
		assert.equal(hits(text, [], q), expected.length > 0);
	}
});

/* ---- field semantics ----------------------------------------------- */

test("positives may land in different fields; a phrase may not", () => {
	const e = ["紧凑模式里预览卡高度被裁掉", "PREVIEW_H 106px 刚好吃满"];
	assert.equal(hits(e[0], [e[1]], "预览 106"), true);
	assert.equal(hits("预览卡", ["高度"], '"预览卡高度"'), false);
	assert.equal(hits("预览卡高度", [], '"预览卡高度"'), true);
});

test("search reaches every assistant step, not just the final one", () => {
	const steps = ["Error: Cannot find module 'x'", "看起来是依赖没装，跑一下 npm i"];
	assert.equal(hits("帮我看看 npm run build", steps, "cannot find module"), true);
	assert.equal(hits("帮我看看 npm run build", steps, "依赖没装"), true);
});

test("an exclusion in any field rejects the turn", () => {
	assert.equal(hits("alpha", ["beta"], "alpha -beta"), false);
});

test("snippet field prefers the latest matching step", () => {
	const e = entry("prompt 预览", ["step one 预览", "step two 别的"]);
	assert.equal(pickSnippetField(e.fields, parseQuery("预览")), 1);
	assert.equal(pickSnippetField(e.fields, parseQuery("-别的")), 2); // exclusions only → latest step
	assert.equal(pickSnippetField(e.fields, parseQuery("-预览")), 2);
	// a prompt-only match falls back to the prompt
	const p = entry("prompt 预览", ["step one 别的"]);
	assert.equal(pickSnippetField(p.fields, parseQuery("预览")), 0);
});

/* ---- revalidate contract ------------------------------------------- */

test("revalidation sees removed, newly added, and shortened historical text", () => {
	const api = loadSearch();
	const [firstUser, firstStep, secondUser, lastUser] = api.install([
		["alpha stale", "discarded response"], ["old prompt"], ["streaming tail"],
	]);
	api.searchOpenRequested();
	api.drain();
	api.searchSubmit("stale discarded");
	api.drain();
	assert.equal(api.searchGet().matchTotal, 1);

	firstUser.text = "alpha";
	firstStep.text = "";
	api.navBridge.turns[0].text = api.snippet(firstUser);
	api.navBridge.turns[0].response = "";
	const newStep = { dataset: { chatFlowKind: "assistant-step" }, text: "new answer" };
	api.navBridge.host.querySelectorAll = () => [firstUser, firstStep, secondUser, newStep, lastUser];
	api.navBridge.turns[1].response = api.snippet({ textContent: newStep.text });
	api.searchRevalidate();
	api.drain();
	for (const q of ["stale", "discarded"]) {
		api.searchSubmit(q);
		api.drain();
		assert.equal(api.searchGet().matchTotal, 0, q);
	}
	api.searchSubmit('"new answer"');
	api.drain();
	assert.deepEqual(api.searchGet().results.map((row) => row.n), [2]);
});

test("revalidation doesn't rebuild on NFKC across the raw preview boundary", () => {
	const api = loadSearch();
	api.install(Array.from({ length: 11 }, () => ["x".repeat(159) + "A\u0301", "\u200b"]));
	api.searchOpenRequested();
	api.drain(); // a misdetected mass edit would rebuild in a loop
	assert.equal(api.searchGet().indexed, 11);
	api.searchSubmit("á");
	api.drain();
	assert.equal(api.searchGet().matchTotal, 11);
});

test("empty conversation builds and stays searchable when turns arrive", () => {
	const api = loadSearch();
	api.install([]);
	api.searchOpenRequested();
	api.drain();
	assert.equal(api.searchGet().indexed, 0);
	api.searchSubmit("needle");
	api.drain();
	assert.equal(api.searchGet().matchTotal, 0);
	api.install([["new needle"]]);
	api.searchRevalidate();
	api.drain();
	assert.equal(api.searchGet().matchTotal, 1);
});

test("progressive snapshots stay immutable and settle with the nearest 50 in document order", () => {
	let tick = 0;
	const api = loadSearch(undefined, () => (tick += 5)); // one scan work unit per slice
	api.install(Array.from({ length: 160 }, (_, i) => [i % 2 ? "needle" : "unmatched"]), 70);
	api.searchOpenRequested();
	api.drain();
	const seen = [];
	api.searchSubscribe(() => {
		const snapshot = api.searchGet();
		seen.push({ snapshot, nums: snapshot.results.map((row) => row.n) });
	});
	api.searchSubmit("needle");
	api.drain();
	const final = api.searchGet();
	const order = Array.from({ length: 80 }, (_, i) => (i + 1) * 2)
		.sort((a, b) => Math.abs(a - 71) - Math.abs(b - 71) || a - b);
	assert.equal(final.matchTotal, 80);
	assert.equal(final.capped, true);
	assert.equal(final.settled, true);
	assert.equal(final.results[final.anchor].n, order[0]);
	assert.deepEqual(final.results.map((row) => row.n), order.slice(0, 50).sort((a, b) => a - b));
	assert.equal(new Set(seen.map((s) => s.nums.length)).size, 51);
	assert.ok(seen.some((s) => !s.snapshot.settled && s.nums.length > 0));
	for (const { snapshot, nums } of seen) {
		assert.deepEqual(snapshot.results.map((row) => row.n), nums);
		if (!snapshot.settled) assert.equal(snapshot.matchTotal, 0);
	}
});

test("a newer debounced query and close retire already queued slices", () => {
	let tick = 0;
	const api = loadSearch(undefined, () => (tick += 5));
	api.install(Array.from({ length: 12 }, (_, i) => [i === 1 ? "old new" : "old"]));
	api.searchOpenRequested();
	api.drain();
	api.searchSubmit("old");
	api.step(); // scans one turn and queues a continuation
	api.searchSubmit("new");
	api.searchRevalidate(); // must not bypass the pending input debounce
	assert.deepEqual(api.searchGet().results, []);
	api.drain();
	assert.deepEqual(api.searchGet().results.map((row) => row.n), [2]);
	api.searchSubmit("old");
	api.step();
	api.searchCloseRequested();
	api.drain();
	assert.equal(api.searchGet().open, false);
	assert.deepEqual(api.searchGet().results, []);
});

/* ---- snippets ------------------------------------------------------ */

test("snippet picks the densest cluster, not the first hit", () => {
	const text = "预览" + "。".repeat(80) + "预览卡高度 预览卡宽度 预览卡圆角";
	const spans = spansIn(norm(text), parseQuery("预览"));
	assert.ok(spans.length >= 4);
	const snip = buildSnippet(norm(text), spans, { pad: 30, cap: 120, clauseCount: 1 });
	const out = plain(snip);
	assert.ok(out.includes("预览卡宽度"), "expected the dense cluster, got: " + out);
	assert.ok(out.length <= 120);
	assert.equal(out, norm(text).slice(norm(text).indexOf(out), norm(text).indexOf(out) + out.length));
});

test("overlap scoring replaces a long greedy tail with earlier finishes", () => {
	const text = "0123456789abcdefghijklmnopqrstuvwxyz";
	const spans = [
		[10, 18, 2], [11, 12, 0], [12, 13, 1], [13, 14, 0], [14, 15, 1],
		[27, 28, 0], [28, 29, 1], [29, 30, 2],
	].map(([start, end, clause]) => ({ start, end, clause }));
	// Both clusters cover three clauses. At offset 10 the long span counts
	// towards clause coverage; the four touching short spans win on occurrences.
	assert.equal(plain(buildSnippet(text, spans, { pad: 1, cap: 10 })), text.slice(9, 19));
});
	test("a span starting in a candidate still counts when its end extends outside", () => {
	const text = "0123456789abcdefghijklmnopqrstuvwxyz";
	const spans = [
		[2, 5, 0], [3, 15, 1], [20, 21, 0], [21, 22, 0],
	].map(([start, end, clause]) => ({ start, end, clause }));
	const snip = buildSnippet(text, spans, { pad: 1, cap: 8 });
	assert.deepEqual(snip.segments, [{ t: "1", hit: false }, { t: "2345", hit: true }]);
});

test("segments concatenate back to the exact window slice", () => {
	const text = norm("alpha 预览 beta 预览 gamma");
	const snip = buildSnippet(text, spansIn(text, parseQuery("预览")), { pad: 10, cap: 120 });
	const joined = plain(snip);
	assert.ok(text.includes(joined));
	assert.equal(snip.segments.filter((s) => s.hit).length, 2);
});

test("no positive spans → plain preview with correct flags", () => {
	const text = norm("short text");
	const snip = buildSnippet(text, [], { pad: 30, cap: 120 });
	assert.equal(plain(snip), "short text");
	assert.equal(snip.head, false);
	assert.equal(snip.tail, false);
	const huge = buildSnippet("🙂".repeat(150_000), [], { cap: 120 });
	assert.equal(plain(huge), "🙂".repeat(120));
	assert.equal(huge.head, false);
	assert.equal(huge.tail, true);
});

test("large snippets center and shift their window in code points, not UTF-16 units", () => {
	const opts = { pad: 4, cap: 20 };
	const left = "🙂".repeat(80_000);
	const right = "𠮷".repeat(80_000);
	for (const [text, expected, head, tail] of [
		[left + "cat" + right, "🙂".repeat(4) + "cat" + "𠮷".repeat(4), true, true],
		["cat" + right, "cat" + "𠮷".repeat(8), false, true],
		[left + "cat", "🙂".repeat(8) + "cat", true, false],
	]) {
		const snip = buildSnippet(text, spansIn(text, parseQuery("cat")), opts);
		assert.equal(plain(snip), expected);
		assert.deepEqual(snip.segments.filter((s) => s.hit), [{ t: "cat", hit: true }]);
		assert.equal(snip.head, head);
		assert.equal(snip.tail, tail);
	}
	const oversized = "甲🙂𠮷".repeat(31);
	const text = left + oversized + right;
	const snip = buildSnippet(text, spansIn(text, parseQuery(`"${oversized}"`)), opts);
	assert.deepEqual(snip.segments, [{ t: Array.from(oversized).slice(36, 56).join(""), hit: true }]);
});

test("display text folds exactly like the search text, minus case", () => {
	/* Anything the display form folds differently (or not at all) shows up as
	   spans landing on the wrong character, so the two must agree character
	   for character. Case folding is the only intended difference. */
	const samples = [
		"Fix the Ｂug — 106px", "预览卡的高度​被裁掉", "✅ done⏳ next",
		"Istanbul İstanbul", "  spaced   out  ", "ﬁle ㍿ ½",
	];
	for (const raw of samples) {
		const disp = displaySearchText(raw);
		assert.equal(disp.toLowerCase(), normalizeSearchText(raw));
		assert.equal(displaySearchText(disp), disp);
	}
});

test("rows render the transcript's own text, not the folded search form", () => {
	const mk = (text) => ({ role: "prompt", text: displaySearchText(text), norm: displaySearchText(text).toLowerCase() });
	const opts = { pad: 20, cap: 120, clauseCount: 1 };
	/* Case folding keeps the length → offsets transfer, the row shows "Bug". */
	const a = mk("Fix the Bug now");
	const aSnip = fieldSnippet(a, spansIn(a.norm, parseQuery("bug")), opts);
	assert.ok(plain(aSnip).includes("Bug"), plain(aSnip));
	assert.equal(aSnip.segments.filter((seg) => seg.hit).length, 1);
	/* NFKC applies to the display form too, so a ligature highlights as well. */
	const b = mk("ﬁle here");
	assert.equal(b.text, "file here");
	assert.equal(fieldSnippet(b, spansIn(b.norm, parseQuery("file")), opts).segments.filter((seg) => seg.hit).length, 1);
	/* Turkish İ folds to two code points → offsets cannot transfer, so the row
	   degrades to a plain preview instead of highlighting the wrong chars. */
	const c = mk("İstanbul here");
	assert.notEqual(c.norm.length, c.text.length);
	assert.equal(fieldSnippet(c, spansIn(c.norm, parseQuery("here")), opts).segments.filter((seg) => seg.hit).length, 0);
});

/* ---- runner -------------------------------------------------------- */

let failed = 0;
for (const { name, fn } of tests) {
	try {
		fn();
		console.log("ok   " + name);
	} catch (err) {
		failed += 1;
		console.error("FAIL " + name);
		console.error("     " + String(err && err.message ? err.message : err).split("\n").join("\n     "));
	}
}
console.log(`\n${tests.length - failed}/${tests.length} search-engine tests passed`);
process.exitCode = failed ? 1 : 0;
