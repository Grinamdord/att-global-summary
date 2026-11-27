/* talents.js — levelling talent plans: tree rules, plan → per-level steps, "what to take next".
   WHAT: Pure functions (no DOM) over the trees in talents/forever-trees.js and builds in talents/forever-builds.js.
   WHY:  Kept apart from app.js so the rules can be tested in Node and reused by the Talents view.
   Tree rules (Classic-style, as in WoW Forever): the first point comes at level 10, then one per level; row N of a tree
   opens after 5×(N−1) points in that tree; a talent with a prerequisite needs that prerequisite at its max rank. */
(function (root) {
	'use strict';

	const FIRST_TALENT_LEVEL = 10;
	const POINTS_PER_ROW = 5;

	// WHAT: Talent points a character of `level` has had in total (level 10 → 1, level 60 → 51).
	const pointsAtLevel = level => Math.max(0, (level || 0) - FIRST_TALENT_LEVEL + 1);
	// WHAT: The level at which the n-th point (1-based) is gained.
	const levelOfPoint = n => FIRST_TALENT_LEVEL + n - 1;

	// WHAT: name → { tree (index), treeName, talent } for one class's trees.
	// WHY:  Builds and the addon export refer to talents by name. Names are unique within a class in the Forever data;
	//       "Tree: Name" is also accepted in case a future tree repeats a name.
	function indexTrees(classTrees) {
		const byName = new Map();
		(classTrees ? classTrees.trees : []).forEach((tree, ti) => {
			for (const t of tree.talents) {
				const entry = { tree: ti, treeName: tree.name, talent: t };
				byName.set(t.name.toLowerCase(), entry);
				byName.set((tree.name + ': ' + t.name).toLowerCase(), entry);
			}
		});
		return byName;
	}

	// WHAT: Can one more point go into `talent` given the ranks so far (rank[name]) and points per tree (spent[tree])?
	function canTake(entry, rank, spent, byName) {
		const t = entry.talent;
		if ((rank[t.name] || 0) >= t.max) return false;
		if ((spent[entry.tree] || 0) < POINTS_PER_ROW * (t.row - 1)) return false;
		if (t.req) {
			const req = byName.get(t.req.toLowerCase());
			if (req && (rank[req.talent.name] || 0) < req.talent.max) return false;
		}
		return true;
	}

	// WHAT: Turns a build ({points: [[name, n], ...]}) into legal per-level steps.
	// RETURNS: { steps: [{ n, level, name, tree, treeName, rank, max, moved }], problems: [text], unused: count }
	// WHY:  Drafts and hand edits can put a point where the tree doesn't allow it yet (row locked, prerequisite not
	//       maxed). Instead of rejecting the plan, such a point waits and is placed as soon as it becomes legal, keeping
	//       the rest of the order intact; `moved` marks it so the page can say so. Unknown names and points past a
	//       talent's max rank are reported and skipped. More than 51 points: the rest is reported as unused.
	function planSteps(build, classTrees) {
		const byName = indexTrees(classTrees);
		const problems = [];
		const wanted = [];
		for (const [name, count] of (build && build.points) || []) {
			const entry = byName.get(String(name).toLowerCase());
			if (!entry) { problems.push(`"${name}" isn't a talent in this class's Forever trees — skipped.`); continue; }
			for (let i = 0; i < (count || 1); i++) wanted.push(entry);
		}
		const rank = {}, spent = {};
		const steps = [];
		let pending = [];
		const place = (entry, moved) => {
			rank[entry.talent.name] = (rank[entry.talent.name] || 0) + 1;
			spent[entry.tree] = (spent[entry.tree] || 0) + 1;
			const n = steps.length + 1;
			steps.push({ n, level: levelOfPoint(n), name: entry.talent.name, tree: entry.tree, treeName: entry.treeName,
				rank: rank[entry.talent.name], max: entry.talent.max, icon: entry.talent.icon, moved });
		};
		// WHAT: After each placed point, retry waiting points in their original order.
		const flush = () => {
			let progress = true;
			while (progress) {
				progress = false;
				for (let i = 0; i < pending.length; i++) {
					if (canTake(pending[i], rank, spent, byName)) { place(pending[i], true); pending.splice(i, 1); progress = true; break; }
				}
			}
		};
		for (const entry of wanted) {
			if ((rank[entry.talent.name] || 0) + pending.filter(p => p === entry).length >= entry.talent.max) {
				problems.push(`More than ${entry.talent.max} point${entry.talent.max === 1 ? '' : 's'} in ${entry.talent.name} — extra skipped.`);
				continue;
			}
			if (canTake(entry, rank, spent, byName)) { place(entry, false); flush(); }
			else pending.push(entry);
		}
		for (const p of pending) problems.push(`${p.talent.name} could never be taken (its row or prerequisite is never reached) — skipped.`);
		const moved = steps.filter(s => s.moved).length;
		if (moved) problems.push(`${moved} point${moved === 1 ? ' was' : 's were'} moved later so the tree rules allow ${moved === 1 ? 'it' : 'them'}.`);
		const total = pointsAtLevel(60);
		let unused = 0;
		if (steps.length > total) { unused = steps.length - total; steps.length = total; problems.push(`${unused} point(s) beyond level 60 ignored.`); }
		if (steps.length < total) problems.push(`Plan has ${steps.length} of ${total} points.`);
		return { steps, problems, unused };
	}

	// WHAT: Where a character stands against a plan.
	// current = { talentName: rank } for the spec being compared (from the addon export), level = character level,
	// unspent = unspent points if known.
	// RETURNS: { next: [steps still to take, in order], offPlan: [{name, rank, planned}], spent, available }
	// WHY:  "Next" = walk the plan; a step is done when the character already has at least that rank of the talent.
	//       Points the character has beyond the plan (or in talents not in it) are listed so a deviation is visible
	//       without blocking the rest of the plan.
	function progressAgainst(steps, current, level, unspent) {
		const cur = current || {};
		const planned = {};
		const next = [];
		for (const s of steps) {
			planned[s.name] = s.rank;
			if ((cur[s.name] || 0) < s.rank) next.push(s);
		}
		const offPlan = Object.entries(cur)
			.filter(([name, r]) => r > (planned[name] || 0))
			.map(([name, r]) => ({ name, rank: r, planned: planned[name] || 0 }));
		const spent = Object.values(cur).reduce((a, b) => a + (b || 0), 0);
		const available = unspent != null ? unspent : Math.max(0, pointsAtLevel(level) - spent);
		return { next, offPlan, spent, available };
	}

	const api = { planSteps, progressAgainst, indexTrees, pointsAtLevel, levelOfPoint };
	if (typeof module !== 'undefined' && module.exports) module.exports = api;
	else root.AttTalents = api;
})(typeof window !== 'undefined' ? window : globalThis);
