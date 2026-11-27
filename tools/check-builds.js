// check-builds.js — validates web/talents/forever-builds.js against web/talents/forever-trees.js.
// WHAT: Fails (exit 1) if any class in the tree data has no builds, if a build names a talent that isn't in its class's
//       trees, puts more points in a talent than its max, doesn't total 51, or needs points moved to be legal (tree row
//       unlocks, maxed prerequisites), as judged by the dashboard's own planSteps.
// WHY:  incident-007: Druid shipped with no builds because the earlier check only validated the builds that existed,
//       never that every class had them. Coverage is now checked from the tree data, the source of truth.
// Usage: node tools/check-builds.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const web = path.join(__dirname, '..', 'web');
// WHAT: Load the browser data files into a sandbox that provides `window`. WHY: They're plain <script> files.
const ctx = { window: {} };
vm.createContext(ctx);
for (const f of ['talents/forever-trees.js', 'talents/forever-builds.js']) vm.runInContext(fs.readFileSync(path.join(web, f), 'utf8'), ctx);
const T = require(path.join(web, 'talents.js'));
const TREES = ctx.window.ATT_TALENT_TREES, BUILDS = ctx.window.ATT_TALENT_BUILDS;
const TOTAL = 51;

const errors = [];
for (const cls of Object.keys(TREES)) {
	const builds = BUILDS[cls] || [];
	// WHAT: Coverage: one build per specialization (tree). WHY: The user asked for every spec of every class.
	if (builds.length < TREES[cls].trees.length) errors.push(`${cls}: ${builds.length} build(s) for ${TREES[cls].trees.length} specializations`);
	const talents = new Map(TREES[cls].trees.flatMap(t => t.talents.map(x => [x.name, x])));
	for (const b of builds) {
		const sum = {};
		for (const [name, n] of b.points) {
			if (!talents.has(name)) errors.push(`${cls}/${b.id}: unknown talent "${name}"`);
			sum[name] = (sum[name] || 0) + n;
		}
		for (const [name, n] of Object.entries(sum)) if (talents.has(name) && n > talents.get(name).max) errors.push(`${cls}/${b.id}: ${name} ${n}/${talents.get(name).max}`);
		const total = Object.values(sum).reduce((a, n) => a + n, 0);
		if (total !== TOTAL) errors.push(`${cls}/${b.id}: ${total} points, expected ${TOTAL}`);
		const plan = T.planSteps(b, TREES[cls]);
		const moved = plan.steps.filter(s => s.moved).length;
		if (moved) errors.push(`${cls}/${b.id}: ${moved} point(s) out of legal order`);
		for (const p of plan.problems || []) errors.push(`${cls}/${b.id}: ${p}`);
	}
	if (!BUILDS[cls]) continue;
	console.log(`${cls.padEnd(8)} ${builds.map(b => b.id).join(', ')}`);
}
for (const cls of Object.keys(BUILDS)) if (!TREES[cls]) errors.push(`${cls}: builds for a class with no tree data`);

if (errors.length) { console.error('\nFAIL\n' + errors.map(e => '  ' + e).join('\n')); process.exit(1); }
console.log(`\nOK: ${Object.keys(TREES).length} classes, every build ${TOTAL} legal points.`);
