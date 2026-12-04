// sets-view.js — "Sets" view: every item set (with or without a set bonus) and how much of it the account has.
//
// WHAT: Builds the sets from the addon's item database (sets.js) and shows them as cards: name, armour type, level
//       range, a progress bar ("5 / 9 looks"), and every piece with its slot, quality colour, collected mark and
//       "where to get it" (ATT's source path) on hover. Controls: character (shows the sets made for its armour type),
//       quality, bonus / no bonus, level, hide complete, sort and a name search.
// WHY:  User request: "a database of all the item sets, including the ones that do not have set bonuses ... select a
//       character and see ... how much of the sets I've collected", with a "where to get it" tooltip. Collected means
//       the account has the look (Forever's transmog collection), the user's "ever had".

(function (root) {
	'use strict';

	const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
	const S = () => root.AttSets;

	// WHAT: Item quality names and colours (the game's own colours, readable on the dark page).
	const QUALITY = [
		{ id: 0, label: 'Poor', color: '#9d9d9d' }, { id: 1, label: 'Common', color: '#ffffff' },
		{ id: 2, label: 'Uncommon', color: '#1eff00' }, { id: 3, label: 'Rare', color: '#4a9eff' },
		{ id: 4, label: 'Epic', color: '#b35cff' }, { id: 5, label: 'Legendary', color: '#ff8000' },
	];
	const qColor = q => (QUALITY[q] || QUALITY[1]).color;

	// WHAT: Level filter choices: [value, label, test(set, characterLevel)].
	// WHY:  A set's "level" is its highest required level (what it takes to wear all of it).
	const LEVELS = [
		['any', 'Any level', () => true],
		['upto', 'Wearable now', (s, lvl) => lvl == null || s.maxLevel <= lvl],
		['near', 'Near my level (±10)', (s, lvl) => lvl == null || Math.abs(s.maxLevel - lvl) <= 10],
		['1-20', 'Level 1–20', s => s.maxLevel <= 20],
		['21-40', 'Level 21–40', s => s.maxLevel > 20 && s.maxLevel <= 40],
		['41-60', 'Level 41–60', s => s.maxLevel > 40],
	];
	const SORTS = [['collected', 'Most collected'], ['level', 'Level'], ['name', 'Name']];
	// WHAT: Completion filter choices: [value, label]. A set is complete when every look in it is collected.
	const COMPLETE = [['all', 'All sets'], ['done', 'Completed'], ['todo', 'Not completed']];
	const isDone = s => !!s.total && s.collected === s.total;

	// ---------------------------------------------------------------------------------------------
	// Saved options (per tab, in localStorage)
	// ---------------------------------------------------------------------------------------------

	// WHAT: Defaults: everyone, Common to Legendary (grey junk hidden), any bonus, any level, by most collected.
	// WHY:  The user asked about white, green, blue and purple sets; grey sets are mostly vendor junk.
	function getOpts(tabId) {
		let o = {};
		try { o = JSON.parse(localStorage.getItem('attsum.sets.' + tabId) || '{}'); } catch (e) { /* defaults */ }
		return {
			char: o.char || '',
			armor: o.armor || 'mine',
			qualities: Array.isArray(o.qualities) ? o.qualities : [1, 2, 3, 4, 5],
			bonus: o.bonus || 'all',
			level: LEVELS.some(l => l[0] === o.level) ? o.level : 'any',
			// WHAT: Completion filter: 'all', 'done' (completed) or 'todo' (not completed). WHY: User request (a menu
			//       instead of the "Hide complete" box); a saved hideComplete tick carries over as 'todo'.
			complete: COMPLETE.some(c => c[0] === o.complete) ? o.complete : (o.hideComplete ? 'todo' : 'all'),
			sort: SORTS.some(s => s[0] === o.sort) ? o.sort : 'collected',
			find: o.find || '',
		};
	}
	const setOpts = (tabId, o) => localStorage.setItem('attsum.sets.' + tabId, JSON.stringify(o));

	// WHAT: Sets are rebuilt only when the item database object changes (each file re-read makes a new one).
	// WHY:  Grouping ~10,000 items takes a moment; filters and sorting shouldn't redo it.
	let cache = { items: null, sets: [] };
	function setsOf(model) {
		const items = model.itemDB && model.itemDB.items;
		if (items !== cache.items) {
			cache = { items, sets: items ? S().buildSets(items) : [] };
			// WHAT: A key per set that survives a rebuild (name + first piece). WHY: The 3D preview re-finds its set after
			//       the saved file is re-read; style splits share names but not first pieces, so keys stay unique.
			for (const s of cache.sets) s.key = s.name + '|' + (s.pieces[0] ? s.pieces[0].id : '');
		}
		return cache.sets;
	}
	const findSet = key => cache.sets.find(s => s.key === key) || null;
	// WHAT: The model and tab of the last render. WHY: The "3D" button's click handler needs them to open the preview.
	let last = { model: null, tabId: null };
	const canPreview = tabId => tabId === 'forever' && !!root.AttViewer;

	// ---------------------------------------------------------------------------------------------
	// Rendering
	// ---------------------------------------------------------------------------------------------

	// WHAT: The sets passing the current filters, sorted.
	function visibleSets(sets, opts, ch) {
		const lvl = ch ? ch.level : null;
		const levelTest = (LEVELS.find(l => l[0] === opts.level) || LEVELS[0])[2];
		const out = sets.filter(s =>
			opts.qualities.includes(s.quality) &&
			(opts.bonus === 'all' || (opts.bonus === 'yes') === s.bonus) &&
			(!ch || opts.armor === 'all' || S().forClass(s, ch.classFile)) &&
			levelTest(s, lvl) &&
			(opts.complete === 'all' || (opts.complete === 'done') === isDone(s)));
		const frac = s => (s.total ? s.collected / s.total : 0);
		const by = {
			collected: (a, b) => frac(b) - frac(a) || b.collected - a.collected || a.maxLevel - b.maxLevel || a.name.localeCompare(b.name),
			level: (a, b) => a.maxLevel - b.maxLevel || a.name.localeCompare(b.name),
			name: (a, b) => a.name.localeCompare(b.name),
		}[opts.sort];
		return out.sort(by);
	}

	// WHAT: ATT headings that only name the item's type (armour type, slot, weapon type, generic categories).
	// WHY:  ATT files world drops and vendor goods under them ("World Drop > Cloth", "World Drop > Held In Off-hand");
	//       the row already shows the slot and the card the armour type, so repeating them was noise.
	const TYPE_WORDS = new Set(['cloth', 'leather', 'mail', 'plate', 'back', 'cloaks', 'held in off-hand', 'off-hand',
		'shield', 'shields', 'armor', 'armour', 'weapons', 'weapon', 'miscellaneous', 'shirts', 'tabards', 'rings', 'necks',
		'trinkets', 'daggers', 'staves', 'wands', 'bows', 'guns', 'crossbows', 'thrown', 'polearms', 'fist weapons',
		'one-handed axes', 'one-handed maces', 'one-handed swords', 'two-handed axes', 'two-handed maces', 'two-handed swords']);
	// WHAT: A source path without its type headings, e.g. "World Drop > Cloth" -> "World Drop". Unchanged if nothing
	//       else would be left.
	function shortSource(path) {
		const parts = String(path).split(' > ');
		const kept = parts.filter(x => !TYPE_WORDS.has(x.trim().toLowerCase()));
		return (kept.length ? kept : parts).join(' > ');
	}

	// WHAT: One piece row: slot, name in quality colour, collected mark; hover shows where it comes from.
	function pieceHtml(p) {
		const s = S();
		const look = s.hasLook(p);
		const mark = !look ? '<span class="st-mark none" title="No look: can\'t be transmogged">–</span>'
			: s.isCollected(p) ? `<span class="st-mark got" title="${p.k === 1 ? 'Look collected through another item' : 'Look collected'}">✓</span>`
				: '<span class="st-mark" title="Look not collected">○</span>';
		const tip = [p.n, (s.SLOT_LABEL[p.e] || p.e) + (p.rl ? ` · requires level ${p.rl}` : ` · no required level (item level ${p.il || '?'})`),
			...(p.from && p.from.length ? ['Where: ' + [].concat(p.from).join('\n       ')] : ['Where: not in ATT\'s sources'])].join('\n');
		return `<li class="st-piece${look ? '' : ' nolook'}" title="${esc(tip)}">${mark}` +
			`<span class="st-slot">${esc(s.SLOT_LABEL[p.e] || p.e)}</span>` +
			`<span class="st-name" style="color:${qColor(p.q)}">${esc(p.n)}</span>` +
			(p.from && p.from.length ? `<span class="st-from">${esc(shortSource([].concat(p.from)[0]))}</span>` : '') + `</li>`;
	}

	// WHAT: Pieces grouped by name + slot, in order (pieces are sorted by slot, then name, so versions sit together).
	function groupVersions(pieces) {
		const out = [];
		for (const p of pieces) {
			const last = out[out.length - 1];
			if (last && last[0].n === p.n && last[0].e === p.e) last.push(p); else out.push([p]);
		}
		return out;
	}

	// WHAT: One row for several versions of a piece (same name and slot, different looks): a mark per version, and
	//       the hover lists each version's look and source.
	// WHY:  Neophyte's Robe exists as 3 items with 3 different looks (starter robes differ by race); as three identical
	//       rows it read like a duplicate. Each version is still its own look to collect, so all count in the total.
	function versionsHtml(group) {
		const s = S(), p = group[0];
		// WHAT: One mark for the row: ✓ every version collected, ◐ some, ○ none; the count goes after the name.
		// WHY:  A mark per version overflowed the narrow mark column into the slot label.
		const got = group.filter(v => s.isCollected(v)).length;
		const mark = got === group.length ? '<span class="st-mark got">✓</span>'
			: got ? '<span class="st-mark part">◐</span>' : '<span class="st-mark">○</span>';
		const tip = [`${p.n}: ${group.length} versions with different looks`, (s.SLOT_LABEL[p.e] || p.e)]
			.concat(group.map((v, i) => `Version ${i + 1}: ${s.isCollected(v) ? 'collected' : 'not collected'} · item ${v.id}` +
				(v.from && v.from.length ? ` · ${[].concat(v.from)[0]}` : ''))).join('\n');
		return `<li class="st-piece st-versions" title="${esc(tip)}">${mark}` +
			`<span class="st-slot">${esc(s.SLOT_LABEL[p.e] || p.e)}</span>` +
			`<span class="st-name" style="color:${qColor(p.q)}">${esc(p.n)} <span class="st-ver">· ${got} of ${group.length} versions</span></span>` +
			(p.from && p.from.length ? `<span class="st-from">${esc(shortSource([].concat(p.from)[0]))}</span>` : '') + `</li>`;
	}

	// WHAT: One set card; with `preview`, a "3D" button that opens it in the 3D panel (viewer3d.js).
	function setHtml(s, preview, openKey) {
		const pct = s.total ? Math.round((s.collected / s.total) * 100) : 0;
		// WHAT: "~" marks a level estimated from item level (the game gives these pieces no required level).
		const lv = s.levelGuessed ? '~' : '';
		const tags = [s.bonus ? 'Set bonus' : null, S().ARMOR[s.armor] || null,
			s.minLevel === s.maxLevel ? `Level ${lv}${s.maxLevel}` : `Level ${lv}${s.minLevel}–${s.maxLevel}`];
		const cls = (s.total && s.collected === s.total ? ' done' : '') + (s.key === openKey ? ' previewing' : '');
		return `<div class="st-card${cls}" data-find="${esc(s.name.toLowerCase())}">` +
			`<div class="st-head"><span class="st-title" style="color:${qColor(s.quality)}">${esc(s.name)}</span>` +
			`<span class="st-tags">${tags.filter(Boolean).map(esc).join(' · ')}</span>` +
			(preview ? `<button class="st-3d" data-sets-preview="${esc(s.key)}" title="See it on a character in 3D">3D</button>` : '') + `</div>` +
			`<div class="st-progress"><span class="st-bar"><span style="width:${pct}%"></span></span>` +
			`<span class="st-count">${s.collected} / ${s.total} looks</span></div>` +
			`<ul class="st-pieces">${groupVersions(s.pieces).map(g => (g.length > 1 ? versionsHtml(g) : pieceHtml(g[0]))).join('')}</ul></div>`;
	}

	// WHAT: Full HTML of the Sets view.
	function html(model, tabId) {
		const idb = model.itemDB;
		if (!idb || !idb.items) {
			return `<div class="empty"><h2>Item sets</h2><p>No item database yet. In game, open the <b>ATT Global Summary</b> window ` +
				`(minimap button) and press <b>Scan items</b>, or type <code>/attsummary scanitems</code>. When it finishes, ` +
				`<code>/reload</code> or log out; this page picks it up.</p></div>`;
		}
		const opts = getOpts(tabId);
		const sets = setsOf(model);
		const ch = model.chars.find(c => c.key === opts.char) || null;
		const shown = visibleSets(sets, opts, ch);
		last = { model, tabId };
		const preview = canPreview(tabId), openKey = preview ? root.AttViewer.openKey() : null;

		// WHAT: Character picker in the table's faction → race order (model.chars is already sorted that way).
		const charOpts = `<option value="">All characters</option>` + model.chars.map(c =>
			`<option value="${esc(c.key)}"${c.key === opts.char ? ' selected' : ''}>${esc(c.name)} (${esc(c.level || '?')} ${esc(c.className)})</option>`).join('');
		const seg = (name, cur, items) => `<span class="seg">` + items.map(([v, label]) =>
			`<a data-sets-${name}="${esc(v)}" class="${String(v) === String(cur) ? 'on' : ''}">${esc(label)}</a>`).join('') + `</span>`;
		const qualSeg = `<span class="seg">` + QUALITY.map(q =>
			`<a data-sets-quality="${q.id}" class="${opts.qualities.includes(q.id) ? 'on' : ''}" style="${opts.qualities.includes(q.id) ? '' : `color:${q.color}`}">${q.label}</a>`).join('') + `</span>`;
		const controls = `<div class="st-controls">` +
			`<select id="sets-char">${charOpts}</select>` +
			(ch ? seg('armor', opts.armor, [['mine', `${S().ARMOR[S().CLASS_ARMOR[ch.classFile]] || 'Its'} sets`], ['all', 'All armour']]) : '') +
			qualSeg +
			seg('bonus', opts.bonus, [['all', 'All'], ['yes', 'Set bonus'], ['no', 'No bonus']]) +
			`<select id="sets-level">${LEVELS.filter(l => ch || (l[0] !== 'upto' && l[0] !== 'near'))
				.map(l => `<option value="${l[0]}"${l[0] === opts.level ? ' selected' : ''}>${esc(l[1])}</option>`).join('')}</select>` +
			`<select id="sets-sort">${SORTS.map(s => `<option value="${s[0]}"${s[0] === opts.sort ? ' selected' : ''}>Sort: ${esc(s[1])}</option>`).join('')}</select>` +
			`<select id="sets-complete">${COMPLETE.map(c => `<option value="${c[0]}"${c[0] === opts.complete ? ' selected' : ''}>${esc(c[1])}</option>`).join('')}</select>` +
			`<input type="search" id="sets-find" placeholder="Find a set…" value="${esc(opts.find)}">` +
			`</div>`;

		// WHAT: Totals over the sets shown (after filters).
		const complete = shown.filter(s => s.total && s.collected === s.total).length;
		const started = shown.filter(s => s.collected && s.collected < s.total).length;
		const looks = shown.reduce((n, s) => n + s.collected, 0), allLooks = shown.reduce((n, s) => n + s.total, 0);
		const when = idb.scannedAt ? new Date(idb.scannedAt * 1000).toLocaleString() : 'not finished';
		const summary = `<p class="st-summary"><b>${shown.length}</b> sets shown<span class="st-found"></span> · <b>${complete}</b> complete · <b>${started}</b> started · ` +
			`<b>${looks}</b> / ${allLooks} looks collected` +
			`<span class="st-note">Item database: ${Object.keys(idb.items).length.toLocaleString()} items, scanned ${esc(when)}; ` +
			`collected state as of the last logout.</span></p>`;

		return `<div class="st">` + controls + summary +
			(shown.length ? `<div class="st-grid">${shown.map(s => setHtml(s, preview, openKey)).join('')}</div>`
				: `<p class="st-empty">No sets match these filters.</p>`) + `</div>`;
	}

	// WHAT: Applies the name search by hiding cards (no re-render while typing).
	function applyFind(container) {
		const input = container.querySelector('#sets-find');
		if (!input) return;
		const q = input.value.trim().toLowerCase();
		let found = 0;
		for (const card of container.querySelectorAll('.st-card')) {
			const hit = !q || card.dataset.find.includes(q);
			card.style.display = hit ? '' : 'none';
			if (hit) found++;
		}
		// WHAT: "(3 match "disciple")" after the count while searching. WHY: The totals are for the filters; the search
		//       only hides cards, so without this the count read "596 shown" with one card on screen.
		const note = container.querySelector('.st-found');
		if (note) note.textContent = q ? ` (${found} match "${input.value.trim()}")` : '';
	}
	// WHAT: After each render: apply the search, and let an open 3D preview follow the new data / picked character.
	function afterRender(container) {
		applyFind(container);
		if (root.AttViewer && last.model) root.AttViewer.sync(last.model, canPreview(last.tabId), getOpts(last.tabId).char, findSet);
	}

	// ---------------------------------------------------------------------------------------------
	// Events (delegated from app.js); return true when the page must re-render
	// ---------------------------------------------------------------------------------------------

	function handleClick(target, tabId) {
		// WHAT: "3D" on a card: open the preview for that set (re-render so the card gets its highlight).
		const pv = target.closest && target.closest('[data-sets-preview]');
		if (pv && canPreview(tabId) && last.model) {
			const set = findSet(pv.dataset.setsPreview);
			if (set) root.AttViewer.open(set, last.model, getOpts(tabId).char);
			return true;
		}
		const a = target.closest && target.closest('[data-sets-armor],[data-sets-bonus],[data-sets-quality]');
		if (!a) return false;
		const o = getOpts(tabId);
		if (a.dataset.setsArmor) o.armor = a.dataset.setsArmor;
		if (a.dataset.setsBonus) o.bonus = a.dataset.setsBonus;
		if (a.dataset.setsQuality != null) {
			const q = Number(a.dataset.setsQuality);
			o.qualities = o.qualities.includes(q) ? o.qualities.filter(x => x !== q) : o.qualities.concat(q);
		}
		setOpts(tabId, o);
		return true;
	}
	function handleChange(target, tabId) {
		const map = { 'sets-char': 'char', 'sets-level': 'level', 'sets-sort': 'sort', 'sets-complete': 'complete' };
		const key = map[target.id];
		if (!key) return false;
		const o = getOpts(tabId);
		o[key] = target.type === 'checkbox' ? target.checked : target.value;
		// WHAT: "Wearable now" / "Near my level" need a character; fall back to any level without one.
		if (key === 'char' && !target.value && (o.level === 'upto' || o.level === 'near')) o.level = 'any';
		setOpts(tabId, o);
		return true;
	}
	// WHAT: Search box: filter in place and remember the text (no re-render, so typing keeps focus).
	function handleInput(target, tabId) {
		if (target.id !== 'sets-find') return false;
		const o = getOpts(tabId);
		o.find = target.value;
		setOpts(tabId, o);
		applyFind(target.closest('.st') || document);
		return true;
	}

	root.AttSetsView = { html, afterRender, handleClick, handleChange, handleInput, visibleSets, getOpts, shortSource };
})(typeof window !== 'undefined' ? window : globalThis);
