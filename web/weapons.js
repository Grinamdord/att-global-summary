// weapons.js — groups the item database's weapons, shields and off-hand items by look (pure logic, no page code).
//
// WHAT: One "look" per appearance ID: every weapon / shield / held item that shares it, its type ("Two-handed sword"),
//       level range, best quality, and whether the account has the look. Plus which classes can use each type.
// WHY:  User request: a 3D viewer for weapons, which are mostly not in sets. Transmog collects looks, not items, so
//       the Weapons page shows one card per look (2,445 weapon items share 1,641 looks in the real database) and lists
//       the items that give it.

(function (root) {
	'use strict';

	// WHAT: Weapon type by item class / subclass: [id, label]. Class 2 = weapons, class 4 = armour (shields, held items).
	// WHY:  Standard Classic subclass numbers, checked against the real item database (2026-12-04).
	const TYPES = {
		'2/0': ['axe1', 'One-handed axe'], '2/1': ['axe2', 'Two-handed axe'], '2/2': ['bow', 'Bow'], '2/3': ['gun', 'Gun'],
		'2/4': ['mace1', 'One-handed mace'], '2/5': ['mace2', 'Two-handed mace'], '2/6': ['polearm', 'Polearm'],
		'2/7': ['sword1', 'One-handed sword'], '2/8': ['sword2', 'Two-handed sword'], '2/10': ['staff', 'Staff'],
		'2/13': ['fist', 'Fist weapon'], '2/15': ['dagger', 'Dagger'], '2/16': ['thrown', 'Thrown'],
		'2/18': ['crossbow', 'Crossbow'], '2/19': ['wand', 'Wand'], '2/20': ['fishing', 'Fishing pole'],
		'4/6': ['shield', 'Shield'], '4/0': ['offhand', 'Held in off-hand'],
	};
	// WHAT: Type order for the type filter: melee, ranged, then off-hands.
	const TYPE_ORDER = ['dagger', 'fist', 'axe1', 'mace1', 'sword1', 'axe2', 'mace2', 'sword2', 'polearm', 'staff',
		'bow', 'gun', 'crossbow', 'thrown', 'wand', 'fishing', 'shield', 'offhand'];
	const TYPE_LABEL = Object.fromEntries(Object.values(TYPES));
	// WHAT: Equip types that are weapons / shields / held items (the addon's equip type, "INVTYPE_" stripped).
	const WEAPON_EQUIP = new Set(['WEAPON', '2HWEAPON', 'WEAPONMAINHAND', 'WEAPONOFFHAND', 'SHIELD', 'HOLDABLE', 'RANGED',
		'RANGEDRIGHT', 'THROWN']);

	// WHAT: Weapon types each class can learn to use (original-game rules; held off-hand items: everyone).
	// WHY:  The "its weapons" filter, like the Sets page's armour filter. Forever follows the original class rules as
	//       far as known; a class that can't use a type it actually can would only hide cards, never break anything.
	const CLASS_WEAPONS = {
		WARRIOR: ['axe1', 'axe2', 'mace1', 'mace2', 'sword1', 'sword2', 'polearm', 'staff', 'fist', 'dagger', 'bow', 'gun', 'crossbow', 'thrown', 'shield'],
		PALADIN: ['axe1', 'axe2', 'mace1', 'mace2', 'sword1', 'sword2', 'polearm', 'shield'],
		HUNTER: ['axe1', 'axe2', 'sword1', 'sword2', 'polearm', 'staff', 'fist', 'dagger', 'bow', 'gun', 'crossbow', 'thrown'],
		ROGUE: ['dagger', 'fist', 'mace1', 'sword1', 'bow', 'gun', 'crossbow', 'thrown'],
		PRIEST: ['dagger', 'mace1', 'staff', 'wand'],
		SHAMAN: ['axe1', 'axe2', 'mace1', 'mace2', 'dagger', 'fist', 'staff', 'shield'],
		MAGE: ['dagger', 'sword1', 'staff', 'wand'],
		WARLOCK: ['dagger', 'sword1', 'staff', 'wand'],
		DRUID: ['dagger', 'fist', 'mace1', 'mace2', 'staff'],
	};

	// WHAT: Type id of an item ('sword2', 'shield', ...), or null if it isn't a weapon / shield / held item.
	function typeOf(it) {
		if (!it || !WEAPON_EQUIP.has(it.e)) return null;
		const t = TYPES[it.c + '/' + it.sc];
		return t ? t[0] : null;
	}

	// WHAT: Two-handed for the 3D preview: two-hand melee plus bows, guns and crossbows (held in both hands).
	// WHY:  Nothing can be held in the off hand beside these, so the preview empties it.
	const isTwoHanded = it => !!it && (it.e === '2HWEAPON' || (it.c === 2 && [2, 3, 18].includes(it.sc)));

	const isCollected = it => it.k === 1 || it.k === 2;
	// WHAT: [level, guessed] like the Sets page: required level, or item level − 5 when the game gives none.
	function levelOf(it) {
		if (it.rl > 0) return [it.rl, false];
		return [Math.max(1, Math.min(60, (it.il || 1) - 5)), true];
	}

	// WHAT: All weapon looks from the item database: [{key, ap, name, type, types, quality, minLevel, maxLevel,
	//       levelGuessed, collected, items}], items sorted best quality first, then by level.
	function buildLooks(items) {
		const byLook = new Map();
		for (const [id, raw] of Object.entries(items || {})) {
			const type = typeOf(raw);
			if (!type || raw.ap == null) continue;  // no look: can't be transmogged or drawn
			const it = Object.assign({ id: Number(id) }, raw);
			if (!byLook.has(it.ap)) byLook.set(it.ap, []);
			byLook.get(it.ap).push(it);
		}
		const out = [];
		for (const [ap, list] of byLook) {
			list.sort((a, b) => (b.q || 0) - (a.q || 0) || levelOf(a)[0] - levelOf(b)[0] || a.n.localeCompare(b.n));
			const lv = list.map(levelOf);
			const types = [...new Set(list.map(typeOf))];
			out.push({
				key: 'w' + ap, ap, name: list[0].n, type: types[0], types, quality: list[0].q || 0,
				minLevel: Math.min(...lv.map(l => l[0])), maxLevel: Math.max(...lv.map(l => l[0])),
				levelGuessed: lv.every(l => l[1]), collected: list.some(isCollected), items: list,
			});
		}
		return out;
	}

	// WHAT: Whether a class can use any of a look's types.
	const forClass = (look, classFile) => {
		const can = CLASS_WEAPONS[classFile];
		return !can || look.types.some(t => t === 'offhand' || can.includes(t));
	};

	const api = { buildLooks, typeOf, isTwoHanded, forClass, levelOf, TYPE_ORDER, TYPE_LABEL, CLASS_WEAPONS, WEAPON_EQUIP };
	root.AttWeapons = api;
	if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
