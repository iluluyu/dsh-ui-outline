/* The browser's custom settings card reads this entry via configForms.get("outline"). */
import z from "@deepseek-ai/schemastery";

/**
 * Config fields — the card controls, all volatile (live): the browser
 * half re-projects on every change, no restart.
 *   side               right | left   — which edge of the conversation column
 *   material           native | frost | liquid — preview and search surface (frost default)
 *   layout             compact | loose | custom — mark distribution
 *   pitch              10–36 (px) — custom mark spacing
 *   frostTransparency  20–95 (%) — frost veil transparency (veil = 100 − t)
 *   frostBlur          0–24 (px) — frost backdrop blur radius
 *   liquidTransparency 20–95 (%) — see-through amount (veil = 100 − t);
 *                      standard is 75, the Apple-like 25% veil
 *   liquidBlur         0–24 (px) — liquid backdrop blur radius
 *   narrow             show | hide — column under 900px (side panel or a
 *                      window beside the app). show is the product default:
 *                      this rail stays on the column edge for jumping while
 *                      the official one stands down. hide matches official.
 *
 * Glass knobs default to their STANDARD presets (airy=transparency axis,
 * misty=blur axis; see client.js preset tables).*/
const Config = z.object({
	side: z.union(["right", "left"]).default("right").volatile(),
	// Accept saved "none" values; the custom form presents them as Native.
	material: z.union(["native", "frost", "liquid", "none"]).default("frost").volatile(),
	layout: z.union(["compact", "loose", "custom"]).default("compact").volatile(),
	pitch: z.number().default(20).volatile(),
	narrow: z.union(["show", "hide"]).default("show").volatile(),
	frostTransparency: z.number().default(80).volatile(),
	frostBlur: z.number().default(6).volatile(),
	liquidTransparency: z.number().default(75).volatile(),
	liquidBlur: z.number().default(4).volatile(),
});

/**
 * Opt out of the auto-generated settings form: the browser half renders
 * the bundle's and the row's own configuration pages.
 * @param ctx - host plugin context.
 */
export function apply(ctx) {
	ctx.inject(["settings"], (child) => {
		child.effect(() => child.settings.configure({ auto: false }, ctx.fiber));
	});
}

export { Config };
