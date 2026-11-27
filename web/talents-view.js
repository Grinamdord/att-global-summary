/* talents-view.js — the Talents view: pick a levelling build per character (primary / secondary spec), see the next
   talent to take, and edit builds.
   WHAT: Renders HTML strings like the rest of the dashboard; app.js delegates clicks/changes/inputs here.
   WHY:  User request: mark each character's specs and have the site say which talent to pick next while levelling.
   Data: trees = window.ATT_TALENT_TREES (talentsforever.com, CC BY 4.0), draft builds = window.ATT_TALENT_BUILDS,
   the character's spent talents = the addon export (ch.raw.talents), choices/edits = "plans" saved by serve.py
   (data/talent-plans.json) with localStorage as fallback. */
(function (root) {
	'use strict';
	const T = root.AttTalents;
	const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
	const LS_KEY = 'attsum.talentPlans';
	// WHAT: Talent icons load from Wowhead's icon server (the same files talentsforever.com names).
	// WHY:  The public dashboard doesn't redistribute Blizzard's icon art (user decision, 2026-11-26); the browser
	//       fetches and caches each icon when it's first shown.
	const icon = name => name ? `https://wow.zamimg.com/images/wow/icons/medium/${esc(String(name).toLowerCase())}.jpg` : '';

	// ---------------------------------------------------------------------------------------------
	// Plans: { assignments: { charKey: { primary: buildId, secondary: buildId } }, builds: { id: build } }
	// ---------------------------------------------------------------------------------------------

	let plans = { assignments: {}, builds: {} };
	let useServer = false;
	let saveError = null;
	let rerender = () => {};

	// WHAT: Loads saved plans (server file first, else browser storage) and remembers how to re-render.
	async function init(renderFn, server) {
		rerender = renderFn || rerender;
		useServer = !!server;
		try {
			if (useServer) {
				const res = await fetch('/api/plans', { cache: 'no-store' });
				const data = await res.json();
				if (data && !data.error) plans = normalise(data);
				else throw new Error(data && data.error);
			} else {
				plans = normalise(JSON.parse(localStorage.getItem(LS_KEY) || '{}'));
			}
		} catch (e) {
			// WHAT: Server unreadable → fall back to the browser copy so choices aren't lost from view.
			try { plans = normalise(JSON.parse(localStorage.getItem(LS_KEY) || '{}')); } catch (e2) { /* keep empty */ }
		}
	}
	const normalise = d => ({ assignments: (d && d.assignments) || {}, builds: (d && d.builds) || {} });

	// WHAT: Saves plans to the server file (and always to browser storage as a second copy).
	async function save() {
		localStorage.setItem(LS_KEY, JSON.stringify(plans));
		if (!useServer) return;
		try {
			const res = await fetch('/api/plans', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-AttSum': '1' }, body: JSON.stringify(plans) });
			saveError = res.ok ? null : `Saving to the project folder failed (${res.status}); kept in this browser.`;
		} catch (e) {
			saveError = 'Saving to the project folder failed; kept in this browser.';
		}
		if (saveError) rerender();
	}

	// WHAT: Every build available for a class: drafts, with saved edits replacing a draft of the same id, plus new ones.
	function buildsFor(cls) {
		const drafts = (root.ATT_TALENT_BUILDS || {})[cls] || [];
		const byId = new Map(drafts.map(b => [b.id, b]));
		for (const b of Object.values(plans.builds)) if (b.cls === cls) byId.set(b.id, b);
		return [...byId.values()];
	}
	const getBuild = (cls, id) => buildsFor(cls).find(b => b.id === id) || null;
	const draftOf = (cls, id) => ((root.ATT_TALENT_BUILDS || {})[cls] || []).find(b => b.id === id) || null;

	// WHAT: [[name, n], ...] ⇄ flat list of names (one per point). WHY: The editor works point by point.
	const expand = points => points.flatMap(([name, n]) => Array(n || 1).fill(name));
	const compress = names => names.reduce((out, name) => {
		const last = out[out.length - 1];
		if (last && last[0] === name) last[1]++; else out.push([name, 1]);
		return out;
	}, []);

	// ---------------------------------------------------------------------------------------------
	// Character cards
	// ---------------------------------------------------------------------------------------------

	// WHAT: The character's spent talents for spec slot g (1 = primary, 2 = secondary) as { name: rank }.
	const groupTalents = (ch, g) => {
		const t = ch.raw.talents;
		const groups = t && t.groups;
		const grp = groups && (Array.isArray(groups) ? groups[g - 1] : groups[g]);
		return grp || (t && g === 1 ? {} : null);
	};

	// WHAT: "23/8/0" point split per tree for a set of talents.
	function splitOf(classTrees, talents) {
		if (!classTrees || !talents) return '';
		return classTrees.trees.map(tree => tree.talents.reduce((s, x) => s + (talents[x.name] || 0), 0)).join('/');
	}

	// WHAT: One spec row of a character card: build picker + what to take next.
	function specRow(ch, slot, classTrees) {
		const cls = ch.classFile;
		const key = ch.key;
		const a = plans.assignments[key] || {};
		const buildId = a[slot];
		const builds = buildsFor(cls);
		const g = slot === 'primary' ? 1 : 2;
		const t = ch.raw.talents;
		const opts = `<option value="">— none —</option>` + builds.map(b =>
			`<option value="${esc(b.id)}"${b.id === buildId ? ' selected' : ''}>${esc(b.name)}${b.draft && !b.edited ? ' (draft)' : ''}</option>`).join('');
		const isActive = t && (t.active || 1) === g;
		const label = `${slot === 'primary' ? 'Primary' : 'Secondary'}${t && t.numGroups > 1 && isActive ? ' <span class="tl-active">active</span>' : ''}`;
		let body = '';
		const build = buildId && getBuild(cls, buildId);
		const current = groupTalents(ch, g);
		if (slot === 'secondary' && t && (t.numGroups || 1) < 2) {
			body = `<span class="tl-muted">Dual spec not learned yet${build ? ' — plan ready for when it is' : ''}.</span>`;
		} else if (!build) {
			body = `<span class="tl-muted">Choose a build to see the next talent.</span>`;
		} else if (!t) {
			body = `<span class="tl-muted">Talents not recorded yet — log in and out once with this character.</span>`;
		} else {
			const { steps } = T.planSteps(build, classTrees);
			const unspent = isActive && t.unspent != null ? t.unspent : null;
			const p = T.progressAgainst(steps, current || {}, ch.level, unspent);
			if (!p.next.length) {
				body = `<span class="tl-done">✓ Plan complete</span>`;
			} else {
				// WHAT: Show up to 5 chips; more than that (e.g. a fresh second spec) is summarised as "+N more".
				const MAX_CHIPS = 5;
				const due = Math.max(1, p.available);
				const now = p.next.slice(0, Math.min(due, MAX_CHIPS));
				const more = Math.min(due, p.next.length) - now.length;
				const first = now[0];
				const head = p.available > 0
					? `<span class="tl-spend">${p.available} point${p.available === 1 ? '' : 's'} to spend:</span>`
					: `<span class="tl-muted">Next at level ${Math.max(first.level, (ch.level || 0) + 1)}:</span>`;
				const chip = s => `<span class="tl-chip" title="${esc(s.treeName)}"><img src="${icon(s.icon)}" alt="">${esc(s.name)} <b>${s.rank}/${s.max}</b></span>`;
				const later = more > 0 ? '' : p.next.slice(now.length, now.length + 2).map(s => esc(s.name)).join(', ');
				body = `${head} ${now.map(chip).join(' ')}` +
					(more > 0 ? ` <span class="tl-muted">+${more} more — open Edit to see the full order</span>` : '') +
					(later ? ` <span class="tl-muted">then ${later}</span>` : '');
			}
			if (p.offPlan.length) {
				body += `<div class="tl-warn">Not in the plan: ${p.offPlan.map(o => `${esc(o.name)} ${o.rank}${o.planned ? ` (plan ${o.planned})` : ''}`).join(', ')}</div>`;
			}
		}
		const split = current && Object.keys(current).length ? ` <span class="tl-split" title="Points per tree: ${esc(classTrees.trees.map(x => x.name).join(' / '))}">${splitOf(classTrees, current)}</span>` : '';
		return `<div class="tl-spec"><div class="tl-slot">${label}${split}</div>` +
			`<select data-tl-assign="${esc(key)}|${slot}">${opts}</select>` +
			(build ? `<button class="tl-edit" data-tl-edit="${esc(cls)}|${esc(build.id)}">Edit</button>` : '') +
			`<div class="tl-body">${body}</div></div>`;
	}

	function charCard(ch) {
		const classTrees = (root.ATT_TALENT_TREES || {})[ch.classFile];
		if (!classTrees) return '';
		return `<div class="tl-card"><div class="tl-name tl-link" data-tl-page="${esc(ch.key)}" title="Open ${esc(ch.name)}'s talent page" style="color:${esc(ch.color)}">${esc(ch.name)}` +
			`<span class="tl-sub">Level ${esc(ch.level != null ? ch.level : '?')} ${esc(ch.className)}</span></div>` +
			specRow(ch, 'primary', classTrees) + specRow(ch, 'secondary', classTrees) + `</div>`;
	}

	// ---------------------------------------------------------------------------------------------
	// Build editor
	// ---------------------------------------------------------------------------------------------

	// WHAT: The build being edited: { cls, id, name, names: [one talent name per point], sel: step index or -1, dirty }.
	// WHY:  Module state, so the 5-second data refresh re-render doesn't lose unsaved edits.
	let editing = null;

	function openEditor(cls, id) {
		const b = getBuild(cls, id);
		if (!b) return;
		editing = { cls, id, name: b.name, names: expand(b.points), sel: -1, dirty: false, base: b };
	}

	function editorHtml() {
		const e = editing;
		const classTrees = root.ATT_TALENT_TREES[e.cls];
		const { steps, problems } = T.planSteps({ points: compress(e.names) }, classTrees);
		const planned = {};
		for (const s of steps) planned[s.name] = s.rank;
		const spent = classTrees.trees.map((_, i) => steps.filter(s => s.tree === i).length);
		const trees = classTrees.trees.map((tree, ti) => {
			const cells = tree.talents.map(x => {
				const r = planned[x.name] || 0;
				const tip = `${x.name} (${r}/${x.max})${x.req ? `\nRequires ${x.req}` : ''}\n\n${(x.desc && x.desc[Math.max(0, r - 1)]) || ''}\n\nClick: add a point${e.sel >= 0 ? ' after the selected step' : ''}. Right-click: remove its last point.`;
				return `<button class="tl-talent${r >= x.max ? ' full' : r ? ' some' : ''}" style="grid-row:${x.row};grid-column:${x.col}" ` +
					`data-tl-add="${esc(x.name)}" title="${esc(tip)}"><img src="${icon(x.icon)}" alt=""><span class="rk">${r}/${x.max}</span></button>`;
			}).join('');
			return `<div class="tl-tree"><div class="tl-tree-head"><img src="${icon(tree.icon)}" alt="">${esc(tree.name)} <b>${spent[ti]}</b></div><div class="tl-grid">${cells}</div></div>`;
		}).join('');
		const list = steps.map((s, i) =>
			`<li class="${i === e.sel ? 'sel' : ''}${s.moved ? ' moved' : ''}" data-tl-sel="${i}">` +
			`<span class="lv">${s.level}</span><img src="${icon(s.icon)}" alt="">${esc(s.name)} <b>${s.rank}/${s.max}</b>` +
			(s.moved ? ' <span class="tl-muted" title="Moved later: the tree rules don\'t allow it where it was listed">↧</span>' : '') +
			`<span class="ops"><a data-tl-move="${i}|-1" title="Earlier">↑</a><a data-tl-move="${i}|1" title="Later">↓</a><a data-tl-del="${i}" title="Remove">×</a></span></li>`).join('');
		const draft = draftOf(e.cls, e.id);
		const b = e.base;
		return `<div class="tl-editor">` +
			`<div class="tl-ed-head"><input data-tl-name value="${esc(e.name)}" aria-label="Build name">` +
			`<span class="tl-muted">${steps.length}/51 points · ${spent.join('/')}</span><span class="spacer"></span>` +
			(draft && plans.builds[e.id] ? `<button data-tl-reset>Reset to draft</button>` : '') +
			`<button data-tl-saveas>Save as new build</button><button data-tl-save class="primary">${e.dirty ? 'Save' : 'Saved'}</button><button data-tl-close>Close</button></div>` +
			(b.notes ? `<div class="tl-notes">${b.draft ? '<b>Draft.</b> ' : ''}${esc(b.notes)}${b.source ? ` <a href="${esc(b.source.url)}" target="_blank" rel="noopener">${esc(b.source.label)}</a>` : ''}</div>` : '') +
			(problems.length ? `<div class="tl-warn">${problems.map(esc).join('<br>')}</div>` : '') +
			`<div class="tl-ed-main"><div class="tl-trees">${trees}</div><ol class="tl-steps">${list}</ol></div>` +
			`<div class="tl-credit">Talent trees: <a href="https://talentsforever.com/" target="_blank" rel="noopener">talentsforever.com</a> (CC BY 4.0), WoW Forever 1.60.1.</div>` +
			`</div>`;
	}

	// ---------------------------------------------------------------------------------------------
	// View + events
	// ---------------------------------------------------------------------------------------------

	// ---------------------------------------------------------------------------------------------
	// Character sub-pages: the trees with the character's talents and the plan's progress
	// ---------------------------------------------------------------------------------------------

	// WHAT: Which sub-page is open ('overview' or a character key) and which spec slot each character page shows.
	// WHY:  User request: a page per character showing the tree. Remembered so a refresh keeps the place.
	const PAGE_KEY = 'attsum.tl.page';
	let page = localStorage.getItem(PAGE_KEY) || 'overview';
	const viewSlot = {};

	// WHAT: Character render images from Blizzard (serve.py /api/character-media), by character name:
	//       { state: 'loading' | 'ok' | 'error', assets, error }.
	// WHY:  User: show what the character currently looks like, as on Blizzard's armory. Fetched once per page load per
	//       character; the helper caches answers for hours, so revisiting is instant.
	const media = {};
	function loadMedia(name) {
		if (!useServer || media[name]) return;
		media[name] = { state: 'loading' };
		fetch('/api/character-media?name=' + encodeURIComponent(name), { cache: 'no-store' })
			.then(r => r.json())
			.then(d => { media[name] = d.assets ? { state: 'ok', assets: d.assets } : { state: 'error', error: d.error || 'unknown' }; })
			.catch(() => { media[name] = { state: 'error', error: 'unreachable' }; })
			.then(() => rerender());
	}

	// ---------------------------------------------------------------------------------------------
	// Backdrops behind the (transparent) render: class glow, faction banner, or drawn home-zone scenery
	// ---------------------------------------------------------------------------------------------

	// WHAT: Which backdrop is shown ('class' | 'faction' | 'scenery'), remembered.
	// WHY:  Forever's API only returns the figure on a transparent canvas; the user wanted to compare three backdrops.
	const BACKDROP_KEY = 'attsum.tl.backdrop';
	let backdrop = localStorage.getItem(BACKDROP_KEY) || 'class';

	// WHAT: Class colour glow with soft light rays. Box is 260×380 (viewBox units = px).
	function classBackdrop(color) {
		const rays = Array.from({ length: 9 }, (_, i) => {
			const a = (-80 + i * 20) * Math.PI / 180;
			const x = 130 + Math.sin(a) * 420, y = 170 - Math.cos(a) * 420;
			return `<path d="M130 170 L${(x - 18).toFixed(0)} ${y.toFixed(0)} L${(x + 18).toFixed(0)} ${y.toFixed(0)} Z" fill="${color}" opacity=".06"/>`;
		}).join('');
		return `<defs><radialGradient id="bgc" cx="50%" cy="45%" r="70%"><stop offset="0" stop-color="${color}" stop-opacity=".55"/>` +
			`<stop offset=".45" stop-color="${color}" stop-opacity=".18"/><stop offset="1" stop-color="#0e1014" stop-opacity="1"/></radialGradient></defs>` +
			`<rect width="260" height="380" fill="#0e1014"/><rect width="260" height="380" fill="url(#bgc)"/>${rays}` +
			`<ellipse cx="130" cy="372" rx="70" ry="10" fill="#000" opacity=".45"/>`;
	}

	// WHAT: Faction backdrop: blue (Alliance) or red (Horde) field with a simple drawn shield / banner — deliberately not
	//       Blizzard's crests (trademarks).
	function factionBackdrop(faction) {
		const horde = faction === 'Horde';
		const [c1, c2, accent] = horde ? ['#6b1d16', '#1c0b09', '#d8613f'] : faction === 'Alliance' ? ['#1d3a78', '#0a1226', '#e0b74f'] : ['#3a3f4a', '#121418', '#9aa3b3'];
		const emblem = horde
			// Horde: tattered war banner on a pole.
			? `<rect x="126" y="40" width="8" height="300" fill="${accent}" opacity=".28"/>` +
			  `<path d="M70 60 H190 V230 L170 210 L150 236 L130 212 L110 236 L90 210 L70 230 Z" fill="${accent}" opacity=".16" stroke="${accent}" stroke-opacity=".35" stroke-width="3"/>` +
			  `<path d="M100 100 L130 150 L160 100 M130 150 V200" stroke="${accent}" stroke-opacity=".35" stroke-width="8" fill="none" stroke-linecap="round"/>`
			// Alliance (and neutral): heraldic shield with a chevron.
			: `<path d="M60 70 H200 V170 C200 240 160 280 130 300 C100 280 60 240 60 170 Z" fill="${accent}" opacity=".13" stroke="${accent}" stroke-opacity=".38" stroke-width="4"/>` +
			  `<path d="M82 190 L130 140 L178 190" stroke="${accent}" stroke-opacity=".38" stroke-width="12" fill="none" stroke-linejoin="round"/>` +
			  `<path d="M130 90 L136 108 L155 108 L140 119 L146 137 L130 126 L114 137 L120 119 L105 108 L124 108 Z" fill="${accent}" opacity=".35"/>`;
		return `<defs><linearGradient id="bgf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>` +
			`<radialGradient id="bgfv" cx="50%" cy="40%" r="75%"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".6"/></radialGradient></defs>` +
			`<rect width="260" height="380" fill="url(#bgf)"/>${emblem}<rect width="260" height="380" fill="url(#bgfv)"/>` +
			`<ellipse cx="130" cy="372" rx="70" ry="10" fill="#000" opacity=".5"/>`;
	}

	// WHAT: A drawn landscape of the race's home zone (sky, far hills, ground, a few props), all in SVG.
	// WHY:  No scenery image is available from the API; drawing it avoids storing anyone's artwork.
	const SCENES = {
		elwynn:   { sky: ['#8fc3ea', '#d9ecf5'], far: '#6f9a5e', near: '#4d7a3a', ground: '#3e6a2e', sun: '#fff6c8', props: 'oaks' },
		dunmorogh:{ sky: ['#9fb4cf', '#e4ebf3'], far: '#c9d3df', near: '#eef3f8', ground: '#dfe7ef', sun: '#ffffff', props: 'pines' },
		teldrassil:{ sky: ['#140f2e', '#3a2a63'], far: '#2a2350', near: '#1e3a3a', ground: '#16302c', sun: '#e8f0ff', props: 'giants', night: true },
		durotar:  { sky: ['#d9774a', '#f3c58a'], far: '#a4432a', near: '#c2683f', ground: '#b7814f', sun: '#ffe2a6', props: 'mesas' },
		tirisfal: { sky: ['#4b5747', '#8c957f'], far: '#3d4a3a', near: '#334031', ground: '#2b3628', sun: '#cfd6c0', props: 'dead', mist: true },
		mulgore:  { sky: ['#e9b86a', '#f8e3b0'], far: '#b9934f', near: '#9a9a46', ground: '#8a8a3c', sun: '#fff1c4', props: 'plains' },
	};
	const RACE_SCENE = { Human: 'elwynn', Dwarf: 'dunmorogh', Gnome: 'dunmorogh', NightElf: 'teldrassil', Orc: 'durotar', Troll: 'durotar', Scourge: 'tirisfal', Undead: 'tirisfal', Tauren: 'mulgore' };
	function sceneryBackdrop(race) {
		const id = RACE_SCENE[race] || 'elwynn';
		const s = SCENES[id];
		const props = {
			oaks: [30, 70, 200, 238].map((x, i) => `<rect x="${x - 3}" y="${250 - i % 2 * 8}" width="6" height="40" fill="#3b2a1a"/><circle cx="${x}" cy="${244 - i % 2 * 8}" r="${20 + i % 2 * 6}" fill="#2f5a25"/>`).join(''),
			pines: [24, 58, 206, 240].map((x, i) => `<path d="M${x} ${210 + i % 2 * 12} l-16 60 h32 Z" fill="#2f4a3a"/><path d="M${x} ${232 + i % 2 * 12} l-12 34 h24 Z" fill="#f2f6fa" opacity=".7"/>`).join(''),
			giants: [20, 236].map(x => `<rect x="${x - 14}" y="40" width="28" height="270" fill="#20183d"/><path d="M${x - 60} 70 Q${x} 10 ${x + 60} 70" stroke="#2c4b45" stroke-width="22" fill="none"/>`).join('') +
				Array.from({ length: 14 }, (_, i) => `<circle cx="${(i * 47) % 250 + 5}" cy="${(i * 83) % 200 + 60}" r="1.6" fill="#b9f5d8" opacity=".8"/>`).join(''),
			mesas: `<path d="M0 230 V180 H40 L52 230 Z" fill="#8e3a24"/><path d="M190 230 L204 160 H252 L260 170 V230 Z" fill="#8e3a24"/>`,
			dead: [26, 232].map(x => `<path d="M${x} 300 V220 M${x} 245 L${x - 18} 225 M${x} 235 L${x + 16} 212 M${x - 18} 225 L${x - 26} 228" stroke="#1f241d" stroke-width="5" fill="none" stroke-linecap="round"/>`).join(''),
			plains: `<path d="M0 235 V200 H50 L62 235 Z" fill="#a2763f"/><path d="M200 235 L210 210 H260 V235 Z" fill="#a2763f"/>`,
		}[s.props];
		const stars = s.night ? Array.from({ length: 22 }, (_, i) => `<circle cx="${(i * 61) % 258}" cy="${(i * 37) % 150 + 6}" r="${i % 3 ? .7 : 1.2}" fill="#fff" opacity=".7"/>`).join('') : '';
		const mist = s.mist ? `<rect y="230" width="260" height="70" fill="#c9d1bd" opacity=".18"/><rect y="270" width="260" height="40" fill="#c9d1bd" opacity=".14"/>` : '';
		return `<defs><linearGradient id="bgs" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${s.sky[0]}"/><stop offset="1" stop-color="${s.sky[1]}"/></linearGradient>` +
			`<radialGradient id="bgsv" cx="50%" cy="50%" r="75%"><stop offset=".6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".45"/></radialGradient></defs>` +
			`<rect width="260" height="380" fill="url(#bgs)"/>${stars}<circle cx="196" cy="72" r="${s.night ? 18 : 26}" fill="${s.sun}" opacity="${s.night ? .9 : .75}"/>` +
			`<path d="M0 220 Q40 170 90 205 T180 190 T260 200 V380 H0 Z" fill="${s.far}"/>${props}` +
			`<path d="M0 270 Q70 240 140 262 T260 255 V380 H0 Z" fill="${s.near}"/>${mist}` +
			`<path d="M0 320 Q130 300 260 318 V380 H0 Z" fill="${s.ground}"/>` +
			`<ellipse cx="130" cy="372" rx="62" ry="8" fill="#000" opacity=".35"/><rect width="260" height="380" fill="url(#bgsv)"/>`;
	}

	function backdropSvg(ch) {
		const inner = backdrop === 'faction' ? factionBackdrop(ch.faction) : backdrop === 'scenery' ? sceneryBackdrop(ch.race) : classBackdrop(ch.color);
		return `<svg class="tl-bd" viewBox="0 0 260 380" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${inner}</svg>`;
	}

	// WHAT: The render column on a character page. Prefers the full transparent render, then smaller variants.
	function renderPanel(ch) {
		if (!useServer) return '';
		loadMedia(ch.name);
		const m = media[ch.name];
		let body;
		if (!m || m.state === 'loading') body = `<div class="tl-muted">Loading look…</div>`;
		else if (m.state === 'ok') {
			const a = m.assets;
			const url = a['main-raw'] || a.main || a.inset || a.avatar;
			body = url ? `<img src="${esc(url)}" alt="${esc(ch.name)}" referrerpolicy="no-referrer">` : `<div class="tl-muted">No image in Blizzard's answer.</div>`;
		} else if (m.error === 'not-configured') {
			body = `<div class="tl-muted">To show the character's look, set up Battle.net API access — see <b>Character renders</b> in the README.</div>`;
		} else if (m.error === 'not-found') {
			body = `<div class="tl-muted">Blizzard has no render for this character yet (renders appear after a logout; it may take a while).</div>`;
		} else body = `<div class="tl-warn">${esc(m.error)}</div>`;
		const toggle = `<span class="seg tl-bd-seg">` + [['class', 'Class'], ['faction', 'Faction'], ['scenery', 'Scenery']].map(([v, l]) =>
			`<a data-tl-backdrop="${v}" class="${v === backdrop ? 'on' : ''}">${l}</a>`).join('') + `</span>`;
		return `<div class="tl-render" title="Blizzard's character render — updated when the character logs out">` +
			(m && m.state === 'ok' ? backdropSvg(ch) : '') + body + (m && m.state === 'ok' ? toggle : '') + `</div>`;
	}

	// WHAT: Per-talent state on a character page (see the legend): next / partial / done / later / offplan / taken / none.
	// WHY:  User: current talents shown, next highlighted, finished greyed out. "Finished" = the character has every
	//       point the plan puts in that talent; "taken" = has points, no plan chosen.
	function talentState(name, cur, planned, nextNames, hasPlan) {
		if (nextNames.has(name)) return 'next';
		if (!hasPlan) return cur > 0 ? 'taken' : 'none';
		if (cur > planned) return 'offplan';
		if (planned > 0 && cur >= planned) return 'done';
		if (cur > 0) return 'partial';
		if (planned > 0) return 'later';
		return 'none';
	}

	const STATE_TEXT = {
		next: 'Take next', partial: 'In progress', done: 'Finished (plan reached)', later: 'Planned later',
		offplan: 'More points than the plan', taken: 'Taken', none: 'Not in the plan',
	};

	function charPage(ch) {
		const cls = ch.classFile;
		const classTrees = (root.ATT_TALENT_TREES || {})[cls];
		if (!classTrees) return `<div class="tl-warn">No Forever talent trees for ${esc(ch.className)}.</div>`;
		const t = ch.raw.talents;
		const activeSlot = t && (t.active || 1) === 2 ? 'secondary' : 'primary';
		const slot = viewSlot[ch.key] || activeSlot;
		const g = slot === 'primary' ? 1 : 2;
		const a = plans.assignments[ch.key] || {};
		const build = a[slot] && getBuild(cls, a[slot]);
		const current = groupTalents(ch, g) || {};
		const steps = build ? T.planSteps(build, classTrees).steps : [];
		const isActive = t && (t.active || 1) === g;
		const p = build ? T.progressAgainst(steps, current, ch.level, isActive && t.unspent != null ? t.unspent : null) : null;
		const planned = {};
		for (const s of steps) planned[s.name] = s.rank;
		// WHAT: "Next" = the points to spend now, or the single next one when none is waiting.
		const nextSteps = p ? p.next.slice(0, Math.max(1, Math.min(p.available, 5))) : [];
		const nextNames = new Set(nextSteps.map(s => s.name));

		const slotSwitch = `<span class="seg">` + ['primary', 'secondary'].map(s =>
			`<a data-tl-slot="${esc(ch.key)}|${s}" class="${s === slot ? 'on' : ''}">${s === 'primary' ? 'Primary' : 'Secondary'}` +
			`${t && t.numGroups > 1 && (t.active || 1) === (s === 'primary' ? 1 : 2) ? ' ●' : ''}</a>`).join('') + `</span>`;
		const builds = buildsFor(cls);
		const picker = `<select data-tl-assign="${esc(ch.key)}|${slot}"><option value="">— no build —</option>` +
			builds.map(b => `<option value="${esc(b.id)}"${build && b.id === build.id ? ' selected' : ''}>${esc(b.name)}${b.draft && !b.edited ? ' (draft)' : ''}</option>`).join('') + `</select>`;

		// WHAT: One-line status under the header.
		let status;
		if (!t) status = `<span class="tl-muted">Talents not recorded yet — log in and out once with this character.</span>`;
		else if (slot === 'secondary' && (t.numGroups || 1) < 2) status = `<span class="tl-muted">Dual spec not learned yet${build ? ' — this shows the plan for when it is' : ''}.</span>`;
		else if (!build) status = `<span class="tl-muted">Choose a build to see what to take next.</span>`;
		else if (!p.next.length) status = `<span class="tl-done">✓ Plan complete</span>`;
		else status = p.available > 0
			? `<span class="tl-spend">${p.available} point${p.available === 1 ? '' : 's'} to spend</span> — take the highlighted talent${nextSteps.length > 1 ? 's' : ''}.`
			: `<span class="tl-muted">Next point at level ${Math.max(nextSteps[0].level, (ch.level || 0) + 1)}: ${esc(nextSteps[0].name)} ${nextSteps[0].rank}/${nextSteps[0].max}.</span>`;

		const trees = classTrees.trees.map(tree => {
			const spentHere = tree.talents.reduce((s, x) => s + (current[x.name] || 0), 0);
			const plannedHere = steps.filter(s => s.treeName === tree.name).length;
			const cells = tree.talents.map(x => {
				const cur = current[x.name] || 0;
				const pl = planned[x.name] || 0;
				const st = talentState(x.name, cur, pl, nextNames, !!build);
				const nextStep = nextSteps.find(s => s.name === x.name);
				const tip = `${x.name} — ${cur}/${x.max}` + (build ? ` (plan: ${pl})` : '') + `\n${STATE_TEXT[st]}` +
					(nextStep ? ` → rank ${nextStep.rank} at level ${nextStep.level}` : '') +
					(x.req ? `\nRequires ${x.req}` : '') + `\n\n${(x.desc && x.desc[Math.max(0, Math.max(cur, 1) - 1)]) || ''}`;
				return `<div class="tl-talent st-${st}" style="grid-row:${x.row};grid-column:${x.col}" title="${esc(tip)}">` +
					`<img src="${icon(x.icon)}" alt="">${st === 'done' ? '<span class="ck">✓</span>' : ''}<span class="rk">${cur}/${x.max}</span></div>`;
			}).join('');
			return `<div class="tl-tree"><div class="tl-tree-head"><img src="${icon(tree.icon)}" alt="">${esc(tree.name)} ` +
				`<b title="Spent${build ? ' / planned at 60' : ''}">${spentHere}${build ? ' / ' + plannedHere : ''}</b></div><div class="tl-grid">${cells}</div></div>`;
		}).join('');

		// WHAT: The plan as a list: done steps greyed, the next ones highlighted, scrolled to the first open step.
		const nextSet = new Set(nextSteps.map(s => s.n));
		const list = build ? steps.map(s => {
			const done = (current[s.name] || 0) >= s.rank;
			return `<li class="${done ? 'done' : nextSet.has(s.n) ? 'next' : ''}"><span class="lv">${s.level}</span><img src="${icon(s.icon)}" alt="">${esc(s.name)} <b>${s.rank}/${s.max}</b>${done ? ' <span class="ck">✓</span>' : ''}</li>`;
		}).join('') : '';

		const legend = ['next', 'partial', 'done', 'later', 'offplan', 'none'].map(s =>
			`<span class="tl-leg"><i class="tl-swatch st-${s}"></i>${esc(STATE_TEXT[s])}</span>`).join('');

		return `<div class="tl-page">` +
			`<div class="tl-page-head"><span class="tl-name" style="color:${esc(ch.color)}">${esc(ch.name)}</span>` +
			`<span class="tl-sub">Level ${esc(ch.level != null ? ch.level : '?')} ${esc(ch.className)}</span>${slotSwitch}${picker}` +
			(build ? `<button data-tl-edit="${esc(cls)}|${esc(build.id)}">Edit build</button>` : '') + `</div>` +
			`<div class="tl-status">${status}</div>` +
			(p && p.offPlan.length ? `<div class="tl-warn">Not in the plan: ${p.offPlan.map(o => `${esc(o.name)} ${o.rank}${o.planned ? ` (plan ${o.planned})` : ''}`).join(', ')}</div>` : '') +
			`<div class="tl-ed-main"><div class="tl-trees">${trees}</div>` +
			(build ? `<ol class="tl-steps tl-progress">${list}</ol>` : '') + renderPanel(ch) + `</div>` +
			`<div class="tl-legend">${legend}</div>` +
			`<div class="tl-credit">Talent trees: <a href="https://talentsforever.com/" target="_blank" rel="noopener">talentsforever.com</a> (CC BY 4.0), WoW Forever 1.60.1.</div>` +
			`</div>`;
	}

	function html(model, tabId) {
		if (tabId !== 'forever') return `<div class="empty"><p>Talent plans are only available for WoW Forever.</p></div>`;
		// WHAT: Sub-page tabs: Overview + one per character (class-coloured; ● = a point to spend now).
		const chars = model.chars.filter(ch => (root.ATT_TALENT_TREES || {})[ch.classFile]);
		const ch = chars.find(c => c.key === page);
		if (!ch && page !== 'overview') page = 'overview';
		const dot = c => {
			const t = c.raw.talents;
			const a = plans.assignments[c.key] || {};
			const slot = t && (t.active || 1) === 2 ? 'secondary' : 'primary';
			const b = a[slot] && getBuild(c.classFile, a[slot]);
			if (!t || !b) return '';
			const steps = T.planSteps(b, root.ATT_TALENT_TREES[c.classFile]).steps;
			const pr = T.progressAgainst(steps, groupTalents(c, slot === 'primary' ? 1 : 2) || {}, c.level, t.unspent);
			return pr.available > 0 && pr.next.length ? ' <span class="tl-dot" title="Talent point to spend">●</span>' : '';
		};
		// WHAT: Sidebar grouped by race (faction-coloured heading), characters in the table's order (faction → race →
		//       class), each with level and ● when a point is waiting.
		// WHY:  User: a row of ~20 tabs was cumbersome; grouping by race matches the table's merged race header.
		const groups = [];
		for (const c of chars) {
			const last = groups[groups.length - 1];
			if (last && last.race === c.raceName && last.faction === c.faction) last.chars.push(c);
			else groups.push({ race: c.raceName, faction: c.faction, chars: [c] });
		}
		const nav = `<nav class="tl-side"><a data-tl-page="overview" class="tl-ov${page === 'overview' ? ' on' : ''}">Overview</a>` +
			groups.map(gr => `<div class="tl-race ${esc(gr.faction)}">${esc(gr.race)}</div>` +
				gr.chars.map(c => `<a data-tl-page="${esc(c.key)}" class="${c.key === page ? 'on' : ''}">` +
					`<span style="color:${esc(c.color)}">${esc(c.name)}</span><span class="lv">${esc(c.level != null ? c.level : '')}</span>${dot(c)}</a>`).join('')).join('') +
			`</nav>`;
		return `<div class="tl tl-layout">` + nav + `<div class="tl-main">` +
			(saveError ? `<div class="tl-warn">${esc(saveError)}</div>` : '') +
			(editing ? editorHtml() : '') +
			(ch ? charPage(ch) : `<div class="tl-cards">${chars.map(charCard).join('')}</div>`) +
			`</div></div>`;
	}

	// WHAT: Persist the editor's build. asNew = save under a new id (keeps the original).
	function saveEditing(asNew) {
		const e = editing;
		const id = asNew ? `custom-${Date.now().toString(36)}` : e.id;
		const draft = draftOf(e.cls, e.id);
		plans.builds[id] = {
			id, cls: e.cls, name: asNew && e.name === e.base.name ? e.name + ' (copy)' : e.name,
			points: compress(e.names), edited: true,
			// WHAT: Keep the draft's notes/source on an edited copy so it still says where it came from.
			draft: false, notes: e.base.notes, source: e.base.source, basedOn: draft ? draft.id : e.base.basedOn,
		};
		editing = Object.assign(e, { id, name: plans.builds[id].name, dirty: false, base: plans.builds[id] });
		save();
	}

	// WHAT: Click handling; returns true when handled (caller re-renders).
	function handleClick(target, ev) {
		const el = target.closest && target.closest('[data-tl-backdrop],[data-tl-page],[data-tl-slot],[data-tl-edit],[data-tl-add],[data-tl-sel],[data-tl-move],[data-tl-del],[data-tl-save],[data-tl-saveas],[data-tl-close],[data-tl-reset]');
		if (!el) return false;
		const d = el.dataset;
		// WHAT: Sub-page tabs (Overview / a character) and the Primary | Secondary switch on a character page.
		if (d.tlBackdrop) { backdrop = d.tlBackdrop; localStorage.setItem(BACKDROP_KEY, backdrop); return true; }
		if (d.tlPage) { page = d.tlPage; localStorage.setItem(PAGE_KEY, page); return true; }
		if (d.tlSlot) { const [key, slot] = d.tlSlot.split('|'); viewSlot[key] = slot; return true; }
		if (d.tlEdit) {
			if (editing && editing.dirty && !confirm('Discard unsaved changes to the build being edited?')) return true;
			const [cls, id] = d.tlEdit.split('|');
			openEditor(cls, id);
			return true;
		}
		if (!editing) return false;
		const e = editing;
		if (d.tlMove) {
			const [i, dir] = d.tlMove.split('|').map(Number);
			const j = i + dir;
			if (j >= 0 && j < e.names.length) { [e.names[i], e.names[j]] = [e.names[j], e.names[i]]; e.sel = j; e.dirty = true; }
			if (ev) ev.stopPropagation();
			return true;
		}
		if (d.tlDel) { e.names.splice(Number(d.tlDel), 1); e.sel = -1; e.dirty = true; return true; }
		if (d.tlSel != null && d.tlSel !== undefined && el.matches('[data-tl-sel]')) { const i = Number(d.tlSel); e.sel = e.sel === i ? -1 : i; return true; }
		if (d.tlAdd) {
			// WHAT: Add after the selected step (then select the new one), else at the end.
			if (e.sel >= 0) { e.names.splice(e.sel + 1, 0, d.tlAdd); e.sel++; } else e.names.push(d.tlAdd);
			e.dirty = true;
			return true;
		}
		if (d.tlSave !== undefined) { saveEditing(false); return true; }
		if (d.tlSaveas !== undefined) { saveEditing(true); return true; }
		if (d.tlReset !== undefined) {
			if (!confirm('Throw away your edits and go back to the draft?')) return true;
			delete plans.builds[e.id];
			save();
			openEditor(e.cls, e.id);
			return true;
		}
		if (d.tlClose !== undefined) {
			if (e.dirty && !confirm('Close without saving?')) return true;
			editing = null;
			return true;
		}
		return false;
	}

	// WHAT: Right-click on a talent removes its last planned point.
	function handleContextMenu(target) {
		const el = target.closest && target.closest('[data-tl-add]');
		if (!el || !editing) return false;
		const i = editing.names.lastIndexOf(el.dataset.tlAdd);
		if (i >= 0) { editing.names.splice(i, 1); editing.sel = -1; editing.dirty = true; }
		return true;
	}

	// WHAT: Build picker changes (saved at once) — returns true when handled.
	function handleChange(target) {
		const a = target.dataset && target.dataset.tlAssign;
		if (!a) return false;
		const [key, slot] = a.split('|');
		plans.assignments[key] = Object.assign({}, plans.assignments[key], { [slot]: target.value || null });
		save();
		return true;
	}

	// WHAT: Typing in the build name (kept in state; no re-render so the cursor stays put).
	function handleInput(target) {
		if (!(target.dataset && 'tlName' in target.dataset) || !editing) return false;
		editing.name = target.value;
		editing.dirty = true;
		const btn = document.querySelector('[data-tl-save]');
		if (btn) btn.textContent = 'Save';
		return true;
	}

	// WHAT: Whether a re-render now would disturb typing (the 5-second refresh checks this).
	const isTyping = () => !!(document.activeElement && document.activeElement.matches && document.activeElement.matches('[data-tl-name]'));

	// WHAT: After rendering, scroll the plan list so the first highlighted (next) step is near the top.
	// WHY:  At higher levels the next step is far down the 51-step list.
	function afterRender(container) {
		const list = container.querySelector('.tl-progress');
		const li = list && list.querySelector('li.next');
		if (li) list.scrollTop = Math.max(0, li.offsetTop - list.offsetTop - 60);
	}

	root.AttTalentView = { init, html, afterRender, handleClick, handleChange, handleInput, handleContextMenu, isTyping,
		_test: { expand, compress, buildsFor, setPlans: p => { plans = normalise(p); } } };
})(typeof window !== 'undefined' ? window : globalThis);
