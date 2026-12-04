// weapons-view.js — "Weapons" view: every weapon, shield and off-hand look, collected or not, with a 3D preview.
//
// WHAT: One card per look (weapons.js groups items sharing an appearance): name in quality colour, type, level, a
//       collected mark, the items that give the look with "where to get it" on hover, and a "3D" button that opens the
//       shared 3D panel (viewer3d.js) on a character or as the weapon alone. Controls: character (its usable weapon
//       types), type, quality, collected, level, sort, name search.
// WHY:  User request: weapons are mostly not in sets, but a 3D viewer for them "would be nice" (option A, with B the
//       weapon-only view and C "try on" living in the 3D panel).

(function (root) {
	'use strict';

	const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
	const W = () => root.AttWeapons;

	// WHAT: Same quality colours and level choices as the Sets page.
	const QUALITY = [
		{ id: 0, label: 'Poor', color: '#9d9d9d' }, { id: 1, label: 'Common', color: '#ffffff' },
		{ id: 2, label: 'Uncommon', color: '#1eff00' }, { id: 3, label: 'Rare', color: '#4a9eff' },
		{ id: 4, label: 'Epic', color: '#b35cff' }, { id: 5, label: 'Legendary', color: '#ff8000' },
	];
	const qColor = q => (QUALITY[q] || QUALITY[1]).color;
	const LEVELS = [
		['any', 'Any level', () => true],
		['upto', 'Usable now', (l, lvl) => lvl == null || l.minLevel <= lvl],
		['near', 'Near my level (±10)', (l, lvl) => lvl == null || Math.abs(l.minLevel - lvl) <= 10],
		['1-20', 'Level 1–20', l => l.minLevel <= 20],
		['21-40', 'Level 21–40', l => l.minLevel > 20 && l.minLevel <= 40],
		['41-60', 'Level 41–60', l => l.minLevel > 40],
	];
	const SORTS = [['level', 'Level'], ['name', 'Name'], ['quality', 'Quality']];
	const COLLECTED = [['all', 'All looks'], ['got', 'Collected'], ['missing', 'Not collected']];
	// WHAT: Cards per page. WHY: ~1,600 looks at once made the page slow to build; "Show more" adds the next batch.
	const PAGE = 300;

	// WHAT: Saved options per tab (localStorage), with defaults: everyone, Common and up, any level, by level.
	function getOpts(tabId) {
		let o = {};
		try { o = JSON.parse(localStorage.getItem('attsum.weapons.' + tabId) || '{}'); } catch (e) { /* defaults */ }
		return {
			char: o.char || '',
			usable: o.usable === 'all' ? 'all' : 'mine',
			type: o.type && (o.type === 'all' || W().TYPE_LABEL[o.type]) ? o.type : 'all',
			qualities: Array.isArray(o.qualities) ? o.qualities : [1, 2, 3, 4, 5],
			collected: COLLECTED.some(c => c[0] === o.collected) ? o.collected : 'all',
			level: LEVELS.some(l => l[0] === o.level) ? o.level : 'any',
			sort: SORTS.some(s => s[0] === o.sort) ? o.sort : 'level',
			find: o.find || '',
		};
	}
	const setOpts = (tabId, o) => localStorage.setItem('attsum.weapons.' + tabId, JSON.stringify(o));

	// WHAT: Looks are rebuilt only when the item database object changes (each file re-read makes a new one).
	let cache = { items: null, looks: [] };
	function looksOf(model) {
		const items = model.itemDB && model.itemDB.items;
		if (items !== cache.items) cache = { items, looks: items ? W().buildLooks(items) : [] };
		return cache.looks;
	}
	const findLook = key => cache.looks.find(l => l.key === key) || null;
	// WHAT: A look as the 3D panel's "set": its items are the versions to pick from. WHY: One panel for both pages.
	const asSet = look => (look ? { key: look.key, name: look.name, pieces: look.items, weapon: true } : null);
	const findSet = key => asSet(findLook(key));
	let last = { model: null, tabId: null };
	let shown = PAGE;  // cards shown before "Show more"
	const canPreview = tabId => tabId === 'forever' && !!root.AttViewer;

	// WHAT: Looks passing the filters, sorted.
	function visibleLooks(looks, opts, ch) {
		const lvl = ch ? ch.level : null;
		const levelTest = (LEVELS.find(l => l[0] === opts.level) || LEVELS[0])[2];
		const out = looks.filter(l =>
			opts.qualities.includes(l.quality) &&
			(opts.type === 'all' || l.types.includes(opts.type)) &&
			(!ch || opts.usable === 'all' || W().forClass(l, ch.classFile)) &&
			(opts.collected === 'all' || (opts.collected === 'got') === l.collected) &&
			levelTest(l, lvl));
		const by = {
			level: (a, b) => a.minLevel - b.minLevel || a.name.localeCompare(b.name),
			name: (a, b) => a.name.localeCompare(b.name),
			quality: (a, b) => b.quality - a.quality || a.minLevel - b.minLevel || a.name.localeCompare(b.name),
		}[opts.sort];
		return out.sort(by);
	}

	const shortSource = p => (root.AttSetsView && root.AttSetsView.shortSource ? root.AttSetsView.shortSource(p) : String(p));

	// WHAT: One card: name, type · level, mark, the items giving the look (source on hover), and the 3D button.
	function lookHtml(l, preview, openKey) {
		const lv = (l.levelGuessed ? '~' : '') + (l.minLevel === l.maxLevel ? l.minLevel : `${l.minLevel}–${l.maxLevel}`);
		const mark = l.collected ? '<span class="st-mark got" title="Look collected">✓</span>' : '<span class="st-mark" title="Look not collected">○</span>';
		const rows = l.items.map(it => {
			const tip = [it.n, `Item ${it.id}` + (it.rl ? ` · requires level ${it.rl}` : ` · item level ${it.il || '?'}`),
				...(it.from && it.from.length ? ['Where: ' + [].concat(it.from).join('\n       ')] : ['Where: not in ATT\'s sources'])].join('\n');
			return `<li class="wp-item" title="${esc(tip)}"><span class="st-name" style="color:${qColor(it.q)}">${esc(it.n)}</span>` +
				(it.from && it.from.length ? `<span class="st-from">${esc(shortSource([].concat(it.from)[0]))}</span>` : '') + `</li>`;
		}).join('');
		return `<div class="st-card wp-card${l.collected ? ' done' : ''}${l.key === openKey ? ' previewing' : ''}" data-find="${esc(l.items.map(i => i.n.toLowerCase()).join('|'))}">` +
			`<div class="st-head">${mark}<span class="st-title" style="color:${qColor(l.quality)}">${esc(l.name)}</span>` +
			`<span class="st-tags">${esc(l.types.map(t => W().TYPE_LABEL[t]).join(' / '))} · Level ${lv}</span>` +
			(preview ? `<button class="st-3d" data-weapons-preview="${esc(l.key)}" title="See it in 3D">3D</button>` : '') + `</div>` +
			(l.items.length > 1 ? `<p class="wp-share">${l.items.length} items share this look</p>` : '') +
			`<ul class="wp-items">${rows}</ul></div>`;
	}

	// WHAT: Full HTML of the Weapons view.
	function html(model, tabId) {
		const idb = model.itemDB;
		if (!idb || !idb.items) {
			return `<div class="empty"><h2>Weapons</h2><p>No item database yet. In game, open the <b>ATT Global Summary</b> window ` +
				`(minimap button) and press <b>Scan items</b>, then <code>/reload</code> or log out; this page picks it up.</p></div>`;
		}
		const opts = getOpts(tabId);
		const looks = looksOf(model);
		const ch = model.chars.find(c => c.key === opts.char) || null;
		const list = visibleLooks(looks, opts, ch);
		last = { model, tabId };
		const preview = canPreview(tabId), openKey = preview ? root.AttViewer.openKey() : null;

		const charOpts = `<option value="">All characters</option>` + model.chars.map(c =>
			`<option value="${esc(c.key)}"${c.key === opts.char ? ' selected' : ''}>${esc(c.name)} (${esc(c.level || '?')} ${esc(c.className)})</option>`).join('');
		const seg = (name, cur, items) => `<span class="seg">` + items.map(([v, label]) =>
			`<a data-weapons-${name}="${esc(v)}" class="${String(v) === String(cur) ? 'on' : ''}">${esc(label)}</a>`).join('') + `</span>`;
		const qualSeg = `<span class="seg">` + QUALITY.map(q =>
			`<a data-weapons-quality="${q.id}" class="${opts.qualities.includes(q.id) ? 'on' : ''}" style="${opts.qualities.includes(q.id) ? '' : `color:${q.color}`}">${q.label}</a>`).join('') + `</span>`;
		const typeSel = `<select id="weapons-type"><option value="all">All types</option>` + W().TYPE_ORDER
			.filter(t => looks.some(l => l.types.includes(t)))
			.map(t => `<option value="${t}"${t === opts.type ? ' selected' : ''}>${esc(W().TYPE_LABEL[t])}</option>`).join('') + `</select>`;
		const controls = `<div class="st-controls">` +
			`<select id="weapons-char">${charOpts}</select>` +
			(ch ? seg('usable', opts.usable, [['mine', 'Its weapons'], ['all', 'All weapons']]) : '') +
			typeSel + qualSeg +
			`<select id="weapons-collected">${COLLECTED.map(c => `<option value="${c[0]}"${c[0] === opts.collected ? ' selected' : ''}>${esc(c[1])}</option>`).join('')}</select>` +
			`<select id="weapons-level">${LEVELS.filter(l => ch || (l[0] !== 'upto' && l[0] !== 'near'))
				.map(l => `<option value="${l[0]}"${l[0] === opts.level ? ' selected' : ''}>${esc(l[1])}</option>`).join('')}</select>` +
			`<select id="weapons-sort">${SORTS.map(s => `<option value="${s[0]}"${s[0] === opts.sort ? ' selected' : ''}>Sort: ${esc(s[1])}</option>`).join('')}</select>` +
			`<input type="search" id="weapons-find" placeholder="Find a weapon…" value="${esc(opts.find)}">` +
			`</div>`;
		const got = list.filter(l => l.collected).length;
		const summary = `<p class="st-summary"><b>${list.length}</b> looks shown<span class="st-found"></span> · <b>${got}</b> collected · ` +
			`<b>${list.length - got}</b> to collect<span class="st-note">Collected state as of the last logout; a look counts once however many items give it.</span></p>`;
		// WHAT: While searching, every match is rendered (search hides cards); otherwise one page at a time.
		const limit = opts.find.trim() ? list.length : shown;
		const more = list.length > limit ? `<p class="wp-more"><button data-weapons-more>Show ${Math.min(PAGE, list.length - limit)} more (${list.length - limit} left)</button></p>` : '';
		return `<div class="st wp">` + controls + summary +
			(list.length ? `<div class="st-grid">${list.slice(0, limit).map(l => lookHtml(l, preview, openKey)).join('')}</div>` + more
				: `<p class="st-empty">No weapons match these filters.</p>`) + `</div>`;
	}

	// WHAT: Name search by hiding cards (no re-render while typing); matches any item name sharing the look.
	function applyFind(container) {
		const input = container.querySelector('#weapons-find');
		if (!input) return;
		const q = input.value.trim().toLowerCase();
		let found = 0;
		for (const card of container.querySelectorAll('.wp-card')) {
			const hit = !q || card.dataset.find.includes(q);
			card.style.display = hit ? '' : 'none';
			if (hit) found++;
		}
		const more = container.querySelector('.wp-more');
		if (more) more.style.display = q ? 'none' : '';
		const note = container.querySelector('.st-found');
		if (note) note.textContent = q ? ` (${found} match "${input.value.trim()}")` : '';
	}
	function afterRender(container) {
		applyFind(container);
		if (root.AttViewer && last.model) root.AttViewer.sync(last.model, canPreview(last.tabId), getOpts(last.tabId).char, findSet);
	}

	// WHAT: Events delegated from app.js; return true when the page must re-render.
	function handleClick(target, tabId) {
		const pv = target.closest && target.closest('[data-weapons-preview]');
		if (pv && canPreview(tabId) && last.model) {
			const set = findSet(pv.dataset.weaponsPreview);
			if (set) root.AttViewer.open(set, last.model, getOpts(tabId).char);
			return true;
		}
		if (target.closest && target.closest('[data-weapons-more]')) { shown += PAGE; return true; }
		const a = target.closest && target.closest('[data-weapons-usable],[data-weapons-quality]');
		if (!a) return false;
		const o = getOpts(tabId);
		if (a.dataset.weaponsUsable) o.usable = a.dataset.weaponsUsable;
		if (a.dataset.weaponsQuality != null) {
			const q = Number(a.dataset.weaponsQuality);
			o.qualities = o.qualities.includes(q) ? o.qualities.filter(x => x !== q) : o.qualities.concat(q);
		}
		setOpts(tabId, o);
		shown = PAGE;
		return true;
	}
	function handleChange(target, tabId) {
		const map = { 'weapons-char': 'char', 'weapons-type': 'type', 'weapons-collected': 'collected', 'weapons-level': 'level', 'weapons-sort': 'sort' };
		const key = map[target.id];
		if (!key) return false;
		const o = getOpts(tabId);
		o[key] = target.value;
		if (key === 'char' && !target.value && (o.level === 'upto' || o.level === 'near')) o.level = 'any';
		setOpts(tabId, o);
		shown = PAGE;
		return true;
	}
	// WHAT: Search box: filter in place and remember the text; the first keystroke re-renders so every match exists.
	function handleInput(target, tabId) {
		if (target.id !== 'weapons-find') return false;
		const o = getOpts(tabId);
		const wasEmpty = !o.find.trim();
		o.find = target.value;
		setOpts(tabId, o);
		if (wasEmpty && target.value.trim()) return 'render';  // the page was cut at one batch; render all to search
		applyFind(target.closest('.st') || document);
		return true;
	}

	root.AttWeaponsView = { html, afterRender, handleClick, handleChange, handleInput, visibleLooks, getOpts };
})(typeof window !== 'undefined' ? window : globalThis);
