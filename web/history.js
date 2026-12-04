// history.js — "History" view: progress over time, one line per character.
//
// WHAT: Builds an SVG line chart from each character's snapshots (model.js historyOf: one point per save where
//       something changed), with a range switch (24 hours / 7 days / 30 days / 90 days / all), a measure switch
//       (overall % / items collected), a clickable legend that hides and shows characters, and a hover crosshair that
//       snaps to the nearest save and lists every character's value at that moment.
// WHY:  User request ("I'm a sucker for graphs"; "make the scale grow according to the history, minutes -> days ->
//       months -> years, it's just a list of points"). The x axis is continuous time; its tick spacing is picked from
//       the visible span. Plain SVG, no chart library, so the dashboard stays zero-build. Identity is never colour
//       alone: class colours repeat (two Rogues share yellow), so a repeated class gets a dash pattern, and the legend
//       and tooltip always name the character.

(function (root) {
	'use strict';

	const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
	// WHAT: Dash patterns for the 1st, 2nd, 3rd... race shown (in the table's faction → race order).
	// WHY:  User request: every character of a race shares one line style, so a race reads as a family of lines;
	//       class colour still tells the characters inside a race apart. Eight patterns cover every race on Forever.
	const DASHES = ['', '7 4', '2 3', '10 3 2 3', '14 4', '4 4 1 4', '1 5', '10 2 2 2 2 2'];
	const H = 380;                                       // chart height in px (the SVG is as wide as the page)
	const M = { top: 16, right: 24, bottom: 30, left: 56 }; // margins for axis labels
	const RANGES = [['1', '24 hours'], ['7', '7 days'], ['30', '30 days'], ['90', '90 days'], ['all', 'All']];

	const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

	// WHAT: Saved view options per tab (range, measure, hidden characters), in localStorage.
	// WHY:  Same pattern as the table's collapse state: the chart reopens the way it was left.
	function getOpts(tabId) {
		let o = {};
		try { o = JSON.parse(localStorage.getItem('attsum.hist.' + tabId) || '{}'); } catch (e) { /* defaults */ }
		const range = RANGES.some(r => r[0] === o.range) ? o.range : 'all';
		return { range, measure: o.measure || 'pct', hidden: new Set(o.hidden || []) };
	}
	function setOpts(tabId, o) {
		localStorage.setItem('attsum.hist.' + tabId, JSON.stringify({ range: o.range, measure: o.measure, hidden: [...o.hidden] }));
	}

	// WHAT: "Nice" value ticks (1/2/5 × 10^n steps) covering lo..hi.
	// WHY:  Round gridline values (4.5%, 5.0%...) read far better than evenly split odd numbers.
	function niceTicks(lo, hi, count) {
		if (hi <= lo) { hi = lo + 1; }
		const raw = (hi - lo) / count;
		const mag = Math.pow(10, Math.floor(Math.log10(raw)));
		const step = [1, 2, 5, 10].map(m => m * mag).find(s => s >= raw) || 10 * mag;
		const start = Math.floor(lo / step) * step, end = Math.ceil(hi / step) * step;
		const ticks = [];
		for (let v = start; v <= end + step / 2; v += step) ticks.push(Number(v.toFixed(10)));
		return { ticks, lo: start, hi: end, step };
	}

	// WHAT: Candidate time-tick steps, smallest first: [unit, amount]. Minutes → hours → days → weeks → months → years.
	const TIME_STEPS = [
		['min', 1], ['min', 5], ['min', 15], ['min', 30],
		['hour', 1], ['hour', 3], ['hour', 6], ['hour', 12],
		['day', 1], ['day', 2], ['day', 7], ['day', 14],
		['month', 1], ['month', 3], ['month', 6],
		['year', 1], ['year', 2], ['year', 5], ['year', 10],
	];
	const APPROX = { min: MIN, hour: HOUR, day: DAY, month: 30.4 * DAY, year: 365.25 * DAY };

	// WHAT: Time ticks for x0..x1 (ms), aligned to local calendar boundaries (whole hours, midnights, 1st of month,
	//       1 January), with a label format suited to the step.
	// WHY:  The axis must read naturally whether the history spans an evening of play or several years.
	function timeTicks(x0, x1, maxTicks) {
		const span = x1 - x0;
		const [unit, n] = TIME_STEPS.find(([u, k]) => span / (APPROX[u] * k) <= maxTicks) || TIME_STEPS[TIME_STEPS.length - 1];
		// WHAT: First boundary at or after x0.
		const d = new Date(x0);
		if (unit === 'min') { d.setSeconds(0, 0); d.setMinutes(Math.ceil(d.getMinutes() / n) * n); }
		else if (unit === 'hour') { d.setMinutes(0, 0, 0); d.setHours(Math.ceil(d.getHours() / n) * n); }
		else if (unit === 'day') { d.setHours(0, 0, 0, 0); if (d.getTime() < x0) d.setDate(d.getDate() + 1); if (n === 7 || n === 14) { while (d.getDay() !== 1) d.setDate(d.getDate() + 1); } }
		else if (unit === 'month') { d.setHours(0, 0, 0, 0); d.setDate(1); if (d.getTime() < x0) d.setMonth(d.getMonth() + 1); while (d.getMonth() % n) d.setMonth(d.getMonth() + 1); }
		else { d.setHours(0, 0, 0, 0); d.setMonth(0, 1); if (d.getTime() < x0) d.setFullYear(d.getFullYear() + 1); while (d.getFullYear() % n) d.setFullYear(d.getFullYear() + 1); }
		const ticks = [];
		for (let guard = 0; d.getTime() <= x1 && guard < 200; guard++) {
			ticks.push(d.getTime());
			if (unit === 'min') d.setMinutes(d.getMinutes() + n);
			else if (unit === 'hour') d.setHours(d.getHours() + n);
			else if (unit === 'day') d.setDate(d.getDate() + n);
			else if (unit === 'month') d.setMonth(d.getMonth() + n);
			else d.setFullYear(d.getFullYear() + n);
		}
		// WHAT: Label: time of day for sub-day steps (with the date at midnight), "Nov 25" for days, "Nov 2026" for
		//       months, "2026" for years.
		const label = t => {
			const x = new Date(t);
			if (unit === 'min' || unit === 'hour') {
				return x.getHours() === 0 && x.getMinutes() === 0
					? x.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
					: x.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
			}
			if (unit === 'day') return x.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
			if (unit === 'month') return x.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
			return String(x.getFullYear());
		};
		// WHAT: Drop a boundary that rounding left just before x0 (e.g. 14:00 when the range starts at 14:30).
		return ticks.filter(t => t >= x0).map(t => ({ t, label: label(t) }));
	}

	// WHAT: Tooltip heading for a save time: date and time of day.
	const fmtWhen = t => new Date(t).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

	// WHAT: The chart's series: one per character with history, with colour, dash and the points inside the range.
	function buildSeries(model, opts) {
		const all = model.chars.filter(ch => ch.history && ch.history.length);
		const lastT = Math.max(...all.map(ch => ch.history[ch.history.length - 1].t));
		const fromT = opts.range === 'all' ? -Infinity : lastT - Number(opts.range) * DAY;
		// WHAT: Race id → index of that race in display order (model.chars is already sorted faction → race).
		// WHY:  The index picks the race's dash pattern, so it stays the same for every character of the race.
		const raceIdx = {};
		const series = all.map(ch => {
			const rid = raceId(ch);
			if (!(rid in raceIdx)) raceIdx[rid] = Object.keys(raceIdx).length;
			const n = raceIdx[rid] + 1;
			const allPts = ch.history.map(s => ({ t: s.t, v: opts.measure === 'pct' ? s.percent : s.progress, s }));
			const pts = allPts.filter(p => p.t >= fromT);
			// WHAT: Carry the last value from before the range in at the range's left edge (marked `carried`).
			// WHY:  Otherwise a character who last saved before the range starts mid-chart, or vanishes entirely,
			//       though its value at the left edge is known.
			const before = allPts.filter(p => p.t < fromT).pop();
			if (before) pts.unshift({ t: fromT, v: before.v, s: before.s, carried: true });
			return { ch, key: ch.key, race: rid, color: ch.color, dash: DASHES[(n - 1) % DASHES.length], pts, hidden: opts.hidden.has(ch.key) };
		});
		return { series, lastT, fromT };
	}

	// WHAT: A character's race group id (faction + race token), and its display name.
	// WHY:  Faction is part of the id so a race on both sides (none on Forever, some on Retail) isn't merged.
	const raceId = ch => (ch.faction || '') + ':' + (ch.race || 'Unknown');
	const raceLabel = ch => ch.raceName || ch.race || 'Unknown';

	// WHAT: Consecutive series of the same race grouped together, keeping the model's order.
	function raceGroups(series) {
		const groups = [];
		for (const s of series) {
			const last = groups[groups.length - 1];
			if (last && last.id === s.race) last.series.push(s);
			else groups.push({ id: s.race, label: raceLabel(s.ch), dash: s.dash, series: [s] });
		}
		return groups;
	}

	// WHAT: Short line sample in the series' colour and dash, for the legend and tooltip.
	const swatch = s => `<svg class="sw" width="22" height="8"><line x1="1" x2="21" y1="4" y2="4" stroke="${esc(s.color)}" stroke-width="2.5"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/></svg>`;

	// WHAT: Formats a value for the axis / tooltip in the chosen measure.
	const fmtVal = (v, measure) => measure === 'pct' ? v.toFixed(2) + '%' : Math.round(v).toLocaleString();

	// WHAT: Full HTML of the History view (controls, legend, SVG); geometry is stored for the hover handler.
	function html(model, tabId, width) {
		const opts = getOpts(tabId);
		const chars = model.chars.filter(ch => ch.history && ch.history.length);
		const nPoints = chars.reduce((n, ch) => n + ch.history.length, 0);

		const seg = (name, cur, items) => `<span class="seg">` + items.map(([v, label]) =>
			`<a data-hist-${name}="${v}" class="${v === cur ? 'on' : ''}">${label}</a>`).join('') + `</span>`;
		const controls =
			`<div class="hist-controls">` +
			seg('range', opts.range, RANGES) +
			seg('measure', opts.measure, [['pct', 'Overall %'], ['count', 'Items collected']]) +
			`<span class="hint">Click a race or a name to hide or show it. Hover the chart for exact values.</span></div>`;

		// WHAT: Empty state until there are at least two points to draw a line between.
		if (nPoints < 2) {
			return `<div class="empty"><h2>Progress over time</h2><p>${chars.length
				? `Tracking started ${esc(fmtWhen(chars[0].history[0].t))}. The graph appears after the next save (logout, <b>Save now</b>, or <code>/reload</code>).`
				: `No history yet. It starts with the next save in game (logout, or <b>Save now</b> from the minimap button).`}</p></div>`;
		}

		const { series, lastT, fromT } = buildSeries(model, opts);
		const visible = series.filter(s => !s.hidden && s.pts.length);
		const W = Math.max(600, width);
		const pw = W - M.left - M.right, ph = H - M.top - M.bottom;

		// WHAT: x domain = range start (or the first visible point for "All") .. latest save; at least one hour wide.
		//       y domain = visible values, padded and rounded.
		// WHY:  y does not start at 0: progress moves a fraction of a percent per session, which would be a flat line on
		//       a 0-100 axis. The axis labels make the cropped range explicit.
		const ts = visible.flatMap(s => s.pts.map(p => p.t));
		let x0 = isFinite(fromT) ? fromT : (ts.length ? Math.min(...ts) : lastT - HOUR);
		let x1 = lastT;
		if (x1 - x0 < HOUR) { const mid = (x0 + x1) / 2; x0 = mid - HOUR / 2; x1 = mid + HOUR / 2; }
		// WHAT: A little room on the right so the latest dot isn't cut by the plot edge.
		x1 += (x1 - x0) * 0.01;
		const vs = visible.flatMap(s => s.pts.map(p => p.v));
		const vlo = vs.length ? Math.min(...vs) : 0, vhi = vs.length ? Math.max(...vs) : 1;
		const pad = (vhi - vlo) * 0.08 || (opts.measure === 'pct' ? 0.5 : 10);
		const yt = niceTicks(Math.max(0, vlo - pad), vhi + pad, 5);
		const X = t => M.left + ((t - x0) / (x1 - x0)) * pw;
		const Y = v => M.top + ph - ((v - yt.lo) / (yt.hi - yt.lo)) * ph;

		// WHAT: Recessive grid + y labels; adaptive time labels on x (about one per 110px).
		let grid = '';
		for (const v of yt.ticks) {
			grid += `<line class="grid" x1="${M.left}" x2="${W - M.right}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/>` +
				`<text class="axis" x="${M.left - 8}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end">${esc(opts.measure === 'pct' ? (yt.step < 1 ? v.toFixed(yt.step < 0.1 ? 2 : 1) : v) + '%' : v.toLocaleString())}</text>`;
		}
		for (const tk of timeTicks(x0, x1, Math.max(3, Math.floor(pw / 110)))) {
			const x = X(tk.t).toFixed(1);
			grid += `<line class="tick" x1="${x}" x2="${x}" y1="${M.top + ph}" y2="${M.top + ph + 4}"/>` +
				`<text class="axis" x="${x}" y="${H - 8}" text-anchor="middle">${esc(tk.label)}</text>`;
		}
		grid += `<line class="baseline" x1="${M.left}" x2="${W - M.right}" y1="${M.top + ph}" y2="${M.top + ph}"/>`;

		// WHAT: Lines (2px, class colour, dash for repeated classes) and an end dot ringed in the background colour.
		// WHY:  A series with a single point in range has no line, so it shows as a dot only.
		let lines = '';
		for (const s of visible) {
			const pts = s.pts.map(p => `${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`).join(' ');
			if (s.pts.length > 1) lines += `<polyline class="ln" points="${pts}" stroke="${esc(s.color)}"${s.dash ? ` stroke-dasharray="${s.dash}"` : ''}/>`;
			// WHAT: A small dot for every recorded save (not the carried-in left-edge point, which isn't a real save).
			// WHY:  User wants to see each data point, including saves where nothing changed (flat stretches).
			lines += s.pts.slice(0, -1).filter(p => !p.carried)
				.map(p => `<circle class="pt" cx="${X(p.t).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="2.5" fill="${esc(s.color)}"/>`).join('');
			const e = s.pts[s.pts.length - 1];
			lines += `<circle class="end" cx="${X(e.t).toFixed(1)}" cy="${Y(e.v).toFixed(1)}" r="4" fill="${esc(s.color)}"/>`;
		}

		// WHAT: Legend: Select all / Select none, then one row per race. The race name (with the race's line style in a
		//       neutral colour) toggles the whole race; each character chip (line sample + name + latest value) toggles
		//       that character.
		// WHY:  User request: races and individual characters both selectable, plus a select-all. A race click shows
		//       the race if any of it is hidden, else hides it, so one click always does the visible thing.
		const keysAttr = list => esc(JSON.stringify(list.map(s => s.key)));
		const chip = s => {
			const last = s.ch.history[s.ch.history.length - 1];
			const val = opts.measure === 'pct' ? last.percent : last.progress;
			return `<a class="chip${s.hidden ? ' off' : ''}" data-hist-toggle="${esc(s.key)}" title="${s.hidden ? 'Show' : 'Hide'} ${esc(s.ch.name)}">` +
				swatch(s) + `${esc(s.ch.name)} <span class="v">${esc(fmtVal(val, opts.measure))}</span></a>`;
		};
		const legend = `<div class="hist-legend">` +
			`<div class="hist-all"><span class="seg"><a data-hist-show="${keysAttr(series)}">Select all</a>` +
			`<a data-hist-hide="${keysAttr(series)}">Select none</a></span></div>` +
			raceGroups(series).map(g => {
				const allOff = g.series.every(s => s.hidden), anyOff = g.series.some(s => s.hidden);
				return `<div class="hist-race">` +
					`<a class="race${allOff ? ' off' : anyOff ? ' part' : ''}" ${anyOff ? 'data-hist-show' : 'data-hist-hide'}="${keysAttr(g.series)}" ` +
					`title="${anyOff ? 'Show' : 'Hide'} every ${esc(g.label)}">` +
					swatch({ color: 'currentColor', dash: g.dash }) + `${esc(g.label)}</a>` +
					`<span class="chips">${g.series.map(chip).join('')}</span></div>`;
			}).join('') + `</div>`;

		// WHAT: Geometry for the hover handler (bind) as JSON on the wrapper.
		const geo = { x0, x1, W, left: M.left, right: M.right, top: M.top, ph, measure: opts.measure, ylo: yt.lo, yhi: yt.hi };
		const title = opts.measure === 'pct' ? 'Overall completion (ATT %)' : 'Items collected (ATT overall)';
		return `<div class="hist">` + controls +
			`<h2 class="hist-title">${title}</h2>` + legend +
			`<div class="hist-plot" data-geo="${esc(JSON.stringify(geo))}">` +
			`<svg class="hist-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)} over time per character">` +
			grid + lines +
			`<line class="xhair" x1="0" x2="0" y1="${M.top}" y2="${M.top + ph}" style="display:none"/>` +
			`<g class="hover-dots"></g>` +
			`<rect class="hit" x="${M.left}" y="${M.top}" width="${pw}" height="${ph}"/></svg>` +
			`<div class="hist-tip"></div></div>` +
			`<p class="hist-note">One point per save (logout, <b>Save now</b>, <code>/reload</code>). ` +
			(opts.measure === 'pct'
				? `The % can dip when ATT adds new things to collect — switch to <b>Items collected</b> to see pure progress.`
				: `Counts only go up as you collect; ATT adding content doesn't lower them.`) + `</p></div>`;
	}

	// WHAT: Value of a series at time t: its latest snapshot at or before t (null before its first snapshot).
	// WHY:  Snapshots exist only at saves; between two saves the value didn't change as far as we know.
	function valueAt(s, t) {
		let found = null;
		for (const p of s.pts) { if (p.t <= t) found = p; else break; }
		return found;
	}

	// WHAT: Hover crosshair + tooltip: snaps to the nearest save (of any visible character) and lists every visible
	//       character's value at that moment.
	// WHY:  Snapping to real points means the tooltip always shows an actual save, with that save's gain.
	function bind(container, model, tabId) {
		const plot = container.querySelector('.hist-plot');
		if (!plot) return;
		const geo = JSON.parse(plot.dataset.geo);
		const { series } = buildSeries(model, getOpts(tabId));
		const visible = series.filter(s => !s.hidden && s.pts.length);
		// WHAT: Real save times only (not the carried-in left-edge points) are hover targets.
		const times = [...new Set(visible.flatMap(s => s.pts.filter(p => !p.carried).map(p => p.t)))].sort((a, b) => a - b);
		const svg = plot.querySelector('svg'), xhair = svg.querySelector('.xhair'), dots = svg.querySelector('.hover-dots');
		const tip = plot.querySelector('.hist-tip');
		const pw = geo.W - geo.left - geo.right;
		const X = t => geo.left + ((t - geo.x0) / (geo.x1 - geo.x0)) * pw;
		const Y = v => geo.top + geo.ph - ((v - geo.ylo) / (geo.yhi - geo.ylo)) * geo.ph;

		svg.addEventListener('mousemove', ev => {
			const r = svg.getBoundingClientRect();
			const mx = ev.clientX - r.left;
			if (mx < geo.left || mx > geo.W - geo.right || !times.length) { hide(); return; }
			// WHAT: Nearest save time to the mouse, in screen distance.
			let t = times[0];
			for (const c of times) if (Math.abs(X(c) - mx) < Math.abs(X(t) - mx)) t = c;
			const rows = visible.map(s => ({ s, p: valueAt(s, t) })).filter(r => r.p)
				.sort((a, b) => b.p.v - a.p.v);
			if (!rows.length) { hide(); return; }
			const x = X(t);
			xhair.setAttribute('x1', x); xhair.setAttribute('x2', x); xhair.style.display = '';
			dots.innerHTML = rows.map(({ s, p }) => `<circle cx="${X(p.t)}" cy="${Y(p.v)}" r="4.5" fill="${esc(s.color)}"/>`).join('');
			// WHAT: "+N" = items gained in that save, shown only for characters that saved at exactly this moment.
			tip.innerHTML = `<div class="d">${esc(fmtWhen(t))}</div>` + rows.map(({ s, p }) => {
				const i = s.pts.indexOf(p);
				const prev = i > 0 ? s.pts[i - 1] : null;
				const gain = p.t === t && prev ? p.s.progress - prev.s.progress : null;
				// WHAT: Same line sample as the legend (colour + dash). WHY: Same-class characters share a colour.
				return `<div class="r">${swatch(s)}<span class="n">${esc(s.ch.name)}</span>` +
					`<span class="v">${esc(fmtVal(p.v, geo.measure))}</span>` +
					`<span class="g">${gain ? (gain > 0 ? '+' : '') + gain : ''}</span></div>`;
			}).join('');
			tip.style.display = 'block';
			// WHAT: Tooltip beside the crosshair, flipped to the left near the right edge.
			const left = x + 14 + tip.offsetWidth > geo.W ? x - 14 - tip.offsetWidth : x + 14;
			tip.style.left = left + 'px';
			tip.style.top = Math.max(0, ev.clientY - r.top - tip.offsetHeight / 2) + 'px';
		});
		svg.addEventListener('mouseleave', hide);
		function hide() { xhair.style.display = 'none'; dots.innerHTML = ''; tip.style.display = 'none'; }
	}

	// WHAT: Handles a click inside the History view (range/measure switches, legend toggles).
	// RETURNS true if the click was handled (the caller then re-renders).
	function handleClick(target, tabId) {
		const a = target.closest('[data-hist-range],[data-hist-measure],[data-hist-toggle],[data-hist-show],[data-hist-hide]');
		if (!a) return false;
		const o = getOpts(tabId);
		if (a.dataset.histRange) o.range = a.dataset.histRange;
		if (a.dataset.histMeasure) o.measure = a.dataset.histMeasure;
		if (a.dataset.histToggle) {
			const k = a.dataset.histToggle;
			if (o.hidden.has(k)) o.hidden.delete(k); else o.hidden.add(k);
		}
		// WHAT: Show or hide a list of characters at once (a race, or everyone for Select all / Select none).
		if (a.dataset.histShow) for (const k of JSON.parse(a.dataset.histShow)) o.hidden.delete(k);
		if (a.dataset.histHide) for (const k of JSON.parse(a.dataset.histHide)) o.hidden.add(k);
		setOpts(tabId, o);
		return true;
	}

	root.AttHistory = { html, bind, handleClick };
})(typeof window !== 'undefined' ? window : globalThis);
