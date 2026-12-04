// viewer3d.js — 3D preview panel for the Sets view: a character wearing a set, drawn by Wowhead's model viewer.
//
// WHAT: A panel fixed on the right of the Sets page. "3D" on a set card opens it: the picked character's race and body
//       type (or the first character's, with "All characters"), wearing the set's pieces, optionally over the
//       character's own saved gear. Race and body type can be changed in the panel; slots where the set has several
//       pieces (a vest and a robe, race versions of a robe, ...) get a picker. Drag to turn, scroll to zoom (built
//       into Wowhead's viewer).
// WHY:  User request: "select a character and see the character in the sets". The game API gives no model numbers
//       and the addon only gathers data, so the drawing is Wowhead's viewer (ZamModelViewer), loaded at run time
//       through serve.py's relay (Wowhead refuses requests from other sites). Nothing of Wowhead's is copied into this
//       project. The viewer setup follows the wow-model-viewer library (Miorey, ISC licence), rewritten here because
//       only ~40 lines of it are needed and it forces a third-party lookup service on.

(function (root) {
	'use strict';

	const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

	// ---------------------------------------------------------------------------------------------
	// Pure helpers (unit-tested in Node)
	// ---------------------------------------------------------------------------------------------

	// WHAT: Which body part a set piece (by the addon's equip type) or a worn item (by equipment slot 1-19) covers.
	// WHY:  A chest and a robe cover the same part, as do all main-hand / off-hand kinds; one item per part is drawn.
	//       Neck, rings, trinkets and ranged weapons aren't drawn on the character, so they have no part.
	const PART_OF_TYPE = {
		HEAD: 'head', SHOULDER: 'shoulder', BODY: 'shirt', CHEST: 'chest', ROBE: 'chest', WAIST: 'waist', LEGS: 'legs',
		FEET: 'feet', WRIST: 'wrist', HAND: 'hands', CLOAK: 'back', TABARD: 'tabard',
		WEAPON: 'main', '2HWEAPON': 'main', WEAPONMAINHAND: 'main', SHIELD: 'off', HOLDABLE: 'off', WEAPONOFFHAND: 'off',
		// WHAT: Bows, guns, crossbows, wands and thrown weapons are drawn in the main hand.
		// WHY:  The preview shows what's in hand; the game's ranged slot isn't drawn on its own (worn ranged gear, slot
		//       18, still isn't shown).
		RANGED: 'main', RANGEDRIGHT: 'main', THROWN: 'main',
	};
	const PART_OF_SLOT = { 1: 'head', 3: 'shoulder', 4: 'shirt', 5: 'chest', 6: 'waist', 7: 'legs', 8: 'feet', 9: 'wrist',
		10: 'hands', 15: 'back', 16: 'main', 17: 'off', 19: 'tabard' };
	const PART_LABEL = { head: 'Head', shoulder: 'Shoulders', shirt: 'Shirt', chest: 'Chest', waist: 'Waist', legs: 'Legs',
		feet: 'Feet', wrist: 'Wrists', hands: 'Hands', back: 'Back', tabard: 'Tabard', main: 'Main hand', off: 'Off hand' };
	// WHAT: Forever's playable races: the 8 originals plus Skyborne (95 Alliance, 96 Horde; Forever's own high elves).
	// WHY:  Forever's race list per the Altoholic build shipped for Forever (allianceRaces {1,3,4,7,95}, hordeRaces
	//       {2,5,6,8,96}); an earlier list of only the 8 originals left Skyborne out (incident-012).
	const RACES = [[1, 'Human'], [3, 'Dwarf'], [4, 'Night Elf'], [7, 'Gnome'], [95, 'Skyborne'],
		[2, 'Orc'], [5, 'Undead'], [6, 'Tauren'], [8, 'Troll']];
	// WHAT: Both Skyborne factions are one picker entry (95).
	const SAME_RACE = { 96: 95 };
	// WHAT: Viewer body number (ChrModelId) for a race + gender. The original races are race*2-1 (+1 for female);
	//       Skyborne's bodies are 218 (male) / 219 (female) in Wowhead's Forever data.
	// WHY:  Found by scanning classicplus/meta/character/<n>.json for Race 95 (2026-12-03); numbers past 74 aren't in
	//       race order (189-192 are druid forms), so they can't be computed.
	const SPECIAL_BODY = { 95: 218 };
	const modelId = (race, gender) => (SPECIAL_BODY[race] || race * 2 - 1) + gender;

	// WHAT: Viewer slot for an item: armour uses its inventory type as given by serve.py (robe 20, cloak 16, ...);
	//       anything held goes in the viewer's main-hand (21) or off-hand (22) slot by the part it covers.
	function viewerSlot(part, invType) {
		if (part === 'main') return 21;
		if (part === 'off') return 22;
		return invType || null;
	}

	// WHAT: Game sex (2 male, 3 female) -> viewer gender (0 male, 1 female); unknown counts as male.
	// WHY:  Checked in the spike: gender 0 drew the male human, 1 the female.
	const genderOf = sex => (sex === 3 ? 1 : 0);

	// WHAT: The character whose body and gear the preview uses: the picked one, else the first with a saved race.
	function bodyChar(chars, charKey) {
		return chars.find(c => c.key === charKey) || chars.find(c => c.raw && c.raw.raceID) || chars[0] || null;
	}

	// WHAT: {race, gender, known} for the preview: override first, then the character's saved race and sex.
	function bodyOf(ch, override) {
		const raw = (ch && ch.raw) || {};
		const known = raw.sex === 2 || raw.sex === 3;
		const own = SAME_RACE[raw.raceID] || raw.raceID;
		const race = (override && override.race) || (RACES.some(r => r[0] === own) ? own : 1);
		const gender = override && override.gender != null ? override.gender : genderOf(raw.sex);
		return { race, gender, known };
	}

	// WHAT: Item number worn in equipment slot n (1-19). The saved list is positional: index 0 is slot 1.
	function wornAt(equipped, n) {
		if (!equipped) return null;
		const v = Array.isArray(equipped) ? equipped[n - 1] : (equipped[n] != null ? equipped[n] : equipped[String(n)]);
		return typeof v === 'number' && v > 0 ? v : null;
	}

	// WHAT: The set's drawable pieces grouped by part: {part: [pieces]} in the set's own order.
	function setParts(set) {
		const out = {};
		for (const p of set.pieces) {
			const part = PART_OF_TYPE[p.e];
			if (part && p.ap != null) (out[part] = out[part] || []).push(p);
		}
		return out;
	}

	// WHAT: Default piece per part: the first collected one, else the first.
	// WHY:  "Show me in what I could wear now" is the likelier question; the picker switches to the others.
	function defaultChoice(pieces, isCollected) {
		return (pieces.find(isCollected) || pieces[0]).id;
	}

	// WHAT: What to draw: [{part, id, from: 'set'|'gear'}], the set's chosen pieces over (optionally) the worn gear.
	// WHY:  "Set + my gear" fills the parts the set doesn't cover with what the character wears; "Set only" doesn't.
	//       `tryOn` ({main: id, off: id}) are items put on from the panel's "Try on" search; they win over both.
	//       Two-handers (incl. bows, guns, crossbows) can't share with an off-hand item: whichever of the two came from
	//       the more direct choice (try-on > set > worn) stays. `hidden` ({head: true, back: true}) leaves parts bare:
	//       the "Hide helm" / "Hide cloak" options, like the game's own settings. `info(id)` gives an item's record
	//       (for worn and tried-on items; set pieces carry their own).
	function compose(set, choice, equipped, withGear, isCollected, hidden, tryOn, info) {
		const parts = setParts(set);
		const out = {};
		if (withGear) {
			for (const n of Object.keys(PART_OF_SLOT)) {
				const id = wornAt(equipped, +n);
				if (id) out[PART_OF_SLOT[n]] = { part: PART_OF_SLOT[n], id, from: 'gear' };
			}
		}
		for (const part of Object.keys(parts)) {
			const list = parts[part];
			const want = choice && list.some(p => p.id === choice[part]) ? choice[part] : defaultChoice(list, isCollected);
			out[part] = { part, id: want, from: 'set' };
		}
		for (const part of Object.keys(tryOn || {})) if (tryOn[part]) out[part] = { part, id: tryOn[part], from: 'try' };
		const rec = id => set.pieces.find(p => p.id === id) || (info ? info(id) : null);
		const rank = { gear: 0, set: 1, try: 2 };
		if (out.main && out.off && isTwoHanded(rec(out.main.id))) {
			if (rank[out.off.from] > rank[out.main.from]) delete out.main; else delete out.off;
		}
		for (const part of Object.keys(hidden || {})) if (hidden[part]) delete out[part];
		return Object.values(out);
	}
	// WHAT: Held in both hands: two-hand melee, bows (2), guns (3), crossbows (18).
	const isTwoHanded = it => !!it && (it.e === '2HWEAPON' || (it.c === 2 && [2, 3, 18].includes(it.sc)));

	// WHAT: [[viewerSlot, display]] for the viewer from compose() output and serve.py's lookups; plus what's missing.
	function viewerItems(drawn, displays) {
		const items = [], missing = [];
		for (const d of drawn) {
			const info = displays[d.id];
			const slot = info && info.display ? viewerSlot(d.part, info.slot) : null;
			if (slot) items.push([slot, info.display]); else missing.push(d);
		}
		return { items, missing };
	}

	// ---------------------------------------------------------------------------------------------
	// Browser side: loading Wowhead's viewer, the panel, drawing
	// ---------------------------------------------------------------------------------------------

	// WHAT: Wowhead's Forever model data ("classicplus"), through serve.py's relay: Forever's high-res bodies (Skyborne
	//       included) and item models.
	const CONTENT_PATH = '/zam/classicplus/';
	// WHAT: Hide helm / hide cloak, remembered across visits. WHY: A display preference, like the game's own option.
	const HIDE_KEY = 'attsum.viewer.hide';
	function loadHide() {
		try { const h = JSON.parse(localStorage.getItem(HIDE_KEY) || '{}'); return { head: !!h.head, back: !!h.back }; }
		catch (e) { return { head: false, back: false }; }
	}
	// WHAT: Current panel state. WHY: The page re-renders often (filters, file polling); the panel lives outside it
	//       and only redraws the model when what it shows actually changes.
	// WHAT: charKey = the Sets page's character filter; panelChar = a character picked in the panel itself (wins while
	//       set; cleared when the page's filter changes, so the panel follows it again).
	// WHAT: weaponOnly = the Weapons page's "Weapon only" view (the weapon alone, no character); tryOn = items put on
	//       from the "Try on" search ({main: id, off: id}), kept while switching sets so a whole outfit can be planned.
	const st = { open: false, set: null, model: null, charKey: '', panelChar: null, override: null, withGear: true, choice: {}, drawnKey: '', viewer: null,
		weaponOnly: false, tryOn: {},
		hide: typeof localStorage !== 'undefined' ? loadHide() : { head: false, back: false } };
	const displays = {};  // item number -> {display, slot} | null (serve.py answers, kept for the page's lifetime)

	// WHAT: Loads a script once. WHY: The viewer (~800 KB) and jQuery load only when a preview is first opened.
	const loaded = {};
	function loadScript(src, integrity) {
		if (!loaded[src]) {
			loaded[src] = new Promise((resolve, reject) => {
				const s = document.createElement('script');
				s.src = src;
				if (integrity) { s.integrity = integrity; s.crossOrigin = 'anonymous'; }
				s.onload = resolve;
				s.onerror = () => { delete loaded[src]; reject(new Error('could not load ' + src)); };
				document.head.appendChild(s);
			});
		}
		return loaded[src];
	}

	// WHAT: jQuery, the globals Wowhead's viewer expects (WH), then the viewer itself.
	// WHY:  The viewer is written against Wowhead's site, which provides jQuery and WH; this recreates the minimum.
	//       The script is the one Wowhead's Forever pages use (classicplus).
	// WHAT: Retries the viewer's relay downloads (/zam/...) up to 3 more times when the connection itself fails.
	// WHY:  Wowhead's viewer fetches each model file once and silently leaves the piece out if that fails (a missing
	//       helm, chest or whole body; incident-015). serve.py's deeper connection queue is the main fix; this covers
	//       any remaining blip. Only network errors retry: an HTTP answer such as 404 is returned as is.
	let inflight = 0;  // relay downloads still running
	function installFetchRetry() {
		if (root.fetch.attsumRetry) return;
		const plain = root.fetch.bind(root);
		const retrying = async (input, init) => {
			const url = typeof input === 'string' ? input : (input && input.url) || '';
			if (!url.includes('/zam/')) return plain(input, init);
			// WHAT: Count downloads in flight (read by settled()). WHY: A long first-time download (a 28 MB body) finishes
			//       nothing for seconds; judging "done" by completed downloads alone hid the spinner over a blank stage.
			inflight++;
			try {
				for (let attempt = 0; ; attempt++) {
					try {
						const r = await plain(input, init);
						// WHAT: Count the body too: the viewer reads it right after, and that's the slow part.
						return new Response(await r.arrayBuffer(), { status: r.status, statusText: r.statusText, headers: r.headers });
					} catch (e) {
						if (attempt >= 3) throw e;
						await new Promise(r => setTimeout(r, 150 * (attempt + 1)));
					}
				}
			} finally {
				inflight--;
			}
		};
		retrying.attsumRetry = true;
		root.fetch = retrying;
	}

	async function ensureViewer() {
		installFetchRetry();
		await loadScript('https://code.jquery.com/jquery-3.5.1.min.js', 'sha256-9/aliU8dGd2tb6OSsuzixeV4y/faTqgFtohetphbbj0=');
		if (!root.WH) {
			root.WH = {
				debug() {}, defaultAnimation: 'Stand', WebP: { getImageExtension: () => '.webp' },
				Wow: { Item: { INVENTORY_TYPE_SHOULDERS: 3, INVENTORY_TYPE_CHEST: 5, INVENTORY_TYPE_ROBE: 20 } },
			};
		}
		await loadScript(CONTENT_PATH + 'viewer/viewer.min.js');
		if (!root.ZamModelViewer) throw new Error('Wowhead\'s viewer did not load');
	}

	// WHAT: Fills `displays` for any item numbers not looked up yet (serve.py caches Wowhead's answers on disk).
	async function lookup(ids) {
		const todo = [...new Set(ids)].filter(id => !(id in displays));
		for (let i = 0; i < todo.length; i += 40) {
			const r = await fetch('/api/item-display?ids=' + todo.slice(i, i + 40).join(','));
			if (!r.ok) throw new Error('item lookup failed (' + r.status + ')');
			const got = await r.json();
			// WHAT: null = Wowhead unreachable; not stored, so the next preview asks again.
			for (const id of todo.slice(i, i + 40)) if (got[id]) displays[id] = got[id];
		}
	}

	// WHAT: Character appearance options: the first choice of every option (skin, face, hair...).
	// WHY:  The addon doesn't save the character's looks; a fixed default keeps the preview about the gear.
	async function customization(race, gender) {
		const r = await fetch(`${CONTENT_PATH}meta/charactercustomization/${modelId(race, gender)}.json`);
		if (!r.ok) throw new Error('no body model for this race');
		const full = await r.json();
		const opts = (full.data || full).Options || [];
		return opts.filter(o => o.Choices && o.Choices.length).map(o => ({ optionId: o.Id, choiceId: o.Choices[0].Id }));
	}

	const panel = () => document.getElementById('viewer3d');
	// WHAT: The character whose body and gear the panel shows (panel pick, else the page's filter, else the first).
	const currentChar = () => bodyChar((st.model && st.model.chars) || [], st.panelChar || st.charKey);
	const isCollected = p => root.AttSets.isCollected(p);
	// WHAT: An item's record from the item database (with its number), or null.
	const itemInfo = id => {
		const items = st.model && st.model.itemDB && st.model.itemDB.items;
		const it = items && (items[id] || items[String(id)]);
		return it ? Object.assign({ id: Number(id) }, it) : null;
	};
	// WHAT: The look a weapon card opened (its chosen version), for the "Weapon only" view.
	function weaponPiece() {
		const parts = setParts(st.set), part = Object.keys(parts)[0];
		if (!part) return null;
		const list = parts[part];
		return list.find(p => p.id === st.choice[part]) || list.find(p => p.id === defaultChoice(list, isCollected));
	}

	// ---------------------------------------------------------------------------------------------
	// "Try on": any weapon, shield or off-hand item on top of what's shown
	// ---------------------------------------------------------------------------------------------

	// WHAT: Up to 12 items whose name contains the query: names starting with it first, then collected looks, then
	//       quality. WHY: The database has ~2,400 of them; a short list under the box keeps it a quick pick.
	function tryMatches(q) {
		const items = st.model && st.model.itemDB && st.model.itemDB.items;
		q = q.trim().toLowerCase();
		if (!items || q.length < 2 || !root.AttWeapons) return [];
		const out = [];
		for (const [id, it] of Object.entries(items)) {
			if (it.ap == null || !root.AttWeapons.typeOf(it) || !it.n.toLowerCase().includes(q)) continue;
			out.push(Object.assign({ id: Number(id) }, it));
		}
		const score = it => (it.n.toLowerCase().startsWith(q) ? 0 : 2) + (isCollected(it) ? 0 : 1);
		return out.sort((a, b) => score(a) - score(b) || (b.q || 0) - (a.q || 0) || a.n.localeCompare(b.n)).slice(0, 12);
	}
	function tryResultsHtml(q) {
		const list = tryMatches(q);
		if (!q.trim() || q.trim().length < 2) return '';
		if (!list.length) return '<li class="v3-try-none">No weapon or off-hand matches.</li>';
		return list.map(it => `<li data-v3-try-id="${it.id}" title="${esc(root.AttWeapons.TYPE_LABEL[root.AttWeapons.typeOf(it)])}">` +
			`<span class="st-mark${isCollected(it) ? ' got' : ''}">${isCollected(it) ? '✓' : '○'}</span>` +
			`<span class="st-name" style="color:${qualityColor(it.q)}">${esc(it.n)}</span>` +
			`<span class="v3-try-type">${esc(root.AttWeapons.TYPE_LABEL[root.AttWeapons.typeOf(it)])}</span></li>`).join('');
	}
	// WHAT: The tried-on items as removable chips ("Main hand: Bloodrazor ×").
	function tryChipsHtml() {
		return Object.keys(st.tryOn).filter(k => st.tryOn[k]).map(part => {
			const it = itemInfo(st.tryOn[part]);
			return `<span class="v3-chip">${esc(PART_LABEL[part])}: <b style="color:${qualityColor(it && it.q)}">${esc(it ? it.n : st.tryOn[part])}</b>` +
				`<button data-v3-untry="${part}" title="Take it off">×</button></span>`;
		}).join('');
	}
	const QCOLORS = ['#9d9d9d', '#ffffff', '#1eff00', '#4a9eff', '#b35cff', '#ff8000'];
	const qualityColor = q => QCOLORS[q] || QCOLORS[1];

	// WHAT: The panel's controls and notes (the model's stage is left alone so it doesn't reload).
	function controlsHtml(ch, body, missing) {
		const set = st.set;
		const parts = setParts(set);
		const raceSel = `<select data-v3="race">${RACES.map(([id, n]) => `<option value="${id}"${id === body.race ? ' selected' : ''}>${n}</option>`).join('')}</select>`;
		const genderSel = `<select data-v3="gender"><option value="0"${body.gender === 0 ? ' selected' : ''}>Male</option>` +
			`<option value="1"${body.gender === 1 ? ' selected' : ''}>Female</option></select>`;
		const weapon = !!set.weapon;
		const mode = `<span class="seg"><a data-v3-gear="1" class="${st.withGear ? 'on' : ''}">${weapon ? 'With my gear' : 'Set + my gear'}</a>` +
			`<a data-v3-gear="0" class="${st.withGear ? '' : 'on'}">${weapon ? 'No other gear' : 'Set only'}</a></span>`;
		// WHAT: Weapons page: on a character, or the weapon alone (close-up, turnable).
		const view = weapon ? `<span class="seg"><a data-v3-wonly="0" class="${st.weaponOnly ? '' : 'on'}">On character</a>` +
			`<a data-v3-wonly="1" class="${st.weaponOnly ? 'on' : ''}">Weapon only</a></span>` : '';
		const hide = `<label class="st-check"><input type="checkbox" data-v3-hide="head"${st.hide.head ? ' checked' : ''}> Hide helm</label>` +
			`<label class="st-check"><input type="checkbox" data-v3-hide="back"${st.hide.back ? ' checked' : ''}> Hide cloak</label>`;
		// WHAT: A picker for each part where the set has more than one piece; same-named pieces get "version N".
		const pickers = Object.keys(parts).filter(k => parts[k].length > 1).map(k => {
			const list = parts[k];
			const cur = list.some(p => p.id === st.choice[k]) ? st.choice[k] : defaultChoice(list, isCollected);
			const named = n => list.filter(p => p.n === n).length > 1;
			let v = {};
			const opt = list.map(p => {
				v[p.n] = (v[p.n] || 0) + 1;
				const label = (isCollected(p) ? '✓ ' : '○ ') + p.n + (named(p.n) ? ` (version ${v[p.n]})` : '');
				return `<option value="${p.id}"${p.id === cur ? ' selected' : ''}>${esc(label)}</option>`;
			}).join('');
			return `<label class="v3-pick"><span>${esc(PART_LABEL[k])}</span><select data-v3-part="${k}">${opt}</select></label>`;
		}).join('');
		// WHAT: Whose body and gear the preview uses: any of the account's characters.
		// WHY:  User request: try a set on any alt without changing the Sets page's own character filter.
		const chars = (st.model && st.model.chars) || [];
		const who = chars.length ? `<select data-v3="char" title="Whose body and gear to show">${chars.map(c =>
			`<option value="${esc(c.key)}"${ch && c.key === ch.key ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>` : '';
		const notes = [];
		if (ch && !body.known && !(st.override && st.override.gender != null)) notes.push(`${esc(ch.name)}'s body type isn't saved yet: log out on it once.`);
		if (st.withGear && ch && !(ch.raw && ch.raw.equipped)) notes.push(`${esc(ch.name)}'s gear isn't saved yet: log out on it once.`);
		const missSet = missing.filter(d => d.from === 'set');
		if (missSet.length) notes.push('Not shown (Wowhead has no model): ' + missSet.map(d => esc((set.pieces.find(p => p.id === d.id) || {}).n || d.id)).join(', ') + '.');
		const missGear = missing.filter(d => d.from === 'gear');
		if (missGear.length) notes.push('Worn item left off (Wowhead has no model): ' + missGear.map(d => esc(PART_LABEL[d.part].toLowerCase())).join(', ') + '.');
		const missTry = missing.filter(d => d.from === 'try');
		if (missTry.length) notes.push('Tried-on item not shown (Wowhead has no model): ' + missTry.map(d => esc((itemInfo(d.id) || {}).n || d.id)).join(', ') + '.');
		// WHAT: "Weapon only" needs no body controls; only the version picker and the view switch apply.
		const body3d = weapon && st.weaponOnly ? '' : `${who}${raceSel}${genderSel}${mode}${hide}`;
		return `<div class="v3-head"><span class="v3-title">${esc(set.name)}</span><button class="v3-close" data-v3-close title="Close">×</button></div>` +
			`<div class="v3-controls">${view}${body3d}</div>` +
			(pickers ? `<div class="v3-pickers">${pickers}</div>` : '') +
			`<p class="v3-hint">Drag to turn · scroll to zoom</p>` +
			(notes.length ? `<ul class="v3-notes">${notes.map(n => `<li>${n}</li>`).join('')}</ul>` : '');
	}

	// WHAT: Spinner over the model while a new one is on its way. WHY: User request: between clicking "3D" and the
	//       model appearing there's a noticeable lag (item lookups, then several MB of model files on first view);
	//       the old model stays visible underneath until the new one replaces it.
	function busy(on) {
		const b = panel() && panel().querySelector('.v3-busy');
		if (b) b.hidden = !on;
	}
	// WHAT: Resolves once the viewer has stopped fetching files: nothing in flight and no new relay downloads finished
	//       for 800 ms (or after 45 s).
	// WHY:  Wowhead's viewer has no "finished loading" event; its files all come through /zam/: fetches are counted
	//       while running (installFetchRetry), jQuery's own counter covers metadata and bones, and textures (loaded as
	//       images) show up in resource timing when done.
	function settled(seq) {
		const count = () => performance.getEntriesByType('resource').filter(e => e.name.includes('/zam/')).length;
		return new Promise(resolve => {
			let last = count(), quiet = 0;
			const start = Date.now();
			const tick = setInterval(() => {
				const n = count();
				// WHAT: Also wait for jQuery requests. WHY: The viewer loads item/body metadata and bones through jQuery
				//       ($.getJSON / $.ajax), which the fetch counter can't see; on a first-time item the spinner cleared
				//       while its metadata was still coming, leaving a blank stage (a tried-on Sulfuras, 2026-12-04).
				const busyAjax = root.jQuery ? root.jQuery.active : 0;
				quiet = n === last && inflight === 0 && busyAjax === 0 ? quiet + 1 : 0;
				last = n;
				if (seq !== drawSeq || (quiet >= 4 && Date.now() - start > 1000) || Date.now() - start > 45000) { clearInterval(tick); resolve(); }
			}, 200);
		});
	}

	// WHAT: Redraws the panel: looks up model numbers, then rebuilds the 3D model only if what it shows changed.
	let drawSeq = 0;
	async function draw() {
		const el = panel();
		if (!el || !st.open || !st.set) return;
		const seq = ++drawSeq;
		const ch = currentChar();
		const body = bodyOf(ch, st.override);
		const equipped = ch && ch.raw ? ch.raw.equipped : null;
		const alone = !!(st.set.weapon && st.weaponOnly);
		const piece = alone ? weaponPiece() : null;
		const drawn = alone ? (piece ? [{ part: PART_OF_TYPE[piece.e], id: piece.id, from: 'set' }] : [])
			: compose(st.set, st.choice, equipped, st.withGear, isCollected, st.hide, st.tryOn, itemInfo);
		const ctl = el.querySelector('.v3-ctl'), stage = el.querySelector('.v3-stage');
		const fail = msg => { if (seq === drawSeq) { busy(false); stage.querySelector('.v3-canvas').innerHTML = `<p class="v3-msg">${msg}</p>`; } };
		busy(true);
		try {
			await lookup(drawn.map(d => d.id));
		} catch (e) {
			fail(`Couldn't reach the dashboard server's Wowhead relay (${esc(e.message)}). Is <code>Start Dashboard.cmd</code> running?`);
			return;
		}
		if (seq !== drawSeq) return;  // a newer draw started meanwhile
		const { items, missing } = viewerItems(drawn, displays);
		ctl.innerHTML = controlsHtml(ch, body, missing);
		const chips = el.querySelector('.v3-try-chips');
		if (chips) chips.innerHTML = tryChipsHtml();
		const tryBox = el.querySelector('.v3-try');
		if (tryBox) tryBox.hidden = alone;  // nothing to try on without a character
		if (alone) { drawAlone(seq, items, fail); return; }
		const key = JSON.stringify([body.race, body.gender, items]);
		// WHAT: Nothing to rebuild when the model on screen already shows this. WHY: drawnKey is only set once a model is
		//       actually created (below), so a build cancelled by a quicker second change is never mistaken for done.
		if (key === st.drawnKey && st.viewer) { busy(false); return; }
		try {
			await ensureViewer();
			const options = await customization(body.race, body.gender);
			if (seq !== drawSeq) return;
			// WHAT: Swap in a fresh container only now, so the old model stays on screen during the lookups above.
			destroyViewer();
			const box = document.createElement('div');
			box.className = 'v3-canvas';
			stage.querySelector('.v3-canvas').replaceWith(box);
			// WHAT: Character viewer (type 2) on Wowhead's Forever data set, high detail.
			st.viewer = new root.ZamModelViewer({
				type: 2, contentPath: CONTENT_PATH, container: root.jQuery(box), aspect: box.clientWidth / box.clientHeight,
				hd: true, dataEnv: 'classicplus', env: 'classicplus', gameDataEnv: 'classicplus',
				items, models: { id: modelId(body.race, body.gender), type: 16 }, charCustomization: { options },
			});
			st.drawnKey = key;
			await settled(seq);
			if (seq === drawSeq) busy(false);
		} catch (e) {
			st.drawnKey = '';
			fail(`The 3D viewer couldn't load (${esc(e.message)}). It needs an internet connection to Wowhead.`);
		}
	}

	// WHAT: The "Weapon only" view: the item's own model (viewer type 1 = item), turnable and zoomable like the body.
	// WHY:  Option B: daggers, wands and off-hands are small on a character; alone they fill the stage.
	async function drawAlone(seq, items, fail) {
		if (!items.length) { fail('Wowhead has no model for this item.'); st.drawnKey = ''; return; }
		const display = items[0][1];
		const key = 'item:' + display;
		if (key === st.drawnKey && st.viewer) { busy(false); return; }
		try {
			await ensureViewer();
			if (seq !== drawSeq) return;
			destroyViewer();
			const stage = panel().querySelector('.v3-stage');
			const box = document.createElement('div');
			box.className = 'v3-canvas';
			stage.querySelector('.v3-canvas').replaceWith(box);
			st.viewer = new root.ZamModelViewer({
				type: 2, contentPath: CONTENT_PATH, container: root.jQuery(box), aspect: box.clientWidth / box.clientHeight,
				hd: true, dataEnv: 'classicplus', env: 'classicplus', gameDataEnv: 'classicplus',
				models: { id: display, type: 1 },
			});
			st.drawnKey = key;
			await settled(seq);
			if (seq === drawSeq) busy(false);
		} catch (e) {
			st.drawnKey = '';
			fail(`The 3D viewer couldn't load (${esc(e.message)}). It needs an internet connection to Wowhead.`);
		}
	}

	function destroyViewer() {
		if (st.viewer) { try { st.viewer.destroy(); } catch (e) { /* older viewer builds have no destroy */ } }
		st.viewer = null;
	}

	// WHAT: Opens (or switches) the preview to a set.
	function open(set, model, charKey) {
		const el = panel();
		if (!el) return;
		if (!st.open) {
			// WHAT: Controls (redrawn on every change), the try-on search (kept, so typing never loses focus), the stage.
			el.innerHTML = '<div class="v3-ctl"></div>' +
				'<div class="v3-try"><input type="search" class="v3-try-input" data-v3-try placeholder="Try on a weapon or off-hand…">' +
				'<ul class="v3-try-results"></ul><div class="v3-try-chips"></div></div>' +
				'<div class="v3-stage"><div class="v3-canvas"></div>' +
				'<div class="v3-busy" hidden><span class="v3-spin"></span>Loading…</div></div>';
			el.hidden = false;
			document.body.classList.add('v3-open');
			st.open = true;
		}
		// WHAT: A different set or look starts with default versions. WHY: Compared by key, since the Weapons page builds
		//       a fresh object for the same look on every click.
		if (!st.set || st.set.key !== set.key) st.choice = {};
		Object.assign(st, { set, model, charKey: charKey || '' });
		place();
		draw();
	}

	function close() {
		const el = panel();
		destroyViewer();
		// WHAT: Closing clears tried-on items. WHY: They're for planning while the panel is open; reopening starts clean.
		Object.assign(st, { open: false, set: null, drawnKey: '', tryOn: {} });
		if (el) { el.hidden = true; el.innerHTML = ''; }
		document.body.classList.remove('v3-open');
		// WHAT: Un-highlight the previewed card. WHY: No page re-render happens on close.
		for (const c of document.querySelectorAll('.st-card.previewing')) c.classList.remove('previewing');
	}

	// WHAT: Keeps the panel just under the sticky toolbar (its height varies with the controls it holds).
	function place() {
		const el = panel(), bar = document.getElementById('toolbar');
		if (el && bar) el.style.top = Math.max(0, bar.getBoundingClientRect().bottom) + 'px';
	}

	// WHAT: Called on every page render. Closes the panel off the Sets view; otherwise follows the newest data and the
	//       picked character, re-finding the open set (by its key) in the rebuilt list.
	function sync(model, onSets, charKey, findSet) {
		if (!st.open) return;
		if (!onSets || !model) { close(); return; }
		if ((charKey || '') !== st.charKey) { st.override = null; st.panelChar = null; }
		const again = findSet && st.set ? findSet(st.set.key) : st.set;
		if (!again) { close(); return; }
		Object.assign(st, { model, charKey: charKey || '', set: again });
		place();
		draw();
	}

	// WHAT: Panel controls (the panel handles its own events; it isn't part of the re-rendered page).
	function bind() {
		const el = panel();
		if (!el || el.dataset.bound) return;
		el.dataset.bound = '1';
		el.addEventListener('click', ev => {
			const t = ev.target;
			if (t.closest('[data-v3-close]')) { close(); return; }
			const g = t.closest('[data-v3-gear]');
			if (g) { st.withGear = g.dataset.v3Gear === '1'; draw(); return; }
			const w = t.closest('[data-v3-wonly]');
			if (w) { st.weaponOnly = w.dataset.v3Wonly === '1'; draw(); return; }
			// WHAT: A "Try on" result: put it in its hand, clear the search.
			const pick = t.closest('[data-v3-try-id]');
			if (pick) {
				const it = itemInfo(Number(pick.dataset.v3TryId));
				const part = it && PART_OF_TYPE[it.e];
				if (part) st.tryOn[part] = it.id;
				// WHAT: The newest pick wins a hands clash: a two-hander takes off a tried-on off-hand item and vice versa.
				if (part === 'main' && isTwoHanded(it)) delete st.tryOn.off;
				if (part === 'off' && isTwoHanded(itemInfo(st.tryOn.main))) delete st.tryOn.main;
				const input = el.querySelector('[data-v3-try]');
				if (input) input.value = '';
				el.querySelector('.v3-try-results').innerHTML = '';
				draw();
				return;
			}
			const un = t.closest('[data-v3-untry]');
			if (un) { delete st.tryOn[un.dataset.v3Untry]; draw(); }
		});
		// WHAT: Typing in "Try on": refresh the result list only (no redraw of the model).
		el.addEventListener('input', ev => {
			if (!ev.target.matches('[data-v3-try]')) return;
			el.querySelector('.v3-try-results').innerHTML = tryResultsHtml(ev.target.value);
		});
		el.addEventListener('change', ev => {
			const t = ev.target;
			if (t.dataset.v3Part) { st.choice[t.dataset.v3Part] = Number(t.value); draw(); return; }
			// WHAT: Another character in the panel: their own race, body type and gear (any race override is dropped).
			if (t.dataset.v3 === 'char') { st.panelChar = t.value; st.override = null; draw(); return; }
			if (t.dataset.v3Hide) {
				st.hide[t.dataset.v3Hide] = t.checked;
				localStorage.setItem(HIDE_KEY, JSON.stringify(st.hide));
				draw();
				return;
			}
			if (t.dataset.v3 === 'race' || t.dataset.v3 === 'gender') {
				const ch = currentChar();
				const cur = bodyOf(ch, st.override);
				st.override = { race: cur.race, gender: cur.gender };
				st.override[t.dataset.v3] = Number(t.value);
				draw();
			}
		});
		root.addEventListener('resize', place);
	}

	const openKey = () => (st.open && st.set ? st.set.key : null);

	root.AttViewer = {
		open, close, sync, bind, openKey,
		// WHAT: Exposed for tests.
		_t: { viewerSlot, genderOf, bodyChar, bodyOf, wornAt, setParts, defaultChoice, compose, viewerItems, modelId, isTwoHanded, PART_OF_TYPE, PART_OF_SLOT },
	};
	// WHAT: Wire the panel's own events once the page has it (this script loads after the panel element).
	if (typeof document !== 'undefined') bind();
	if (typeof module !== 'undefined' && module.exports) module.exports = root.AttViewer;
})(typeof window !== 'undefined' ? window : globalThis);
