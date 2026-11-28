--[[
Upgrades.lua — asks GearQuest which crafted items would upgrade the current character, and saves the list.

WHAT: A few seconds after login, and after any gear change or level-up, walks GearQuest's candidate list for every
      gear slot of this character, keeps the pieces a profession makes (GearQuest's craft data) that can be traded
      (not Bind on Pickup) and score above what is worn, and saves them to AttGlobalSummary.upgrades[character].
WHY:  The user has one crafter per profession and many alts. GearQuest knows each alt's best gear; this addon knows
      what each crafter can make. Saving GearQuest's crafted upgrades per alt lets the dashboard's Crafting page list
      "what to craft to make each alt better" and pre-fill the craft ticks that drive the mail list.

GearQuest functions used (read from GearQuestForever's own code; all optional — no GearQuest, no list):
  GQ.Data:GetSlotsForClass(classFile)        -> the slot names GearQuest hunts for this character
  GQ.Data:GetCandidatesForSlot(slot)         -> the entries GearQuest lists for the slot (class/level/spec filtered)
  GQ.Data:GearScoreUpgradeDelta(entry, slot) -> (gain over worn, compared?) — the number GearQuest's tooltip shows
  GQ.Log:CraftedProfession(entry) / CraftSkillNeeded(entry) / CraftBindsOnPickup(entry)
The scan runs during play, not at logout: equipped gear reads as empty at PLAYER_LOGOUT (step 1 check), and
GearScoreUpgradeDelta compares against the live equipped items.
]]

local _, ns = ...

-- WHAT: Delay after login / gear change before scanning.
-- WHY:  GearQuest builds its own lists just after login, and swapping several pieces fires many events; one scan
--       after things settle is enough. Kept short because the user swaps alts quickly.
local SCAN_DELAY = 3
-- WHAT: Most upgrades kept per slot (best gain first). WHY: The dashboard needs the best few, not GearQuest's whole list.
local PER_SLOT = 5

-- WHAT: Returns GearQuest's add-on table, or nil when it isn't loaded or lacks the functions used here.
-- WHY:  GearQuest is optional; a version without these functions must make this file do nothing rather than error.
local function GearQuest()
	local GQ = _G.GearQuest
	local D, L = GQ and GQ.Data, GQ and GQ.Log
	if not (D and L and D.GetSlotsForClass and D.GetCandidatesForSlot and D.GearScoreUpgradeDelta and L.CraftedProfession) then
		return nil
	end
	return GQ
end

-- WHAT: True while GearQuest is previewing another class, level or faction.
-- WHY:  Its lists then describe the previewed character; saving them would give this alt someone else's upgrades.
local function Previewing(GQ)
	local _, classFile = UnitClass("player")
	local ok, effClass = pcall(GQ.GetEffectiveClass, GQ)
	if ok and effClass and effClass ~= classFile then return true end
	local okL, effLevel = pcall(GQ.GetEffectiveLevel, GQ)
	if okL and effLevel and effLevel ~= UnitLevel("player") then return true end
	return false
end

-- WHAT: Builds this character's crafted-upgrade list from GearQuest. Returns the record, or nil if GearQuest is
--       missing or previewing.
-- WHY:  Each slot is wrapped in pcall so one failing lookup can't lose the rest of the list.
local function BuildUpgrades(GQ)
	local D, L = GQ.Data, GQ.Log
	local _, classFile = UnitClass("player")
	local okSlots, slots = pcall(D.GetSlotsForClass, D, classFile)
	if not okSlots or type(slots) ~= "table" then return nil end

	local items, errors = {}, 0
	for _, slot in ipairs(slots) do
		local ok, list = pcall(D.GetCandidatesForSlot, D, slot)
		if ok and type(list) == "table" then
			local found = {}
			for _, e in ipairs(list) do
				local okP, prof = pcall(L.CraftedProfession, L, e)
				-- WHAT: Only crafts with a named profession. WHY: GearQuest files a few odd items (e.g. "The 1 Ring") as
				--       profession sources with a blank profession; no crafter could ever make those.
				if okP and type(prof) == "string" and prof ~= "" and e.itemId then
					-- WHAT: Bind-on-pickup crafts can't be mailed from the crafter to the alt, so they're skipped.
					local okB, bop = pcall(L.CraftBindsOnPickup, L, e)
					if not (okB and bop) then
						local okD, gain, compared = pcall(D.GearScoreUpgradeDelta, D, e, slot)
						-- WHAT: Keep real upgrades (gain > 0) and pieces GearQuest couldn't compare (gain nil).
						-- WHY:  0 is "already wearing it"; negative is a downgrade. Unknown stays, shown as "?".
						if okD and (gain == nil or gain > 0) then
							local okS, skill = pcall(L.CraftSkillNeeded, L, e)
							found[#found + 1] = {
								slot = slot,
								item = e.itemId,
								prof = prof,
								skill = okS and skill or nil,
								-- WHAT: Two decimals. WHY: Low-level gains are tiny (0.04); one decimal saved real upgrades as 0.
								gain = gain and math.floor(gain * 100 + 0.5) / 100 or nil,
								empty = (gain ~= nil and compared == false) or nil, -- WHY: "fills an empty slot"
							}
						end
					end
				end
			end
			-- WHAT: Best gain first; unknown gains after known ones. Then keep the top PER_SLOT.
			table.sort(found, function(a, b)
				if (a.gain == nil) ~= (b.gain == nil) then return a.gain ~= nil end
				if a.gain and b.gain and a.gain ~= b.gain then return a.gain > b.gain end
				return a.item < b.item
			end)
			-- WHAT: The same item can be listed for one slot twice (level bands); keep its first (best) row.
			local seen, kept = {}, 0
			for _, u in ipairs(found) do
				if not seen[u.item] and kept < PER_SLOT then
					seen[u.item] = true
					kept = kept + 1
					items[#items + 1] = u
					if ns.NoteItemName then pcall(ns.NoteItemName, u.item) end
				end
			end
		else
			errors = errors + 1
		end
	end
	return { items = items, slots = #slots, errors = errors > 0 and errors or nil }
end

-- WHAT: Saves this character's upgrade list (with name, colour, level and time) into AttGlobalSummary.upgrades.
local function ScanUpgrades()
	local GQ = GearQuest()
	if not GQ or Previewing(GQ) then return end
	local started = debugprofilestop and debugprofilestop()
	local rec = BuildUpgrades(GQ)
	if not rec then return end
	local db = ns.InitDB()
	local _, classFile = UnitClass("player")
	rec.name = (GetUnitName and GetUnitName("player")) or UnitName("player")
	rec.classColor = ns.GetClassColorHex(classFile)
	rec.level = UnitLevel("player")
	-- WHAT: The class and the spec GearQuest is using (e.g. "fury", "holy", "bear").
	-- WHY:  The dashboard suggests elixirs by spec (user request): a holy paladin wants mana, a retribution one strength.
	rec.classFile = classFile
	local okSpec, spec = pcall(GQ.GetEffectiveSpec, GQ)
	rec.spec = okSpec and type(spec) == "string" and spec or nil
	rec.scanned = time()
	-- WHAT: How long the scan took, in ms. WHY: Lets a slow scan be spotted from the saved file without in-game tools.
	if started then rec.ms = math.floor(debugprofilestop() - started + 0.5) end
	db.upgrades[ns.GetCharacterKey()] = rec
end
ns.ScanUpgrades = ScanUpgrades

-- ---------------------------------------------------------------------------------------------
-- Events
-- ---------------------------------------------------------------------------------------------

-- WHAT: Event frame: rescan after login, gear changes, level-ups and spec changes.
local frame = CreateFrame("Frame")
for _, ev in ipairs({ "PLAYER_ENTERING_WORLD", "PLAYER_EQUIPMENT_CHANGED", "PLAYER_LEVEL_UP",
	"ACTIVE_TALENT_GROUP_CHANGED", "CHARACTER_POINTS_CHANGED" }) do
	pcall(frame.RegisterEvent, frame, ev)
end
-- WHAT: One pending scan at a time; a newer event pushes it back. WHY: Equipping a set fires one event per piece.
local token = 0
frame:SetScript("OnEvent", function()
	token = token + 1
	local mine = token
	C_Timer.After(SCAN_DELAY, function()
		if mine == token then pcall(ScanUpgrades) end
	end)
end)
