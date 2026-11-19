import { readFileSync } from "node:fs";
import { strict as assert } from "node:assert";

const source = readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
const schema = readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
const line = (name) => {
	const match = source.match(new RegExp(`const ${name}\\s*=.*?;`));
	assert.ok(match, `${name} definition exists`);
	return match[0];
};
const defaults = source.match(/const DEFAULTS = \{[\s\S]*?\n\s*\};/)[0];
const clamp = source.match(/const clampNum = [\s\S]*?\n\s*\);/)[0];
const functions = source.slice(source.indexOf("function prefsFrom("), source.indexOf("/* ===== favorites (turn bookmarks)"));
const build = new Function(`${["COMPACT_PITCH", "COMPACT_RAIL_MAX", "LOOSE_PITCH", "LOOSE_RAIL_MAX", "PITCH_MIN"].map(line).join("\n")}
${defaults}
${["SIDES", "MATERIALS", "LAYOUTS", "T_MIN", "LIQUID_T_MIN"].map(line).join("\n")}
${clamp}
${functions}
return { prefsFrom, railPitch, railMaxFor };`);
const { prefsFrom, railPitch, railMaxFor } = build();
const saved = prefsFrom({ status: "ready", value: { side: "left", material: "liquid", layout: "loose", narrow: "hide" } });
assert.equal(saved.side, "left");
assert.equal(saved.material, "liquid");
assert.equal(saved.narrow, "hide");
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
assert.match(source, /h\(SegmentedControl, \{ id, label, value, disabled, onChange/);
assert.match(source, /ol-scale-fallback/);
assert.match(source, /--dsw-alias-label-primary-foreground/);
console.log("outline settings: compatibility, spacing bounds and rail geometry passed");
