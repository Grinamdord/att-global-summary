/* crafting-view.js — the Crafting view: tick what your crafters should make, get the mail list for the bank alt.
   WHAT: Lists every saved crafter's known recipes (addon: Crafting.lua → db.crafters) with a quantity box each, and
         works out who mails what: the bank alt ("materials come from") sends each crafter what it's short of, other
         characters first send the bank alt what it lacks, and anything nobody has is listed as still missing.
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

	// WHAT: The mail plan for the ticked crafts.
	//   crafters: [{ key, crafts: [{ name, qty }], send: [{ id, n, viaOthers }], ready }]  (source → crafter)
	//   toSource: [{ key, items: [{ id, n }] }]   other characters → source, sent first
	//   missing:  [{ id, n }]                      nobody has enough
	// HOW: Each crafter first uses what it holds. The source covers the rest from what it doesn't need for its own
	//      ticked crafts. Other characters then cover what the source lacks from their spare stock (beyond their own
	//      ticked crafts); that goes to the source first, which forwards it. Whatever is left is missing.
	function plan(c, qtyMap, sourceKey) {
		const needs = {}, crafts = {};
		for (const [pk, q] of Object.entries(qtyMap || {})) {
			const qty = Math.floor(Number(q) || 0);
			if (qty <= 0) continue;
			const [key, rid] = splitPick(pk);
			const found = findRecipe(c, key, rid);
			// WHAT: A pick whose recipe is no longer known (crafter rescanned, forgotten) is skipped.
			if (!found) continue;
			(crafts[key] = crafts[key] || []).push({ name: found.recipe.name || itemName(c, found.recipe.item), qty, prof: found.prof });
			needs[key] = needs[key] || {};
			for (const m of found.recipe.mats || []) add(needs[key], m[0], (Number(m[1]) || 0) * qty);
		}
		const spare = (key, id) => Math.max(0, held(c, key, id) - ((needs[key] || {})[id] || 0));
		const sourcePool = {};
		const poolOf = id => (sourcePool[id] != null ? sourcePool[id] : (sourcePool[id] = sourceKey ? spare(sourceKey, id) : 0));
		const keys = Object.keys(needs).sort((a, b) => who(c, a).name.localeCompare(who(c, b).name));
		const out = { crafters: [], toSource: [], missing: [] };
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
		// WHAT: Merge a crafter's send lines per item and sender (source stock + forwarded) and mark who's ready now.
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

	// WHAT: Places whose counts are missing: characters never counted, the source's bank never seen.
	// WHY:  incident-008: the page must say "not counted yet" rather than imply the materials don't exist.
	function uncounted(c, sourceKey) {
		const inv = c.inventory || {};
		const notes = allKeys(c).filter(k => !inv[k]).map(k => `${who(c, k).name}'s bags`);
		if (sourceKey && inv[sourceKey] && !inv[sourceKey].bankAt) notes.unshift(`${who(c, sourceKey).name}'s bank`);
		return notes;
	}

	// ---------------------------------------------------------------------------------------------
	// Picks: { source: key | null, qty: { "crafterKey|recipeID": n } }
	// ---------------------------------------------------------------------------------------------

	let picks = { source: null, qty: {} };
	let useServer = false, saveError = null, rerender = () => {}, saveTimer = null;
	let filter = '';
	const normalise = d => ({ source: (d && typeof d.source === 'string') ? d.source : null, qty: (d && d.qty) || {} });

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
		(x.from ? ` <span class="cr-note">from ${nameHtml(who(c, x.from))}</span>` : '') + `</li>`).join('');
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
		const result = plan(c, picks.qty, source);
		const collapsed = getCollapsed();

		// WHAT: Toolbar: source picker, search, clear.
		const options = allKeys(c).map(k => who(c, k)).sort((a, b) => a.name.localeCompare(b.name))
			.map(w => `<option value="${esc(w.key)}"${w.key === source ? ' selected' : ''}>${esc(w.name)}</option>`).join('');
		const ticked = Object.values(picks.qty).filter(n => Number(n) > 0).length;
		let out = `<div class="cr-wrap"><div class="cr-top">` +
			`<label>Materials come from <select id="cr-source"><option value="">(nobody)</option>${options}</select></label>` +
			`<input id="cr-filter" type="search" placeholder="Find a craft…" value="${esc(filter)}">` +
			(ticked ? `<button id="cr-clear">Clear ${ticked} tick${ticked > 1 ? 's' : ''}</button>` : '') +
			(saveError ? `<span class="error">${esc(saveError)}</span>` : '') + `</div>`;

		// WHAT: Left column: crafters → professions → recipes with a quantity box.
		out += `<div class="cr-cols"><div class="cr-list">`;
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
		}
		if (result.toSource.length && source) {
			out += `<div class="cr-block"><h4>First, send to ${nameHtml(who(c, source))}</h4>` +
				result.toSource.map(t => `<div class="cr-from">from ${nameHtml(who(c, t.key))}<ul>${itemsHtml(c, t.items)}</ul></div>`).join('') + `</div>`;
		}
		for (const e of result.crafters) {
			const wc = who(c, e.key);
			const what = e.crafts.map(x => `${x.qty} × ${esc(x.name)}`).join(', ');
			if (e.key === source) {
				out += `<div class="cr-block"><h4>${nameHtml(wc)} crafts with its own materials</h4><p class="cr-sub">${what}</p></div>`;
				continue;
			}
			out += `<div class="cr-block"><h4>${source ? `${nameHtml(who(c, source))} → ` : ''}${nameHtml(wc)}` +
				`${e.ready ? ' <span class="cr-ok">✓ has everything</span>' : ''}</h4><p class="cr-sub">${what}</p>` +
				(e.send.length ? `<ul>${itemsHtml(c, e.send)}</ul>` : '') + `</div>`;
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
		if (target.classList && target.classList.contains('cr-qty')) {
			const n = Math.max(0, Math.min(999, Math.floor(Number(target.value) || 0)));
			if (n > 0) picks.qty[target.dataset.pick] = n; else delete picks.qty[target.dataset.pick];
			save();
			return true;
		}
		return false;
	}
	function handleInput(target) {
		if (target.id === 'cr-filter') { filter = target.value; applyFilter(); }
	}
	function handleClick(target) {
		if (target.id === 'cr-clear') { picks.qty = {}; save(); return true; }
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

	const api = { init, html, afterRender, handleChange, handleInput, handleClick, plan, held, defaultSource, uncounted, itemName };
	if (typeof module !== 'undefined' && module.exports) module.exports = api;
	else root.AttCraftView = api;
})(typeof window !== 'undefined' ? window : globalThis);
