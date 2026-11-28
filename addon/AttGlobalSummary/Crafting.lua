--[[
Crafting.lua — remembers what each of the account's crafters can make, and says so in item tooltips.

WHAT: When a profession window opens, saves that character's learned recipes (output item, amount made, materials)
      and skill into AttGlobalSummary.crafters. Any item tooltip, on any character, then gets a line such as
      "Craftable: Some Crafter (Blacksmithing)", or why no crafter can make it yet (recipe not learned, skill too low,
      nobody has the profession) when GearQuest's recipe table knows the item is crafted.
WHY:  The user levels many alts and has one crafter per profession. While picking gear (e.g. in GearQuest) on an alt,
      they couldn't tell whether one of their own crafters can make it. The saved recipes also feed the dashboard's
      Crafting page (materials to mail from the bank alt), which is built on this data.

APIs (verified on WoW: Forever 1.60.1 by a one-time check, see .claude/memory/decisions.md 2026-11-27):
  C_TradeSkillUI.GetBaseProfessionInfo()   -> professionName / professionID / skillLevel / maxSkillLevel
  C_TradeSkillUI.GetAllRecipeIDs()          -> every recipe of the profession, mostly unlearned (filter .learned)
  C_TradeSkillUI.GetRecipeInfo(id)          -> .learned, .name
  C_TradeSkillUI.GetRecipeSchematic(id, false) -> outputItemID, quantityMin, reagentSlotSchematics[i]
                                                  (.required, .quantityRequired, .reagents[1].itemID)
  TooltipDataProcessor.AddTooltipPostCall(Enum.TooltipDataType.Item, fn) -> item tooltip hook
  _G.GearQuest.CraftSkills[itemID]          -> { profession = "...", skill = N } (optional; GearQuest's own data)
The classic GetTradeSkill* / GetCraft* functions don't exist on Forever, so only the modern API is used.
]]

local _, ns = ...

-- WHAT: How long to wait after the last recipe-list event before scanning.
-- WHY:  Opening a window fires several list updates in a row; one scan after they settle is enough (a full pass over
--       471 recipes took 18 ms, so the scan itself needs no spreading over frames).
local SCAN_DELAY = 0.5

-- WHAT: Colour codes for the tooltip line. WHY: Blue label like the addon's chat prefix; grey for the "why not" detail.
local LABEL = "|cff66ccff"
local GREY = "|cffaaaaaa"
local RESET = "|r"

-- ---------------------------------------------------------------------------------------------
-- Recipe scan
-- ---------------------------------------------------------------------------------------------

-- WHAT: Recipes waiting for their item's data (itemID -> list of recipe tables), filled on GET_ITEM_INFO_RECEIVED.
local pendingReq = {}

-- WHAT: Stores the level needed to use the recipe's item (r.req), or asks the game to load it and fills it in later.
-- WHY:  The dashboard suggests the best elixir/potion an alt can use; that needs each item's required level, which
--       GetItemInfo only answers once the item is cached.
-- NOTE: `noRetry` (from the item-data event) stops a never-loading item from being requested again and again.
local function FillRequiredLevel(r, noRetry)
	local getInfo = (C_Item and C_Item.GetItemInfo) or GetItemInfo
	if not getInfo then return end
	local ok, name, _, _, itemLevel, minLevel = pcall(getInfo, r.item)
	if ok and name and minLevel then
		r.req = minLevel
		-- WHAT: Item level too. WHY: Bandages have no required level; item level is what ranks Heavy Linen over Linen.
		r.ilvl = itemLevel
	elseif not noRetry then
		local list = pendingReq[r.item] or {}
		list[#list + 1] = r
		pendingReq[r.item] = list
		if C_Item and C_Item.RequestLoadItemDataByID then pcall(C_Item.RequestLoadItemDataByID, r.item) end
	end
end

-- WHAT: Reads one recipe's output item, amount made and required materials.
-- WHY:  Optional slots (e.g. "finishing" reagents) aren't needed to craft, so only required slots count as materials.
--       Enchants have no output item; they're kept (item = nil) so the dashboard can still list them later.
local function ReadRecipe(recipeID, info)
	local ok, s = pcall(C_TradeSkillUI.GetRecipeSchematic, recipeID, false)
	if not ok or type(s) ~= "table" then return nil end
	local mats = {}
	for _, slot in ipairs(s.reagentSlotSchematics or {}) do
		local reagent = slot.reagents and slot.reagents[1]
		-- WHAT: reagents[1] is the base material; later entries are alternatives of other qualities (Retail only).
		if slot.required and reagent and reagent.itemID then
			mats[#mats + 1] = { reagent.itemID, slot.quantityRequired or 1 }
		end
	end
	local out = s.outputItemID
	local r = { item = (out and out > 0) and out or nil, qty = s.quantityMin or 1, mats = mats, name = info.name }
	if r.item then
		FillRequiredLevel(r)
		-- WHAT: The item's category (classID / subClassID; 0 / 5 is Food & Drink). Answered instantly, no cache needed.
		-- WHY:  The dashboard suggests food per alt and must tell food from other Cooking results (e.g. Basic Campfire).
		local instant = (C_Item and C_Item.GetItemInfoInstant) or GetItemInfoInstant
		if instant then
			local ok, _, _, _, _, _, classID, subClassID = pcall(instant, r.item)
			if ok then r.cls, r.sub = classID, subClassID end
		end
	end
	return r
end

-- WHAT: Saves the open profession window's learned recipes and skill for the current character.
-- WHY:  Replaces that profession's entry wholesale, so a recipe the character no longer has (e.g. after dropping and
--       relearning a profession) can't linger. Skips other players' linked professions and NPC crafting windows,
--       which would otherwise be saved as if this character knew them.
local function ScanOpenProfession()
	local TS = C_TradeSkillUI
	if not TS or not TS.GetAllRecipeIDs then return end
	if TS.IsTradeSkillLinked and TS.IsTradeSkillLinked() then return end
	if TS.IsNPCCrafting and TS.IsNPCCrafting() then return end
	local okBase, base = pcall(TS.GetBaseProfessionInfo)
	-- WHAT: An empty name means the window's data isn't ready yet. WHY: Seen once in the check; the next list update
	--       event retries.
	if not okBase or type(base) ~= "table" or not base.professionName or base.professionName == "" then return end

	local okIds, ids = pcall(TS.GetAllRecipeIDs)
	if not okIds or type(ids) ~= "table" then return end
	local recipes, count = {}, 0
	for _, id in ipairs(ids) do
		local okInfo, info = pcall(TS.GetRecipeInfo, id)
		if okInfo and type(info) == "table" and info.learned then
			local r = ReadRecipe(id, info)
			if r then
				recipes[id] = r
				count = count + 1
				-- WHAT: Save each material's name (Inventory.lua). WHY: The dashboard's mail list shows names, not IDs.
				if ns.NoteItemName then for _, m in ipairs(r.mats) do pcall(ns.NoteItemName, m[1]) end end
			end
		end
	end
	-- WHAT: A window that lists recipes but none learned is still loading (every profession starts with some).
	-- WHY:  Saving it would wipe the character's real recipes until the next scan.
	if count == 0 and #ids > 0 then return end

	local db = ns.InitDB()
	local key = ns.GetCharacterKey()
	local _, classFile = UnitClass("player")
	local c = db.crafters[key] or {}
	db.crafters[key] = c
	-- WHAT: Who this crafter is, stored with the recipes. WHY: A crafter may never have had a dashboard save
	--       (or be ignored), so the tooltip can't rely on db.characters for its name and colour.
	c.name = (GetUnitName and GetUnitName("player")) or UnitName("player")
	c.classColor = ns.GetClassColorHex(classFile)
	c.professions = c.professions or {}
	local previous = c.professions[base.professionName]
	c.professions[base.professionName] = {
		id = base.professionID,
		skill = base.skillLevel,
		max = base.maxSkillLevel,
		scanned = time(),
		count = count,
		recipes = recipes,
	}
	ns.craftIndex = nil
	-- WHAT: Confirm once per window opening (announcedProfession is cleared on TRADE_SKILL_SHOW), and again whenever
	--       the recipe count changes while it's open.
	-- WHY:  Printing only on a count change left a re-opened window silent, which looked like "nothing is recording"
	--       (incident-009). Once per opening still keeps the many list-update events from spamming chat.
	if not previous or previous.count ~= count then
		ns.Print(("Saved %d %s recipes for %s."):format(count, base.professionName, c.name))
	elseif ns.announcedProfession ~= base.professionName then
		ns.Print(("%s: %d recipes saved for %s (no change)."):format(base.professionName, count, c.name))
	end
	ns.announcedProfession = base.professionName
end

-- WHAT: Keeps saved skill levels current without opening the profession window.
-- WHY:  Skill rises while crafting or from trainers; the tooltip's "skill too low" check should use today's value.
--       Only professions already scanned are touched: their recipe list still needs a window visit.
local function RefreshSkills()
	if not GetProfessions or not GetProfessionInfo then return end
	local db = ns.InitDB()
	local c = db.crafters[ns.GetCharacterKey()]
	if not c or not c.professions then return end
	local okP, a, b, c3, d, e = pcall(GetProfessions)
	if not okP then return end
	for _, index in pairs({ a, b, c3, d, e }) do
		local okI, name, _, rank, maxRank = pcall(GetProfessionInfo, index)
		local p = okI and name and c.professions[name]
		if p then p.skill, p.max = rank, maxRank end
	end
end

-- ---------------------------------------------------------------------------------------------
-- Tooltip line
-- ---------------------------------------------------------------------------------------------

-- WHAT: Builds (once, and again after each scan) an index: output item ID -> list of { key, profession, recipe }.
-- WHY:  Tooltips appear constantly; looking an item up must not walk every crafter's recipes each time.
local function CraftIndex()
	if ns.craftIndex then return ns.craftIndex end
	local index = {}
	for key, c in pairs(ns.InitDB().crafters) do
		for prof, p in pairs(c.professions or {}) do
			for _, r in pairs(p.recipes or {}) do
				if r.item then
					index[r.item] = index[r.item] or {}
					table.insert(index[r.item], { key = key, prof = prof, recipe = r })
				end
			end
		end
	end
	ns.craftIndex = index
	return index
end

-- WHAT: A crafter's name in its class colour. WHY: Matches how the dashboard and options window show characters.
local function CrafterName(key)
	local c = ns.InitDB().crafters[key]
	local name = (c and c.name) or key
	return (c and c.classColor) and ("|cff" .. c.classColor .. name .. RESET) or name
end

-- WHAT: Characters whose bags were never seen, and ignored characters (bank alts) whose bank was never seen.
-- WHY:  incident-008: never claim "missing" when part of the account simply hasn't been counted yet. Ignored
--       characters stand in for bank alts: the user's bank alt is the ignored one, and its bank is where materials live.
local function UncountedNames()
	local db = ns.InitDB()
	local inv = db.inventory or {}
	local names, seen = {}, {}
	local function add(key, label)
		if seen[key] then return end
		seen[key] = true
		names[#names + 1] = label
	end
	local known = {}
	for key, e in pairs(db.characters or {}) do known[key] = e.name or key end
	for key, c in pairs(db.crafters or {}) do known[key] = known[key] or c.name or key end
	for key, n in pairs(db.ignored or {}) do known[key] = known[key] or (type(n) == "string" and n) or key end
	for key, name in pairs(known) do
		if not inv[key] then add(key, name .. "'s bags")
		elseif db.ignored and db.ignored[key] and not inv[key].bankAt then add(key, name .. "'s bank") end
	end
	table.sort(names)
	return names
end

-- WHAT: The materials line for a recipe the crafter knows: has them / they're on other characters / what's missing.
-- WHY:  Tells the user at a glance whether to just craft, mail materials first (and from whom), or gather/buy more.
--       Nothing is shown until at least one character's inventory has been saved.
local function MaterialsLine(crafterKey, recipe)
	if not (ns.HeldBy and recipe and recipe.mats and #recipe.mats > 0) then return nil end
	if not next(ns.InitDB().inventory or {}) then return nil end
	local missing, from, fromSeen, crafterHasAll = {}, {}, {}, true
	for _, m in ipairs(recipe.mats) do
		local id, need = m[1], m[2]
		local short = need - ns.HeldBy(crafterKey, id)
		if short > 0 then
			crafterHasAll = false
			-- WHAT: Cover the shortfall from other characters, largest stack first; name each one used.
			for _, h in ipairs(ns.Holders(id)) do
				if short <= 0 then break end
				if h.key ~= crafterKey then
					short = short - h.count
					if not fromSeen[h.key] then
						fromSeen[h.key] = true
						from[#from + 1] = h.color and ("|cff" .. h.color .. h.name .. RESET) or h.name
					end
				end
			end
			if short > 0 then missing[#missing + 1] = short .. " " .. ns.ItemName(id) end
		end
	end
	local prefix = "   " .. LABEL .. "Materials: " .. RESET
	if crafterHasAll then return prefix .. GREY .. "the crafter has them" .. RESET end
	if #missing == 0 then return prefix .. GREY .. "on " .. RESET .. table.concat(from, ", ") end
	local text = prefix .. GREY .. "missing " .. table.concat(missing, ", ") .. RESET
	local unseen = UncountedNames()
	if #unseen > 0 then
		-- WHAT: Name up to two uncounted places. WHY: Keeps the tooltip short while saying the count may be incomplete.
		local shown = { unseen[1], unseen[2] }
		text = text .. GREY .. " (not counted yet: " .. table.concat(shown, ", ") .. (#unseen > 2 and ", …" or "") .. ")" .. RESET
	end
	return text
end

-- WHAT: The tooltip text for an item, or nil when the item isn't crafted (or nothing is known about it).
-- WHY:  First: who already knows the recipe. Otherwise, if GearQuest's table says the item is crafted, why none of the
--       user's crafters can make it yet, so they know whether to buy the recipe, level the skill, or look elsewhere.
local function CraftLine(itemID)
	local known = CraftIndex()[itemID]
	if known then
		local names = {}
		for _, k in ipairs(known) do names[#names + 1] = CrafterName(k.key) .. GREY .. " (" .. k.prof .. ")" .. RESET end
		-- WHAT: Materials for the first listed crafter. WHY: Same recipe either way; one line keeps the tooltip short.
		return LABEL .. "Craftable: " .. RESET .. table.concat(names, ", "), MaterialsLine(known[1].key, known[1].recipe)
	end
	local GQ = _G.GearQuest
	local need = GQ and type(GQ.CraftSkills) == "table" and GQ.CraftSkills[itemID]
	if type(need) ~= "table" or type(need.profession) ~= "string" then return nil end
	local prof, skill = need.profession, tonumber(need.skill) or 1
	-- WHAT: The user's best crafter of that profession, by skill. WHY: The one closest to being able to make it.
	local bestKey, bestSkill
	for key, c in pairs(ns.InitDB().crafters) do
		local p = c.professions and c.professions[prof]
		if p and (not bestSkill or (p.skill or 0) > bestSkill) then bestKey, bestSkill = key, p.skill or 0 end
	end
	if not bestKey then
		-- WHAT: No scanned crafter has the profession; check the dashboard data (db.characters[key].professions, from
		--       the logout scan) for a character that has it but whose profession window hasn't been opened yet.
		-- WHY:  User report: on an alt, Leatherworking/Tailoring items said "none of your crafters has it" although
		--       one of their characters had Leatherworking; its recipes simply weren't saved yet. Say what to do instead.
		local unscannedName, unscannedRank
		for _, entry in pairs(ns.InitDB().characters or {}) do
			for _, row in pairs(entry.professions or {}) do
				if row.name == prof and (not unscannedRank or (row.rank or 0) > unscannedRank) then
					local name = entry.name or "?"
					unscannedName = entry.classColor and ("|cff" .. entry.classColor .. name .. RESET) or name
					unscannedRank = row.rank or 0
				end
			end
		end
		if unscannedName then
			return LABEL .. "Crafted: " .. RESET .. unscannedName .. GREY .. " has " .. prof .. " " .. unscannedRank ..
				" (needs " .. skill .. "): open its " .. prof .. " window once to save its recipes" .. RESET
		end
		return LABEL .. "Crafted: " .. RESET .. GREY .. prof .. " " .. skill .. ", none of your characters has it" .. RESET
	end
	if bestSkill >= skill then
		return LABEL .. "Crafted: " .. RESET .. CrafterName(bestKey) .. GREY .. " could learn it (" .. prof .. " " .. skill .. ")" .. RESET
	end
	return LABEL .. "Crafted: " .. RESET .. CrafterName(bestKey) .. GREY .. " needs " .. prof .. " " .. skill ..
		" (has " .. bestSkill .. ")" .. RESET
end

-- WHAT: Adds the crafting line to item tooltips.
-- WHY:  The modern tooltip hook (verified on Forever) covers bags, GearQuest's lists, quest rewards and chat links
--       alike. Errors are swallowed so a bad item can never break the game's tooltips.
local function OnItemTooltip(tooltip, data)
	if ns.InitDB().config.craftTooltip == false then return end
	local itemID = data and data.id
	if type(itemID) ~= "number" or not tooltip.AddLine then return end
	local ok, line, mats = pcall(CraftLine, itemID)
	if ok and line then
		tooltip:AddLine(line, 1, 1, 1, true)
		if mats then tooltip:AddLine(mats, 1, 1, 1, true) end
	end
end

if TooltipDataProcessor and TooltipDataProcessor.AddTooltipPostCall and Enum and Enum.TooltipDataType then
	TooltipDataProcessor.AddTooltipPostCall(Enum.TooltipDataType.Item, OnItemTooltip)
end

-- ---------------------------------------------------------------------------------------------
-- Chat summary (/attsummary crafters)
-- ---------------------------------------------------------------------------------------------

-- WHAT: Prints every saved crafter with its professions, skill and recipe count.
-- WHY:  An in-game way to confirm what the tooltip knows (and spot a profession whose window was never opened).
function ns.PrintCrafters()
	local any = false
	for key, c in pairs(ns.InitDB().crafters) do
		local parts = {}
		for prof, p in pairs(c.professions or {}) do
			parts[#parts + 1] = ("%s %s/%s: %d recipes"):format(prof, tostring(p.skill), tostring(p.max), p.count or 0)
		end
		table.sort(parts)
		ns.Print(CrafterName(key) .. ": " .. table.concat(parts, "; "))
		any = true
	end
	if not any then ns.Print("No recipes saved yet. Open a profession window on each crafter.") end
end

-- ---------------------------------------------------------------------------------------------
-- Events
-- ---------------------------------------------------------------------------------------------

-- WHAT: Event frame for the recipe scan and skill refresh.
local frame = CreateFrame("Frame")
-- NOTE: Registering an event the client lacks raises an error, so each is guarded.
for _, ev in ipairs({ "TRADE_SKILL_SHOW", "TRADE_SKILL_LIST_UPDATE", "PLAYER_ENTERING_WORLD", "SKILL_LINES_CHANGED",
	"GET_ITEM_INFO_RECEIVED" }) do
	pcall(frame.RegisterEvent, frame, ev)
end
local scanPending = false
frame:SetScript("OnEvent", function(_, event, itemID)
	-- WHAT: An item's data arrived: fill in the required level of the recipes waiting for it (FillRequiredLevel).
	if event == "GET_ITEM_INFO_RECEIVED" then
		local list = itemID and pendingReq[itemID]
		if list then
			pendingReq[itemID] = nil
			for _, r in ipairs(list) do pcall(FillRequiredLevel, r, true) end
		end
		return
	end
	-- WHAT: A new window opening forgets which profession was last confirmed. WHY: So each opening prints one line.
	if event == "TRADE_SKILL_SHOW" then ns.announcedProfession = nil end
	if event == "TRADE_SKILL_SHOW" or event == "TRADE_SKILL_LIST_UPDATE" then
		-- WHAT: One scan after a burst of list events (see SCAN_DELAY). Errors are contained so they can't break the window.
		if not scanPending then
			scanPending = true
			C_Timer.After(SCAN_DELAY, function()
				scanPending = false
				pcall(ScanOpenProfession)
			end)
		end
	else
		-- WHAT: Login / skill change: refresh saved skill levels a moment later (profession data loads just after login).
		C_Timer.After(2, function() pcall(RefreshSkills) end)
	end
end)
