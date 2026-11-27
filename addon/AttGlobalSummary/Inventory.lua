--[[
Inventory.lua — remembers what each character carries (bags) and stores (bank), and the names of crafting materials.

WHAT: Saves item counts into AttGlobalSummary.inventory[charKey] = { name, classColor, bags = {[itemID] = n},
      bank = {[itemID] = n}, bagsAt, bankAt }, plus material names into AttGlobalSummary.itemNames[itemID].
WHY:  The crafting feature has to know who holds the materials: the bank alt mails them to the crafters, and the
      dashboard's Crafting page builds that mail list. The dashboard can't look item names up itself, so the names of
      materials are saved alongside.

When (verified on WoW: Forever 1.60.1, see .claude/memory/decisions.md 2026-11-27):
  - Bags read as EMPTY at logout, so they're saved during play: after login and whenever bags change.
  - The bank can only be listed while the bank window is open; it's saved then, and again on every change while open.
  - Bank = Enum.BagIndex.CharacterBankTab_1..9 (container 6 had 48 slots). Container -1 is the KEYRING on this client.
Ignored characters are included on purpose: the user's bank alt is ignored on the dashboard but holds the materials.
]]

local _, ns = ...

-- WHAT: Wait after the last bag event before re-reading. WHY: Looting/sorting fires bursts of BAG_UPDATE_DELAYED.
local SCAN_DELAY = 1

