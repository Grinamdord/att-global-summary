/* crafting-view.js — the Crafting view: what to craft for your alts, and the mail list for the materials.
   WHAT: Lists each alt's crafted upgrades from GearQuest (addon: Upgrades.lua → db.upgrades) with a Tick button for
         the ones a saved crafter can make, then every crafter's known recipes (Crafting.lua → db.crafters) with a
         quantity box each, and works out who mails what. Default: the fewest mails (each holder mails the crafter
         directly); option: gather everything at the bank alt first. Anything nobody has is listed as still missing.
   WHY:  User request: one character per crafting profession makes things for the alts, and the materials sit on a
         bank alt. Doing the sums by hand across several crafters and recipes is tedious and error-prone.
   Data: crafters / inventory (bags + bank per character, Inventory.lua) / itemNames from the addon export; the ticks
         and the chosen bank alt are saved by serve.py (data/craft-picks.json) with localStorage as fallback.
   Freshness: counts are only as fresh as each character's last login / bank visit, so the page says which places
         haven't been counted (incident-008: never call something "missing" when it simply hasn't been seen). */
(function (root) {
	'use strict';
	const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
	const LS_KEY = 'attsum.craftPicks';
	const COLLAPSE_KEY = 'attsum.craftCollapsed';

	// ---------------------------------------------------------------------------------------------
	// Pure helpers (also used by the Node tests)
	// ---------------------------------------------------------------------------------------------

	// WHAT: A Lua list as a JS array. WHY: The SavedVariables parser gives an array or a {1:…, 2:…} object.
	const asList = x => Array.isArray(x) ? x : (x && typeof x === 'object' ? Object.values(x) : []);

	// WHAT: How many of an item waits in a character's mailbox: as last read there, plus what the user's other
	//       characters mailed it after that read (Inventory.lua: mail / mailAt / incoming).
	// WHY:  User request: once the materials are mailed, stop asking for them. Records older than the last mailbox read
	//       are already in that read (or collected), so they're skipped.
	function inMail(c, key, id) {
		const r = (c.inventory || {})[key];
		if (!r) return 0;
		let n = Number((r.mail || {})[id]) || 0;
		for (const m of asList(r.incoming)) if (m && (m.at || 0) > (r.mailAt || 0)) n += Number((m.items || {})[id]) || 0;
		return n;
	}

	// WHAT: How many of an item a character holds: bags + bank + mailbox. WHY: Any of these counts as "has it";
	//       mailed items only need collecting (the list says so, see mailToCollect).
	function held(c, key, id) {
		const r = (c.inventory || {})[key];
		if (!r) return 0;
		return (Number((r.bags || {})[id]) || 0) + (Number((r.bank || {})[id]) || 0) + inMail(c, key, id);
	}

	// WHAT: Per character in the plan, the mailed items it uses (as a crafter or a sender): [{ key, items: [{id, n}] }].
	// WHY:  Items sitting in a mailbox can't be crafted with or forwarded until they're taken out, so the list starts
	//       with "collect the mail on X first".
	// NOTE: In gather mode the source's lines have no `from` (it sends them), so they count as the source's.
	function mailToCollect(c, result, sourceKey) {
		const use = {};   // key -> { id: n } used from stock
		for (const e of result.crafters) {
			for (const [id, n] of Object.entries(e.needs || {})) add(use[e.key] = use[e.key] || {}, id, n);
			for (const s of e.send) {
				// WHAT: The part arriving from others first is counted on those senders (toSource below), not the source.
				const from = s.from || sourceKey, n = s.n - (Number(s.viaOthers) || 0);
				if (from && n > 0) add(use[from] = use[from] || {}, s.id, n);
			}
		}
		for (const t of result.toSource || []) for (const x of t.items) add(use[t.key] = use[t.key] || {}, x.id, x.n);
		// WHAT: Only the part bags + bank can't cover comes from the mailbox. WHY: Don't send the user to the mailbox for
		//       something already in the bags.
		const out = [];
		for (const [key, items] of Object.entries(use)) {
			const list = Object.entries(items).map(([id, n]) => ({ id,
				n: Math.min(inMail(c, key, id), Math.max(0, n - (held(c, key, id) - inMail(c, key, id)))) })).filter(x => x.n > 0);
			if (list.length) out.push({ key, items: list });
		}
		return out.sort((a, b) => who(c, a.key).name.localeCompare(who(c, b.key).name));
	}

	// WHAT: Every character key the data knows about (dashboard, crafters, inventory, ignored).
	function allKeys(c) {
		return [...new Set([c.characters, c.crafters, c.inventory, c.ignored].flatMap(o => Object.keys(o || {})))];
	}

	// WHAT: Display name and class colour for a character key, from whichever record has them.
	function who(c, key) {
		const ch = (c.characters || {})[key], cr = (c.crafters || {})[key], inv = (c.inventory || {})[key];
		const ign = (c.ignored || {})[key];
		const name = (ch && ch.name) || (cr && cr.name) || (inv && inv.name) || (typeof ign === 'string' ? ign : null) || key;
		const hex = (ch && ch.classColor) || (cr && cr.classColor) || (inv && inv.classColor);
		return { key, name, color: hex ? '#' + hex : null };
	}

	// WHAT: Splits character keys into race groups: [{ label, keys }], in the Table view's order (faction, then race),
	//       keeping the given order inside each group. Characters with no saved race (e.g. the ignored bank alt) go
	//       last under "Other".
	// WHY:  User request: group the Crafting page by race, like the table's merged race headers.
	function byRace(c, keys) {
		const M = (typeof root !== 'undefined' && root.AttModel) || {};
		const factions = M.FACTION_ORDER || ['Alliance', 'Horde'];
		const groups = new Map();
		for (const key of keys) {
			const ch = (c.characters || {})[key];
			const id = ch && ch.race ? (ch.faction || '') + ':' + ch.race : '';
			if (!groups.has(id)) groups.set(id, { id, label: id ? (ch.raceName || ch.race) : 'Other', faction: ch && ch.faction, race: ch && ch.race, keys: [] });
			groups.get(id).keys.push(key);
		}
		const fr = f => { const i = factions.indexOf(f); return i < 0 ? 99 : i; };
		const rr = g => (M.raceRank ? M.raceRank(g.faction, g.race) : 0);
		return [...groups.values()].sort((a, b) => (!a.id) - (!b.id) || fr(a.faction) - fr(b.faction) || rr(a) - rr(b) ||
			a.label.localeCompare(b.label));
	}
	// WHAT: The heading above a race group; none when everyone is in one group (nothing to tell apart).
	const raceHead = (groups, g) => (groups.length > 1 ? `<h4 class="cr-race">${esc(g.label)}</h4>` : '');

	// WHAT: An item's name: saved material name, else a recipe that makes it, else "item <id>".
	function itemName(c, id) {
		const saved = (c.itemNames || {})[id];
		if (saved) return saved;
		for (const cr of Object.values(c.crafters || {})) {
			for (const p of Object.values(cr.professions || {})) {
				for (const r of Object.values(p.recipes || {})) if (String(r.item) === String(id) && r.name) return r.name;
			}
		}
		return 'item ' + id;
	}

	// WHAT: The default "materials come from" character: an ignored one with saved inventory (the user's bank alt is
	//       ignored), else whoever holds the most items.
	function defaultSource(c) {
		const inv = c.inventory || {};
		const ign = Object.keys(c.ignored || {}).find(k => inv[k]);
		if (ign) return ign;
		let best = null, most = 0;
		for (const [key, r] of Object.entries(inv)) {
			const n = [r.bags, r.bank].reduce((s, o) => s + Object.values(o || {}).reduce((a, b) => a + (Number(b) || 0), 0), 0);
			if (n > most) { best = key; most = n; }
		}
		return best;
	}

	// WHAT: A recipe by crafter key and recipe ID, with its profession name. WHY: Picks are stored as "key|recipeID".
	function findRecipe(c, key, rid) {
		const cr = (c.crafters || {})[key];
		for (const [prof, p] of Object.entries((cr && cr.professions) || {})) {
			const r = (p.recipes || {})[rid];
			if (r) return { prof, recipe: r };
		}
		return null;
	}
	const pickKey = (key, rid) => key + '|' + rid;
	const splitPick = pk => { const i = pk.lastIndexOf('|'); return [pk.slice(0, i), pk.slice(i + 1)]; };
	const add = (o, id, n) => { o[id] = (o[id] || 0) + n; };

	// WHAT: Totals the ticked crafts: per crafter, the crafts and the materials they need.
	// WHY:  Shared by both mail plans below. A pick whose recipe is no longer known (crafter rescanned, forgotten) or
	//       whose quantity isn't a positive number is skipped.
	// WHAT: `extra` holds the material crafts plan() adds by itself ({ pk: { qty, for: [crafterKey] } }); they're listed
	//       first in each crafter's crafts (they must be made before the crafts that use them) and flagged `auto`.
	function collectNeeds(c, qtyMap, forMap, extra) {
		const needs = {}, crafts = {};
		const addPick = (pk, qty, forList, auto) => {
			const [key, rid] = splitPick(pk);
			const found = findRecipe(c, key, rid);
			if (!found) return;
			const list = crafts[key] = crafts[key] || [];
			const entry = { name: found.recipe.name || itemName(c, found.recipe.item), qty, prof: found.prof,
				item: found.recipe.item, forAlts: (forList || []).filter(k => k !== key), auto: !!auto };
			if (auto) list.unshift(entry); else list.push(entry);
			needs[key] = needs[key] || {};
			for (const m of found.recipe.mats || []) add(needs[key], m[0], (Number(m[1]) || 0) * qty);
		};
		for (const [pk, q] of Object.entries(qtyMap || {})) {
			const qty = Math.floor(Number(q) || 0);
			if (qty > 0) addPick(pk, qty, (forMap || {})[pk], false);
		}
		for (const [pk, x] of Object.entries(extra || {})) addPick(pk, x.qty, x.for, true);
		// WHAT: Crafters who make materials for other crafters come first. WHY: Their crafts and mails must happen first.
		const feeds = k => Object.keys(extra || {}).some(pk => splitPick(pk)[0] === k && extra[pk].for.some(f => f !== k));
		return { needs, crafts, keys: Object.keys(needs).sort((a, b) => (feeds(b) - feeds(a)) || who(c, a).name.localeCompare(who(c, b).name)) };
	}

	// WHAT: A copy of the crafting data with `produced` ({ key: { id: n } }) added to those characters' bags.
	// WHY:  Material crafts make items that don't exist yet; counting them as the maker's stock lets the normal mail
	//       plan route them (the maker keeps them, or mails them to the crafter who needs them).
	function withProduced(c, produced) {
		if (!Object.keys(produced).length) return c;
		const inventory = Object.assign({}, c.inventory || {});
		for (const [key, items] of Object.entries(produced)) {
			const r = inventory[key] || { name: who(c, key).name };
			const bags = Object.assign({}, r.bags || {});
			for (const [id, n] of Object.entries(items)) bags[id] = (Number(bags[id]) || 0) + n;
			inventory[key] = Object.assign({}, r, { bags });
		}
		return Object.assign({}, c, { inventory });
	}

	// WHAT: The crafter to make a missing material: the crafter that needs it if it knows a recipe, else the best-skilled
	//       saved crafter that does. Recipes that use the material itself are skipped (no loops).
	function materialMaker(c, id, forKey) {
		const ok = makersOf(c, id).filter(m => {
			const f = findRecipe(c, m.key, m.rid);
			return f && !(f.recipe.mats || []).some(x => String(x[0]) === String(id));
		});
		return ok.find(m => m.key === forKey) || ok[0] || null;
	}

	// WHAT: Mail plan, then material crafts for whatever is still missing, re-planned until nothing more can be made.
	// WHY:  User request: a missing Bolt of Linen Cloth isn't missing when a crafter can make it from Linen Cloth in
	//       someone's bags. Up to 4 rounds covers chains like ore → bar → part. opts.noConvert turns it off (tests).
	function plan(c, qtyMap, sourceKey, opts) {
		const o = opts || {};
		const extra = {}, produced = {};
		let res = null;
		for (let round = 0; round < 4; round++) {
			res = basePlan(withProduced(c, produced), qtyMap, sourceKey, Object.assign({}, o, { extra }));
			if (o.noConvert || !res.missing.length) break;
			let added = false;
			for (const m of res.missing) {
				const maker = materialMaker(c, m.id, m.for);
				if (!maker) continue;
				const r = findRecipe(c, maker.key, maker.rid).recipe;
				const times = Math.ceil(m.n / (Number(r.qty) || 1));
				const pk = pickKey(maker.key, maker.rid);
				const x = extra[pk] = extra[pk] || { qty: 0, for: [] };
				x.qty += times;
				if (!x.for.includes(m.for)) x.for.push(m.for);
				add(produced[maker.key] = produced[maker.key] || {}, m.id, times * (Number(r.qty) || 1));
				added = true;
			}
			if (!added) break;
		}
		// WHAT: Mark mail lines for items the sender makes first. WHY: The list must say "make them first".
		for (const e of res.crafters) for (const s of e.send) if (s.from && ((produced[s.from] || {})[s.id] || 0) > 0) s.made = true;
		return res;
	}

	// WHAT: The mail plan for the ticked crafts. Same result shape in both modes:
	//   crafters: [{ key, crafts, send: [{ id, n, from, viaOthers }], ready }]   what reaches each crafter, and from whom
	//   toSource: [{ key, items: [{ id, n }] }]   gather mode only: other characters → source, sent first
	//   missing:  [{ id, n, for }]                 nobody has enough
	//   mails:    number of separate mails (sender → recipient pairs)
	// Modes (user choice, "fewest" is the default):
	//   fewest — the fewest mails. Per crafter: use its own stock; then senders already mailing it this round; then add
	//            the sender who can cover the most of what's still lacking (the preferred source wins ties). Each sender
	//            mails the crafter directly. WHY: User request: "default to as few transfers as possible" when several
	//            characters hold the materials — routing through the bank alt doubles the mails for anything it lacks.
	//   gather — everything goes through the source: others send it what it lacks first, it forwards to each crafter.
	//            WHY: The original design ("the mail list would have to go to the bank alternate"); kept as an option.
	function basePlan(c, qtyMap, sourceKey, opts) {
		const o = opts || {};
		if (o.mode === 'gather' && sourceKey) return gatherPlan(c, qtyMap, sourceKey, o.forAlts, o.extra);
		const { needs, crafts, keys } = collectNeeds(c, qtyMap, o.forAlts, o.extra);
		const used = {};   // holder key -> { id: n } already promised to some crafter
		const free = (k, id) => Math.max(0, held(c, k, id) - ((needs[k] || {})[id] || 0) - ((used[k] || {})[id] || 0));
		const holders = allKeys(c).sort((a, b) => (a === sourceKey ? -1 : b === sourceKey ? 1 : who(c, a).name.localeCompare(who(c, b).name)));
		const out = { crafters: [], toSource: [], missing: [], mails: 0 };
		for (const ck of keys) {
			const lack = {};
			for (const [id, n] of Object.entries(needs[ck])) { const l = n - held(c, ck, id); if (l > 0) lack[id] = l; }
			const send = [], senders = [];
			// WHAT: Takes what one sender can give towards the remaining lack.
			const take = k => {
				for (const id of Object.keys(lack)) {
					const s = Math.min(lack[id], free(k, id));
					if (s <= 0) continue;
					add(used[k] = used[k] || {}, id, s);
					send.push({ id, n: s, from: k });
					lack[id] -= s;
					if (!lack[id]) delete lack[id];
				}
			};
			// WHAT: Exact fewest senders: try every group of 1, then 2, then 3 holders (preferred source first, so it wins
			//       ties) and take the first group that covers everything. WHY: The user asked for as few mails as
			//       possible; with a dozen characters that's at most a few hundred cheap checks per crafter.
			const cands = holders.filter(k => k !== ck && Object.keys(lack).some(id => free(k, id) > 0));
			const covers = group => Object.entries(lack).every(([id, l]) => group.reduce((a, k) => a + free(k, id), 0) >= l);
			let exact = null;
			const tryGroups = (start, group, size) => {
				if (exact) return;
				if (group.length === size) { if (covers(group)) exact = group.slice(); return; }
				for (let i = start; i < cands.length && !exact; i++) { group.push(cands[i]); tryGroups(i + 1, group, size); group.pop(); }
			};
			for (let size = 1; size <= Math.min(3, cands.length) && !exact; size++) tryGroups(0, [], size);
			if (exact) for (const k of exact) { senders.push(k); take(k); }
			// WHAT: Otherwise (more than 3 senders needed, or nobody has enough): add the sender covering the most at a time.
			while (Object.keys(lack).length) {
				// WHAT: Score each possible new sender: materials it covers fully, then partly, then units. WHY: A sender
				//       who covers whole lines leaves fewer lines for yet another sender.
				let best = null, bestScore = null;
				for (const k of holders) {
					if (k === ck || senders.includes(k)) continue;
					let full = 0, part = 0, units = 0;
					for (const [id, l] of Object.entries(lack)) {
						const f = free(k, id);
						if (f >= l) full++; else if (f > 0) part++;
						units += Math.min(f, l);
					}
					if (!units) continue;
					const score = [full, part, units];
					if (!bestScore || score[0] > bestScore[0] || (score[0] === bestScore[0] && (score[1] > bestScore[1] ||
						(score[1] === bestScore[1] && score[2] > bestScore[2])))) { best = k; bestScore = score; }
				}
				if (!best) break;
				senders.push(best);
				take(best);
			}
			for (const [id, n] of Object.entries(lack)) out.missing.push({ id, n, for: ck });
			out.mails += senders.length;
			out.crafters.push({ key: ck, crafts: crafts[ck], send, senders, needs: needs[ck] });
		}
		return finish(out);
	}

	// WHAT: Merges each crafter's send lines per item and sender, and marks who has everything already.
	function finish(out) {
		for (const e of out.crafters) {
			const byId = {};
			for (const s of e.send) {
				const mk = s.id + '|' + (s.from || '');
				const b = byId[mk] = byId[mk] || { id: s.id, n: 0, viaOthers: 0, from: s.from || null };
				b.n += s.n;
				if (s.viaOthers) b.viaOthers += s.n;
			}
			e.send = Object.values(byId);
			e.ready = !e.send.length && !out.missing.some(m => m.for === e.key);
		}
		return out;
	}

	// WHAT: The "gather at the source" plan (see plan() above).
	// HOW: Each crafter first uses what it holds. The source covers the rest from what it doesn't need for its own
	//      ticked crafts. Other characters then cover what the source lacks from their spare stock (beyond their own
	//      ticked crafts); that goes to the source first, which forwards it. Whatever is left is missing.
	function gatherPlan(c, qtyMap, sourceKey, forMap, extra) {
		const { needs, crafts, keys } = collectNeeds(c, qtyMap, forMap, extra);
		const spare = (key, id) => Math.max(0, held(c, key, id) - ((needs[key] || {})[id] || 0));
		const sourcePool = {};
		const poolOf = id => (sourcePool[id] != null ? sourcePool[id] : (sourcePool[id] = sourceKey ? spare(sourceKey, id) : 0));
		const out = { crafters: [], toSource: [], missing: [], mails: 0 };
		const short = {};   // crafter key -> { id: n } still uncovered after crafter + source
		for (const key of keys) {
			const send = [];
			for (const [id, n] of Object.entries(needs[key])) {
				let lack = n - held(c, key, id);
				if (lack <= 0) continue;
				if (sourceKey && key !== sourceKey) {
					const s = Math.min(lack, poolOf(id));
					if (s > 0) { send.push({ id, n: s }); sourcePool[id] -= s; lack -= s; }
				}
				if (lack > 0) add(short[key] = short[key] || {}, id, lack);
			}
			out.crafters.push({ key, crafts: crafts[key], send, needs: needs[key] });
		}
		// WHAT: Other characters' spare stock covers the shortfall, sent to the source first (or straight to the crafter
		//       when no source is chosen).
		const others = allKeys(c).filter(k => k !== sourceKey).sort((a, b) => who(c, a).name.localeCompare(who(c, b).name));
		const given = {};   // other key -> { id: n }
		const used = {};    // other key -> { id: n } already promised
		for (const ck of keys) {
			const entry = out.crafters.find(x => x.key === ck);
			for (const [id, n] of Object.entries(short[ck] || {})) {
				let lack = n;
				for (const ok of others) {
					if (lack <= 0) break;
					if (ok === ck) continue;
					const free = spare(ok, id) - ((used[ok] || {})[id] || 0);
					if (free <= 0) continue;
					const s = Math.min(lack, free);
					add(used[ok] = used[ok] || {}, id, s);
					add(given[ok] = given[ok] || {}, id, s);
					lack -= s;
					// WHAT: With a source, it arrives there and is forwarded (the crafter's list says so); without one, the
					//       other character mails it straight to the crafter (the line names the sender).
					if (sourceKey && ck !== sourceKey) entry.send.push({ id, n: s, viaOthers: true });
					else if (!sourceKey) entry.send.push({ id, n: s, from: ok });
				}
				if (lack > 0) out.missing.push({ id, n: lack, for: ck });
			}
		}
		// WHAT: "Send to the source first" only exists when there is a source.
		if (sourceKey) {
			for (const [key, items] of Object.entries(given)) {
				out.toSource.push({ key, items: Object.entries(items).map(([id, n]) => ({ id, n })) });
			}
		}
		// WHAT: Mails: one per character sending to the source, plus one per crafter the source (or, with no source,
		//       each other sender) mails. WHY: Shown next to the fewest-mails count so the two modes can be compared.
		out.mails = out.toSource.length + out.crafters.reduce((a, e) =>
			a + new Set(e.send.map(s => s.from || sourceKey)).size, 0);
		return finish(out);
	}

	// WHAT: The saved crafters who know a recipe making this item, best skill first.
	function makersOf(c, itemId) {
		const list = [];
		for (const [key, cr] of Object.entries(c.crafters || {})) {
			for (const [prof, p] of Object.entries(cr.professions || {})) {
				for (const [rid, r] of Object.entries(p.recipes || {})) {
					if (r.item != null && String(r.item) === String(itemId)) list.push({ key, prof, rid, skill: Number(p.skill) || 0 });
				}
			}
		}
		return list.sort((a, b) => b.skill - a.skill);
	}

	// WHAT: Why nobody can make an upgrade yet, in words: skill too low, recipe not learned, profession window never
	//       opened, or nobody has the profession.
	// WHY:  Same wording as the in-game tooltip (Crafting.lua CraftLine), so the two never disagree; incident-008: a
	//       character with the profession but no saved recipes is "open its window", never "nobody".
	function whyNot(c, u) {
		const need = Number(u.skill) || 0;
		let best = null;
		for (const [key, cr] of Object.entries(c.crafters || {})) {
			const p = (cr.professions || {})[u.prof];
			if (p && (!best || (Number(p.skill) || 0) > best.skill)) best = { key, skill: Number(p.skill) || 0 };
		}
		if (best) {
			const n = who(c, best.key).name;
			return best.skill < need ? `${n} needs ${u.prof} ${need} (has ${best.skill})` : `${n} could learn it (${u.prof} ${need})`;
		}
		for (const [key, ch] of Object.entries(c.characters || {})) {
			const row = Object.values((ch && ch.professions) || {}).find(r => r && r.name === u.prof);
			if (row) return `${who(c, key).name} has ${u.prof}: open its ${u.prof} window once to save its recipes`;
		}
		return `${u.prof} ${need}, none of your characters has it`;
	}

	// ---------------------------------------------------------------------------------------------
	// Elixirs, potions and engineering items (by spec)
	// ---------------------------------------------------------------------------------------------

	// WHAT: Consumable kinds, recognised by the recipe's name, and the profession that makes them.
	// WHY:  The game has no "this elixir gives strength" field; the names are consistent across ranks
	//       (Minor / Lesser / Greater ...), so a name pattern picks every rank of a kind.
	const KINDS = [
		{ id: 'strength', label: 'Strength elixir', prof: 'Alchemy', re: /^Elixir of .*(Strength|Giant Growth|Giants)/i },
		{ id: 'agility', label: 'Agility elixir', prof: 'Alchemy', re: /^Elixir of .*(Agility|Mongoose)/i },
		{ id: 'mana', label: 'Intellect elixir', prof: 'Alchemy', re: /^Elixir of .*(Wisdom|Intellect|Sages)/i },
		{ id: 'fire', label: 'Fire power elixir', prof: 'Alchemy', re: /^Elixir of .*Firepower/i },
		{ id: 'shadow', label: 'Shadow power elixir', prof: 'Alchemy', re: /^Elixir of .*Shadow Power/i },
		{ id: 'frost', label: 'Frost power elixir', prof: 'Alchemy', re: /^Elixir of .*Frost Power/i },
		{ id: 'defense', label: 'Armor elixir', prof: 'Alchemy', re: /^Elixir of .*Defense/i },
		{ id: 'fortitude', label: 'Stamina elixir', prof: 'Alchemy', re: /^Elixir of .*Fortitude/i },
		{ id: 'scope', label: 'Scope', prof: 'Engineering', re: /Scope$/i },
		// WHAT: Healing potions are First Aid on Forever (verified in saved data: no Alchemy recipe makes one), so each
		//       character makes its own (incident-010). The name match still finds an Alchemy one where a client has it.
		{ id: 'healing', label: 'Healing potions', prof: 'First Aid', re: /Healing Potion$/i },
		{ id: 'manapot', label: 'Mana potions', prof: 'Alchemy', re: /Mana Potion$/i },
		// WHAT: Everyone has First Aid and Cooking (user note), so bandages and food are offered to every character.
		{ id: 'bandage', label: 'Bandages', prof: 'First Aid', re: /Bandage$/i },
		// WHAT: Food = a Cooking result in the game's Food & Drink category (class 0, subclass 5). Recipes saved before
		//       the addon stored categories fall back to "any Cooking item except a campfire".
		{ id: 'food', label: 'Food', prof: 'Cooking', test: (r, prof) => prof === 'Cooking' &&
			(r.cls != null ? Number(r.cls) === 0 && Number(r.sub) === 5 : !/Campfire/i.test(String(r.name || ''))) },
	];
	const kindMatches = (k, r, prof) => (k.test ? k.test(r, prof) : k.re.test(String(r.name || '')));
	const KIND = Object.fromEntries(KINDS.map(k => [k.id, k]));
	// WHAT: Professions every character has, whose items each character makes for itself (see bestOfKind).
	const SELF_MADE = new Set(['First Aid']);

	// WHAT: Which kinds each spec wants (GearQuest's spec IDs), and each class's default spec.
	// WHY:  User request: elixirs follow the spec selected for the character (holy paladin → intellect, retribution →
	//       strength). A character never checked by GearQuest uses GearQuest's default spec for its class.
	const SPEC_KINDS = {
		WARRIOR: { arms: ['strength', 'agility'], fury: ['strength', 'agility'], protection: ['defense', 'fortitude', 'strength'] },
		PALADIN: { retribution: ['strength', 'agility'], holy: ['mana'], protection: ['defense', 'fortitude', 'strength'], shockadin: ['mana', 'strength'] },
		HUNTER: { beast_mastery: ['agility', 'scope'], marksmanship: ['agility', 'scope'], survival: ['agility', 'scope'] },
		ROGUE: { combat: ['agility'], assassination: ['agility'], subtlety: ['agility'] },
		PRIEST: { shadow: ['shadow', 'mana'], discipline: ['mana'], holy: ['mana'] },
		SHAMAN: { elemental: ['mana'], enhancement: ['strength', 'agility'], enhancement_tank: ['defense', 'fortitude', 'strength'], restoration: ['mana'] },
		MAGE: { frost: ['frost', 'mana'], fire: ['fire', 'mana'], arcane: ['mana'], battlemage_frost: ['frost', 'mana'], battlemage_fire: ['fire', 'mana'], battlemage_arcane: ['mana'] },
		WARLOCK: { affliction: ['shadow', 'mana'], demonology: ['shadow', 'mana'], destruction: ['shadow', 'fire', 'mana'] },
		DRUID: { feral: ['agility', 'strength'], bear: ['defense', 'fortitude', 'agility'], balance: ['mana'], restoration: ['mana'] },
	};
	const DEFAULT_SPEC = { WARRIOR: 'arms', PALADIN: 'retribution', HUNTER: 'beast_mastery', ROGUE: 'combat', PRIEST: 'shadow',
		SHAMAN: 'elemental', MAGE: 'frost', WARLOCK: 'affliction', DRUID: 'feral' };
	const NO_MANA = { WARRIOR: true, ROGUE: true };
	const specLabel = s => String(s || '').split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

	// WHAT: The kinds to offer one alt: its spec's elixirs (and scope), then healing potions, and mana potions for
	//       classes that use mana. Unknown class → nothing (the panel says so).
	function kindsFor(classFile, spec) {
		const byClass = SPEC_KINDS[classFile];
		if (!byClass) return [];
		const list = (byClass[spec] || byClass[DEFAULT_SPEC[classFile]] || []).slice();
		list.push('healing');
		if (!NO_MANA[classFile]) list.push('manapot');
		list.push('bandage', 'food');
		return list;
	}

	// WHAT: The best recipe of a kind an alt can use: highest required level not above the alt's level, among recipes
	//       the saved crafters know. Ties: the alt itself (it makes its own, nothing to mail), then best crafter skill.
	//       A recipe whose level isn't saved yet counts as 1.
	// WHAT: True when rank list `a` is higher than `b` at the first place they differ.
	const beats = (a, b) => { const i = a.findIndex((v, j) => v !== b[j]); return i >= 0 && a[i] > b[i]; };
	function bestOfKind(c, kindId, level, forKey) {
		const k = KIND[kindId];
		let best = null;
		for (const [key, cr] of Object.entries(c.crafters || {})) {
			for (const [prof, p] of Object.entries(cr.professions || {})) {
				// WHAT: First Aid recipes only count for the character itself.
				// WHY:  incident-010: every character has First Aid (user), so its bandages and potions are made by the
				//       character that uses them, never farmed out to another character and mailed over.
				if (SELF_MADE.has(prof) && key !== forKey) continue;
				for (const [rid, r] of Object.entries(p.recipes || {})) {
					if (!r.item || !kindMatches(k, r, prof)) continue;
					const req = Number(r.req) || 1;
					if (level && req > level) continue;
					const skill = Number(p.skill) || 0, own = key === forKey ? 1 : 0, ilvl = Number(r.ilvl) || 0;
					// WHAT: Rank by required level, then item level (bandages have no required level), then "makes its
					//       own", then crafter skill.
					const rank = [req, ilvl, own, skill];
					if (!best || beats(rank, best.rank)) best = { key, prof, rid, recipe: r, req, skill, own, rank };
				}
			}
		}
		return best;
	}

	// WHAT: When no crafter knows a kind: who has the profession but hasn't had its window saved, else nobody.
	// NOTE: A First Aid kind is about the character itself (incident-010): its own window, or its own missing recipe.
	function kindHint(c, kindId, forKey) {
		const prof = KIND[kindId].prof;
		if (SELF_MADE.has(prof) && forKey) {
			const mine = (((c.crafters || {})[forKey] || {}).professions || {})[prof];
			return mine ? `no ${prof} recipe for this yet` : `open ${prof} on ${who(c, forKey).name} once to save its recipes`;
		}
		if (Object.values(c.crafters || {}).some(cr => (cr.professions || {})[prof])) return `no ${prof} recipe for this yet`;
		for (const [key, ch] of Object.entries(c.characters || {})) {
			if (Object.values((ch && ch.professions) || {}).some(r => r && r.name === prof)) return `open ${prof} on ${who(c, key).name} once to save its recipes`;
		}
		return `none of your characters has ${prof}`;
	}

	// WHAT: The ticked crafts including the consumable amounts typed per alt (picks.alt[alt][kind] = how many).
	// WHY:  Consumables are stored by kind, not recipe, so a better rank learned later (or the alt levelling) moves the
	//       amount to the new best recipe automatically.
	function effectivePicks(c, p) {
		const qty = Object.assign({}, p.qty), forAlts = {};
		for (const [pk, list] of Object.entries(p.forAlts || {})) forAlts[pk] = list.slice();
		for (const [alt, kinds] of Object.entries(p.alt || {})) {
			const level = altLevel(c, alt);
			for (const [kindId, n] of Object.entries(kinds || {})) {
				const want = Math.floor(Number(n) || 0);
				if (want <= 0 || !KIND[kindId]) continue;
				const best = bestOfKind(c, kindId, level, alt);
				if (!best) continue;
				const pk = pickKey(best.key, best.rid);
				qty[pk] = (Number(qty[pk]) || 0) + Math.ceil(want / (Number(best.recipe.qty) || 1));
				if (!(forAlts[pk] = forAlts[pk] || []).includes(alt)) forAlts[pk].push(alt);
			}
		}
		return { qty, forAlts };
	}
	const altLevel = (c, key) => Number(((c.characters || {})[key] || {}).level) || Number(((c.upgrades || {})[key] || {}).level) || 0;

	// WHAT: Each alt's saved upgrades, split into ones a saved crafter can make now and the rest (with the reason),
	//       plus the consumable kinds its spec wants. Every non-ignored character gets a panel; one GearQuest hasn't
	//       checked yet still gets consumables (by its class's default spec).
	// WHY:  Ignored characters (the bank alt) aren't gearing up, so they're left out.
	function altUpgrades(c) {
		const ign = c.ignored || {};
		const keys = [...new Set([...Object.keys(c.upgrades || {}), ...Object.keys(c.characters || {})])].filter(k => !ign[k]);
		return keys.map(key => {
			const rec = (c.upgrades || {})[key] || null;
			const ch = (c.characters || {})[key] || {};
			const classFile = (rec && rec.classFile) || ch.classFile;
			const spec = (rec && rec.spec) || DEFAULT_SPEC[classFile] || null;
			const can = [], cannot = [];
			for (const u of (rec && rec.items) || []) {
				// WHAT: Skip entries with no profession name (saved by addon versions before that filter existed).
				if (!u || !u.prof) continue;
				const makers = makersOf(c, u.item);
				if (makers.length) can.push({ u, maker: makers[0] }); else cannot.push({ u, why: whyNot(c, u) });
			}
			const nowLevel = ch.level;
			const level = altLevel(c, key);
			const kinds = kindsFor(classFile, spec).map(id => ({ id, best: bestOfKind(c, id, level, key) }));
			return { key, rec, can, cannot, spec, level, kinds,
				stale: rec && nowLevel && rec.level && nowLevel > rec.level ? nowLevel : null };
		}).sort((a, b) => who(c, a.key).name.localeCompare(who(c, b.key).name));
	}

	// WHAT: Places whose counts are missing: characters never counted, the source's bank never seen.
	// WHY:  incident-008: the page must say "not counted yet" rather than imply the materials don't exist.
	function uncounted(c, sourceKey) {
		const inv = c.inventory || {};
		const notes = allKeys(c).filter(k => !inv[k]).map(k => `${who(c, k).name}'s bags`);
		if (sourceKey && inv[sourceKey] && !inv[sourceKey].bankAt) notes.unshift(`${who(c, sourceKey).name}'s bank`);
		return notes;
	}

	// ---------------------------------------------------------------------------------------------
	// Picks: { source: key | null, qty: { "crafterKey|recipeID": n }, forAlts: { "crafterKey|recipeID": [altKey] },
	//         mode: "fewest" | "gather" }
	// ---------------------------------------------------------------------------------------------

	// NOTE: alt: { altKey: { kindId: n } } — elixirs / potions / scopes typed per alt (see effectivePicks).
	let picks = { source: null, qty: {}, forAlts: {}, mode: 'fewest', alt: {} };
	let useServer = false, saveError = null, rerender = () => {}, saveTimer = null;
	let filter = '';
	// WHAT: Fills in missing fields of saved picks. WHY: Files saved before forAlts/mode existed must still load.
	const normalise = d => ({
		source: (d && typeof d.source === 'string') ? d.source : null,
		qty: (d && d.qty) || {},
		forAlts: (d && d.forAlts && typeof d.forAlts === 'object') ? d.forAlts : {},
		mode: d && d.mode === 'gather' ? 'gather' : 'fewest',
		alt: (d && d.alt && typeof d.alt === 'object') ? d.alt : {},
	});

	// WHAT: Loads saved picks (server file first, else browser storage) and remembers how to re-render.
	async function init(renderFn, server) {
		rerender = renderFn || rerender;
		useServer = !!server;
		try {
			if (!useServer) throw new Error('no server');
			const res = await fetch('/api/crafts', { cache: 'no-store' });
			const data = await res.json();
			if (data && data.error) throw new Error(data.error);
			picks = normalise(data);
		} catch (e) {
			try { picks = normalise(JSON.parse(localStorage.getItem(LS_KEY) || '{}')); } catch (e2) { /* keep empty */ }
		}
	}

	// WHAT: Saves picks shortly after the last change (browser copy always, project file when served).
	// WHY:  Clicking a quantity spinner several times shouldn't write the file each time.
	function save() {
		localStorage.setItem(LS_KEY, JSON.stringify(picks));
		if (!useServer) return;
		clearTimeout(saveTimer);
		saveTimer = setTimeout(async () => {
			try {
				const res = await fetch('/api/crafts', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-AttSum': '1' }, body: JSON.stringify(picks) });
				saveError = res.ok ? null : `Saving to the project folder failed (${res.status}); kept in this browser.`;
			} catch (e) {
				saveError = 'Saving to the project folder failed; kept in this browser.';
			}
			if (saveError) rerender();
		}, 400);
	}

	const getCollapsed = () => { try { return new Set(JSON.parse(localStorage.getItem(COLLAPSE_KEY) || '[]')); } catch (e) { return new Set(); } };

	// ---------------------------------------------------------------------------------------------
	// HTML
	// ---------------------------------------------------------------------------------------------

	const nameHtml = w => `<span class="cr-who"${w.color ? ` style="color:${esc(w.color)}"` : ''}>${esc(w.name)}</span>`;
	const itemsHtml = (c, list) => list.map(x => `<li><b>${esc(x.n)}</b> × ${esc(itemName(c, x.id))}` +
		(x.viaOthers ? ` <span class="cr-note">(${esc(x.viaOthers)} arrive from other characters first)</span>` : '') +
		(x.from ? ` <span class="cr-note">from ${nameHtml(who(c, x.from))}</span>` : '') +
		(x.made ? ` <span class="cr-note">(make them first)</span>` : '') + `</li>`).join('');
	const ago = ts => {
		if (!ts) return 'never';
		const h = (Date.now() / 1000 - ts) / 3600;
		return h < 1 ? 'under an hour ago' : h < 48 ? Math.round(h) + ' h ago' : Math.round(h / 24) + ' days ago';
	};

	// WHAT: The page. model.crafting carries the raw crafters / inventory / itemNames / characters / ignored.
	function html(model) {
		const c = model.crafting || {};
		const crafterKeys = Object.keys(c.crafters || {}).sort((a, b) => who(c, a).name.localeCompare(who(c, b).name));
		if (!crafterKeys.length) {
			return `<div class="empty"><h2>Crafting</h2><p>No recipes saved yet. In game, open each crafting profession window ` +
				`once on each crafter; the addon saves its recipes. Then <code>/reload</code> or log out.</p></div>`;
		}
		const source = picks.source && allKeys(c).includes(picks.source) ? picks.source : defaultSource(c);
		const gather = picks.mode === 'gather' && !!source;
		const eff = effectivePicks(c, picks);
		const result = plan(c, eff.qty, source, { mode: gather ? 'gather' : 'fewest', forAlts: eff.forAlts });
		const collapsed = getCollapsed();

		// WHAT: Toolbar: source picker, search, clear.
		// WHY:  In fewest-mails mode the source is only a preference (it wins ties); gathering sends everything through it.
		const options = allKeys(c).map(k => who(c, k)).sort((a, b) => a.name.localeCompare(b.name))
			.map(w => `<option value="${esc(w.key)}"${w.key === source ? ' selected' : ''}>${esc(w.name)}</option>`).join('');
		const ticked = Object.values(eff.qty).filter(n => Number(n) > 0).length;
		let out = `<div class="cr-wrap"><div class="cr-top">` +
			`<label>${gather ? 'Materials come from' : 'Prefer materials from'} <select id="cr-source"><option value="">(nobody)</option>${options}</select></label>` +
			(source ? `<label class="cr-sub"><input type="checkbox" id="cr-gather"${gather ? ' checked' : ''}> Gather everything at ${esc(who(c, source).name)} first</label>` : '') +
			`<input id="cr-filter" type="search" placeholder="Find a craft…" value="${esc(filter)}">` +
			(ticked ? `<button id="cr-clear">Clear ${ticked} tick${ticked > 1 ? 's' : ''}</button>` : '') +
			(saveError ? `<span class="error">${esc(saveError)}</span>` : '') + `</div>`;

		out += `<div class="cr-cols"><div class="cr-list">`;
		out += upgradesHtml(c, collapsed);
		// WHAT: Left column, below the upgrades: crafters → professions → recipes with a quantity box.
		out += `<h3>All recipes</h3>`;
		// WHAT: Crafters in race groups too, same order as the upgrades above.
		const crafterGroups = byRace(c, crafterKeys);
		for (const key of crafterGroups.flatMap(g => g.keys)) {
			const g = crafterGroups.find(x => x.keys[0] === key);
			if (g) out += raceHead(crafterGroups, g);
			const w = who(c, key), cr = c.crafters[key];
			const profs = Object.entries(cr.professions || {}).sort((a, b) => a[0].localeCompare(b[0]));
			out += `<details class="cr-crafter" data-crafter="${esc(key)}"${collapsed.has(key) ? '' : ' open'}><summary>${nameHtml(w)} ` +
				`<span class="cr-sub">${profs.map(([n, p]) => `${esc(n)} ${esc(p.skill)}/${esc(p.max)}`).join(' · ')}</span></summary>`;
			for (const [prof, p] of profs) {
				const recipes = Object.entries(p.recipes || {}).sort((a, b) => String(a[1].name).localeCompare(String(b[1].name)));
				out += `<div class="cr-prof">${esc(prof)} <span class="cr-sub">${recipes.length} recipe${recipes.length === 1 ? '' : 's'} · saved ${esc(ago(p.scanned))}</span></div>`;
				for (const [rid, r] of recipes) {
					const pk = pickKey(key, rid);
					const q = Number(picks.qty[pk]) || 0;
					const mats = (r.mats || []).map(m => `${m[1]} ${itemName(c, m[0])}`).join(', ');
					out += `<label class="cr-row${q > 0 ? ' on' : ''}" data-find="${esc(String(r.name || '').toLowerCase())}">` +
						`<input class="cr-qty" type="number" min="0" max="999" value="${q}" data-pick="${esc(pk)}">` +
						`<span class="cr-rname">${esc(r.name || itemName(c, r.item))}${r.qty > 1 ? ` <span class="cr-sub">×${esc(r.qty)}</span>` : ''}</span>` +
						`<span class="cr-mats">${esc(mats)}</span></label>`;
				}
			}
			out += `</details>`;
		}
		out += `</div>`;

		// WHAT: Right column: the mail list.
		out += `<div class="cr-mail"><h3>Mail list</h3>`;
		const notes = uncounted(c, source);
		if (!Object.keys(c.inventory || {}).length) {
			// WHAT: Nothing counted at all (e.g. right after updating the addon): one short instruction instead of a list.
			out += `<p class="cr-warn">No bags or banks counted yet. Log in once on each character, and open the bank on ` +
				`your bank alt; until then everything shows as missing.</p>`;
		} else if (notes.length) {
			out += `<p class="cr-warn">Not counted yet: ${esc(notes.join(', '))}. Log in (and open the bank) on those once, ` +
				`or the list may ask for materials you already have.</p>`;
		}
		if (source && (c.inventory || {})[source]) {
			const inv = c.inventory[source];
			out += `<p class="cr-sub">${nameHtml(who(c, source))}: bags counted ${esc(ago(inv.bagsAt))}, bank ${esc(ago(inv.bankAt))}, ` +
				`mailbox ${esc(ago(inv.mailAt))}.</p>`;
		}
		if (!result.crafters.length) {
			out += `<p class="cr-sub">Tick crafts on the left (set how many) to build the list.</p>`;
		} else {
			out += `<p class="cr-sub"><b>${result.mails}</b> mail${result.mails === 1 ? '' : 's'} in all.</p>`;
		}
		// WHAT: Mailed items already count as the recipient's; first say where to take them out of the mailbox.
		for (const m of mailToCollect(c, result, gather ? source : null)) {
			out += `<div class="cr-block"><h4>First, on ${nameHtml(who(c, m.key))}, take from the mailbox</h4>` +
				`<ul>${itemsHtml(c, m.items)}</ul></div>`;
		}
		if (!gather) {
			out += fewestHtml(c, result);
		} else {
			out += gatherHtml(c, result, source);
		}
		if (result.missing.length) {
			const byId = {};
			for (const m of result.missing) add(byId, m.id, m.n);
			out += `<div class="cr-block cr-missing"><h4>Still missing (buy or gather)</h4><ul>` +
				itemsHtml(c, Object.entries(byId).map(([id, n]) => ({ id, n }))) + `</ul></div>`;
		}
		out += `</div></div></div>`;
		return out;
	}

	// WHAT: "Then craft" lines for a crafter: what to make, and which alt each made item is mailed to.
	const craftsHtml = (c, e) => e.crafts.map(x => `${esc(x.qty)} × ${esc(x.name)}` +
		(x.auto ? ` <span class="cr-note">(material, make first)</span>` : '') +
		(x.forAlts.length ? ` <span class="cr-note">→ mail to ${x.forAlts.map(k => nameHtml(who(c, k))).join(', ')}</span>` : '')).join('<br>');

	// WHAT: Fewest-mails list, grouped by sender. WHY: The user logs in to each sender once and sends all its mail.
	function fewestHtml(c, result) {
		let out = '';
		const bySender = {};
		for (const e of result.crafters) {
			for (const s of e.send) ((bySender[s.from] = bySender[s.from] || {})[e.key] = bySender[s.from][e.key] || []).push(s);
		}
		const senders = Object.keys(bySender).sort((a, b) => who(c, a).name.localeCompare(who(c, b).name));
		for (const from of senders) {
			out += `<div class="cr-block"><h4>On ${nameHtml(who(c, from))}, mail</h4>` +
				Object.entries(bySender[from]).map(([to, items]) => `<div class="cr-from">to ${nameHtml(who(c, to))}` +
					`<ul>${itemsHtml(c, items.map(s => ({ id: s.id, n: s.n, made: s.made })))}</ul></div>`).join('') + `</div>`;
		}
		for (const e of result.crafters) {
			out += `<div class="cr-block"><h4>Then on ${nameHtml(who(c, e.key))}, craft` +
				`${e.ready ? ' <span class="cr-ok">✓ has everything now</span>' : ''}</h4><p class="cr-sub">${craftsHtml(c, e)}</p></div>`;
		}
		return out;
	}

	// WHAT: Gather-at-the-source list (the original layout): others → source first, then source → each crafter.
	function gatherHtml(c, result, source) {
		let out = '';
		if (result.toSource.length) {
			out += `<div class="cr-block"><h4>First, send to ${nameHtml(who(c, source))}</h4>` +
				result.toSource.map(t => `<div class="cr-from">from ${nameHtml(who(c, t.key))}<ul>${itemsHtml(c, t.items)}</ul></div>`).join('') + `</div>`;
		}
		for (const e of result.crafters) {
			const wc = who(c, e.key);
			const what = craftsHtml(c, e);
			if (e.key === source) {
				out += `<div class="cr-block"><h4>${nameHtml(wc)} crafts with its own materials</h4><p class="cr-sub">${what}</p></div>`;
				continue;
			}
			out += `<div class="cr-block"><h4>${nameHtml(who(c, source))} → ${nameHtml(wc)}` +
				`${e.ready ? ' <span class="cr-ok">✓ has everything</span>' : ''}</h4><p class="cr-sub">${what}</p>` +
				(e.send.length ? `<ul>${itemsHtml(c, e.send)}</ul>` : '') + `</div>`;
		}
		return out;
	}

	// WHAT: The "Upgrades for your alts" section: per alt, GearQuest's crafted upgrades a saved crafter can make (with a
	//       tick button), then the ones nobody can make yet, folded, with the reason.
	// WHY:  The user's goal: "a 'what to craft to make alt the best'". Ticking here sets the craft's quantity and
	//       remembers the alt, so the mail list ends with "→ mail to <alt>".
	function upgradesHtml(c, collapsed) {
		const alts = altUpgrades(c);
		if (!alts.length) {
			return `<h3>Upgrades for your alts</h3><p class="cr-sub">None saved yet. With GearQuest installed, log in to an alt ` +
				`and wait a few seconds; its crafted upgrades are saved then.</p>`;
		}
		let out = `<h3>Upgrades for your alts</h3>`;
		// WHAT: Alts in race groups (byRace), a heading where a new group starts.
		const groups = byRace(c, alts.map(x => x.key));
		const order = groups.flatMap(g => g.keys.map(k => ({ a: alts.find(x => x.key === k), g })));
		let lastGroup = null;
		for (const { a, g } of order) {
			if (g !== lastGroup) { out += raceHead(groups, g); lastGroup = g; }
			const w = who(c, a.key), id = 'alt:' + a.key;
			const ordered = a.kinds.filter(k => Number(((picks.alt || {})[a.key] || {})[k.id]) > 0).length;
			out += `<details class="cr-crafter cr-alt" data-crafter="${esc(id)}"${collapsed.has(id) ? '' : ' open'}><summary>${nameHtml(w)} ` +
				`<span class="cr-sub">level ${esc(a.level || '?')}${a.spec ? ' · ' + esc(specLabel(a.spec)) : ''} · ` +
				(a.rec ? `${a.can.length} gear craftable · checked ${esc(ago(a.rec.scanned))}` : 'gear not checked yet') +
				(ordered ? ` · ${ordered} consumable${ordered > 1 ? 's' : ''} ordered` : '') + `</span></summary>`;
			if (a.stale) out += `<p class="cr-warn">Checked at level ${esc(a.rec.level)}; now ${esc(a.stale)}. Log in to it to refresh.</p>`;
			if (!a.rec) out += `<p class="cr-sub cr-pad">Log in to it (with GearQuest) to list crafted gear upgrades and use its chosen spec.</p>`;
			else if (!a.can.length) out += `<p class="cr-sub cr-pad">No gear your crafters can make yet.</p>`;
			for (const { u, maker } of a.can) {
				const pk = pickKey(maker.key, maker.rid);
				const on = ((picks.forAlts || {})[pk] || []).includes(a.key);
				out += `<div class="cr-row cr-up${on ? ' on' : ''}" data-find="${esc(itemName(c, u.item).toLowerCase())}">` +
					`<button class="cr-tick" data-up-pick="${esc(pk)}" data-alt="${esc(a.key)}">${on ? '✓ Ticked' : 'Tick'}</button>` +
					`<span class="cr-rname"><span class="cr-slot">${esc(u.slot)}</span> ${esc(itemName(c, u.item))}</span>` +
					`<span class="cr-mats">${gainText(u)} · ${nameHtml(who(c, maker.key))} (${esc(maker.prof)})</span></div>`;
			}
			if (a.cannot.length) {
				out += `<details class="cr-more"><summary class="cr-sub">${a.cannot.length} more nobody can make yet</summary>` +
					a.cannot.map(({ u, why }) => `<div class="cr-row cr-up cr-no"><span class="cr-rname"><span class="cr-slot">${esc(u.slot)}</span> ` +
						`${esc(itemName(c, u.item))}</span><span class="cr-mats">${gainText(u)} · ${esc(why)}</span></div>`).join('') + `</details>`;
			}
			out += consumablesHtml(c, a);
			out += `</details>`;
		}
		return out;
	}

	// WHAT: One alt's elixir / scope / potion rows: an amount box per kind its spec wants, the best item a crafter
	//       can make for its level, or why there's none.
	// WHY:  User request: potions as a field ("_5_ Potions"), elixirs by the character's selected spec.
	function consumablesHtml(c, a) {
		if (!a.kinds.length) return '';
		const mine = (picks.alt || {})[a.key] || {};
		let out = `<div class="cr-prof">Elixirs, potions, food and bandages</div>`;
		for (const { id, best } of a.kinds) {
			const k = KIND[id], n = Number(mine[id]) || 0;
			const detail = best
				? `${esc(best.recipe.name)}${best.recipe.req ? ` <span class="cr-note">(level ${esc(best.recipe.req)})</span>` : ''} · ` +
					`${nameHtml(who(c, best.key))} (${esc(best.prof)})`
				: esc(kindHint(c, id, a.key));
			out += `<label class="cr-row cr-up cr-cons-row${n > 0 ? ' on' : ''}${best ? '' : ' cr-dim'}" data-find="${esc(k.label.toLowerCase())}">` +
				(best ? `<input class="cr-qty cr-cons" type="number" min="0" max="999" value="${n}" data-alt="${esc(a.key)}" data-kind="${esc(id)}">` : '<span></span>') +
				`<span class="cr-rname">${esc(k.label)}</span><span class="cr-mats">${detail}</span></label>`;
		}
		return out;
	}

	// WHAT: An upgrade's gain as GearQuest scores it. WHY: "?" when GearQuest couldn't compare with the worn piece.
	const gainText = u => u.gain == null ? 'gain ?' : `+${esc(u.gain)}${u.empty ? ' (empty slot)' : ''}`;

	// WHAT: Applies the search filter after each render. WHY: Filtering hides rows in place so typing keeps focus.
	function applyFilter(container) {
		const f = filter.trim().toLowerCase();
		(container || document).querySelectorAll('.cr-row').forEach(row => {
			row.style.display = !f || row.dataset.find.includes(f) ? '' : 'none';
		});
	}
	function afterRender(container) { applyFilter(container); }

	// ---------------------------------------------------------------------------------------------
	// Events (delegated from app.js); return true when the page must re-render
	// ---------------------------------------------------------------------------------------------

	function handleChange(target) {
		if (target.id === 'cr-source') { picks.source = target.value || null; save(); return true; }
		if (target.id === 'cr-gather') { picks.mode = target.checked ? 'gather' : 'fewest'; save(); return true; }
		// WHAT: An elixir / potion / scope amount typed for an alt (0 or empty removes it).
		if (target.classList && target.classList.contains('cr-cons')) {
			const alt = target.dataset.alt, kind = target.dataset.kind;
			const n = Math.max(0, Math.min(999, Math.floor(Number(target.value) || 0)));
			const kinds = picks.alt[alt] = picks.alt[alt] || {};
			if (n > 0) kinds[kind] = n; else delete kinds[kind];
			if (!Object.keys(kinds).length) delete picks.alt[alt];
			save();
			return true;
		}
		if (target.classList && target.classList.contains('cr-qty')) {
			const pk = target.dataset.pick;
			const n = Math.max(0, Math.min(999, Math.floor(Number(target.value) || 0)));
			if (n > 0) picks.qty[pk] = n; else delete picks.qty[pk];
			// WHAT: Lowering the quantity below the number of alts it was ticked for drops the last alts.
			// WHY:  "→ mail to" must never name more alts than items being made.
			const alts = picks.forAlts[pk];
			if (alts && alts.length > n) { if (n > 0) picks.forAlts[pk] = alts.slice(0, n); else delete picks.forAlts[pk]; }
			save();
			return true;
		}
		return false;
	}

	// WHAT: Tick / untick an upgrade for an alt: adds or removes one of that craft and the alt it's for.
	// WHY:  Two alts wanting the same piece from the same crafter means making two, each mailed to its alt.
	function toggleUpgrade(pk, alt) {
		const alts = picks.forAlts[pk] || [];
		const q = Number(picks.qty[pk]) || 0;
		if (alts.includes(alt)) {
			const rest = alts.filter(k => k !== alt);
			if (rest.length) picks.forAlts[pk] = rest; else delete picks.forAlts[pk];
			if (q > 1) picks.qty[pk] = q - 1; else delete picks.qty[pk];
		} else {
			picks.forAlts[pk] = alts.concat([alt]);
			// WHAT: One more of the craft for this alt (untick takes it away again). WHY: Symmetric and predictable.
			picks.qty[pk] = q + 1;
		}
	}
	function handleInput(target) {
		if (target.id === 'cr-filter') { filter = target.value; applyFilter(); }
	}
	function handleClick(target) {
		if (target.id === 'cr-clear') { picks.qty = {}; picks.forAlts = {}; picks.alt = {}; save(); return true; }
		const tick = target.closest && target.closest('.cr-tick');
		if (tick) { toggleUpgrade(tick.dataset.upPick, tick.dataset.alt); save(); return true; }
		// WHAT: Remember which crafters are folded. WHY: Re-renders rebuild the page; folds should stay as the user left them.
		const sum = target.closest && target.closest('details.cr-crafter > summary');
		if (sum) {
			const key = sum.parentElement.dataset.crafter, set = getCollapsed();
			// WHAT: The click toggles the element after this handler, so the current state is the old one.
			if (sum.parentElement.open) set.add(key); else set.delete(key);
			localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...set]));
		}
		return false;
	}

	const api = { init, html, afterRender, handleChange, handleInput, handleClick, plan, held, inMail, mailToCollect, defaultSource, uncounted, itemName,
		altUpgrades, whyNot, makersOf, toggleUpgrade, kindsFor, bestOfKind, effectivePicks, _picks: () => picks };
	if (typeof module !== 'undefined' && module.exports) module.exports = api;
	else root.AttCraftView = api;
})(typeof window !== 'undefined' ? window : globalThis);
