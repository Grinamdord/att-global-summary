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

	// WHAT: How many of an item a character holds, bags + bank. WHY: Either place counts as "has it".
	function held(c, key, id) {
		const r = (c.inventory || {})[key];
		if (!r) return 0;
		return (Number((r.bags || {})[id]) || 0) + (Number((r.bank || {})[id]) || 0);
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
			out.crafters.push({ key: ck, crafts: crafts[ck], send, senders });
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
			out.crafters.push({ key, crafts: crafts[key], send });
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

	// WHAT: Each alt's saved upgrades, split into ones a saved crafter can make now and the rest (with the reason).
	// WHY:  Ignored characters (the bank alt) aren't gearing up, so they're left out.
	function altUpgrades(c) {
		const ign = c.ignored || {};
		return Object.entries(c.upgrades || {}).filter(([k]) => !ign[k]).map(([key, rec]) => {
			const can = [], cannot = [];
			for (const u of rec.items || []) {
				// WHAT: Skip entries with no profession name (saved by addon versions before that filter existed).
				if (!u || !u.prof) continue;
				const makers = makersOf(c, u.item);
				if (makers.length) can.push({ u, maker: makers[0] }); else cannot.push({ u, why: whyNot(c, u) });
			}
			const nowLevel = ((c.characters || {})[key] || {}).level;
			return { key, rec, can, cannot, stale: nowLevel && rec.level && nowLevel > rec.level ? nowLevel : null };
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

	let picks = { source: null, qty: {}, forAlts: {}, mode: 'fewest' };
	let useServer = false, saveError = null, rerender = () => {}, saveTimer = null;
	let filter = '';
	// WHAT: Fills in missing fields of saved picks. WHY: Files saved before forAlts/mode existed must still load.
	const normalise = d => ({
		source: (d && typeof d.source === 'string') ? d.source : null,
		qty: (d && d.qty) || {},
		forAlts: (d && d.forAlts && typeof d.forAlts === 'object') ? d.forAlts : {},
		mode: d && d.mode === 'gather' ? 'gather' : 'fewest',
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
		const result = plan(c, picks.qty, source, { mode: gather ? 'gather' : 'fewest', forAlts: picks.forAlts });
		const collapsed = getCollapsed();

		// WHAT: Toolbar: source picker, search, clear.
		// WHY:  In fewest-mails mode the source is only a preference (it wins ties); gathering sends everything through it.
		const options = allKeys(c).map(k => who(c, k)).sort((a, b) => a.name.localeCompare(b.name))
			.map(w => `<option value="${esc(w.key)}"${w.key === source ? ' selected' : ''}>${esc(w.name)}</option>`).join('');
		const ticked = Object.values(picks.qty).filter(n => Number(n) > 0).length;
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
		for (const key of crafterKeys) {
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
			out += `<p class="cr-sub">${nameHtml(who(c, source))}: bags counted ${esc(ago(inv.bagsAt))}, bank ${esc(ago(inv.bankAt))}.</p>`;
		}
		if (!result.crafters.length) {
			out += `<p class="cr-sub">Tick crafts on the left (set how many) to build the list.</p>`;
		} else {
			out += `<p class="cr-sub"><b>${result.mails}</b> mail${result.mails === 1 ? '' : 's'} in all.</p>`;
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
		for (const a of alts) {
			const w = who(c, a.key), id = 'alt:' + a.key;
			out += `<details class="cr-crafter cr-alt" data-crafter="${esc(id)}"${collapsed.has(id) ? '' : ' open'}><summary>${nameHtml(w)} ` +
				`<span class="cr-sub">level ${esc(a.rec.level)} · ${a.can.length} craftable · checked ${esc(ago(a.rec.scanned))}</span></summary>`;
			if (a.stale) out += `<p class="cr-warn">Checked at level ${esc(a.rec.level)}; now ${esc(a.stale)}. Log in to it to refresh.</p>`;
			if (!a.can.length) out += `<p class="cr-sub">Nothing your crafters can make yet.</p>`;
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
			out += `</details>`;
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
		if (target.id === 'cr-clear') { picks.qty = {}; picks.forAlts = {}; save(); return true; }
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

	const api = { init, html, afterRender, handleChange, handleInput, handleClick, plan, held, defaultSource, uncounted, itemName,
		altUpgrades, whyNot, makersOf, toggleUpgrade, _picks: () => picks };
	if (typeof module !== 'undefined' && module.exports) module.exports = api;
	else root.AttCraftView = api;
})(typeof window !== 'undefined' ? window : globalThis);