-- WHAT: The character's own bag containers: backpack + 4 bags (+ the reagent bag where the client has one).
local function BagContainers()
	local list = { 0, 1, 2, 3, 4 }
	if Enum and Enum.BagIndex and Enum.BagIndex.ReagentBag then list[#list + 1] = Enum.BagIndex.ReagentBag end
	return list
end

-- WHAT: The bank's containers on this client.
-- WHY:  Forever (and current Retail) number the character bank as tabs (Enum.BagIndex.CharacterBankTab_N); older
--       clients used BANK_CONTAINER plus bank bags after the bag slots. Account-wide (warband) tabs are left out: they
--       aren't one character's materials and had no slots on Forever.
local function BankContainers()
	local list = {}
	local idx = Enum and Enum.BagIndex
	for i = 1, 9 do
		local id = idx and idx["CharacterBankTab_" .. i]
		if id then list[#list + 1] = id end
	end
	if #list == 0 and BANK_CONTAINER then
		list[1] = BANK_CONTAINER
		for i = (NUM_BAG_SLOTS or 4) + 1, (NUM_BAG_SLOTS or 4) + (NUM_BANKBAGSLOTS or 0) do list[#list + 1] = i end
	end
	return list
end

-- WHAT: Totals every item in the given containers: { [itemID] = count }.
-- WHY:  The crafting math only needs "how many of X", not which slot holds them.
local function CountContainers(containers)
	local C = C_Container
	local counts, slots = {}, 0
	for _, bag in ipairs(containers) do
		local okN, n = pcall(C.GetContainerNumSlots, bag)
		n = okN and n or 0
		slots = slots + n
		for slot = 1, n do
			local okI, info = pcall(C.GetContainerItemInfo, bag, slot)
			if okI and type(info) == "table" and info.itemID then
				counts[info.itemID] = (counts[info.itemID] or 0) + (info.stackCount or 1)
			end
		end
	end
	return counts, slots
end

-- WHAT: The current character's inventory record, created with its display name and colour on first use.
-- WHY:  The bank alt may never have a dashboard save (it's ignored), so the record carries its own name.
local function Record()
	local db = ns.InitDB()
	db.inventory = db.inventory or {}
	local key = ns.GetCharacterKey()
	local r = db.inventory[key] or {}
	db.inventory[key] = r
	local _, classFile = UnitClass("player")
	r.name = (GetUnitName and GetUnitName("player")) or UnitName("player")
	r.classColor = ns.GetClassColorHex(classFile)
	return r
end

-- WHAT: Saves the bags. A read with zero slots is ignored.
-- WHY:  Zero slots means the bags aren't loaded (as at logout); saving it would wipe the real contents.
local function ScanBags()
	local counts, slots = CountContainers(BagContainers())
	if slots == 0 then return end
	local r = Record()
	r.bags, r.bagsAt = counts, time()
end

local bankOpen = false
-- WHAT: Saves the bank, only while it's open (and only if it reports slots, for the same reason as the bags).
local function ScanBank()
	if not bankOpen then return end
	local counts, slots = CountContainers(BankContainers())
	if slots == 0 then return end
	local r = Record()
	r.bank, r.bankAt = counts, time()
end

-- ---------------------------------------------------------------------------------------------
-- Item names (for the dashboard)
-- ---------------------------------------------------------------------------------------------

-- WHAT: Item IDs whose name was requested from the server and hasn't arrived yet.
local pendingNames = {}

-- WHAT: Saves an item's name, asking the game to load it first if it isn't cached yet.
-- WHY:  Names arrive asynchronously for items this session hasn't seen; GET_ITEM_INFO_RECEIVED completes them.
function ns.NoteItemName(itemID)
	if type(itemID) ~= "number" then return end
	local db = ns.InitDB()
	db.itemNames = db.itemNames or {}
	if db.itemNames[itemID] then return end
	local name = (C_Item and C_Item.GetItemNameByID and C_Item.GetItemNameByID(itemID)) or (GetItemInfo and GetItemInfo(itemID))
	if type(name) == "string" and name ~= "" then
		db.itemNames[itemID] = name
	else
		pendingNames[itemID] = true
		if C_Item and C_Item.RequestLoadItemDataByID then pcall(C_Item.RequestLoadItemDataByID, itemID) end
	end
end

-- WHAT: An item's display name for the tooltip: saved name, else the game's, else "item <id>".
function ns.ItemName(itemID)
	local db = ns.InitDB()
	local saved = db.itemNames and db.itemNames[itemID]
	if saved then return saved end
	local name = (C_Item and C_Item.GetItemNameByID and C_Item.GetItemNameByID(itemID)) or (GetItemInfo and GetItemInfo(itemID))
	return (type(name) == "string" and name ~= "") and name or ("item " .. itemID)
end

-- ---------------------------------------------------------------------------------------------
-- Who holds what (used by the tooltip in Crafting.lua)
-- ---------------------------------------------------------------------------------------------

-- WHAT: How many of an item one character has, bags + bank. WHY: Either place counts as "has it" for crafting.
function ns.HeldBy(key, itemID)
	local inv = ns.InitDB().inventory
	local r = inv and inv[key]
	if not r then return 0 end
	return ((r.bags and r.bags[itemID]) or 0) + ((r.bank and r.bank[itemID]) or 0)
end

-- WHAT: Every character holding an item: list of { key, name, color, count }, largest stack first.
function ns.Holders(itemID)
	local list = {}
	for key, r in pairs(ns.InitDB().inventory or {}) do
		local n = ns.HeldBy(key, itemID)
		if n > 0 then list[#list + 1] = { key = key, name = r.name or key, color = r.classColor, count = n } end
	end
	table.sort(list, function(a, b) return a.count > b.count end)
	return list
end

-- ---------------------------------------------------------------------------------------------
-- Events
-- ---------------------------------------------------------------------------------------------

local frame = CreateFrame("Frame")
-- NOTE: Registering an event the client lacks raises an error, so each is guarded.
for _, ev in ipairs({ "PLAYER_ENTERING_WORLD", "BAG_UPDATE_DELAYED", "BANKFRAME_OPENED", "BANKFRAME_CLOSED",
	"PLAYERBANKSLOTS_CHANGED", "GET_ITEM_INFO_RECEIVED" }) do
	pcall(frame.RegisterEvent, frame, ev)
end
local scanPending = false
-- WHAT: One bag (and, if open, bank) read after a burst of events. Errors are contained.
local function ScheduleScan()
	if scanPending then return end
	scanPending = true
	C_Timer.After(SCAN_DELAY, function()
		scanPending = false
		pcall(ScanBags)
		pcall(ScanBank)
	end)
end
frame:SetScript("OnEvent", function(_, event, arg1)
	if event == "BANKFRAME_OPENED" then
		bankOpen = true
		ScheduleScan()
	elseif event == "BANKFRAME_CLOSED" then
		-- WHAT: Stop bank reads once it's closed. WHY: The bank's containers read as empty away from it.
		bankOpen = false
	elseif event == "GET_ITEM_INFO_RECEIVED" then
		-- WHAT: A requested material name has loaded: save it.
		if arg1 and pendingNames[arg1] then pendingNames[arg1] = nil; pcall(ns.NoteItemName, arg1) end
	else
		ScheduleScan()
	end
end)
