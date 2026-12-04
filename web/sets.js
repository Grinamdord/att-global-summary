// sets.js — groups the addon's item database (AttGlobalSummary.itemDB, see addon/ItemScan.lua) into item sets.
//
// WHAT: Pure data shaping (no DOM), shared by the Sets view and the tests:
//         - bonus sets: items carrying the same game item-set number (`set`), exact;
//         - sets without a bonus (e.g. Disciple's, white/green vendor and drop gear): items whose names share
//           everything but the last word ("Disciple's Gloves", "Disciple's Boots"...), split by armour type, kept
//           when the body-armour pieces cover at least 3 different slots. Cloaks, rings, off-hands and weapons with the
//           same name join the family's set as extra pieces.
//       Each set gets a name, armour type, quality, level range and collected count (an appearance the account
//       has, through this item or another one sharing its look).
// WHY:  User request: every item set including those without set bonuses, and how much of each is collected. The
//       game only knows bonus sets; the rest exist only as items named alike, which is how players (and Wowhead's
//       transmog sets) recognise them.

(function (root) {
	'use strict';

	// WHAT: Display order of equip slots (the addon saves them without the "INVTYPE_" prefix).
	const SLOT_ORDER = ['HEAD', 'NECK', 'SHOULDER', 'CLOAK', 'CHEST', 'ROBE', 'BODY', 'TABARD', 'WRIST', 'HAND', 'WAIST',
		'LEGS', 'FEET', 'FINGER', 'TRINKET', 'WEAPON', '2HWEAPON', 'WEAPONMAINHAND', 'WEAPONOFFHAND', 'SHIELD', 'HOLDABLE',
		'RANGED', 'RANGEDRIGHT', 'THROWN', 'RELIC'];
	const SLOT_LABEL = {
		HEAD: 'Head', NECK: 'Neck', SHOULDER: 'Shoulder', CLOAK: 'Back', CHEST: 'Chest', ROBE: 'Chest', BODY: 'Shirt',
		TABARD: 'Tabard', WRIST: 'Wrist', HAND: 'Hands', WAIST: 'Waist', LEGS: 'Legs', FEET: 'Feet', FINGER: 'Finger',
		TRINKET: 'Trinket', WEAPON: 'One-hand', '2HWEAPON': 'Two-hand', WEAPONMAINHAND: 'Main hand',
		// WHAT: "Off-hand" for held items. WHY: "Held in off-hand" didn't fit the slot column and wrapped the row.
		WEAPONOFFHAND: 'Off hand', SHIELD: 'Shield', HOLDABLE: 'Off-hand', RANGED: 'Ranged', RANGEDRIGHT: 'Ranged',
		THROWN: 'Thrown', RELIC: 'Relic',
	};
	// WHAT: Armour subclasses (item class 4).
	const ARMOR = { 1: 'Cloth', 2: 'Leather', 3: 'Mail', 4: 'Plate' };
	// WHAT: The heaviest armour each class wears.
	// WHY:  The default "made for this character" filter: a warrior can wear cloth, but cloth sets aren't for it.
	const CLASS_ARMOR = { WARRIOR: 4, PALADIN: 4, DEATHKNIGHT: 4, HUNTER: 3, SHAMAN: 3, EVOKER: 3, ROGUE: 2, DRUID: 2,
		MONK: 2, DEMONHUNTER: 2, MAGE: 1, PRIEST: 1, WARLOCK: 1 };

	const slotRank = e => { const i = SLOT_ORDER.indexOf(e); return i < 0 ? 99 : i; };
	// WHAT: Body armour = cloth/leather/mail/plate worn on the body (not a cloak, which is "cloth" to the game).
	const isBody = it => it.c === 4 && it.sc >= 1 && it.sc <= 4 && it.e !== 'CLOAK';
	// WHAT: A piece counts as collected when the account has its look (2 = this item, 1 = another item's same look).
	const isCollected = it => it.k === 1 || it.k === 2;
	// WHAT: Whether a piece has a look at all (rings, necks and trinkets don't, so they can't be collected).
	// WHY:  "Collected" means "can transmog to it"; a set with a ring must still be able to reach 100%.
	const hasLook = it => it.ap != null;
	// WHAT: Item-level gap that splits one name family into separate sets.
	// WHY:  Common names are reused by unrelated gear ("Crusader's" pieces from level 15 to 50 on the first real scan);
	//       pieces of one real set sit within a few item levels of each other.
	const LEVEL_GAP = 8;

	// WHAT: The name minus its last word ("Disciple's Gloves" -> "Disciple's"); null for one-word names.
	function stemOf(name) {
		const w = String(name || '').trim().split(/\s+/);
		return w.length >= 2 ? w.slice(0, -1).join(' ') : null;
	}

	// WHAT: The words every name starts with ("The Postmaster's Tunic", "The Postmaster's Seal" -> "The Postmaster's").
	// WHY:  The addon saves the set number but not the set's name; the shared words are what the game calls it in
	//       nearly every case.
	function commonWords(names) {
		const split = names.map(n => String(n || '').split(/\s+/));
		const out = [];
		for (let i = 0; split.length && i < split[0].length; i++) {
			const w = split[0][i];
			if (split.every(s => s[i] === w)) out.push(w); else break;
		}
		return out.join(' ');
	}

	// WHAT: The words every name ends with ("Coif of The Five Thunders", "Kilt of The Five Thunders" -> "The Five
	//       Thunders"), without a leading "of".
	// WHY:  Many bonus sets are named "<piece> of <set>"; with no shared first word they showed as "Set 1679".
	function commonTail(names) {
		const words = commonWords(names.map(n => String(n || '').split(/\s+/).reverse().join(' '))).split(' ').reverse().join(' ');
		return words.replace(/^of\s+/i, '').trim();
	}

	// WHAT: Last-resort set name: the first piece's name minus its last word, when that stem's words appear in every
	//       piece's name ("Champion's Silk Hood" + "Legionnaire's Silk Robes" + ... -> "Champion's Silk").
	// WHY:  Classic PvP sets mix rank titles per piece (Champion's / Legionnaire's / Blood Guard's), so neither the
	//       start nor the end of the names is shared and they showed as "Set 341". The material word ("Silk") is the
	//       shared part; the first piece's stem keeps it readable.
	function stemName(pieces) {
		const first = pieces.slice().sort((a, b) => slotRank(a.e) - slotRank(b.e))[0];
		const stem = first && stemOf(first.n);
		if (!stem) return '';
		const all = pieces.map(p => new Set(String(p.n).split(/\s+/)));
		const shared = stem.split(/\s+/).filter(w => all.every(s => s.has(w)));
		return shared.length ? stem : '';
	}

	// WHAT: The level a piece is for: its required level, or an estimate from its item level when the game gives none
	//       (item level − 5, between 1 and 60). Returns [level, guessed].
	// WHY:  Tier 0.5 and some quest rewards have no required level (0), so they showed under "Level 1–20" though
	//       they're level-60 gear. Item level is a close stand-in on Forever's level-60 game.
	function pieceLevel(p) {
		if (p.rl > 0) return [p.rl, false];
		return [Math.max(1, Math.min(60, (p.il || 1) - 5)), true];
	}

	// WHAT: Splits a bonus set that holds several looks per slot into one set per look ("style 1 of 3"...).
	// WHY:  Forever's Tier 0.5 sets (one set number, 24 pieces) carry 3 looks for each of 8 slots, e.g. Soulforge
	//       Crown / Greathelm / Faceguard; as one set it read as 24 pieces to collect. Within a slot, pieces are ordered by
	//       appearance ID: each style's looks were added together, so the 1st, 2nd, 3rd of every slot belong together
	//       (checked on the real data: Crown, Epaulets, Embrace... all share the original set's looks).
	// RETURNS the pieces split into styles, or null when the set has one piece per slot.
	function splitStyles(pieces) {
		const slots = new Map();
		for (const p of pieces) {
			// WHAT: Body armour slots only decide the styles; weapons, jewellery and cloaks go in every style.
			// WHY:  A pair of weapons (Venomspitter + Fang of the Crystal Spider share the one-hand slot) isn't two looks.
			if (!isBody(p)) continue;
			const e = p.e === 'ROBE' ? 'CHEST' : p.e;
			if (!slots.has(e)) slots.set(e, []);
			slots.get(e).push(p);
		}
		const counts = [...slots.values()].map(l => l.length);
		if (!counts.length) return null;
		const n = Math.max(...counts);
		// WHAT: A real multi-style set: at least 3 body slots hold exactly n pieces, most slots do, and none holds a
		//       different number above one.
		// WHY:  One slot with a spare piece (two chests in a 5-piece set) must stay one set.
		const full = counts.filter(c => c === n).length;
		if (n < 2 || full < 3 || full < Math.ceil(slots.size / 2) || counts.some(c => c > 1 && c !== n)) return null;
		const styles = Array.from({ length: n }, () => []);
		// WHAT: Pieces outside body armour (cloak, weapons, jewellery) belong to every style.
		const shared = pieces.filter(p => !isBody(p));
		styles.forEach(s => s.push(...shared));
		for (const list of slots.values()) {
			list.sort((a, b) => (a.ap || 0) - (b.ap || 0) || a.id - b.id);
			// WHAT: A slot with a single piece (e.g. one shared ring) goes in every style.
			list.forEach((p, i) => { if (list.length === 1) styles.forEach(s => s.push(p)); else styles[i].push(p); });
		}
		return styles;
	}

	// WHAT: Summary fields of a set built from its pieces (sorted by slot).
	function finish(set) {
		// WHAT: One piece per look: items sharing an appearance ID count once (a collected one is kept). Lookless pieces
		//       are all kept.
		// WHY:  110 item names exist twice with the same look (the same item added again under a new number); counted
		//       separately they inflated totals with a "missing" piece the account already has.
		const byLook = new Map(), out = [];
		for (const p of set.pieces) {
			if (p.ap == null) { out.push(p); continue; }
			const prev = byLook.get(p.ap);
			if (!prev) { byLook.set(p.ap, p); out.push(p); }
			else if (p.k > prev.k) { out[out.indexOf(prev)] = p; byLook.set(p.ap, p); }
		}
		set.pieces = out;
		set.pieces.sort((a, b) => slotRank(a.e) - slotRank(b.e) || a.n.localeCompare(b.n));
		const body = set.pieces.filter(isBody);
		// WHAT: Armour type = the most common among body pieces (null when the set has none, e.g. jewellery sets).
		const counts = {};
		for (const p of body) counts[p.sc] = (counts[p.sc] || 0) + 1;
		const top = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
		set.armor = top ? Number(top) : null;
		set.quality = Math.max(...set.pieces.map(p => p.q || 0));
		// WHAT: Level range from required levels, estimated from item level where missing (see pieceLevel).
		const levels = set.pieces.map(pieceLevel);
		set.minLevel = Math.min(...levels.map(l => l[0]));
		set.maxLevel = Math.max(...levels.map(l => l[0]));
		set.levelGuessed = levels.some(l => l[1]);
		// WHAT: Progress counts pieces with a look only (see hasLook).
		const looks = set.pieces.filter(hasLook);
		set.total = looks.length;
		set.collected = looks.filter(isCollected).length;
		return set;
	}

	// WHAT: Splits pieces into runs of close item levels (a new run where the next item level is more than LEVEL_GAP
	//       above the previous one).
	function byItemLevel(pieces) {
		const sorted = pieces.slice().sort((a, b) => (a.il || 0) - (b.il || 0));
		const runs = [];
		for (const p of sorted) {
			const run = runs[runs.length - 1];
			if (run && (p.il || 0) - (run[run.length - 1].il || 0) <= LEVEL_GAP) run.push(p); else runs.push([p]);
		}
		return runs;
	}

	// WHAT: Builds every set from the saved items ({ itemID: record }); returns them sorted by name.
	function buildSets(items) {
		const list = Object.entries(items || {}).filter(([, it]) => it && it.n).map(([id, it]) => Object.assign({ id: Number(id) }, it));
		// WHAT: Looks the account has through any item; every other item with one of these looks counts as collected
		//       through another item (k = 1).
		// WHY:  The addon's own "same look via another item" check never fires on Forever (0 such items on the real
		//       scan, while 143 looks were collected through one item and shown as missing on another, e.g. Knitted
		//       Sandals ✓ but Tattered Sandals ○ with the same appearance). Matching appearance IDs here needs no API.
		const haveLooks = new Set(list.filter(it => it.ap != null && it.k === 2).map(it => it.ap));
		for (const it of list) if (it.k === 0 && haveLooks.has(it.ap)) it.k = 1;
		const sets = [];
		const bonus = new Map(), rest = [];
		for (const it of list) {
			if (it.set) { if (!bonus.has(it.set)) bonus.set(it.set, []); bonus.get(it.set).push(it); } else rest.push(it);
		}
		for (const [setID, pieces] of bonus) {
			const names = pieces.map(p => p.n);
			const name = commonWords(names) || commonTail(names) || stemName(pieces) || 'Set ' + setID;
			const styles = splitStyles(pieces.map(p => Object.assign({}, p)));
			if (styles) {
				styles.forEach((ps, i) => sets.push(finish({ key: `set:${setID}:${i + 1}`, setID, bonus: true,
					name: `${name} (style ${i + 1} of ${styles.length})`, pieces: ps })));
			} else {
				sets.push(finish({ key: 'set:' + setID, setID, bonus: true, name, pieces }));
			}
		}
		// WHAT: Families of alike-named items without a bonus.
		const stems = new Map();
		for (const it of rest) {
			const s = stemOf(it.n);
			if (!s) continue;
			if (!stems.has(s)) stems.set(s, []);
			stems.get(s).push(it);
		}
		for (const [stem, members] of stems) {
			// WHAT: Body pieces split by armour type; cloaks, shields and off-hands are extras. Weapons and pieces with
			//       no look (rings, necks, trinkets) are left out.
			// WHY:  A shared name pulls in every "<name> Blade"/"<name> Medallion" in the game (the first real scan put
			//       5 blades and 5 medallions into one set); only gear that's worn as part of the outfit belongs.
			const byArmor = new Map(), extras = [];
			for (const it of members) {
				if (isBody(it)) { if (!byArmor.has(it.sc)) byArmor.set(it.sc, []); byArmor.get(it.sc).push(it); }
				else if (it.c === 4 && hasLook(it)) extras.push(it);
			}
			// WHAT: Candidate sets: per armour type, per run of close item levels, with body pieces in at least 3
			//       different slots (a chest and a robe count once).
			const slotsOf = ps => new Set(ps.map(p => (p.e === 'ROBE' ? 'CHEST' : p.e))).size;
			const groups = [];
			for (const [sc, ps] of byArmor) for (const run of byItemLevel(ps)) if (slotsOf(run) >= 3) groups.push({ sc, pieces: run });
			if (!groups.length) continue;
			// WHAT: Each extra joins the group whose item levels are nearest (within LEVEL_GAP), the bigger group on a tie.
			// WHY:  A shared cloak must be counted in one set only, and only one of its own era.
			const lo = g => Math.min(...g.pieces.map(p => p.il || 0)), hi = g => Math.max(...g.pieces.map(p => p.il || 0));
			const extraOf = groups.map(() => []);
			for (const x of extras) {
				let best = -1, bestDist = Infinity;
				groups.forEach((g, i) => {
					const il = x.il || 0, dist = il < lo(g) ? lo(g) - il : il > hi(g) ? il - hi(g) : 0;
					if (dist <= LEVEL_GAP && (dist < bestDist || (dist === bestDist && g.pieces.length > groups[best].pieces.length))) { best = i; bestDist = dist; }
				});
				if (best >= 0) extraOf[best].push(x);
			}
			const types = new Set(groups.map(g => g.sc));
			groups.forEach((g, i) => {
				// WHAT: The armour type goes in the name only when one family has several (e.g. "Brigade (Mail)"), and the
				//       level range when it has several sets of one type.
				const sameType = groups.filter(o => o.sc === g.sc).length > 1;
				const label = [types.size > 1 ? ARMOR[g.sc] : null, sameType ? `item level ${lo(g)}–${hi(g)}` : null].filter(Boolean).join(', ');
				const name = label ? `${stem} (${label})` : stem;
				sets.push(finish({ key: `stem:${stem}:${g.sc}:${lo(g)}`, bonus: false, name, pieces: g.pieces.concat(extraOf[i]) }));
			});
		}
		return sets.sort((a, b) => a.name.localeCompare(b.name));
	}

	// WHAT: Whether a set is meant for a class: no armour type (jewellery, weapons), or the class's own armour type.
	const forClass = (set, classFile) => set.armor == null || set.armor === CLASS_ARMOR[classFile];

	const api = { buildSets, stemOf, commonWords, commonTail, pieceLevel, forClass, isCollected, hasLook, SLOT_LABEL, ARMOR, CLASS_ARMOR };
	root.AttSets = api;
	if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
