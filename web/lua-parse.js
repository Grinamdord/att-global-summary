// lua-parse.js — parses a WoW SavedVariables file (Lua table assignments) into plain JavaScript objects.
//
// WHAT: A small recursive-descent parser for the subset of Lua that WoW writes into SavedVariables files:
//       top-level `Name = value` assignments, where value is a table constructor, string, number, boolean or nil.
// WHY:  The dashboard reads AttGlobalSummary.lua straight from disk; pulling in a full Lua interpreter for this
//       would be overkill, and WoW's output format is regular and well-defined.

(function (root) {
	'use strict';

	// WHAT: Parses the whole file and returns { VariableName: value, ... }.
	// WHY:  A SavedVariables file can hold several top-level variables; the caller picks the one it needs.
	function parseSavedVariables(text) {
		const p = new Parser(text);
		const result = {};
		p.skipSpace();
		while (!p.eof()) {
			const name = p.readIdentifier();
			p.skipSpace();
			p.expect('=');
			result[name] = p.readValue();
			p.skipSpace();
			// WHAT: Tolerate an optional ';' between statements.
			// WHY:  Valid Lua; cheap to accept even though WoW doesn't emit it.
			if (p.peek() === ';') { p.pos++; p.skipSpace(); }
		}
		return result;
	}

	// WHAT: Cursor-based parser state over the source text.
	// WHY:  Index-based scanning is fast enough for multi-MB files and keeps error positions precise.
	function Parser(text) {
		this.s = text;
		this.pos = 0;
	}

	Parser.prototype.eof = function () { return this.pos >= this.s.length; };
	Parser.prototype.peek = function () { return this.s[this.pos]; };

	// WHAT: Throws an error that includes the line number.
	// WHY:  If WoW ever writes something unexpected, the message should point at where it is.
	Parser.prototype.fail = function (msg) {
		const line = this.s.slice(0, this.pos).split('\n').length;
		throw new Error('SavedVariables parse error at line ' + line + ': ' + msg);
	};

	// WHAT: Skips whitespace and Lua comments (-- line comments and --[[ block ]] comments).
	// WHY:  WoW doesn't write comments, but hand-edited files might contain them.
	Parser.prototype.skipSpace = function () {
		const s = this.s;
		for (;;) {
			while (this.pos < s.length && /\s/.test(s[this.pos])) this.pos++;
			if (s.startsWith('--', this.pos)) {
				if (s.startsWith('--[[', this.pos)) {
					const end = s.indexOf(']]', this.pos + 4);
					this.pos = end < 0 ? s.length : end + 2;
				} else {
					const end = s.indexOf('\n', this.pos);
					this.pos = end < 0 ? s.length : end + 1;
				}
				continue;
			}
			break;
		}
	};

	Parser.prototype.expect = function (ch) {
		if (this.s[this.pos] !== ch) this.fail("expected '" + ch + "' but found '" + (this.s[this.pos] || 'EOF') + "'");
		this.pos++;
	};

	Parser.prototype.readIdentifier = function () {
		const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(this.s.slice(this.pos, this.pos + 256));
		if (!m) this.fail('expected identifier');
		this.pos += m[0].length;
		return m[0];
	};

	// WHAT: Reads any Lua value.
	Parser.prototype.readValue = function () {
		this.skipSpace();
		const ch = this.peek();
		if (ch === '{') return this.readTable();
		if (ch === '"' || ch === "'") return this.readString();
		if (ch === '-' || ch === '.' || (ch >= '0' && ch <= '9')) return this.readNumber();
		// WHAT: Keywords true / false / nil.
		const word = /^[A-Za-z_]+/.exec(this.s.slice(this.pos, this.pos + 8));
		if (word) {
			this.pos += word[0].length;
			if (word[0] === 'true') return true;
			if (word[0] === 'false') return false;
			if (word[0] === 'nil') return null;
		}
		this.fail('unexpected value');
	};

	// WHAT: Reads a number: decimal, exponent, hex, inf/nan as WoW may write them.
	// WHY:  WoW writes floats like 1.5e-05 and occasionally huge/hex values.
	Parser.prototype.readNumber = function () {
		const m = /^-?(0x[0-9a-fA-F]+|(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?|inf|nan)/.exec(this.s.slice(this.pos, this.pos + 64));
		if (!m) this.fail('bad number');
		this.pos += m[0].length;
		return Number(m[0]);
	};

	// WHAT: Reads a quoted string with Lua escapes (\n, \", \\, \ddd decimal bytes, etc.).
	// WHY:  Names and zone texts can contain quotes and non-ASCII characters escaped as \ddd.
	Parser.prototype.readString = function () {
		const quote = this.s[this.pos++];
		let out = '';
		const bytes = [];
		// WHAT: Collect raw bytes from \ddd escapes and decode them as UTF-8 together.
		// WHY:  Lua escapes multi-byte UTF-8 characters byte by byte.
		const flushBytes = () => {
			if (bytes.length) {
				out += new TextDecoder('utf-8').decode(new Uint8Array(bytes));
				bytes.length = 0;
			}
		};
		for (;;) {
			if (this.eof()) this.fail('unterminated string');
			const c = this.s[this.pos++];
			if (c === quote) break;
			if (c !== '\\') { flushBytes(); out += c; continue; }
			const e = this.s[this.pos++];
			const simple = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', f: '\f', v: '\v', '\\': '\\', '"': '"', "'": "'", '\n': '\n' };
			if (e in simple) { flushBytes(); out += simple[e]; continue; }
			if (e >= '0' && e <= '9') {
				let digits = e;
				while (digits.length < 3 && /[0-9]/.test(this.s[this.pos])) digits += this.s[this.pos++];
				bytes.push(parseInt(digits, 10));
				continue;
			}
			flushBytes();
			out += e;
		}
		flushBytes();
		return out;
	};

	// WHAT: Reads a table constructor into an object; purely positional tables become arrays.
	// WHY:  WoW writes keyed entries as ["key"] = v / [123] = v, and array entries as bare values.
	Parser.prototype.readTable = function () {
		this.expect('{');
		const obj = {};
		const arr = [];
		let hasKeys = false;
		for (;;) {
			this.skipSpace();
			if (this.peek() === '}') { this.pos++; break; }
			if (this.peek() === '[') {
				// WHAT: [key] = value
				this.pos++;
				const key = this.readValue();
				this.skipSpace();
				this.expect(']');
				this.skipSpace();
				this.expect('=');
				obj[key] = this.readValue();
				hasKeys = true;
			} else if (/[A-Za-z_]/.test(this.peek()) && /^[A-Za-z_][A-Za-z0-9_]*\s*=(?!=)/.test(this.s.slice(this.pos, this.pos + 300))) {
				// WHAT: name = value (bare identifier key)
				const key = this.readIdentifier();
				this.skipSpace();
				this.expect('=');
				obj[key] = this.readValue();
				hasKeys = true;
			} else {
				arr.push(this.readValue());
			}
			this.skipSpace();
			// WHAT: Entries are separated by ',' or ';' and may have a trailing separator.
			if (this.peek() === ',' || this.peek() === ';') this.pos++;
		}
		if (!hasKeys) return arr;
		// WHAT: Mixed tables keep positional entries under numeric keys starting at 1, like Lua.
		arr.forEach((v, i) => { obj[i + 1] = v; });
		return obj;
	};

	// WHAT: Export for the browser (window.LuaSV) and for Node (tests).
	const api = { parseSavedVariables };
	if (typeof module !== 'undefined' && module.exports) module.exports = api;
	else root.LuaSV = api;
})(typeof window !== 'undefined' ? window : globalThis);
