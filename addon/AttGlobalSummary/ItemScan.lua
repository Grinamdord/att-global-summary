--[[
ItemScan.lua — builds the item database behind the dashboard's Sets page.

WHAT: `/attsummary scanitems` walks every item ATT knows, keeps the wearable ones (armour, weapons, shirts, tabards),
      and saves for each: name, quality, slot, armour/weapon type, item level, required level, the game's item-set
      number (bonus sets only), icon, transmog appearance, whether the account has collected that appearance, and
      ATT's "where it comes from" path. Progress is printed in chat; there is no window.
WHY:  User request: a database of every item set (including white/green sets without a set bonus) with how much of
      each set the account has collected, shown on the website. Forever has the Retail-style transmog collection, so
      "collected" means the account can transmog to that look (the user's "ever had": selling the item doesn't undo it).
      The user wants nothing visual in game; the addon only gathers data and the dashboard groups items into sets.

Data: AttGlobalSummary.itemDB = {
        items = { [itemID] = { n, q, e, c, sc, il, rl, set, ic, ap, k, from } },   (see Record for each field)
        scannedAt, collectedAt, attVersion, gameVersion, total, missing,
      }

APIs (Retail-style ones exist on Forever; ATT's own Transmog.lua uses them there, see app.IsForever checks):
  app.SearchForFieldContainer("itemID")                 -> ATT: { [itemID] = { group, ... } } for every item it knows
  C_Item.GetItemInfoInstant(id) / GetItemInfoInstant    -> equipLoc, icon, classID, subClassID (no server round trip)
  C_Item.GetItemInfo(id) / GetItemInfo                  -> name, quality, levels, setID (16th) once the item is cached
  C_Item.RequestLoadItemDataByID(id) + GET_ITEM_INFO_RECEIVED -> asks the server for an uncached item
  C_TransmogCollection.GetItemInfo(id)                  -> appearanceID, sourceID
  C_TransmogCollection.PlayerHasTransmogItemModifiedAppearance(sourceID) -> this exact item's look is collected
  C_TransmogCollection.GetAllAppearanceSources(appearanceID) -> every item sharing the look
Not yet verified on Forever: the setID return, and how fast the server answers item requests (see THROTTLE).
]]

local _, ns = ...

-- ---------------------------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------------------------

-- WHAT: Throttle: at most MAX_INFLIGHT server requests waiting at once, checked every TICK seconds; at most
--       CACHED_PER_TICK already-cached items recorded per tick; a request unanswered after TIMEOUT seconds is retried,
--       up to TRIES times.
-- WHY:  Asking the server for thousands of items at once can disconnect the player. A small window of outstanding
--       requests keeps the rate polite, and the per-tick cap keeps the frame rate smooth while it runs.
local MAX_INFLIGHT, TICK, CACHED_PER_TICK, TIMEOUT, TRIES = 20, 0.1, 100, 8, 3

-- WHAT: Equip slots that aren't gear (bags, ammo, quivers, relic-less "non-equip").
-- WHY:  They have an equip slot but no look and never belong to a set.
local SKIP_SLOTS = { [""] = true, INVTYPE_BAG = true, INVTYPE_AMMO = true, INVTYPE_QUIVER = true,
	INVTYPE_NON_EQUIP = true, INVTYPE_NON_EQUIP_IGNORE = true, INVTYPE_PROFESSION_TOOL = true,
	INVTYPE_PROFESSION_GEAR = true }

-- WHAT: Item classes kept: 2 = weapon, 4 = armour (shirts, tabards, cloaks, off-hands and jewellery are armour too).
local KEEP_CLASS = { [2] = true, [4] = true }

-- ---------------------------------------------------------------------------------------------
-- Game API wrappers
-- ---------------------------------------------------------------------------------------------

-- WHAT: Modern C_Item functions first, the old globals as fallback.
-- WHY:  Forever has both; Retail is dropping the globals. Same pattern as Crafting.lua.
local function InfoInstant(id)
	local f = (C_Item and C_Item.GetItemInfoInstant) or GetItemInfoInstant
	if not f then return nil end
	local ok, itemID, _, _, equipLoc, icon, classID, subClassID = pcall(f, id)
	if ok and itemID then return equipLoc or "", icon, classID, subClassID end
end
-- WHAT: All of GetItemInfo's returns, with pcall's success flag first; nil while the item isn't cached.
local function Info(id)
	local f = (C_Item and C_Item.GetItemInfo) or GetItemInfo
	if not f then return nil end
	local r = { pcall(f, id) }
	if r[1] and r[2] then return r end
end
local function RequestItem(id)
	if C_Item and C_Item.RequestLoadItemDataByID then pcall(C_Item.RequestLoadItemDataByID, id) end
end

-- WHAT: Whether the account has the item's look: 2 = this item's own look collected, 1 = the same look collected
--       through another item, 0 = not collected. Also returns the appearance ID. nil when the item has no look
--       (e.g. a ring), so it can't be transmogged.
-- WHY:  "Can I transmog to it" is what the user means by collected; a look learned from another item counts, but
--       the dashboard can still tell the two apart.
local function Collected(id)
	local T = C_TransmogCollection
	if not (T and T.GetItemInfo) then return nil end
	local ok, appearanceID, sourceID = pcall(T.GetItemInfo, id)
	if not ok or not sourceID then return nil, appearanceID end
	local has = T.PlayerHasTransmogItemModifiedAppearance
	if has and select(2, pcall(has, sourceID)) == true then return 2, appearanceID end
	if appearanceID and T.GetAllAppearanceSources and has then
		local ok2, sources = pcall(T.GetAllAppearanceSources, appearanceID)
		if ok2 and type(sources) == "table" then
			for _, s in ipairs(sources) do
				if s ~= sourceID and select(2, pcall(has, s)) == true then return 1, appearanceID end
			end
		end
	end
	return 0, appearanceID
end
ns.ItemCollected = Collected

-- ---------------------------------------------------------------------------------------------
-- ATT lookups
-- ---------------------------------------------------------------------------------------------

-- WHAT: Removes colour codes and texture escapes from ATT display text.
local function Plain(text)
	if type(text) ~= "string" then return nil end
	text = text:gsub("|c%x%x%x%x%x%x%x%x", ""):gsub("|r", ""):gsub("|T.-|t", ""):gsub("|A.-|a", "")
	text = text:gsub("^%s+", ""):gsub("%s+$", "")
	return text ~= "" and text or nil
end

-- WHAT: ATT's "where it comes from" for an item: for each place ATT lists it (max 3), the names of up to 3 groups
--       above it, outermost first, e.g. "Elwynn Forest > Vendors > Some Vendor".
-- WHY:  The dashboard's "where to get it" tooltip. ATT's parent chain already reads like a location (zone, then
--       Vendors / Drops / Quests header, then the NPC or quest), so it needs no source data of our own. Only ATT's root
--       is left out. Its top category stays: for world drops it is the only useful part ("World Drops > Armor >
--       Cloth"; the first real scan, which also dropped it, saved just "Cloth" for the Disciple's pieces).
local function SourceOf(groups)
	if type(groups) ~= "table" then return nil end
	local out, seen = {}, {}
	for _, g in ipairs(groups) do
		local names, p = {}, g.parent
		while p and p.parent and #names < 3 do
			local ok, text = pcall(function() return p.name or p.text end)
			local name = ok and Plain(text)
			if name then table.insert(names, 1, name) end
			p = p.parent
		end
		local line = #names > 0 and table.concat(names, " > ") or nil
		if line and not seen[line] then seen[line] = true; out[#out + 1] = line end
		if #out >= 3 then break end
	end
	return #out > 0 and out or nil
end

-- ---------------------------------------------------------------------------------------------
-- Scan state
-- ---------------------------------------------------------------------------------------------

local scan        -- the running scan: { queue, pos, inflight = { [id] = { at, tries } }, groups, done, total, ... }
local ticker      -- C_Timer ticker driving the scan

-- WHAT: Tells the options window something changed (ns.OnItemScanProgress is set by AttGlobalSummary.lua).
-- WHY:  The window's progress bar follows the scan live. pcall: a UI error must never stop the scan.
local function Notify()
	if ns.OnItemScanProgress then pcall(ns.OnItemScanProgress) end
end

-- WHAT: The item database inside the SavedVariable, created on first use.
local function ItemDB()
	local db = ns.InitDB()
	db.itemDB = db.itemDB or {}
	db.itemDB.items = db.itemDB.items or {}
	return db.itemDB
end

-- WHAT: Saves one item from its cached data. Field names are one or two letters because the saved file holds
--       thousands of these:
--       n name, q quality (0 grey .. 5 legendary), e equip slot without "INVTYPE_" (e.g. "HAND"), c / sc item class /
--       subclass (armour type or weapon type), il item level, rl required level, set game item-set ID (bonus sets),
--       ic icon, ap appearance ID, k collected (2 own look, 1 same look via another item, 0 no, nil no look),
--       from ATT's source paths.
-- RETURNS true when the item was cached and saved.
local function Record(id)
	local r = Info(id)
	-- WHAT: r = { ok, name, link, quality, itemLevel, minLevel, type, subType, stack, equipLoc, icon, sell, classID,
	--       subClassID, bindType, expansionID, setID, ... } (pcall's ok first, so every index is shifted by one).
	if not r then return false end
	local items = ItemDB().items
	local k, ap = Collected(id)
	local setID = tonumber(r[17])
	items[id] = {
		n = r[2], q = r[4], e = (r[10] or ""):gsub("^INVTYPE_", ""), c = r[13], sc = r[14],
		il = r[5], rl = r[6], set = (setID and setID > 0) and setID or nil, ic = r[11],
		ap = ap, k = k, from = scan and SourceOf(scan.groups[id]) or nil,
	}
	return true
end

-- WHAT: Re-checks the collected state of every saved item that isn't fully collected yet.
-- WHY:  Collecting a look while playing must show on the dashboard without a new full scan. It only asks the
--       client's own collection (no server requests), so it is cheap enough to run at every logout.
local function RefreshCollected()
	local idb = AttGlobalSummary and AttGlobalSummary.itemDB
	if not (idb and idb.items) then return 0 end
	local changed = 0
	for id, it in pairs(idb.items) do
		if it.ap and it.k ~= 2 then
			local k = Collected(id)
			if k and k ~= it.k then it.k = k; changed = changed + 1 end
		end
	end
	idb.collectedAt = time()
	return changed
end
ns.RefreshItemCollected = RefreshCollected

-- WHAT: Stops the scan (finished, stopped by the user, or failed) and prints the outcome.
local function Finish(stopped, quiet)
	if ticker then ticker:Cancel(); ticker = nil end
	if not scan then return end
	local idb = ItemDB()
	-- WHAT: Items the server never answered (only meaningful for a finished scan; a stopped one resumes later).
	local missing = stopped and 0 or scan.failed
	if not stopped then
		-- WHAT: total = every wearable item ATT knows (saved before or now). WHY: The dashboard shows "x of y saved".
		idb.total, idb.missing = scan.wearable, missing
		idb.scannedAt = time()
		idb.attVersion = (C_AddOns and C_AddOns.GetAddOnMetadata and C_AddOns.GetAddOnMetadata("AllTheThings", "Version")) or nil
		idb.gameVersion = (GetBuildInfo())
	end
	local n = 0
	for _ in pairs(idb.items) do n = n + 1 end
	scan = nil
	-- WHAT: quiet = the caller already said what happened (nothing needed fetching).
	if not quiet then
		ns.Print(string.format("Item scan %s: %d items saved%s. /reload or log out to write them to disk.",
			stopped and "stopped" or "finished", n,
			missing > 0 and string.format(", %d the server didn't answer (run /attsummary scanitems again to retry)", missing) or ""))
	end
	Notify()
end

-- WHAT: One step of the scan: retry timed-out requests, then record cached items and request uncached ones until
--       the per-tick limits are reached.
local function Step()
	if not scan then return end
	local now = GetTime()
	-- WHAT: Timed-out requests: try again (counts as a new request) or give up after TRIES.
	for id, f in pairs(scan.inflight) do
		if now - f.at > TIMEOUT then
			if Record(id) then scan.inflight[id] = nil; scan.done = scan.done + 1
			elseif f.tries >= TRIES then scan.inflight[id] = nil; scan.failed = scan.failed + 1; scan.done = scan.done + 1
			else f.tries = f.tries + 1; f.at = now; RequestItem(id) end
		end
	end
	local recorded, inflight = 0, 0
	for _ in pairs(scan.inflight) do inflight = inflight + 1 end
	while scan.pos <= #scan.queue and recorded < CACHED_PER_TICK do
		local id = scan.queue[scan.pos]
		if Record(id) then
			recorded = recorded + 1; scan.done = scan.done + 1
		elseif inflight < MAX_INFLIGHT then
			scan.inflight[id] = { at = now, tries = 1 }; inflight = inflight + 1
			RequestItem(id)
		else
			break   -- request window full: wait for answers before moving on
		end
		scan.pos = scan.pos + 1
	end
	-- WHAT: Progress in chat at every further 10%.
	local pct = scan.total > 0 and math.floor(scan.done * 100 / scan.total) or 100
	if pct >= scan.nextReport and pct < 100 then
		ns.Print(string.format("Item scan: %d%% (%d / %d)", pct, scan.done, scan.total))
		scan.nextReport = (math.floor(pct / 10) + 1) * 10
	end
	if scan.pos > #scan.queue and not next(scan.inflight) then Finish(false) else Notify() end
end

-- WHAT: Starts (or resumes) the scan. `full` forgets the saved items first.
-- WHY:  Resuming skips items already saved, so a stopped or interrupted scan (logout, /reload) picks up where it
--       left off, and a re-run after a game patch only fetches the new items.
local function Start(full)
	if scan then ns.Print("The item scan is already running. /attsummary scanitems stop to stop it."); return end
	local app = _G.AllTheThings
	local find = app and app.SearchForFieldContainer
	local ok, container = false, nil
	if find then ok, container = pcall(find, "itemID") end
	if not (ok and type(container) == "table") then
		ns.Print("ATT's item list isn't available yet. Wait for ATT to finish loading and try again.")
		return
	end
	local idb = ItemDB()
	if full then idb.items = {} end
	scan = { queue = {}, pos = 1, inflight = {}, groups = {}, done = 0, failed = 0, nextReport = 10 }
	-- WHAT: Wearable items only, decided from the instant info (no server request), each item once.
	for rawID, groups in pairs(container) do
		local id = tonumber(rawID) and math.floor(tonumber(rawID))
		if id and id > 0 and not scan.groups[id] then
			local equipLoc, _, classID = InfoInstant(id)
			if equipLoc and not SKIP_SLOTS[equipLoc] and KEEP_CLASS[classID] then
				scan.groups[id] = groups
				if not (idb.items[id] and idb.items[id].n) then scan.queue[#scan.queue + 1] = id end
			end
		end
	end
	-- WHAT: Item numbers in order. WHY: Steady, predictable progress, and items of one era load together.
	table.sort(scan.queue)
	scan.total = #scan.queue
	local known = 0
	for id in pairs(scan.groups) do if idb.items[id] and idb.items[id].n then known = known + 1 end end
	scan.known, scan.wearable = known, known + scan.total
	-- WHAT: Saved items get their collected state and source refreshed straight away (no server requests).
	RefreshCollected()
	for id, groups in pairs(scan.groups) do
		local it = idb.items[id]
		if it and it.n then it.from = SourceOf(groups) end
	end
	if scan.total == 0 then
		ns.Print(string.format("Item scan: all %d wearable items are already saved; collected state refreshed. " ..
			"/reload or log out to write it to disk.", known))
		Finish(false, true)
		return
	end
	ns.Print(string.format("Item scan started: %d wearable items to fetch%s. It runs in the background; " ..
		"/attsummary scanitems stop to stop (it resumes where it left off).", scan.total,
		known > 0 and string.format(" (%d already saved)", known) or ""))
	ticker = C_Timer.NewTicker(TICK, Step)
	Notify()
end

-- WHAT: Progress for the options window: { running, done, total, looks, scannedAt }.
--       Running: done = items saved so far (before this run + this run), total = every wearable item ATT knows.
--       Idle: done = items saved, total = the last finished scan's total (or done), looks = looks collected.
-- WHY:  The window's progress bar (AttGlobalSummary.lua). While running it is called every tick, so it uses the
--       scan's counters instead of counting thousands of saved items each time.
function ns.ItemScanProgress()
	if scan then return { running = true, done = scan.known + scan.done, total = scan.wearable } end
	local idb = AttGlobalSummary and AttGlobalSummary.itemDB
	local n, looks = 0, 0
	for _, it in pairs(idb and idb.items or {}) do n = n + 1; if it.k == 2 or it.k == 1 then looks = looks + 1 end end
	return { running = false, done = n, total = math.max(n, idb and idb.total or 0), looks = looks,
		scannedAt = idb and idb.scannedAt }
end

-- WHAT: Prints the scan's state.
local function Status()
	local idb = AttGlobalSummary and AttGlobalSummary.itemDB
	local n, collected = 0, 0
	for _, it in pairs(idb and idb.items or {}) do n = n + 1; if it.k == 2 or it.k == 1 then collected = collected + 1 end end
	if scan then
		ns.Print(string.format("Item scan running: %d / %d.", scan.done, scan.total))
	end
	ns.Print(string.format("Item database: %d items saved, %d looks collected%s.", n, collected,
		idb and idb.scannedAt and (", last full pass " .. date("%Y-%m-%d %H:%M", idb.scannedAt)) or ", never finished"))
end

-- WHAT: `/attsummary scanitems [stop|status|full]`, called from the main slash handler.
function ns.ScanItemsCommand(arg)
	arg = (arg or ""):lower()
	if arg == "stop" then
		if scan then Finish(true) else ns.Print("No item scan is running.") end
	elseif arg == "status" then
		Status()
	else
		Start(arg == "full")
	end
end

-- ---------------------------------------------------------------------------------------------
-- Events
-- ---------------------------------------------------------------------------------------------

local frame = CreateFrame("Frame")
frame:RegisterEvent("GET_ITEM_INFO_RECEIVED")
frame:RegisterEvent("PLAYER_LOGOUT")
frame:SetScript("OnEvent", function(_, event, id, success)
	if event == "GET_ITEM_INFO_RECEIVED" then
		-- WHAT: An answer to one of our requests: save it now and free its place in the request window.
		if scan and id and scan.inflight[id] then
			if Record(id) then
				scan.inflight[id] = nil; scan.done = scan.done + 1
			elseif success == false then
				-- WHAT: The server says the item doesn't exist: stop asking for it.
				scan.inflight[id] = nil; scan.failed = scan.failed + 1; scan.done = scan.done + 1
			end
		end
	elseif event == "PLAYER_LOGOUT" then
		-- WHAT: Collected state up to date in the file the dashboard reads. pcall: must never break logging out.
		pcall(RefreshCollected)
	end
end)
