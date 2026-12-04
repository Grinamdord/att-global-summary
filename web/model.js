// model.js — turns the parsed AttGlobalSummary SavedVariable into the rows/columns the dashboard renders.
//
// WHAT: Pure data shaping (no DOM): character columns grouped by faction + race, and row sections for zones,
//       dungeons/raids and professions, with per-group subtotals and per-row "all characters" totals.
// WHY:  Keeping this separate from rendering lets it be tested in Node against a real export file, and keeps
//       app.js focused on HTML.

(function (root) {
	'use strict';

	// ------------------------------------------------------------------------------------------------
	// Constants
	// ------------------------------------------------------------------------------------------------

	// WHAT: Race display order within each faction (race tokens as returned by UnitRace's 2nd value).
	// WHY:  User asked for Alliance first, then Horde; within a faction, the classic in-game order is familiar.
	//       Unknown/new races fall to the end of their faction, alphabetically.
	const RACE_ORDER = {
		Alliance: ['Human', 'Dwarf', 'NightElf', 'Gnome', 'Draenei', 'Worgen', 'Pandaren', 'VoidElf',
			'LightforgedDraenei', 'DarkIronDwarf', 'KulTiran', 'Mechagnome', 'Dracthyr', 'EarthenDwarf'],
		Horde: ['Orc', 'Scourge', 'Tauren', 'Troll', 'BloodElf', 'Goblin', 'Pandaren', 'Nightborne',
			'HighmountainTauren', 'MagharOrc', 'ZandalariTroll', 'Vulpera', 'Dracthyr', 'EarthenDwarf'],
	};
	const FACTION_ORDER = ['Alliance', 'Horde'];

	// WHAT: Fallback class colours (RRGGBB) for exports made before the addon saved classColor.
	// WHY:  New exports carry the in-game colour; these are WoW's standard RAID_CLASS_COLORS values.
	const CLASS_COLORS = {
		WARRIOR: 'c69b6d', PALADIN: 'f48cba', HUNTER: 'aad372', ROGUE: 'fff468', PRIEST: 'ffffff',
		DEATHKNIGHT: 'c41e3a', SHAMAN: '0070dd', MAGE: '3fc7eb', WARLOCK: '8788ee', MONK: '00ff98',
		DRUID: 'ff7c0a', DEMONHUNTER: 'a330c9', EVOKER: '33937f',
	};

	// WHAT: Recommended level ranges [min, max] for the original (Classic) zones, keyed by UiMapID.
	// WHY:  The game's C_Map.GetMapLevels returns nothing for open-world zones on _forever_ (1 of 60 zones had a level
	//       in the export) and ATT doesn't store zone levels. _forever_ uses the Classic UiMapIDs (Elwynn = 1429), so the
	//       well-known Classic ranges fill the gap. Used only when the export has no level for a zone. Capital cities and
	//       _forever_-only zones (Zephras Isle, Riverglades, ...) are intentionally absent: no reliable source.
	const CLASSIC_ZONE_LEVELS = {
		// Eastern Kingdoms
		1426: [1, 10], 1429: [1, 10], 1420: [1, 10], 1436: [10, 20], 1432: [10, 20], 1421: [10, 20],
		1433: [15, 25], 1431: [18, 30], 1424: [20, 30], 1437: [20, 30], 1416: [30, 40], 1417: [30, 40],
		1434: [30, 45], 1418: [35, 45], 1435: [35, 45], 1425: [40, 50], 1427: [43, 50], 1419: [45, 55],
		1428: [50, 58], 1422: [51, 58], 1423: [53, 60], 1430: [55, 60],
		// Kalimdor
		1438: [1, 10], 1411: [1, 10], 1412: [1, 10], 1439: [10, 20], 1413: [10, 25], 1442: [15, 27],
		1440: [18, 30], 1441: [25, 35], 1443: [30, 40], 1445: [35, 45], 1444: [40, 50], 1446: [40, 50],
		1447: [45, 55], 1448: [48, 55], 1449: [48, 55], 1451: [55, 60], 1452: [55, 60],
		// Starting areas (sub-zones)
		425: [1, 5], 427: [1, 5], 460: [1, 5], 461: [1, 5], 462: [1, 5], 465: [1, 5],
	};

	// WHAT: Secondary professions in display order (Cooking, Fishing, First Aid, Archaeology).
	// WHY:  Each gets its own row; anything else is primary and goes into "Primary 1/2".
	const SECONDARY_ORDER = [185, 356, 129, 794];

	// ------------------------------------------------------------------------------------------------
	// Number helpers
	// ------------------------------------------------------------------------------------------------

	// WHAT: Percentage truncated to 2 decimals, capped at 100 — identical to the addon and to ATT's display.
	// WHY:  ATT truncates (Color.lua GetNumberWithZeros); rounding would show 83.12 where ATT shows 83.11.
	function percent(progress, total) {
		if (!total || total <= 0) return null;
		return Math.floor(Math.min(1, progress / total) * 10000 + 1e-7) / 100;
	}

	// WHAT: A cell value { progress, total, percent } or null when there's nothing collectible.
	// WHY:  null renders as "—" (not applicable), which is different from 0%.
	function cell(progress, total) {
		if (!total || total <= 0) return null;
		return { progress, total, percent: percent(progress, total) };
	}

	// WHAT: Adds cells together (sum of progress and total), skipping nulls.
	// WHY:  Group subtotals and "all characters" totals are weighted by size, not averages of percentages.
	function sumCells(cells) {
		let p = 0, t = 0;
		for (const c of cells) if (c) { p += c.progress; t += c.total; }
		return cell(p, t);
	}

	// ------------------------------------------------------------------------------------------------
	// Characters / columns
	// ------------------------------------------------------------------------------------------------

	// WHAT: Turns the addon's snapshot list into [{ t: ms timestamp, progress, total, percent }], oldest first.
	// WHY:  The addon appends a snapshot at every save (AttGlobalSummary.lua RecordHistory).
	//       `ts` is the save time; very early test files had only `d` (a local date), read as local midnight. A parse of
	//       an empty Lua table may come back as [] or {}, so accept both and drop malformed entries.
	function historyOf(list) {
		const arr = Array.isArray(list) ? list : Object.values(list || {});
		return arr
			.filter(s => s && typeof s.t === 'number' && (typeof s.ts === 'number' || typeof s.d === 'string'))
			.map(s => {
				const t = typeof s.ts === 'number' ? s.ts * 1000 : new Date(s.d + 'T00:00:00').getTime();
				return { t, progress: s.p || 0, total: s.t, percent: percent(s.p || 0, s.t) };
			})
			.sort((a, b) => a.t - b.t);
	}

	// WHAT: Collected-item gains: last session (since the previous snapshot), last 7 / 30 days, since tracking began.
	// WHY:  Counts (not % points) are the honest measure: ATT adding content raises the total and lowers the %, even on a
	//       day the character collected things. The baseline for "last N days" is the newest snapshot at least N days
	//       older than the latest one; if none is that old, `partial` is set (the window isn't covered yet).
	function trendOf(hist) {
		if (!hist.length) return null;
		const last = hist[hist.length - 1];
		const since = days => {
			const cutoff = last.t - days * 86400000;
			let base = null;
			for (const s of hist) if (s.t <= cutoff) base = s;
			const partial = !base;
			base = base || hist[0];
			return { gain: last.progress - base.progress, from: base, partial };
		};
		const prev = hist.length > 1 ? hist[hist.length - 2] : null;
		return {
			first: hist[0], last, points: hist.length,
			session: prev ? { gain: last.progress - prev.progress, from: prev } : null,
			week: since(7), month: since(30), all: since(Infinity),
		};
	}

	// WHAT: Compares dotted version strings numerically ("5.4.19" < "5.4.20"); non-numeric parts compare as text.
	function compareVersions(a, b) {
		const pa = String(a).split(/[.\-]/), pb = String(b).split(/[.\-]/);
		for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
			const x = pa[i] || '0', y = pb[i] || '0';
			const nx = Number(x), ny = Number(y);
			const c = (isNaN(nx) || isNaN(ny)) ? x.localeCompare(y) : nx - ny;
			if (c) return c;
		}
		return 0;
	}

	// WHAT: Sets ch.stale = { reasons: [...] } (or null) on each character: does its column probably need a login?
	// WHY:  Logging into every alt just to refresh is tedious (user). An alt's numbers only change without playing it
	//       when (a) something account-wide (appearance, recipe, mount...) was collected on another character, or
	//       (b) ATT updated its database. (a) = the account's account-wide count grew since this character's save,
	//       compared only among characters from the same file (= same WoW account). (b) = scanned with an older ATT
	//       than the newest version seen. Entries saved before the addon recorded these fields can't be checked and say
	//       so. "Stale" means "may be out of date": only the game knows whether a new appearance is usable by this alt.
	// WHAT: Lua arrays can arrive as arrays or as {1: .., 2: ..} objects from the parser; always give an array.
	const asList = x => Array.isArray(x) ? x : (x && typeof x === 'object' ? Object.values(x) : []);

	// WHAT: Singular/plural labels for the ATT categories logged in awLog (the `k` field = ATT setting name).
	const THING_LABELS = {
		Transmog: ['appearance', 'appearances'], Recipes: ['recipe', 'recipes'], Mounts: ['mount', 'mounts'],
		BattlePets: ['pet', 'pets'], Toys: ['toy', 'toys'], Titles: ['title', 'titles'], Heirlooms: ['heirloom', 'heirlooms'],
		Illusions: ['illusion', 'illusions'], Achievements: ['achievement', 'achievements'],
		Reputations: ['reputation', 'reputations'], Quests: ['quest', 'quests'], Exploration: ['area', 'areas'],
		FlightPaths: ['flight path', 'flight paths'],
	};
	// WHAT: Base profession skill IDs. WHY: A recipe needing one of these is skipped for characters without it; any other
	//       required skill (e.g. a specialisation) isn't exported per character, so it's treated as usable (safe side).
	const BASE_PROFESSIONS = new Set([129, 164, 165, 171, 182, 185, 186, 197, 202, 333, 356, 393, 755, 773, 794]);

	// WHAT: Whether a logged account-wide collection can count for this character, by ATT's own rules:
	//       its item type (f) and equip slot (loc) must be in the character's ATT filters, and its class / race /
	//       faction / profession limits must match. A "bulk" entry (too many to list) counts for everyone.
	// WHY:  User: a mail appearance shouldn't flag a mage. Mirrors ATT's per-character filters (Filter.lua).
	function usableBy(e, raw, filters) {
		if (e.bulk) return true;
		if (e.f != null && !filters.has(e.f)) return false;
		if (e.f != null && e.loc != null && !filters.has(e.loc)) return false;
		const c = asList(e.c);
		if (c.length && raw.classID != null && !c.includes(raw.classID)) return false;
		const races = asList(e.races);
		if (races.length && raw.raceID != null && !races.includes(raw.raceID)) return false;
		if (e.r != null && raw.factionID != null && e.r !== raw.factionID) return false;
		if (e.sk != null && BASE_PROFESSIONS.has(e.sk) && !(raw.professions && raw.professions[e.sk])) return false;
		return true;
	}

	// WHAT: "2 appearances, 1 mount" from the relevant log entries.
	function describeThings(entries) {
		const counts = new Map();
		let bulk = 0;
		for (const e of entries) {
			if (e.bulk) { bulk += e.bulk; continue; }
			counts.set(e.k, (counts.get(e.k) || 0) + 1);
		}
		const parts = [...counts].sort((a, b) => b[1] - a[1]).map(([k, n]) => {
			const l = THING_LABELS[k] || [k, k];
			return `${n} ${n === 1 ? l[0] : l[1]}`;
		});
		if (bulk) parts.push(`${bulk} items from an ATT refresh`);
		return parts.join(', ');
	}

	function markStale(chars, awLogs = {}) {
		const bySrc = new Map();
		for (const ch of chars) {
			const src = ch.raw._src || '';
			if (!bySrc.has(src)) bySrc.set(src, []);
			bySrc.get(src).push(ch);
		}
		const versions = chars.map(ch => ch.raw.attVersion).filter(Boolean);
		const newestVersion = versions.length ? versions.reduce((a, b) => compareVersions(a, b) >= 0 ? a : b) : null;
		for (const [src, group] of bySrc) {
			const counts = group.map(ch => ch.raw.accountWide).filter(n => typeof n === 'number');
			const maxCount = counts.length ? Math.max(...counts) : null;
			const log = awLogs[src];
			const entries = log ? asList(log.entries) : [];
			for (const ch of group) {
				const reasons = [];
				const own = ch.raw.accountWide;
				const saved = ch.raw.lastUpdated || 0;
				// WHAT: Use the per-item log when it covers everything since this character's save and the character
				//       exported its filters; otherwise fall back to the plain account-wide count below.
				const logCovers = log && ch.raw.filters && typeof log.start === 'number' && saved >= log.start;
				if (logCovers) {
					const filters = new Set(asList(ch.raw.filters));
					const relevant = entries.filter(e => e && e.ts > saved && usableBy(e, ch.raw, filters));
					const n = relevant.reduce((s, e) => s + (e.bulk || 1), 0);
					if (n > 0) {
						reasons.push({ kind: 'account', gain: n, text: `New on other characters since its last save, usable by this one: ${describeThings(relevant)}` });
					}
				} else if (typeof own !== 'number') {
					reasons.push({ kind: 'unknown', text: 'Saved before staleness tracking. Log in once to start checking it.' });
				} else if (maxCount > own) {
					const n = maxCount - own;
					reasons.push({ kind: 'account', gain: n, text: `${n} account-wide collection${n === 1 ? '' : 's'} (appearances, recipes, mounts…) made on other characters since its last save (any armour/weapon type; log in once to check only what it can use)` });
				}
				if (newestVersion && ch.raw.attVersion && compareVersions(ch.raw.attVersion, newestVersion) < 0) {
					reasons.push({ kind: 'version', text: `Scanned with ATT ${ch.raw.attVersion}; ATT ${newestVersion} is now installed` });
				}
				ch.stale = reasons.length ? { reasons } : null;
			}
		}
	}

	// WHAT: XP and rested XP for a character, with rested estimated up to `nowSec`.
	// WHY:  The value saved at logout goes stale while the character is offline. WoW grants rested XP offline at
	//       5% of the level's XP per 8 hours in an inn or city, a quarter of that elsewhere, capped at 1.5 levels.
	//       Returns null without XP data, { max: true } at max level.
	const RESTED_PER_8H = 0.05, RESTED_OUTSIDE = 0.25, RESTED_CAP = 1.5;
	function restedOf(stats, level, nowSec) {
		const s = stats || {};
		if (s.maxLevel && level != null && level >= s.maxLevel) return { max: true };
		if (!(s.xpMax > 0) || s.xp == null) return null;
		const cap = s.xpMax * RESTED_CAP;
		const rate = s.xpMax * RESTED_PER_8H * (s.resting ? 1 : RESTED_OUTSIDE) / (8 * 3600); // XP per second
		const since = s.lastSeen ? Math.max(0, nowSec - s.lastSeen) : 0;
		const now = Math.min(cap, (s.rested || 0) + rate * since);
		return {
			xpPct: s.xp / s.xpMax * 100,
			rested: Math.round(now),
			restedPct: now / s.xpMax * 100,          // in levels × 100 (150 = full)
			capPct: now / cap * 100,                 // 0..100, for the bar
			fullInSec: now >= cap ? 0 : (cap - now) / rate,
			resting: !!s.resting,
			estimated: since > 0 && now > (s.rested || 0),
		};
	}

	// WHAT: Normalises one exported character into a column descriptor.
	function makeCharacter(key, c) {
		const dash = key.lastIndexOf('-');
		return {
			key,
			// WHAT: Prefer the game's own display name; fall back to the key.
			// WHY:  Splitting "Name-Realm" is unreliable (see addon comment on `name`).
			name: c.name || key,
			realm: c.realm || (dash > 0 ? key.slice(dash + 1) : ''),
			className: c.class || c.classFile || '?',
			classFile: c.classFile || '',
			color: '#' + (c.classColor || CLASS_COLORS[c.classFile] || 'cccccc'),
			race: c.race || 'Unknown',
			raceName: c.raceName || c.race || 'Unknown',
			faction: c.faction || 'Neutral',
			level: c.level,
			lastUpdated: c.lastUpdated,
			mode: c.mode,
			stats: c.stats || {},
			global: c.global ? cell(c.global.progress, c.global.total) : null,
			currentZone: c.currentZone,
			rested: restedOf(c.stats, c.level, Date.now() / 1000),
			raw: c,
		};
	}

	// WHAT: Sort key for a race within its faction.
	function raceRank(faction, race) {
		const list = RACE_ORDER[faction] || [];
		const i = list.indexOf(race);
		return i < 0 ? 1000 : i;
	}

	// WHAT: Builds the ordered character list and the race groups for the merged header row.
	// WHY:  Order = faction (Alliance, Horde, others) → race → class name → character name, so each class sits in the
	//       same relative position across race groups (user request).
	function buildColumns(data) {
		// WHAT: Skip characters on the addon's ignore list (/attsummary ignore).
		// WHY:  The addon keeps their entry (un-ignoring restores it; their gold still counts, see hiddenGold) but hides it.
		const ignored = data.ignored || {};
		const chars = Object.keys(data.characters || {}).filter(k => !ignored[k]).map(k => makeCharacter(k, data.characters[k]));
		// WHAT: Attach ATT's saved profession levels ({ skillID: rank }) by character name.
		// WHY:  Available for every character without relogging (see app.js loadFromServer).
		const attRanks = data.attRanks || {};
		chars.forEach(ch => { ch.attRanks = attRanks[String(ch.name).toLowerCase()] || null; });
		// WHAT: Attach each character's daily progress history and the derived deltas (hover card + trend line).
		const history = data.history || {};
		chars.forEach(ch => { ch.history = historyOf(history[ch.key]); ch.trend = trendOf(ch.history); });
		// WHAT: Logs per source file; a file picked directly (no server) has its log at the top level and no _src.
		const awLogs = Object.assign({}, data.awLogs || {});
		if (data.awLog) awLogs[''] = data.awLog;
		markStale(chars, awLogs);
		const factionRank = f => { const i = FACTION_ORDER.indexOf(f); return i < 0 ? 99 : i; };
		chars.sort((a, b) =>
			factionRank(a.faction) - factionRank(b.faction) ||
			raceRank(a.faction, a.race) - raceRank(b.faction, b.race) ||
			a.raceName.localeCompare(b.raceName) ||
			a.className.localeCompare(b.className) ||
			a.name.localeCompare(b.name));

		// WHAT: Consecutive characters with the same faction + race form one merged header cell.
		const groups = [];
		for (const ch of chars) {
			const last = groups[groups.length - 1];
			if (last && last.faction === ch.faction && last.race === ch.race) last.chars.push(ch);
			else groups.push({ faction: ch.faction, race: ch.race, raceName: ch.raceName, chars: [ch] });
		}
		return { chars, groups };
	}

	// ------------------------------------------------------------------------------------------------
	// Rows
	// ------------------------------------------------------------------------------------------------

	// WHAT: Collects one table per character for a section (zones / instances / professions) and the union of row IDs.
	// WHY:  Characters exported at different times may have slightly different rows; the union shows them all.
	function unionRecords(chars, field) {
		const meta = new Map();
		for (const ch of chars) {
			const t = ch.raw[field] || {};
			for (const id of Object.keys(t)) if (!meta.has(id)) meta.set(id, t[id]);
		}
		return meta;
	}

	// WHAT: Row ordering inside a group: by name, or by recommended level (unknown levels last), then name.
	// WHY:  User wants to sort zones/dungeons/raids by recommended level. Works on any object with
	//       name/label + levelMin/levelMax.
	function makeSorter(sortBy) {
		const nameOf = r => r.label || r.name || '';
		const lvl = r => (r.levelMin != null ? r.levelMin : (r.levelMax != null ? r.levelMax : Infinity));
		if (sortBy === 'level') {
			return (a, b) => (lvl(a) - lvl(b)) || ((a.levelMax || 0) - (b.levelMax || 0)) || nameOf(a).localeCompare(nameOf(b));
		}
		return (a, b) => nameOf(a).localeCompare(nameOf(b));
	}

	// WHAT: Level fields for a row: the export's own level, else (zones only, via mapID) the Classic table.
	// WHY:  See CLASSIC_ZONE_LEVELS. Instances pass no mapID, so they only ever use the exported level.
	const levelOf = (rec, mapID) => {
		if (rec.levelMin != null) return { levelMin: rec.levelMin, levelMax: rec.levelMax != null ? rec.levelMax : rec.levelMin };
		const known = mapID != null && CLASSIC_ZONE_LEVELS[mapID];
		return known ? { levelMin: known[0], levelMax: known[1] } : { levelMin: null, levelMax: null };
	};

	// WHAT: A row: label + one cell per character + an all-characters total.
	function makeRow(id, label, chars, getCell, opts) {
		const cells = chars.map(getCell);
		return Object.assign({
			id, label, cells,
			total: (opts && opts.noTotal) ? null : sumCells(cells),
		}, opts || {});
	}

	// WHAT: Zones grouped by continent: the continent's own row is the group header, zones (and their sub-zones,
	//       indented) are the group's rows.
	// WHY:  ATT's continent row already includes its zones, so a collapsed continent shows a correct total without
	//       double counting.
	function buildZonesByContinent(chars, meta, sorter) {
		const byId = id => ch => { const z = (ch.raw.zones || {})[id]; return z ? cell(z.progress, z.total) : null; };
		// WHAT: Sort [id, record] pairs using the same level fallback the rows display.
		const withLevel = ([id, z]) => Object.assign({ name: z.name }, levelOf(z, Number(id)));
		const pairSort = (a, b) => sorter(withLevel(a), withLevel(b));
		const continents = [...meta.entries()].filter(([, z]) => z.level === 'continent');
		const groups = continents.map(([cid, cz]) => {
			const zoneIds = [...meta.entries()]
				.filter(([, z]) => z.level === 'zone' && String(z.continentID) === cid)
				.sort(pairSort);
			const rows = [];
			for (const [zid, z] of zoneIds) {
				rows.push(makeRow('zone:' + zid, z.name, chars, byId(zid), Object.assign({ mapID: Number(zid), indent: 0 }, levelOf(z, Number(zid)))));
				// WHAT: Sub-zones directly under their zone, indented (sorted the same way, but kept under their zone).
				const subs = [...meta.entries()]
					.filter(([, s]) => s.level === 'subzone' && String(s.parentMapID) === zid)
					.sort(pairSort);
				for (const [sid, s] of subs) rows.push(makeRow('zone:' + sid, s.name, chars, byId(sid), Object.assign({ mapID: Number(sid), indent: 1 }, levelOf(s, Number(sid)))));
			}
			return {
				id: 'continent:' + cid,
				header: makeRow('zone:' + cid, cz.name, chars, byId(cid), Object.assign({ mapID: Number(cid) }, levelOf(cz, Number(cid)))),
				rows,
			};
		});
		return groups.sort((a, b) => a.header.label.localeCompare(b.header.label));
	}

	// WHAT: Zones grouped by the expansion they were added in; group header = sum of the group's zones.
	// WHY:  Retail users think in expansions. Continent rows are left out here (their zones are listed instead) so the
	//       sum isn't double counted; sub-zones are left out of the sum because their zone already includes them.
	function buildZonesByExpansion(chars, meta, sorter) {
		const byId = id => ch => { const z = (ch.raw.zones || {})[id]; return z ? cell(z.progress, z.total) : null; };
		const buckets = new Map();
		for (const [id, z] of meta.entries()) {
			if (z.level !== 'zone') continue;
			const key = z.expansionID != null ? String(z.expansionID) : '?';
			if (!buckets.has(key)) buckets.set(key, { name: z.expansion || 'Unknown expansion', ids: [] });
			buckets.get(key).ids.push(id);
		}
		return [...buckets.entries()]
			.sort((a, b) => (Number(a[0]) || 999) - (Number(b[0]) || 999))
			.map(([key, b]) => {
				const rows = b.ids.map(id => makeRow('zone:' + id, meta.get(id).name, chars, byId(id), Object.assign({ mapID: Number(id), indent: 0 }, levelOf(meta.get(id), Number(id)))))
					.sort(sorter);
				return {
					id: 'zexp:' + key,
					header: makeRow('zexp:' + key, b.name, chars, (_, i) => sumCells(rows.map(r => r.cells[i]))),
					rows,
				};
			});
	}

	// WHAT: Dungeons/raids grouped by expansion; dungeons first, then raids, each alphabetical; header = group sum.
	// WHY:  Instances have no parent row in the export, so the expansion header is a computed subtotal.
	function buildInstances(chars, meta, sorter) {
		const byId = id => ch => { const r = (ch.raw.instances || {})[id]; return r ? cell(r.progress, r.total) : null; };
		// WHAT: Group by expansion when the data has expansions; otherwise group into "Dungeons" and "Raids".
		// WHY:  _forever_'s ATT database lists instances without expansion headers, which would put everything in a
		//       single "Other" group.
		const hasExpansions = [...meta.values()].some(r => r.expansionID != null);
		const buckets = new Map();
		for (const [id, r] of meta.entries()) {
			const key = hasExpansions ? (r.expansionID != null ? String(r.expansionID) : '?') : (r.type === 'raid' ? '2' : '1');
			const name = hasExpansions ? (r.expansion || 'Other') : (r.type === 'raid' ? 'Raids' : 'Dungeons');
			if (!buckets.has(key)) buckets.set(key, { name, ids: [] });
			buckets.get(key).ids.push(id);
		}
		return [...buckets.entries()]
			.sort((a, b) => (Number(a[0]) || 999) - (Number(b[0]) || 999))
			.map(([key, b]) => {
				const rows = b.ids
					.map(id => {
						const r = meta.get(id);
						// WHAT: Dungeon/Raid tag only when grouped by expansion (Retail).
						// WHY:  When the groups themselves are "Dungeons" / "Raids", the tag repeats the group name.
						return makeRow('inst:' + id, r.name, chars, byId(id), Object.assign({ tag: hasExpansions ? (r.type === 'raid' ? 'Raid' : 'Dungeon') : null, typeOrder: r.type === 'raid' ? 1 : 0, indent: 0 }, levelOf(r)));
					})
					.sort((x, y) => (x.typeOrder - y.typeOrder) || sorter(x, y));
				return {
					id: 'iexp:' + key,
					header: makeRow('iexp:' + key, b.name, chars, (_, i) => sumCells(rows.map(r => r.cells[i]))),
					rows,
				};
			});
	}

	// WHAT: Profession rows: Primary, Secondary (the two primary-profession slots), then one row per secondary
	//       profession (Cooking, Fishing, ...) any character has.
	// WHY:  User layout. Slot cells carry the profession (icon/name/rank) since it differs per character.
	// WHAT: Gathering professions' skill line IDs: Herbalism, Mining, Skinning.
	// WHY:  User rule: a character's crafting profession goes in the "Primary" row and gathering in "Secondary".
	const GATHERING = new Set([182, 186, 393]);

	function buildProfessions(chars) {
		// WHAT: Per character: primaries ordered crafting before gathering, then by name; secondaries by skill ID.
		// WHY:  Crafting-first is the user's chosen rule (e.g. Blacksmithing over Mining). The name tie-break keeps two
		//       crafting (or two gathering) professions in a stable order from save to save.
		const perChar = chars.map(ch => {
			const profs = ch.raw.professions || {};
			const list = Object.keys(profs).map(id => {
				const p = Object.assign({ skillID: Number(id) }, profs[id]);
				// WHAT: Prefer ATT's saved skill level; keep the export's max only if it still fits.
				// WHY:  ATT's level exists for every character; the export's level is missing for characters scanned at
				//       logout. ATT doesn't store the max (training cap), so it's shown only when the export has one
				//       that's not below the level.
				const attRank = ch.attRanks && ch.attRanks[id];
				if (attRank != null) {
					p.rank = attRank;
					if (p.maxRank != null && p.maxRank < attRank) p.maxRank = null;
				}
				return p;
			});
			const isSecondary = p => p.kind ? p.kind === 'secondary' : SECONDARY_ORDER.includes(p.skillID);
			return {
				primary: list.filter(p => !isSecondary(p)).sort((a, b) =>
					(GATHERING.has(a.skillID) - GATHERING.has(b.skillID)) || a.name.localeCompare(b.name)),
				secondary: new Map(list.filter(isSecondary).map(p => [p.skillID, p])),
			};
		});
		const profCell = p => p ? Object.assign(cell(p.progress, p.total) || { progress: 0, total: 0, percent: null },
			{ skillID: p.skillID, name: p.name, rank: p.rank, maxRank: p.maxRank }) : null;

		const rows = [];
		// WHAT: Row labels for the two primary-profession slots.
		// WHY:  User preference: "Primary" / "Secondary" instead of "Primary 1" / "Primary 2". (Cooking, Fishing and
		//       First Aid keep their own rows below.)
		const SLOT_LABELS = ['Primary', 'Secondary'];
		for (let slot = 0; slot < 2; slot++) {
			rows.push(makeRow('prof:primary' + (slot + 1), SLOT_LABELS[slot], chars,
				// WHAT: All-characters total included (weighted sum across whatever professions sit in this slot).
				// WHY:  User asked for it even though it mixes different professions; it reads as "overall progress
				//       on everyone's Primary / Secondary profession".
				(_, i) => profCell(perChar[i].primary[slot]), { profession: true, indent: 0 }));
		}
		// WHAT: Secondary rows in fixed order, then any unexpected secondary IDs.
		const present = new Set();
		perChar.forEach(pc => pc.secondary.forEach((_, id) => present.add(id)));
		const ids = SECONDARY_ORDER.filter(id => present.has(id)).concat([...present].filter(id => !SECONDARY_ORDER.includes(id)));
		for (const id of ids) {
			const name = perChar.map(pc => pc.secondary.get(id)).find(Boolean).name;
			rows.push(makeRow('prof:' + id, name, chars, (_, i) => profCell(perChar[i].secondary.get(id)),
				{ profession: true, skillID: id, indent: 0 }));
		}
		return rows;
	}

	// ------------------------------------------------------------------------------------------------
	// Per-character stats for the hover card
	// ------------------------------------------------------------------------------------------------

	// WHAT: Derived stats: zones/instances at 100%, best and worst zone.
	// WHY:  Shown in the hover card; computed here because they need the whole character record.
	function derivedStats(ch) {
		const zones = Object.values(ch.raw.zones || {}).filter(z => z.level !== 'continent' && z.total > 0);
		const inst = Object.values(ch.raw.instances || {}).filter(r => r.total > 0);
		const withPct = zones.map(z => ({ name: z.name, pct: percent(z.progress, z.total) }));
		// WHAT: Best = highest % not yet complete; worst = lowest % (ignoring 100% and empty zones).
		const open = withPct.filter(z => z.pct < 100).sort((a, b) => b.pct - a.pct);
		return {
			zonesComplete: withPct.filter(z => z.pct >= 100).length,
			zonesTotal: withPct.length,
			instancesComplete: inst.filter(r => r.progress >= r.total).length,
			instancesTotal: inst.length,
			closestZone: open[0] || null,
			furthestZone: open.length ? open[open.length - 1] : null,
		};
	}

	// ------------------------------------------------------------------------------------------------
	// Entry point
	// ------------------------------------------------------------------------------------------------

	// WHAT: Builds the full view model for one SavedVariables file.
	// WHY:  zoneGrouping = "continent" | "expansion" switches the Zones section's grouping;
	//       sortBy = "name" | "level" orders rows within each group.
	function buildModel(data, zoneGrouping, sortBy) {
		const sorter = makeSorter(sortBy);
		const { chars, groups } = buildColumns(data);
		const zoneMeta = unionRecords(chars, 'zones');
		const instMeta = unionRecords(chars, 'instances');
		chars.forEach(ch => { ch.derived = derivedStats(ch); });
		// WHAT: Number of distinct known expansions among zones.
		// WHY:  The "group zones by expansion" switch is only offered when it would actually split zones (Retail).
		const zoneExpansions = new Set([...zoneMeta.values()].filter(z => z.level === 'zone' && z.expansionID != null).map(z => z.expansionID));
		return {
			canGroupByExpansion: zoneExpansions.size > 1,
			chars,
			// WHAT: Gold held by ignored (hidden) characters: [{ name, gold }].
			// WHY:  User: a bank alt is hidden from the table but its money still belongs in the gold total.
			hiddenGold: Object.keys(data.ignored || {}).map(k => data.characters && data.characters[k])
				.filter(c => c && c.stats && typeof c.stats.gold === 'number')
				.map(c => ({ name: c.name || '?', gold: c.stats.gold })),
			raceGroups: groups,
			totalRow: makeRow('total', 'Total', chars, ch => ch.global),
			sections: [
				{
					id: 'zones', title: 'Zones',
					groups: zoneGrouping === 'expansion' ? buildZonesByExpansion(chars, zoneMeta, sorter) : buildZonesByContinent(chars, zoneMeta, sorter),
				},
				{ id: 'instances', title: 'Dungeons & Raids', groups: buildInstances(chars, instMeta, sorter) },
				{ id: 'professions', title: 'Professions', rows: buildProfessions(chars) },
			],
			meta: data.meta || {},
			// WHAT: The addon's item database (ItemScan.lua) for the Sets view (sets.js / sets-view.js), untouched.
			itemDB: data.itemDB || null,
			// WHAT: Raw crafting data for the Crafting view (crafting-view.js), passed through untouched.
			// WHY:  It covers ignored characters too (the bank alt holds the materials), unlike `chars`.
			crafting: {
				crafters: data.crafters || {}, inventory: data.inventory || {}, itemNames: data.itemNames || {},
				characters: data.characters || {}, ignored: data.ignored || {}, upgrades: data.upgrades || {},
			},
		};
	}

	// NOTE: raceRank / FACTION_ORDER are shared so the Crafting view groups races in the same order as the table.
	const api = { buildModel, percent, restedOf, CLASS_COLORS, raceRank, FACTION_ORDER };
	if (typeof module !== 'undefined' && module.exports) module.exports = api;
	else root.AttModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
