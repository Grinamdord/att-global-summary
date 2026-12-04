--[[
GlobalAltHelper — companion addon for AllTheThings (ATT).

WHAT: For the logged-in character, exports ATT completion (progress / total / percent) for:
        - overall (ATT Main List total)
        - every zone in ATT's Zones category (continents, zones, sub-zones)
        - every dungeon / raid in ATT's Instances category
        - every profession the character knows
        - the zone the character is standing in at scan time
      into the GlobalAltHelper SavedVariable, keyed by "Name-Realm".
WHY:  ATT only shows these numbers one window at a time for the current character. Exporting them per
      character lets the web dashboard build a Characters x Zones/Instances/Professions matrix with no manual
      data entry; because ATT computes the numbers, they follow every ATT database update automatically.

How: one call to ATT's own TopLevelUpdateGroup on the Main List root recomputes progress/total for the whole
     database under the current character's filters; we then read the numbers off the zone/instance/
     profession groups. Every zone is exported for every character, whether or not they've been there.

ATT internals used (verified against ATT 5.4.19, identical files in _retail_ and _forever_):
  _G.AllTheThings                          -> ATT's private `app` table (src/base.lua)
  app:GetWindow("Prime", true).data        -> Main List root; falls back to app:GetDatabaseRoot()
  root.g[i].RootCategory                   -> "Zones" / "Instances" / "Professions" (AllTheThings.lua OnDataCached)
  app.TopLevelUpdateGroup(group)           -> recomputes progress/total honoring character filters (DataHandling.lua)
  group.mapID+key=="mapID", group.instanceID/isRaid/expansionID, group.professionID -> row identity
  app.CurrentCharacter.Professions / .ActiveSkills + app.SkillDB.SkillToSpell -> known professions
  app.CurrentMapID                         -> the map ATT considers "current"
  app.Runners.costs / app.UpdateRunner     -> ATT background work; manual scans wait until both are idle

When: the scan runs on PLAYER_LOGOUT (logout, exit, character switch, /reload) — the only moments WoW writes
      SavedVariables — so the file always holds numbers from the end of the session. The minimap button /
      `/gah save` reloads the UI to trigger that on demand.
]]

-- WHAT: Capture this addon's folder name and its private namespace table from the varargs WoW passes to every file.
-- WHY:  The name lets ADDON_LOADED recognise our own load event. The namespace (`ns`) is shared only by this addon's
--       files, so Crafting.lua can reuse InitDB / GetCharacterKey without making them globals.
local ADDON_NAME, ns = ...

-- WHAT: Version of the SavedVariables layout written below.
-- WHY:  The dashboard can branch on this; bumped to 2 when zones switched from a configured list to "all zones".
local SCHEMA_VERSION = 2

-- WHAT: Module-local state.
-- WHY:  pendingScan remembers a manual scan requested in combat. Local (not a global) so it can't collide with other
--       addons.
local pendingScan = nil

-- WHAT: State for waiting on ATT's background calculation before a scan starts.
-- WHY:  waitingForATT blocks duplicate scans while a wait timer is pending; the cap guarantees an export happens
--       even if ATT's runner never reports idle.
local waitingForATT = false
local waitedSeconds = 0
local MAX_WAIT_SECONDS = 120

-- ---------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------

-- WHAT: Prints a prefixed message to the default chat frame.
-- WHY:  Keeps all addon output visually identifiable.
local function Print(msg)
	DEFAULT_CHAT_FRAME:AddMessage("|cff66ccffAlt Helper:|r " .. tostring(msg))
end

-- WHAT: Converts progress/total to a percentage TRUNCATED (not rounded) to two decimals, capped at 100 (0 when total is 0).
-- WHY:  Matches what ATT displays: Color.lua GetNumberWithZeros cuts the string after the "Precision" decimals
--       (default 2) and GetProgressColorText caps at 100%. Rounding showed e.g. 83.12 where ATT shows 83.11 (128/154).
--       The tiny epsilon absorbs float error (e.g. 0.29 * 10000 = 2899.9999...) that would otherwise truncate one too low;
--       ATT avoids that because tostring() prints 14 significant digits.
local function Percent(progress, total)
	if not total or total <= 0 then return 0 end
	local ratio = math.min(1, (progress or 0) / total)
	return math.floor(ratio * 10000 + 1e-7) / 100
end

-- WHAT: Strips WoW color/escape codes ("|cffRRGGBB", "|r") from a display string.
-- WHY:  ATT group names are often pre-colored for its UI; the dashboard wants plain text.
local function CleanText(text)
	if type(text) ~= "string" then return nil end
	return (text:gsub("|c%x%x%x%x%x%x%x%x", ""):gsub("|r", ""))
end

-- WHAT: Builds the "Name-Realm" key for the current character.
-- WHY:  The same name can exist on several realms; UnitFullName's realm can be nil very early in login,
--       so fall back to the normalized realm name (no spaces), matching WoW's own Name-Realm convention.
local function GetCharacterKey()
	local name, realm = UnitFullName("player")
	if not realm or realm == "" then
		realm = (GetNormalizedRealmName and GetNormalizedRealmName()) or (GetRealmName() or ""):gsub("%s", "")
	end
	return name .. "-" .. realm
end

-- WHAT: Builds the { name, progress, total, percent } record the dashboard consumes.
-- WHY:  One shape for every row type keeps the dashboard parser simple.
local function MakeRecord(name, group)
	local progress, total = group.progress or 0, group.total or 0
	return { name = name, progress = progress, total = total, percent = Percent(progress, total) }
end

-- WHAT: Best display name for an ATT group, falling back to a generic label.
-- WHY:  Some groups only resolve .name lazily or carry colored .text; never export an empty name.
local function GroupName(group, fallback)
	return CleanText(group.name) or CleanText(group.text) or fallback
end

-- ---------------------------------------------------------------------------------------------
-- SavedVariables
-- ---------------------------------------------------------------------------------------------

-- WHAT: Ensures the GlobalAltHelper SavedVariable exists with its config/characters tables.
-- WHY:  WoW restores SavedVariables before ADDON_LOADED; first-ever load gets nil and must be seeded.
local function InitDB()
	GlobalAltHelper = GlobalAltHelper or {}
	local db = GlobalAltHelper
	db.schemaVersion = SCHEMA_VERSION
	db.config = db.config or {}
	-- WHAT: Drop the obsolete configured zone list from schema 1.
	-- WHY:  Zones are now always "all zones in ATT"; a stale list would only confuse anyone reading the file.
	db.config.zones = nil
	-- WHAT: Drop the result of the removed /gah check diagnostic.
	-- WHY:  It described the abandoned Mini List method and would only mislead the dashboard or a reader.
	db.check = nil
	if db.config.autoScan == nil then
		-- WHAT: Recalculate-on-logout defaults to on (config key kept as `autoScan` for existing files).
		-- WHY:  The point is "no manual steps": logging out of each alt refreshes its column.
		db.config.autoScan = true
	end
	db.characters = db.characters or {}
	-- WHAT: Characters excluded from scanning/export, keyed by character key ("Name-Realm") => display name.
	-- WHY:  User has a bank alt that should never appear on the dashboard or pay the logout scan cost.
	db.ignored = db.ignored or {}
	-- WHAT: Progress history per character key: a list of daily snapshots (see RecordHistory).
	-- WHY:  Kept outside `characters` because each save replaces the character entry wholesale; history must survive.
	db.history = db.history or {}
	-- WHAT: Known recipes per crafting character, keyed by character key (see Crafting.lua).
	-- WHY:  Kept outside `characters` because each logout scan replaces the character entry wholesale, while recipes
	--       are only re-read when a profession window opens.
	db.crafters = db.crafters or {}
	-- WHAT: Bag/bank item counts per character, and material names (see Inventory.lua).
	-- WHY:  The crafting tooltip and the dashboard's mail list need to know who holds which materials.
	db.inventory = db.inventory or {}
	db.itemNames = db.itemNames or {}
	-- WHAT: GearQuest's crafted-gear upgrades per character (see Upgrades.lua).
	-- WHY:  Feeds the dashboard's "Upgrades for alts" list; kept outside `characters` for the same reason as crafters.
	db.upgrades = db.upgrades or {}
	return db
end

-- ---------------------------------------------------------------------------------------------
-- ATT data collection
-- ---------------------------------------------------------------------------------------------

-- WHAT: Checks that the ATT functions/data this addon relies on exist.
-- WHY:  ATT refactors internals often; a clear message beats a Lua error mid-scan.
local function ValidateATT(app)
	if not app then return false, "AllTheThings is not loaded." end
	if type(app.TopLevelUpdateGroup) ~= "function" then
		return false, "ATT API changed: app.TopLevelUpdateGroup is missing. GlobalAltHelper needs an update."
	end
	if not (app.GetWindow or app.GetDatabaseRoot) then
		return false, "ATT API changed: cannot find the Main List root. GlobalAltHelper needs an update."
	end
	return true
end

-- WHAT: Finds a top-level ATT database category by the key ATT assigned it (e.g. "Zones").
-- WHY:  ATT tags each root category with RootCategory = <categories key>; stable across flavors,
--       unlike header IDs or localized names.
local function FindCategory(root, key)
	local g = root and root.g
	if not g then return nil end
	for i = 1, #g do
		if g[i].RootCategory == key then return g[i] end
	end
end

-- WHAT: True if the group is an ATT Map object (not just a header that happens to carry a mapID field).
-- WHY:  Headers like the Zones category itself have mapID set for map-pin purposes; only real Map objects
--       (key == "mapID") are zone rows.
local function IsMapGroup(group)
	return group.mapID and group.key == "mapID"
end

-- WHAT: Recursively collects every map group under the Zones category.
-- WHY:  ATT's layout is Zones > continent map > zone map > sub-zone map (verified in Standard and Vanilla DBs).
--       We record each map's continent, parent and level so the dashboard can group or collapse rows. Non-map
--       groups (headers such as "Achievements", "Quests") are walked through but not recorded.
--       Note: a parent's total already includes its children's totals.
local LEVELS = { "continent", "zone", "subzone" }

-- WHAT: Converts an ATT "added with patch" value (awp, e.g. 100002 = 10.0.2) to an expansion number + name.
-- WHY:  ATT's Zones tree is grouped by continent, not expansion. Every continent and many zones carry awp
--       (e.g. Azuremyst Isle = 20003 although it sits on Kalimdor), so floor(awp / 10000) gives the expansion a
--       zone was introduced in. Names come from WoW's localized EXPANSION_NAME<n-1> globals when available.
local function ExpansionFromAWP(awp)
	awp = tonumber(awp)
	if not awp or awp <= 0 then return nil, nil end
	local exp = math.floor(awp / 10000)
	return exp, _G["EXPANSION_NAME" .. (exp - 1)] or ("Expansion " .. exp)
end

local function CollectZones(node, out, depth, continentID, parentMapID, inheritedAWP)
	local g = node.g
	if not g then return end
	for i = 1, #g do
		local child = g[i]
		if IsMapGroup(child) then
			-- WHAT: Use the map's own awp, else the nearest ancestor map's.
			-- WHY:  Zones without awp were added with their continent (e.g. original Kalimdor zones = Classic).
			--       rawget first (data field on the object); then normal lookup in case ATT exposes it via metatable.
			local awp = rawget(child, "awp") or child.awp or inheritedAWP
			local expansionID, expansionName = ExpansionFromAWP(awp)
			out[#out + 1] = {
				group = child,
				level = LEVELS[depth + 1] or "subzone",
				continentID = continentID or child.mapID,
				parentMapID = parentMapID,
				expansionID = expansionID,
				expansionName = expansionName,
			}
			CollectZones(child, out, depth + 1, continentID or child.mapID, child.mapID, awp)
		elseif not child.instanceID then
			-- WHAT: Descend through headers but not into instances listed under a zone.
			-- WHY:  Instances are exported from the Instances category; recording them here would duplicate rows.
			CollectZones(child, out, depth, continentID, parentMapID, inheritedAWP)
		end
	end
end

-- WHAT: Recommended level range for a map/instance as (min, max), or nil.
-- WHY:  User wants a level column to sort by. ATT's own `lvl` field is rare (0 of _forever_'s zones, 7 of 32 instances),
--       so the game's C_Map.GetMapLevels(uiMapID) is the main source; ATT's lvl (number or {min, max}) is used when the
--       game reports nothing. Zero/absent values mean "unknown" and are dropped.
local function LevelsFromATT(group)
	local lvl = rawget(group, "lvl")
	if type(lvl) == "number" and lvl > 0 then return lvl, lvl end
	if type(lvl) == "table" and tonumber(lvl[1]) then return tonumber(lvl[1]), tonumber(lvl[2]) or tonumber(lvl[1]) end
end
local function LevelsFromMap(mapID)
	if not (mapID and C_Map and C_Map.GetMapLevels) then return nil end
	local ok, minLevel, maxLevel = pcall(C_Map.GetMapLevels, mapID)
	if ok and minLevel and minLevel > 0 then return minLevel, (maxLevel and maxLevel > 0) and maxLevel or minLevel end
end
local function GetLevels(group, mapID)
	local minLevel, maxLevel = LevelsFromMap(mapID)
	if minLevel then return minLevel, maxLevel end
	return LevelsFromATT(group)
end

-- WHAT: Best available name for an instance group.
-- WHY:  For some instances (e.g. two _forever_ raids, IDs 78789/78790) ATT has no name and shows "Map ID #???".
--       Fallbacks, in order: ATT's name → the game's Encounter Journal (where that API exists) → the name of the first
--       achievement listed under the instance (each of those raids has one) → "Instance <id>".
local function FindFirstAchievementID(group, depth)
	if depth > 3 or not group.g then return nil end
	for i = 1, #group.g do
		local child = group.g[i]
		if child.achievementID then return child.achievementID end
		local found = FindFirstAchievementID(child, depth + 1)
		if found then return found end
	end
end
local function InstanceName(group)
	local name = GroupName(group)
	if name and not name:find("%?%?%?") then return name end
	if EJ_GetInstanceInfo then
		local ok, ejName = pcall(EJ_GetInstanceInfo, group.instanceID)
		if ok and type(ejName) == "string" and ejName ~= "" then return ejName end
	end
	local achID = FindFirstAchievementID(group, 0)
	if achID and GetAchievementInfo then
		local _, achName = GetAchievementInfo(achID)
		if achName and achName ~= "" then return achName end
	end
	return "Instance " .. group.instanceID
end

-- WHAT: Recursively collects every instance group under the Instances category, remembering its expansion.
-- WHY:  The layout is Instances > Expansion (expansionID) > Instance (instanceID). We stop at an instance so
--       nested difficulty/encounter groups aren't mistaken for separate instances.
local function CollectInstances(node, out, expansionID, expansionName)
	local g = node.g
	if not g then return end
	for i = 1, #g do
		local child = g[i]
		if child.instanceID then
			out[#out + 1] = { group = child, expansionID = expansionID, expansionName = expansionName }
		else
			local expID, expName = expansionID, expansionName
			if child.expansionID then
				expID, expName = child.expansionID, GroupName(child)
			end
			CollectInstances(child, out, expID, expName)
		end
	end
end

-- WHAT: Returns true if the current character knows the given profession skill line.
-- WHY:  ATT tracks this differently per flavor: Retail uses CurrentCharacter.Professions[skillID] = true,
--       Classic-style flavors use CurrentCharacter.ActiveSkills[spellID] via SkillDB.SkillToSpell
--       (ATT Quests.lua / Filter.lua). Checking both covers Retail and _forever_.
local function KnowsProfession(app, skillID)
	local char = app.CurrentCharacter
	if not char then return false end
	if char.Professions and char.Professions[skillID] then return true end
	local spellID = app.SkillDB and app.SkillDB.SkillToSpell and app.SkillDB.SkillToSpell[skillID]
	return (spellID and char.ActiveSkills and char.ActiveSkills[spellID]) and true or false
end

-- WHAT: Skill line IDs of secondary professions (Cooking, Fishing, First Aid, Archaeology); everything else is primary.
-- WHY:  The dashboard shows Primary 1 / Primary 2 rows plus one row per secondary profession, so each profession
--       record carries kind = "primary" | "secondary".
local SECONDARY_PROFESSIONS = { [185] = true, [356] = true, [129] = true, [794] = true }

-- WHAT: Returns a { [skillLineID] = { rank, maxRank } } table for the current character's professions.
-- WHY:  The dashboard shows "Mining 145/300". Two sources, because flavors differ:
--       - Retail-style API: GetProfessions() + GetProfessionInfo(index) returns skillLevel, maxSkillLevel, skillLine.
--       - Classic-style: ATT's own CurrentCharacter.ActiveSkills[spellID] = { rank, maxRank } (ATT Quests.lua),
--         looked up per profession via SkillDB.SkillToSpell[skillID] in GetProfessionRank below.
local function GetRetailProfessionRanks()
	local ranks = {}
	if not (GetProfessions and GetProfessionInfo) then return ranks end
	-- WHAT: GetProfessions returns up to 5 indices with possible nil gaps (prof1, prof2, archaeology, fishing, cooking).
	-- WHY:  select("#") + explicit indexing keeps the nil gaps from truncating the list like ipairs would.
	local list = { GetProfessions() }
	for i = 1, 5 do
		local index = list[i]
		if index then
			local _, _, skillLevel, maxSkillLevel, _, _, skillLine = GetProfessionInfo(index)
			if skillLine then ranks[skillLine] = { skillLevel, maxSkillLevel } end
		end
	end
	return ranks
end

-- WHAT: Last non-empty profession-rank table seen this session.
-- WHY:  The profession API returns nothing once logout has started, and the scan now runs at logout (in-game data:
--       every character scanned at logout lost its levels). Refreshed shortly after login and whenever a skill
--       changes (SKILL_LINES_CHANGED), then used by the logout scan.
local professionRankCache = {}
local function RefreshProfessionRankCache()
	local ok, ranks = pcall(GetRetailProfessionRanks)
	if ok and ranks and next(ranks) then professionRankCache = ranks end
end

-- WHAT: Rank / max rank for one profession, from the Retail table or ATT's Classic ActiveSkills cache.
-- WHY:  Returns nil, nil when neither source knows it, so the dashboard just omits the level.
local function GetProfessionRank(app, skillID, retailRanks)
	local r = retailRanks[skillID]
	if r then return r[1], r[2] end
	local char = app.CurrentCharacter
	local spellID = app.SkillDB and app.SkillDB.SkillToSpell and app.SkillDB.SkillToSpell[skillID]
	local skill = spellID and char and char.ActiveSkills and char.ActiveSkills[spellID]
	if type(skill) == "table" then return skill[1], skill[2] end
end

-- WHAT: Finds which exported zone row the player is in, walking up Blizzard's map parents if needed.
-- WHY:  The player is often in a micro-map (cave, city district) that ATT doesn't list separately; the nearest
--       listed ancestor is the zone whose % the player cares about.
local function ResolveCurrentZone(app, zones)
	local mapID = (app.CurrentMapID and app.CurrentMapID ~= 0 and app.CurrentMapID) or C_Map.GetBestMapForUnit("player")
	local guard = 0
	while mapID and mapID ~= 0 and guard < 10 do
		if zones[mapID] then return mapID end
		local info = C_Map.GetMapInfo(mapID)
		mapID = info and info.parentMapID
		guard = guard + 1
	end
end

-- WHAT: One full-database pass producing overall %, every zone %, every dungeon/raid %, and known-profession %.
-- WHY:  TopLevelUpdateGroup over the Main List root computes progress/total for every group in ATT at once,
--       so all rows come from a single update and match ATT's Main List exactly.
--       NOTE: this can hitch the client briefly (~1s) on Retail's large database.
local function ScanDatabase(app)
	local prime = app.GetWindow and app:GetWindow("Prime", true)
	local root = (prime and prime.data) or (app.GetDatabaseRoot and app:GetDatabaseRoot())
	if not root then return nil, "ATT database root not available yet." end

	local zoneEntries, instanceEntries, professionGroups = {}, {}, {}
	local zonesCat = FindCategory(root, "Zones")
	if zonesCat then CollectZones(zonesCat, zoneEntries, 0) end
	local instancesCat = FindCategory(root, "Instances")
	if instancesCat then CollectInstances(instancesCat, instanceEntries) end
	local professionsCat = FindCategory(root, "Professions")
	for _, child in ipairs((professionsCat and professionsCat.g) or {}) do
		-- WHAT: Keep only professions this character has learned.
		-- WHY:  Per the requirement; unlearned professions would just be 0% noise.
		if child.professionID and KnowsProfession(app, child.professionID) then
			professionGroups[#professionGroups + 1] = child
		end
	end

	-- WHAT: Zero the counters on every group we're about to read.
	-- WHY:  ATT's UpdateGroup only writes progress/total on groups that pass the character's filters; a filtered-out
	--       group (e.g. other-faction zone content) would otherwise keep stale numbers from an earlier pass.
	--       After zeroing, total == 0 reliably means "nothing collectible for this character".
	for _, e in ipairs(zoneEntries) do e.group.progress, e.group.total = 0, 0 end
	for _, e in ipairs(instanceEntries) do e.group.progress, e.group.total = 0, 0 end
	for _, g in ipairs(professionGroups) do g.progress, g.total = 0, 0 end

	local ok, err = pcall(app.TopLevelUpdateGroup, root)
	if not ok then return nil, "Database update failed: " .. tostring(err) end

	-- WHAT: Zones keyed by UiMapID. Every zone is exported (even total 0) so all characters share identical rows.
	-- WHY:  The user wants every zone listed for every character; the first occurrence wins if ATT lists a
	--       map twice (e.g. a shared city listed under two parents).
	local zones = {}
	for _, e in ipairs(zoneEntries) do
		local group = e.group
		if not zones[group.mapID] then
			local record = MakeRecord(GroupName(group, "Map " .. group.mapID), group)
			record.level = e.level
			record.continentID = e.continentID
			record.parentMapID = e.parentMapID
			-- WHAT: Expansion the zone was introduced in (Retail grouping); continentID covers continent grouping.
			-- WHY:  The dashboard offers "group by continent" or "group by expansion" without re-deriving either.
			record.expansionID = e.expansionID
			record.expansion = e.expansionName
			-- WHAT: Recommended level range (sortable in the dashboard).
			record.levelMin, record.levelMax = GetLevels(group, group.mapID)
			zones[group.mapID] = record
		end
	end

	-- WHAT: Instances keyed by instanceID, skipping ones with nothing collectible for this character.
	-- WHY:  ATT lists ~600 instances in Retail; dropping zero-total ones keeps the file small and the dashboard
	--       renders a missing cell as "n/a".
	local instances = {}
	for _, e in ipairs(instanceEntries) do
		local group = e.group
		if (group.total or 0) > 0 and not instances[group.instanceID] then
			local record = MakeRecord(InstanceName(group), group)
			record.type = group.isRaid and "raid" or "dungeon"
			-- WHAT: Recommended level: game map levels for the instance's first map (ATT `maps` field), else ATT's lvl.
			-- WHY:  Instances are keyed by instanceID, not a map; ATT lists the instance's UiMapIDs in `maps`.
			local maps = group.maps
			record.levelMin, record.levelMax = GetLevels(group, type(maps) == "table" and maps[1] or group.mapID)
			record.expansionID = e.expansionID
			record.expansion = e.expansionName
			instances[group.instanceID] = record
		end
	end

	-- WHAT: Known professions keyed by skill line ID.
	-- WHY:  Numeric IDs are locale-independent so rows merge cleanly across characters.
	local professions = {}
	-- WHAT: Live ranks if the API answers, else the session cache (logout), else the previously exported rank.
	-- WHY:  At logout the API is empty; the cache covers that, and the old value covers a cache that never filled.
	RefreshProfessionRankCache()
	local retailRanks = professionRankCache
	local previous = InitDB().characters[GetCharacterKey()]
	local previousProfs = previous and previous.professions or {}
	for _, group in ipairs(professionGroups) do
		local skillID = group.professionID
		local record = MakeRecord(GroupName(group, "Profession " .. skillID), group)
		-- WHAT: Primary/secondary flag and skill level ("145/300") for the dashboard's profession rows.
		-- WHY:  See SECONDARY_PROFESSIONS and GetProfessionRank.
		record.kind = SECONDARY_PROFESSIONS[skillID] and "secondary" or "primary"
		record.rank, record.maxRank = GetProfessionRank(app, skillID, retailRanks)
		local old = previousProfs[skillID]
		if record.rank == nil and old and old.rank ~= nil then record.rank, record.maxRank = old.rank, old.maxRank end
		professions[skillID] = record
	end

	return {
		global = MakeRecord(nil, root),
		zones = zones,
		instances = instances,
		professions = professions,
	}
end

-- ---------------------------------------------------------------------------------------------
-- Scan
-- ---------------------------------------------------------------------------------------------

-- WHAT: Returns true while ATT is still running background work that changes collection totals.
-- WHY:  After login/settings changes ATT recalculates "costs" on its private "costs" Runner over many frames; cost
--       results set isCost on groups, and UpdateGroup counts isCost groups even when otherwise filtered. Scanning
--       before it finishes gives timing-dependent numbers.
--       app.UpdateRunner carries window refreshes. Every Runner registers itself in app.Runners (lib/Runner.lua).
local function IsATTBusy(app)
	local runners = app.Runners
	local costs = runners and runners.costs
	if costs and costs.IsRunning and costs.IsRunning() then return true end
	local update = app.UpdateRunner
	if update and update.IsRunning and update.IsRunning() then return true end
	return false
end

-- WHAT: Returns the class colour as "RRGGBB" from the game's own class colour table.
-- WHY:  The dashboard colours character headers by class; reading it in game guarantees the exact colour WoW uses
--       (C_ClassColor on modern clients, RAID_CLASS_COLORS everywhere) instead of a hand-copied list.
local function GetClassColorHex(classFile)
	local c = (C_ClassColor and C_ClassColor.GetClassColor and C_ClassColor.GetClassColor(classFile))
		or (RAID_CLASS_COLORS and RAID_CLASS_COLORS[classFile])
	if not c then return nil end
	return string.format("%02x%02x%02x", math.floor(c.r * 255 + 0.5), math.floor(c.g * 255 + 0.5), math.floor(c.b * 255 + 0.5))
end

-- WHAT: Gold and guild as last seen during this session.
-- WHY:  At logout the game reports 0 money and no guild (in-game check: every character exported 0 copper although
--       all carry silver/copper). Captured shortly after login, on every PLAYER_MONEY and guild update, then used by
--       the logout scan.
local sessionStats = {}

-- WHAT: Average item level of equipped gear, computed from each equipped item's level.
-- WHY:  GetAverageItemLevel doesn't exist on _forever_ (the export never had an item level). Slots 1-18 except shirt (4);
--       tabard (19) excluded. A two-handed weapon counts twice when the off-hand slot is empty (the usual convention).
--       Returns nil if any equipped item's level isn't available yet (item data still loading); the next refresh
--       (equipment change / login timer) retries.
local function ComputeEquippedItemLevel()
	if not GetInventoryItemLink then return nil end
	local sum, count = 0, 0
	local function levelOf(link)
		if GetDetailedItemLevelInfo then
			local lvl = GetDetailedItemLevelInfo(link)
			if lvl then return lvl end
		end
		local _, _, _, lvl = GetItemInfo(link)
		return lvl
	end
	for slot = 1, 18 do
		if slot ~= 4 then
			local link = GetInventoryItemLink("player", slot)
			if link then
				local lvl = levelOf(link)
				if not lvl then return nil end
				sum, count = sum + lvl, count + 1
				-- WHAT: Two-hander with empty off-hand counts twice.
				if slot == 16 and not GetInventoryItemLink("player", 17) then
					local equipLoc = select(9, GetItemInfo(link))
					if equipLoc == "INVTYPE_2HWEAPON" then sum, count = sum + lvl, count + 1 end
				end
			end
		end
	end
	if count == 0 then return nil end
	return math.floor(sum / count * 10 + 0.5) / 10
end

-- WHAT: XP into the level, XP needed for the level, rested bonus XP, and whether in an inn/city.
-- WHY:  Rested XP on the dashboard (user request). Kept from the session like gold, in case the logout readings
--       are empty; UnitXPMax > 0 is the sign the values are real. Separate from RefreshSessionStats because XP events
--       fire on every kill and shouldn't recompute item level each time.
-- WHAT: Remembers the highest character level seen this session (from UnitLevel or PLAYER_LEVEL_UP's new level).
-- WHY:  Verified in the export: a Priest levelled 1→6 was saved as level 1 while its XP bar (3600 to next) was level
--       6's, so UnitLevel can report a stale value at logout. A level never goes down, so the session's highest wins.
local function NoteLevel(level)
	level = tonumber(level)
	if level and level > 0 and level > (sessionStats.level or 0) then sessionStats.level = level end
end

-- WHAT: The level to save: the higher of UnitLevel right now and the highest seen this session.
local function PlayerLevel()
	NoteLevel(UnitLevel("player"))
	return sessionStats.level or UnitLevel("player")
end

local function RefreshXP()
	NoteLevel(UnitLevel("player"))
	local xpMax = UnitXPMax and UnitXPMax("player")
	if xpMax and xpMax > 0 then
		sessionStats.xp = UnitXP("player")
		sessionStats.xpMax = xpMax
		sessionStats.rested = GetXPExhaustion and GetXPExhaustion() or 0
	end
	if IsResting then sessionStats.resting = IsResting() and true or false end
end

local function RefreshSessionStats()
	local money = GetMoney and GetMoney()
	if money and money > 0 then sessionStats.gold = money end
	-- WHAT: Accept a genuine 0 once the session has seen real money data change (spent everything).
	if money == 0 and sessionStats.moneyEventSeen then sessionStats.gold = 0 end
	local guild = GetGuildInfo and GetGuildInfo("player")
	if guild and guild ~= "" then sessionStats.guild = guild end
	local ok, ilvl = pcall(ComputeEquippedItemLevel)
	if ok and ilvl then sessionStats.itemLevel = ilvl end
	-- WHAT: The item in each equipped slot (slot number -> item ID), kept only when at least one slot reads.
	-- WHY:  For the dashboard's 3D viewer (sets shown over the character's own gear). At logout the game no longer
	--       reports equipped items (the first real save came out empty), so it is read during play like gold/guild.
	local gear = {}
	for slot = 1, 19 do
		local id = GetInventoryItemID("player", slot)
		if id then gear[slot] = id end
	end
	if next(gear) then sessionStats.equipped = gear end
	RefreshXP()
end

-- WHAT: Cheap per-character stats shown when hovering a character in the dashboard.
-- WHY:  Requested "hover stuff": gold, where they are, guild, deaths, item level. All are plain API reads (no ATT
--       database work). Gold/guild prefer the session values above because the logout readings are empty.
local function CollectStats(app)
	local stats = {
		gold = sessionStats.gold or (GetMoney and GetMoney() or nil), -- copper
		zone = GetRealZoneText and GetRealZoneText() or nil,            -- where they are / logged out
		subzone = GetSubZoneText and GetSubZoneText() or nil,
		guild = sessionStats.guild or (GetGuildInfo and GetGuildInfo("player") or nil),
		lastSeen = time(),
	}
	-- WHAT: XP and rested state at logout (live values if valid, else the last session reading).
	-- WHY:  The dashboard estimates rested XP built up since logout: faster in an inn/city (`resting`) than outside.
	--       `maxLevel` lets it skip characters that can't gain XP.
	RefreshXP()
	stats.xp, stats.xpMax, stats.rested, stats.resting = sessionStats.xp, sessionStats.xpMax, sessionStats.rested, sessionStats.resting
	stats.maxLevel = GetMaxLevelForPlayerExpansion and GetMaxLevelForPlayerExpansion()
		or (GetMaxPlayerLevel and GetMaxPlayerLevel()) or nil
	-- WHAT: Deaths as counted by ATT for this character.
	-- WHY:  ATT already tracks it (Classes/Deaths.lua); no reason to count again.
	local char = app and app.CurrentCharacter
	if char and char.Deaths then stats.deaths = char.Deaths end
	-- WHAT: Average item level (overall, equipped), when this client supports it.
	-- WHY:  GetAverageItemLevel doesn't exist on every flavor; guard rather than assume.
	if GetAverageItemLevel then
		local overall, equipped = GetAverageItemLevel()
		if overall and overall > 0 then
			stats.itemLevel = math.floor(overall * 10 + 0.5) / 10
			stats.itemLevelEquipped = equipped and math.floor(equipped * 10 + 0.5) / 10 or nil
		end
	end
	-- WHAT: Otherwise use the self-computed equipped item level from this session.
	-- WHY:  _forever_ has no GetAverageItemLevel; see ComputeEquippedItemLevel.
	if not stats.itemLevel and sessionStats.itemLevel then
		stats.itemLevel = sessionStats.itemLevel
		stats.itemLevelEquipped = sessionStats.itemLevel
	end
	return stats
end

-- ---------------------------------------------------------------------------------------------
-- Progress history
-- ---------------------------------------------------------------------------------------------

-- WHAT: Section letter per result table, used as the key prefix inside a snapshot's `rows`.
-- WHY:  One short letter keeps the SavedVariables file small; the dashboard maps it back (z/i/p).
local HISTORY_SECTIONS = { zones = "z", instances = "i", professions = "p" }

-- WHAT: Copies {progress,total} of every row of a result into { z = {[id]={p,t}}, i = ..., p = ... }.
-- WHY:  Full baseline for a character's very first snapshot, so later per-row changes have a starting value.
local function AllRows(result)
	local rows = {}
	for section, letter in pairs(HISTORY_SECTIONS) do
		local out = {}
		for id, rec in pairs(result[section] or {}) do out[id] = { rec.progress or 0, rec.total or 0 } end
		rows[letter] = out
	end
	return rows
end

-- WHAT: Rows whose progress or total differ between the previous character entry and the new result.
-- WHY:  Most days only a handful of rows change; storing only those keeps years of history small (WoW loads the
--       whole file at every login).
local function ChangedRows(previous, result, into)
	for section, letter in pairs(HISTORY_SECTIONS) do
		local old = previous[section] or {}
		local out = into[letter] or {}
		for id, rec in pairs(result[section] or {}) do
			local o = old[id]
			local p, t = rec.progress or 0, rec.total or 0
			if not o or (o.progress or 0) ~= p or (o.total or 0) ~= t then out[id] = { p, t } end
		end
		into[letter] = out
	end
	return into
end

-- WHAT: Appends a snapshot for the character at every save: time, overall collected/total, and the rows that changed
--       since the previous save (empty when nothing changed).
-- WHY:  Progress over time (hover card, trend line, History chart). The user asked for a point for every save, even
--       when the numbers didn't change. An unchanged save stores only ts/d/p/t (an empty `rows`), so it stays small.
--       Counts (not just %) are stored so ATT adding content (total grows, % drops) isn't mistaken for lost progress.
--       Must run before the character entry is replaced, because the diff is taken against that old entry.
local function RecordHistory(db, key, result)
	local list = db.history[key] or {}
	db.history[key] = list
	local previous = db.characters[key]
	local p, t = result.global.progress or 0, result.global.total or 0
	local rows
	if #list == 0 or not previous then
		-- WHAT: First snapshot (or the entry was forgotten): store every row as the baseline.
		rows = AllRows(result)
	else
		rows = ChangedRows(previous, result, {})
		-- WHAT: Drop empty sections so an unchanged save is just { ts, d, p, t, rows = {} }.
		-- WHY:  Every save is now recorded (user request); keeping no-change entries tiny limits file growth.
		for letter, section in pairs(rows) do if not next(section) then rows[letter] = nil end end
	end
	-- WHAT: `d` (local date) is kept alongside `ts` for readability of the file; the dashboard uses `ts`.
	list[#list + 1] = { ts = time(), d = date("%Y-%m-%d"), p = p, t = t, rows = rows }
end

-- ---------------------------------------------------------------------------------------------
-- Staleness signals
-- ---------------------------------------------------------------------------------------------

-- WHAT: ATT "AccountWide:<setting>" names mapped to the ATTAccountWideData table that holds those collections.
-- WHY:  Only categories ATT counts account-wide can change a character's numbers while it isn't played; ATT stores
--       some other categories account-wide too (e.g. Quests) for Account Mode, so the setting decides, not the table.
local ACCOUNT_WIDE_TABLES = {
	Transmog = "Sources", Recipes = "Spells", Mounts = "Mounts", BattlePets = "BattlePets", Toys = "Toys",
	Titles = "Titles", Heirlooms = "HeirloomRanks", Illusions = "Illusions", Achievements = "Achievements",
	Reputations = "Factions", Quests = "Quests", Exploration = "Exploration", FlightPaths = "FlightPaths",
}

-- WHAT: Number of things collected account-wide right now, over the categories ATT treats as account-wide.
-- WHY:  The dashboard flags a character as "needs a login" when the account's count has grown since that character's
--       last save: something collected on another character may have raised its %. Returns nil if ATT's data or
--       settings can't be read (the dashboard then simply doesn't use this signal).
local function CountAccountWide(app)
	local data = _G.ATTAccountWideData
	local settings = app and app.Settings
	-- WHAT: ATT's effective flags: settings.AccountWide[thing] (includes forced/Account-Mode overrides) and
	--       settings.Collectibles[thing] (whether the category is tracked at all; untracked ones never affect %).
	local wide, tracked = settings and settings.AccountWide, settings and settings.Collectibles
	if type(data) ~= "table" or type(wide) ~= "table" then return nil end
	local n = 0
	for thing, tableName in pairs(ACCOUNT_WIDE_TABLES) do
		local t = data[tableName]
		local isTracked = type(tracked) ~= "table" or tracked[thing] ~= false
		if wide[thing] and isTracked and type(t) == "table" then
			for _, v in pairs(t) do if v and v ~= 0 then n = n + 1 end end
		end
	end
	return n
end

-- WHAT: ATT's version string, e.g. "5.4.19".
-- WHY:  Stored per character so the dashboard can flag characters scanned before an ATT update (totals may differ).
local function GetATTVersion()
	return (C_AddOns and C_AddOns.GetAddOnMetadata and C_AddOns.GetAddOnMetadata("AllTheThings", "Version"))
		or (GetAddOnMetadata and GetAddOnMetadata("AllTheThings", "Version"))
end

-- ---------------------------------------------------------------------------------------------
-- Account-wide collection log (who does a new collection affect?)
-- ---------------------------------------------------------------------------------------------

-- WHAT: The ATT search field each ATTAccountWideData table is keyed by (first match wins).
-- WHY:  Used to find the collected Thing in ATT's database and read who can use it (armour/weapon type, class, race,
--       faction, profession). A Thing that can't be found is logged without requirements (= affects everyone).
local THING_SEARCH_FIELDS = {
	Sources = { "sourceID" }, Spells = { "spellID" }, Mounts = { "spellID", "mountID" }, BattlePets = { "speciesID" },
	Toys = { "toyID", "itemID" }, Titles = { "titleID" }, HeirloomRanks = { "itemID" }, Illusions = { "illusionID" },
	Achievements = { "achievementID" }, Factions = { "factionID" }, Quests = { "questID" },
	Exploration = { "explorationID" }, FlightPaths = { "flightpathID" },
}

-- WHAT: Most entries one session may log individually; beyond it the session is logged as one "bulk" entry.
-- WHY:  ATT can add hundreds of entries at once (first login after an ATT update, a collection refresh). Listing them
--       would bloat the file; a bulk entry conservatively counts for every character instead.
local LOG_SESSION_CAP = 300
-- WHAT: Most entries kept in the file. WHY: An alt that's never played again would otherwise make the log grow forever.
local LOG_TOTAL_CAP = 3000

-- WHAT: Keys present in each ATTAccountWideData table when this addon loaded (filled at ADDON_LOADED).
-- WHY:  WoW restores ATT's SavedVariable before our ADDON_LOADED (ATT is a dependency) and ATT only touches it at
--       PLAYER_LOGIN, so this is exactly what was on disk: the diff at logout is what this session added.
local sessionBaseline
-- WHAT: The save timestamp chosen at PLAYER_LOGOUT (nil before). WHY: Shared by the log and WriteCharacter.
local logoutTime

-- WHAT: Copies the key sets of the account-wide tables we might log.
local function SnapshotAccountWide()
	local data = _G.ATTAccountWideData
	if type(data) ~= "table" then return nil end
	local snap = {}
	for _, tableName in pairs(ACCOUNT_WIDE_TABLES) do
		local set = {}
		local t = data[tableName]
		if type(t) == "table" then
			for id, v in pairs(t) do if v and v ~= 0 then set[id] = true end end
		end
		snap[tableName] = set
	end
	return snap
end

-- WHAT: Plain copy of a numeric array field (ATT's `c` class list, `races` race list), or nil.
-- WHY:  ATT's tables may carry metatables; the SavedVariable should hold plain numbers only.
local function CopyIDList(list)
	if type(list) ~= "table" then return nil end
	local out = {}
	for i = 1, #list do if type(list[i]) == "number" then out[#out + 1] = list[i] end end
	return #out > 0 and out or nil
end

-- WHAT: Who can use a collected Thing, from ATT's own fields:
--         f / loc = ATT filter IDs (armour or weapon type / equip slot), c = class IDs, races = race IDs,
--         r = faction ID, sk = required profession skill ID.
-- WHY:  These are the fields ATT's own per-character filters check (src/Modules/Filter.lua: FilterID, Class, Race,
--       RequireSkill). Class/race/faction/profession limits are often set on a parent (a class header, a
--       profession), so the parent chain is walked for those; f/loc are the Thing's own.
local function ThingRequirements(app, tableName, id)
	local obj
	for _, field in ipairs(THING_SEARCH_FIELDS[tableName] or {}) do
		obj = app.SearchForObject(field, id, "field") or app.SearchForObject(field, id)
		if obj then break end
	end
	if not obj then return {} end
	local req = { f = obj.f, loc = obj.loc }
	local g, depth = obj, 0
	while g and depth < 40 do
		if req.c == nil then
			req.c = CopyIDList(g.c)
			-- WHAT: A class header (ATT `cl()` group) limits everything under it to that class.
			if req.c == nil and g.key == "classID" and type(g.classID) == "number" then req.c = { math.floor(g.classID) } end
		end
		if req.races == nil then req.races = CopyIDList(g.races) end
		if req.r == nil and type(g.r) == "number" then req.r = g.r end
		if req.sk == nil and type(g.requireSkill) == "number" then req.sk = g.requireSkill end
		g = g.sourceParent or g.parent
		depth = depth + 1
	end
	return req
end

-- WHAT: Appends what this session collected account-wide to db.awLog, then trims entries no character still needs.
-- WHY:  The dashboard flags an alt only for new collections it can actually use. Runs at every logout, even for ignored
--       characters (a bank alt can still learn a mount). `now` is shared with the character's lastUpdated so the
--       collecting character never counts its own collections against itself.
local function LogAccountWide(db, app, now)
	if not sessionBaseline or not (app and app.SearchForObject) then return end
	local current = SnapshotAccountWide()
	if not current then return end
	local settings = app.Settings
	local wide, tracked = settings and settings.AccountWide, settings and settings.Collectibles
	if type(wide) ~= "table" then return end

	local log = db.awLog or { start = now, entries = {} }
	db.awLog = log
	local new = {}
	for thing, tableName in pairs(ACCOUNT_WIDE_TABLES) do
		-- WHAT: Same rule as CountAccountWide: only categories ATT counts account-wide and tracks at all.
		if wide[thing] and (type(tracked) ~= "table" or tracked[thing] ~= false) then
			local before = sessionBaseline[tableName] or {}
			for id in pairs(current[tableName] or {}) do
				if not before[id] then new[#new + 1] = { thing = thing, tableName = tableName, id = id } end
			end
		end
	end
	if #new > LOG_SESSION_CAP then
		log.entries[#log.entries + 1] = { ts = now, bulk = #new }
	else
		for _, n in ipairs(new) do
			local ok, req = pcall(ThingRequirements, app, n.tableName, n.id)
			local e = ok and req or {}
			e.ts, e.k, e.id = now, n.thing, n.id
			log.entries[#log.entries + 1] = e
		end
	end
	-- WHAT: Re-baseline so a second call in the same session (shouldn't happen) can't log the same items twice.
	sessionBaseline = current

	-- WHAT: Drop entries every character has already saved past (they can't make anyone stale any more).
	local oldest
	for key, entry in pairs(db.characters) do
		if not db.ignored[key] and entry.lastUpdated and (not oldest or entry.lastUpdated < oldest) then
			oldest = entry.lastUpdated
		end
	end
	if oldest then
		local kept = {}
		for _, e in ipairs(log.entries) do if e.ts > oldest then kept[#kept + 1] = e end end
		log.entries = kept
	end
	-- WHAT: Hard cap: keep the newest entries and move `start` up. Characters saved before `start` fall back to the
	--       plain account-wide count on the dashboard.
	if #log.entries > LOG_TOTAL_CAP then
		local kept = {}
		for i = #log.entries - LOG_TOTAL_CAP + 1, #log.entries do kept[#kept + 1] = log.entries[i] end
		log.entries = kept
		log.start = kept[1].ts
	end
end

-- WHAT: The item-type filters ATT shows for this character (ATT filter IDs), as a sorted list.
-- WHY:  ATT's Filters setting defaults to the class preset (armour/weapon proficiencies) through a metatable, with any
--       user overrides on top (src/Modules/Filter.lua CacheSettingsData). The dashboard matches logged
--       collections' `f`/`loc` against this list.
local function GetEnabledFilters(app)
	local raw = app.Settings and app.Settings.GetRawSettings and app.Settings:GetRawSettings("Filters")
	if type(raw) ~= "table" then return nil end
	local seen, out = {}, {}
	local function add(k) if type(k) == "number" and not seen[k] then seen[k] = true; if raw[k] then out[#out + 1] = k end end end
	for k in pairs(raw) do add(k) end
	local mt = getmetatable(raw)
	if mt and type(mt.__index) == "table" then for k in pairs(mt.__index) do add(k) end end
	table.sort(out)
	return out
end

-- ---------------------------------------------------------------------------------------------
-- Talents (for the dashboard's levelling plans)
-- ---------------------------------------------------------------------------------------------

-- WHAT: The character's spent talent points per spec: { active = n, groups = { [n] = { [talentName] = rank } },
--       unspent = n }. Talents are keyed by name, which is how the dashboard's trees and plans refer to them.
-- WHY:  The dashboard compares these with the chosen levelling plan to say which talent to take next, for the primary
--       and (once dual spec is learned) the secondary spec. Every API is guarded: Classic-family clients differ in
--       which talent functions exist and whether they take a talent-group argument.
-- WHAT: One talent group's ranks via C_SpecializationInfo (the API newer Classic-family clients use; DataStore_Talents
--       reads Forever this way): walk talentIndex 1.. per tab until it returns nil. Returns { name = rank }, count.
local function ReadGroupModern(classID, g)
	local CSI = C_SpecializationInfo
	local group, count = {}, 0
	local tabs = (CSI.GetNumSpecializationsForClassID and CSI.GetNumSpecializationsForClassID(classID)) or (GetNumTalentTabs and GetNumTalentTabs()) or 0
	for tab = 1, tabs do
		local query = { specializationIndex = tab, talentIndex = 1, target = "player", groupIndex = g }
		local info = CSI.GetTalentInfo(query)
		while info do
			count = count + 1
			if info.name and (info.rank or 0) > 0 then group[info.name] = info.rank end
			query.talentIndex = query.talentIndex + 1
			if query.talentIndex > 60 then break end
			info = CSI.GetTalentInfo(query)
		end
	end
	return group, count
end

-- WHAT: Same with the classic GetTalentInfo(tab, index, isInspect, isPet, group) API.
local function ReadGroupLegacy(g)
	local group, count = {}, 0
	for tab = 1, GetNumTalentTabs() do
		for i = 1, (GetNumTalents(tab) or 0) do
			-- WHAT: Returns name, icon, tier, column, rank, maxRank, ... (talentGroup arg ignored where unsupported).
			local name, _, _, _, rank = GetTalentInfo(tab, i, false, false, g)
			count = count + 1
			if name and rank and rank > 0 then group[name] = rank end
		end
	end
	return group, count
end

-- WHAT: Spell name for a spell ID on any client generation.
local function SpellNameOf(spellID)
	if not spellID then return nil end
	if C_Spell and C_Spell.GetSpellName then return C_Spell.GetSpellName(spellID) end
	if GetSpellInfo then return (GetSpellInfo(spellID)) end
end

-- WHAT: One talent configuration's ranks via the trait system (C_Traits), as WoW Forever implements its Classic-style
--       trees: config → treeIDs → nodes; each node's purchased rank, named by its active entry's definition (override
--       name or spell name). Returns { name = rank }, nodes seen, unspent points (tree currency) or nil.
-- WHY:  The 2026-11-26 in-game probe showed Forever 1.60.1 has none of GetNumTalentTabs / GetTalentInfo /
--       UnitCharacterPoints, and C_SpecializationInfo.GetTalentInfo wants retail-style tier queries; C_ClassTalents and
--       C_Traits exist. Names come from the client's spells, the same source talentsforever.com reads.
local function ReadGroupTraits(configID)
	local cfg = C_Traits.GetConfigInfo(configID)
	if not (cfg and cfg.treeIDs) then return nil, 0 end
	local group, count, unspent = {}, 0, nil
	for _, treeID in ipairs(cfg.treeIDs) do
		for _, nodeID in ipairs(C_Traits.GetTreeNodes(treeID) or {}) do
			local node = C_Traits.GetNodeInfo(configID, nodeID)
			if node and node.ID and node.ID ~= 0 then
				count = count + 1
				local rank = node.ranksPurchased or node.activeRank or 0
				if rank > 0 then
					local entryID = (node.activeEntry and node.activeEntry.entryID) or (node.entryIDs and node.entryIDs[1])
					local entry = entryID and C_Traits.GetEntryInfo(configID, entryID)
					local def = entry and entry.definitionID and C_Traits.GetDefinitionInfo(entry.definitionID)
					local name = def and ((def.overrideName ~= "" and def.overrideName) or SpellNameOf(def.overriddenSpellID or def.spellID))
					if name then group[name] = rank end
				end
			end
		end
		-- WHAT: Unspent talent points = the tree's currency quantity.
		if C_Traits.GetTreeCurrencyInfo then
			local ok, cur = pcall(C_Traits.GetTreeCurrencyInfo, configID, treeID, false)
			if ok and type(cur) == "table" and cur[1] and cur[1].quantity then unspent = cur[1].quantity end
		end
	end
	return group, count, unspent
end

-- WHAT: Trait-system read of every spec group: { active, numGroups, groups, unspent, api } or nil.
local function ReadTalentsTraits()
	if not (C_Traits and C_Traits.GetConfigInfo and C_Traits.GetTreeNodes and C_Traits.GetNodeInfo) then return nil end
	local CSI = C_SpecializationInfo
	local active = (CSI and CSI.GetActiveSpecGroup and CSI.GetActiveSpecGroup()) or 1
	local out = { active = active, numGroups = 0, groups = {}, api = "C_Traits" }
	local seen = 0
	for g = 1, 2 do
		-- WHAT: Config of spec group g; the active one also via C_ClassTalents. A group without a config isn't learned.
		local configID = CSI and CSI.GetCombatConfigIDForSpecGroup and CSI.GetCombatConfigIDForSpecGroup(g)
		if not configID and g == active and C_ClassTalents and C_ClassTalents.GetActiveConfigID then
			configID = C_ClassTalents.GetActiveConfigID()
		end
		if configID then
			local ok, group, n, unspent = pcall(ReadGroupTraits, configID)
			if ok and group then
				out.groups[g] = group
				out.numGroups = g
				seen = seen + (n or 0)
				if g == active then out.unspent = unspent end
			end
		end
	end
	if seen == 0 then return nil end
	return out
end

local function ReadTalents()
	-- WHAT: Trait system first (WoW Forever), then the older APIs for other Classic-family clients.
	local okTraits, traits = pcall(ReadTalentsTraits)
	if okTraits and traits then return traits end
	local CSI = C_SpecializationInfo
	local modern = CSI and CSI.GetTalentInfo
	local legacy = GetNumTalentTabs and GetNumTalents and GetTalentInfo
	if not (modern or legacy) then return nil end
	local numGroups = (CSI and CSI.GetNumSpecGroups and CSI.GetNumSpecGroups()) or (GetNumTalentGroups and GetNumTalentGroups()) or 1
	local active = (CSI and CSI.GetActiveSpecGroup and CSI.GetActiveSpecGroup()) or (GetActiveTalentGroup and GetActiveTalentGroup()) or 1
	local out = { active = active, numGroups = numGroups, groups = {} }
	local any, seen = false, 0
	local _, _, classID = UnitClass("player")
	for g = 1, numGroups do
		-- WHAT: Modern API first; fall back to the classic one if it saw no talents at all (not merely none spent).
		local group, count
		if modern then
			local ok, grp, n = pcall(ReadGroupModern, classID, g)
			if ok and n > 0 then group, count, out.api = grp, n, "C_SpecializationInfo" end
		end
		if not group and legacy then
			local ok, grp, n = pcall(ReadGroupLegacy, g)
			if ok then group, count, out.api = grp, n, "GetTalentInfo" end
		end
		group = group or {}
		seen = seen + (count or 0)
		if next(group) then any = true end
		out.groups[g] = group
	end
	-- WHAT: No talent slots seen at all means neither API worked here; report nothing rather than "0 spent".
	if seen == 0 then return nil end
	-- WHAT: Unspent points of the active spec. UnitCharacterPoints is the Classic call; GetUnspentTalentPoints later.
	if UnitCharacterPoints then out.unspent = UnitCharacterPoints("player")
	elseif GetUnspentTalentPoints then out.unspent = GetUnspentTalentPoints(false, false, active) end
	return out
end

-- WHAT: Last good talent reading this session. WHY: Used if the logout-time read comes back empty.
local sessionTalents
-- WHAT: True while a batched talent re-read is scheduled (see the talent event handler).
local talentRefreshPending = false

-- WHAT: Refreshes sessionTalents (talent events, entering the world).
local function RefreshTalents()
	local ok, t = pcall(ReadTalents)
	if ok and t then sessionTalents = t end
end

-- WHAT: Writes the scanned character entry into the SavedVariable and prints a summary line.
-- WHY:  Called once at the end of a scan so a partial scan never overwrites good data.
local function WriteCharacter(app, result, reason)
	local db = InitDB()
	-- WHAT: History first, behind pcall. WHY: It diffs against the old entry; a history bug must never block the save.
	pcall(RecordHistory, db, GetCharacterKey(), result)
	local className, classFile = UnitClass("player")
	local raceName, raceFile = UnitRace("player")
	local currentMapID = ResolveCurrentZone(app, result.zones)

	db.characters[GetCharacterKey()] = {
		-- WHAT: Display name and realm exactly as the game reports them.
		-- WHY:  The dashboard shows names; splitting the "Name-Realm" key back apart is unreliable (on _forever_ the
		--       key came out as "Some-Name" while the game's own name is "Some Name").
		name = (GetUnitName and GetUnitName("player")) or UnitName("player"),
		realm = GetRealmName and GetRealmName() or nil,
		class = className,
		classFile = classFile,
		-- WHAT: Class colour (RRGGBB), race token + localized race name.
		-- WHY:  Dashboard column colours and the merged race header (shown as e.g. "Night Elf", grouped by token).
		classColor = GetClassColorHex(classFile),
		race = raceFile,
		raceName = raceName,
		faction = UnitFactionGroup("player"),
		-- WHAT: Highest level seen this session (see PlayerLevel). WHY: UnitLevel alone saved a stale 1 at logout once.
		level = PlayerLevel(),
		-- WHAT: At logout this is the same timestamp the account-wide log used (logoutTime), so this character's own
		--       collections from this session are never counted as "made since its last save".
		lastUpdated = logoutTime or time(),
		stats = CollectStats(app),
		-- WHAT: ATT's mode label (e.g. "Unique Mode", "Account Mode").
		-- WHY:  In Account/Debug mode numbers are not character-specific; the dashboard can flag it.
		mode = (app.Settings and app.Settings.GetModeString) and app.Settings:GetModeString() or nil,
		global = result.global,
		-- WHAT: Pointer to the zone row the character was in at scan time.
		-- WHY:  Its numbers already live in `zones`; storing only the ID avoids duplicating data.
		currentZone = currentMapID,
		zones = result.zones,
		instances = result.instances,
		professions = result.professions,
		-- WHAT: Staleness signals (see CountAccountWide / GetATTVersion). pcall: a failure only loses the signal.
		attVersion = GetATTVersion(),
		accountWide = (function() local ok, n = pcall(CountAccountWide, app); return ok and n or nil end)(),
		-- WHAT: Who this character is in ATT's terms, plus the item types its ATT filters show.
		-- WHY:  The dashboard matches logged account-wide collections (db.awLog) against these to flag only characters
		--       that can actually use something new (a mail piece doesn't make a mage stale).
		classID = app.ClassIndex or select(3, UnitClass("player")),
		raceID = app.RaceIndex or select(3, UnitRace("player")),
		factionID = app.FactionID,
		filters = (function() local ok, f = pcall(GetEnabledFilters, app); return ok and f or nil end)(),
		-- WHAT: Spent talents per spec (see ReadTalents); live read first, else this session's last good one.
		talents = (function() RefreshTalents(); return sessionTalents end)(),
		-- WHAT: Body type (UnitSex: 2 male, 3 female) and the item in each equipped slot (slot number -> item ID).
		-- WHY:  The dashboard's Sets page shows the character in 3D wearing a set; the model viewer needs race and
		--       body type, and the equipped gear fills the slots the set doesn't cover.
		sex = UnitSex("player"),
		-- WHAT: Read during play (see RefreshSessionStats); refreshed once more here for a manual scan mid-session.
		equipped = (function() RefreshSessionStats(); return sessionStats.equipped end)(),
	}
	db.meta = {
		attVersion = GetATTVersion(),
		gameVersion = (GetBuildInfo()),
		projectID = WOW_PROJECT_ID,
	}

	-- WHAT: Count rows for the confirmation message.
	-- WHY:  Immediate feedback that each section populated (0 zones would signal an ATT structure change).
	local nZones, nInst, nProf = 0, 0, 0
	for _ in pairs(result.zones) do nZones = nZones + 1 end
	for _ in pairs(result.instances) do nInst = nInst + 1 end
	for _ in pairs(result.professions) do nProf = nProf + 1 end
	local here = currentMapID and result.zones[currentMapID]
	Print(string.format("%s: overall %.2f%%%s | %d zones, %d instances, %d professions%s. /reload or log out to save.",
		GetCharacterKey(), result.global.percent,
		here and string.format(" | %s %.2f%%", here.name, here.percent) or "",
		nZones, nInst, nProf, reason and (" (" .. reason .. ")") or ""))
end


-- WHAT: Scans the logged-in character and replaces its entry in the SavedVariable.
-- WHY:  One read-only pass over ATT's Main List (see ScanDatabase). Zones use Main List numbers, not the Mini List:
--       building Mini Lists for zones the player isn't in changed ATT's own in-game numbers until /reload
--       (docs/incidents/incident-004), and Main List numbers update every zone an item belongs to without visiting it.
--       The entry is replaced only after a successful scan, so a failure never leaves half-written data.
local function RunScan(reason)
	if waitingForATT then
		Print("A scan is already waiting to run.")
		return
	end
	-- WHAT: Ignored characters are never scanned.
	if InitDB().ignored[GetCharacterKey()] then
		Print("This character is ignored (/gah unignore to include it again).")
		return
	end

	local app = _G.AllTheThings
	local ok, err = ValidateATT(app)
	if not ok then
		Print(err)
		return
	end

	-- WHAT: Defer while in combat.
	-- WHY:  The full-database update can hitch the client; the PLAYER_REGEN_ENABLED handler re-triggers it.
	if InCombatLockdown() then
		Print("In combat — scan will run when combat ends.")
		pendingScan = reason or "deferred"
		return
	end

	-- WHAT: Wait (1s polls, up to MAX_WAIT_SECONDS) until ATT's background cost/update runners are idle.
	-- WHY:  Totals read while ATT is still calculating costs are timing-dependent (see IsATTBusy). After the cap we
	--       scan anyway rather than never exporting, and say so.
	if IsATTBusy(app) and waitedSeconds < MAX_WAIT_SECONDS then
		if waitedSeconds == 0 then Print("Waiting for ATT to finish calculating...") end
		waitedSeconds = waitedSeconds + 1
		waitingForATT = true
		C_Timer.After(1, function()
			waitingForATT = false
			RunScan(reason)
		end)
		return
	end
	if waitedSeconds >= MAX_WAIT_SECONDS then
		Print("ATT still busy after " .. MAX_WAIT_SECONDS .. "s; scanning anyway (numbers may be slightly off).")
	end
	waitedSeconds = 0

	-- WHAT: Run the scan behind pcall.
	-- WHY:  Any unexpected ATT error should produce one chat message, not a Lua error popup.
	local okScan, result, why = pcall(ScanDatabase, app)
	if not okScan then why, result = tostring(result), nil end
	if not result then
		Print("Scan failed: " .. tostring(why))
		return
	end
	WriteCharacter(app, result, reason)
end

-- ---------------------------------------------------------------------------------------------
-- Save: logout recalculation + on-demand save
-- ---------------------------------------------------------------------------------------------

-- WHAT: Recalculates everything right before WoW writes SavedVariables (logout, exit, character switch, /reload).
-- WHY:  WoW only writes SavedVariables at those moments, so this is the one point where a fresh scan is guaranteed to
--       reach the file. It replaces the old login scan (whose numbers were always rescanned before being written).
--       Runs synchronously (PLAYER_LOGOUT can't wait for timers), so ATT's background-runner wait is skipped; at logout
--       ATT is normally idle. On any failure the previous data is kept and only the cheap stats are refreshed.
local function ScanOnLogout()
	local db = InitDB()
	local app = _G.AllTheThings
	-- WHAT: Log this session's account-wide collections first, for every character (ignored ones included).
	-- WHY:  One timestamp for the log and the character entry; see LogAccountWide. pcall: never blocks the save.
	logoutTime = time()
	pcall(LogAccountWide, db, app, logoutTime)
	-- WHAT: Drop the old talent-API diagnostic left in files by pre-release builds.
	-- WHY:  It was only needed to discover Forever's talent API (C_Traits, now used by ReadTalents).
	db.talentProbe = nil
	-- WHAT: Drop the crafting-API diagnostic (removed CraftProbe.lua). WHY: Its answers are recorded; it was ~290 KB.
	db.craftProbe = nil
	-- WHAT: Ignored characters are not scanned (no logout freeze). Their existing data is kept but hidden by the
	--       dashboard, so un-ignoring restores them immediately (user mis-clicks lose nothing).
	if db.ignored[GetCharacterKey()] then
		-- WHAT: Still refresh the cheap stats (gold, location) of an ignored character's existing entry; no scan.
		-- WHY:  User: a hidden bank alt should still count toward the dashboard's gold total, so its money must stay current.
		local hiddenEntry = db.characters[GetCharacterKey()]
		if hiddenEntry then
			local okStats, stats = pcall(CollectStats, app)
			if okStats and stats then hiddenEntry.stats = stats end
		end
		return
	end
	if db.config.autoScan and ValidateATT(app) then
		local ok, result = pcall(ScanDatabase, app)
		if ok and result then
			if pcall(WriteCharacter, app, result, "logout") then return end
		end
	end
	-- WHAT: Fallback: refresh only gold/location/level on an existing entry.
	local entry = db.characters[GetCharacterKey()]
	if entry then
		local okStats, stats = pcall(CollectStats, app)
		if okStats and stats then entry.stats = stats end
		entry.level = PlayerLevel()
		-- WHAT: Talents too. WHY: Cheap, and the dashboard's "next talent" should follow levelling even without a scan.
		RefreshTalents()
		if sessionTalents then entry.talents = sessionTalents end
	end
end

-- WHAT: Saves now: reloads the UI, which triggers ScanOnLogout and makes WoW write the file.
-- WHY:  WoW has no API to write SavedVariables on demand; a UI reload is the only way, so the button does it in one
--       click. Refused in combat so a misclick can't reload the UI mid-fight.
local function SaveNow()
	if InCombatLockdown() then
		Print("Can't save during combat — try again after the fight.")
		return
	end
	ReloadUI()
end

-- WHAT: Yes/Cancel confirmation (standard WoW popup) shown before the button reloads the UI.
-- WHY:  User request: a single click reloading the whole UI is too easy to trigger by accident. hideOnEscape lets Esc
--       cancel; whileDead allows saving while a ghost. The typed `/gah save` skips it (already deliberate).
StaticPopupDialogs["GLOBALALTHELPER_CONFIRM_SAVE"] = {
	text = "Global Alt Helper\n\nSave now for the dashboard?\nThis reloads the UI.",
	button1 = YES or "Yes",
	button2 = CANCEL or "Cancel",
	OnAccept = function() SaveNow() end,
	timeout = 0,
	whileDead = true,
	hideOnEscape = true,
	preferredIndex = 3,
}
local function ConfirmSave()
	if InCombatLockdown() then
		Print("Can't save during combat — try again after the fight.")
		return
	end
	StaticPopup_Show("GLOBALALTHELPER_CONFIRM_SAVE")
end

-- WHAT: When this session loaded (login or /reload), set when this file runs.
-- WHY:  WoW writes the saved file at logout / reload, so the copy the dashboard reads is the one from just before this
--       session: "the dashboard has your numbers as of <this time>". Anything changed since reaches it at the next
--       logout, /reload or Save now. (A character's lastUpdated isn't used: a /gah scan during play moves it without
--       writing the file.)
local sessionLoadedAt = time()
-- WHAT: Whether this character was already in the saved file when the session loaded (set at PLAYER_LOGIN, before
--       any scan). WHY: A /gah scan during play adds or updates the entry in memory only; the file still lacks it.
local savedAtLoad = false

-- WHAT: The dashboard line for this character: as of when, or "not yet" for a character never saved before.
-- WHY:  The addon can't see whether the dashboard program is running (WoW gives addons no way to talk to other
--       programs); what it can say truthfully is how fresh the data the dashboard reads is.
local function DashboardFreshness()
	if not savedAtLoad then
		return "Dashboard: this character's numbers arrive at your first logout or Save now."
	end
	return "Dashboard has this character's numbers as of " .. date("%H:%M", sessionLoadedAt) .. " (login / reload)."
end
ns.DashboardFreshness = DashboardFreshness

-- WHAT: How to open the dashboard (options window and the first-login hint share it).
local DASHBOARD_HINT = "View it in your browser: double-click Start Dashboard.cmd in the dashboard folder (it opens http://127.0.0.1:8765)."

-- WHAT: Tooltip text shared by the minimap button and the AddOns compartment entry.
local function ShowSaveTooltip(owner)
	GameTooltip:SetOwner(owner, "ANCHOR_LEFT")
	GameTooltip:AddLine("Global Alt Helper")
	GameTooltip:AddLine("Click: options, save now, ignore characters", 1, 1, 1)
	GameTooltip:AddLine(DashboardFreshness(), 0.7, 0.7, 0.7, true)
	GameTooltip:AddLine("Drag to move around the minimap", 0.7, 0.7, 0.7)
	GameTooltip:Show()
end

-- WHAT: Global hooks for the AddOns compartment (the addon dropdown by the minimap), named in the .toc.
-- WHY:  Clients that have the compartment show "Global Alt Helper" there; others simply ignore the .toc lines.
-- WHAT: Forward declarations shared by the options window and the minimap button (they reference each other).
local minimapButton, ToggleOptions

function GlobalAltHelper_OnCompartmentClick() ToggleOptions() end
function GlobalAltHelper_OnCompartmentEnter(_, button) ShowSaveTooltip(button) end
function GlobalAltHelper_OnCompartmentLeave() GameTooltip:Hide() end

-- ---------------------------------------------------------------------------------------------
-- Options window (opened from the minimap button / AddOns compartment / `/gah options`)
-- ---------------------------------------------------------------------------------------------

-- WHAT: Builds the list shown in the window: every exported or ignored character of this account + the current one.
-- WHY:  The checkbox list is how the user ignores a bank alt; the current character is included even before its
--       first save so it can be ignored right away.
local function CharacterList()
	local db = InitDB()
	local list, seen = {}, {}
	local function add(key, name, color)
		if seen[key] then return end
		seen[key] = true
		list[#list + 1] = { key = key, name = name or key, color = color, ignored = db.ignored[key] and true or false }
	end
	for key, entry in pairs(db.characters) do add(key, entry.name, entry.classColor) end
	for key, name in pairs(db.ignored) do add(key, type(name) == "string" and name or key) end
	local _, classFile = UnitClass("player")
	add(GetCharacterKey(), (GetUnitName and GetUnitName("player")) or UnitName("player"), GetClassColorHex(classFile))
	table.sort(list, function(a, b) return a.name:lower() < b.name:lower() end)
	return list
end

local optionsFrame
local rowPool = {}

-- WHAT: Small helper: a checkbox with its own label (template label field names differ between game versions).
local function CreateCheck(parent, label)
	local cb = CreateFrame("CheckButton", nil, parent, "UICheckButtonTemplate")
	cb:SetSize(24, 24)
	cb.label = cb:CreateFontString(nil, "OVERLAY", "GameFontHighlight")
	cb.label:SetPoint("LEFT", cb, "RIGHT", 2, 1)
	cb.label:SetText(label)
	return cb
end

-- WHAT: Updates the item database section: button label, bar fill, percentage and the line under it.
-- WHY:  Called when the window opens and by ItemScan.lua on every scan step (only while the window is shown).
local function RefreshItemScan()
	local f = optionsFrame
	if not (f and f:IsShown() and ns.ItemScanProgress) then return end
	local p = ns.ItemScanProgress()
	local frac = (p.total and p.total > 0) and (p.done / p.total) or 0
	f.scanBar:SetValue(frac)
	f.scanButton:SetText(p.running and "Stop" or (p.done > 0 and "Update" or "Scan items"))
	if p.running then
		f.scanBar.text:SetText(string.format("%d%%  (%d / %d)", math.floor(frac * 100), p.done, p.total))
		f.scanInfo:SetText("Scanning… /reload or log out afterwards to save it.")
	elseif p.done == 0 then
		f.scanBar.text:SetText("Not scanned yet")
		f.scanInfo:SetText("Takes a few minutes; you can keep playing.")
	else
		f.scanBar.text:SetText(string.format("%d%%  (%d items)", math.floor(frac * 100), p.done))
		f.scanInfo:SetText(string.format("%d looks collected · %s", p.looks or 0,
			p.scannedAt and ("scanned " .. date("%Y-%m-%d %H:%M", p.scannedAt)) or "not finished: press Update"))
	end
end
ns.OnItemScanProgress = RefreshItemScan

-- WHAT: Re-reads settings and the character list into the window's widgets.
-- WHY:  Called every time the window opens so it always reflects the current saved data.
local function RefreshOptions()
	if not optionsFrame then return end
	local db = InitDB()
	local f = optionsFrame
	f.lastSaved:SetText(DashboardFreshness())
	f.autoCheck:SetChecked(db.config.autoScan and true or false)
	f.minimapCheck:SetChecked(not db.config.minimapHidden)
	f.craftCheck:SetChecked(db.config.craftTooltip ~= false)
	RefreshItemScan()

	local list = CharacterList()
	local current = GetCharacterKey()
	for i, ch in ipairs(list) do
		local row = rowPool[i]
		if not row then
			row = CreateCheck(f.content, "")
			row:SetPoint("TOPLEFT", f.content, "TOPLEFT", 0, -(i - 1) * 24)
			-- WHAT: Checked = included; unchecking ignores the character (kept, but hidden and not scanned).
			row:SetScript("OnClick", function(self)
				local d = InitDB()
				if self:GetChecked() then d.ignored[self.key] = nil else d.ignored[self.key] = self.charName end
			end)
			rowPool[i] = row
		end
		row.key, row.charName = ch.key, ch.name
		local name = ch.color and ("|cff" .. ch.color .. ch.name .. "|r") or ch.name
		row.label:SetText(name .. (ch.key == current and "  |cff888888(this character)|r" or ""))
		row:SetChecked(not ch.ignored)
		row:Show()
	end
	for i = #list + 1, #rowPool do rowPool[i]:Hide() end
	f.content:SetHeight(math.max(1, #list * 24))
end

-- WHAT: Creates the options window once.
-- WHY:  Plain frame + standard templates (BasicFrameTemplateWithInset, UIPanelButtonTemplate, UICheckButtonTemplate,
--       UIPanelScrollFrameTemplate) exist on both Retail and Classic-era clients, unlike the newer menu APIs.
local function CreateOptions()
	local f = CreateFrame("Frame", "GlobalAltHelperOptions", UIParent, "BasicFrameTemplateWithInset")
	-- WHAT: Room for the item database and dashboard sections above the character list.
	f:SetSize(330, 578)
	f:SetPoint("CENTER")
	f:SetFrameStrata("DIALOG")
	f:SetClampedToScreen(true)
	f:SetMovable(true)
	f:EnableMouse(true)
	f:RegisterForDrag("LeftButton")
	f:SetScript("OnDragStart", f.StartMoving)
	f:SetScript("OnDragStop", f.StopMovingOrSizing)
	f:Hide()
	-- WHAT: Esc closes the window (standard UISpecialFrames mechanism).
	table.insert(UISpecialFrames, "GlobalAltHelperOptions")

	local title = f:CreateFontString(nil, "OVERLAY", "GameFontHighlight")
	title:SetPoint("TOP", f, "TOP", 0, -5)
	title:SetText("Global Alt Helper")

	-- WHAT: Save/export button (Yes/Cancel confirmation, then UI reload).
	local save = CreateFrame("Button", nil, f, "UIPanelButtonTemplate")
	save:SetSize(200, 26)
	save:SetPoint("TOP", f, "TOP", 0, -36)
	save:SetText("Save now for dashboard")
	save:SetScript("OnClick", function() ConfirmSave() end)

	-- WHAT: How fresh the dashboard's copy is (DashboardFreshness); up to two lines, wrapped to the window.
	f.lastSaved = f:CreateFontString(nil, "OVERLAY", "GameFontDisableSmall")
	f.lastSaved:SetPoint("TOP", save, "BOTTOM", 0, -6)
	f.lastSaved:SetWidth(296)

	f.autoCheck = CreateCheck(f, "Recalculate on logout")
	f.autoCheck:SetPoint("TOPLEFT", f, "TOPLEFT", 16, -96)
	f.autoCheck:SetScript("OnClick", function(self) InitDB().config.autoScan = self:GetChecked() and true or false end)

	f.minimapCheck = CreateCheck(f, "Show minimap button")
	f.minimapCheck:SetPoint("TOPLEFT", f.autoCheck, "BOTTOMLEFT", 0, -2)
	f.minimapCheck:SetScript("OnClick", function(self)
		local db = InitDB()
		db.config.minimapHidden = not self:GetChecked()
		if minimapButton then minimapButton:SetShown(not db.config.minimapHidden) end
		if db.config.minimapHidden then Print("Minimap button hidden. Reopen this window with /gah options.") end
	end)

	-- WHAT: Turns the "Craftable: ..." item tooltip line on/off (Crafting.lua reads db.config.craftTooltip).
	-- WHY:  Some players run several tooltip addons and want fewer lines. Stored as false only when turned off, so the
	--       default (nil) means on.
	f.craftCheck = CreateCheck(f, "Crafting line in item tooltips")
	f.craftCheck:SetPoint("TOPLEFT", f.minimapCheck, "BOTTOMLEFT", 0, -2)
	f.craftCheck:SetScript("OnClick", function(self) InitDB().config.craftTooltip = self:GetChecked() and true or false end)

	-- WHAT: Item database section: Scan / Stop button and a progress bar with the percentage (ItemScan.lua).
	-- WHY:  User request: start the item scan and watch its progress from this window instead of typing the command
	--       and reading chat. The bar follows the scan live through ns.OnItemScanProgress.
	local itemsHeader = f:CreateFontString(nil, "OVERLAY", "GameFontNormal")
	itemsHeader:SetPoint("TOPLEFT", f.craftCheck, "BOTTOMLEFT", 2, -12)
	itemsHeader:SetText("Item database (Sets page)")

	f.scanButton = CreateFrame("Button", nil, f, "UIPanelButtonTemplate")
	f.scanButton:SetSize(90, 22)
	f.scanButton:SetPoint("TOPLEFT", itemsHeader, "BOTTOMLEFT", -2, -6)
	f.scanButton:SetScript("OnClick", function()
		if not ns.ScanItemsCommand then return end
		local p = ns.ItemScanProgress and ns.ItemScanProgress()
		ns.ScanItemsCommand((p and p.running) and "stop" or "")
	end)

	-- WHAT: Progress bar: standard status-bar texture over a dark background, text centred on top.
	f.scanBar = CreateFrame("StatusBar", nil, f)
	f.scanBar:SetPoint("LEFT", f.scanButton, "RIGHT", 8, 0)
	f.scanBar:SetSize(190, 18)
	f.scanBar:SetStatusBarTexture("Interface\\TargetingFrame\\UI-StatusBar")
	f.scanBar:SetStatusBarColor(0.25, 0.6, 1)
	f.scanBar:SetMinMaxValues(0, 1)
	local bg = f.scanBar:CreateTexture(nil, "BACKGROUND")
	bg:SetAllPoints()
	bg:SetColorTexture(0, 0, 0, 0.5)
	f.scanBar.text = f.scanBar:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
	f.scanBar.text:SetPoint("CENTER")

	-- WHAT: One line under the bar: what's saved and when.
	f.scanInfo = f:CreateFontString(nil, "OVERLAY", "GameFontDisableSmall")
	f.scanInfo:SetPoint("TOPLEFT", f.scanButton, "BOTTOMLEFT", 2, -4)

	-- WHAT: Dashboard section: where to see the numbers. WHY: User request: help players who don't know the dashboard
	--       is a separate program (the addon can't check whether it's running, so it explains how to start it).
	local dashHeader = f:CreateFontString(nil, "OVERLAY", "GameFontNormal")
	dashHeader:SetPoint("TOPLEFT", f.scanInfo, "BOTTOMLEFT", 0, -12)
	dashHeader:SetText("Dashboard (web page)")
	local dashText = f:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
	dashText:SetPoint("TOPLEFT", dashHeader, "BOTTOMLEFT", 0, -4)
	dashText:SetWidth(296)
	dashText:SetJustifyH("LEFT")
	dashText:SetText(DASHBOARD_HINT)

	local header = f:CreateFontString(nil, "OVERLAY", "GameFontNormal")
	header:SetPoint("TOPLEFT", dashText, "BOTTOMLEFT", 0, -12)
	header:SetText("Characters (uncheck to ignore)")

	-- WHAT: Scrollable character list.
	local scroll = CreateFrame("ScrollFrame", nil, f, "UIPanelScrollFrameTemplate")
	scroll:SetPoint("TOPLEFT", header, "BOTTOMLEFT", -2, -6)
	scroll:SetPoint("BOTTOMRIGHT", f, "BOTTOMRIGHT", -32, 14)
	f.content = CreateFrame("Frame", nil, scroll)
	f.content:SetSize(260, 1)
	scroll:SetScrollChild(f.content)

	f:SetScript("OnShow", RefreshOptions)
	optionsFrame = f
end

-- WHAT: Opens/closes the options window.
ToggleOptions = function()
	if not optionsFrame then CreateOptions() end
	if optionsFrame:IsShown() then optionsFrame:Hide() else optionsFrame:Show() end
end

-- ---------------------------------------------------------------------------------------------
-- Minimap button
-- ---------------------------------------------------------------------------------------------

-- WHAT: Places the button on the minimap ring at the saved angle (degrees).
-- WHY:  Same look/behaviour as the common LibDBIcon buttons, without pulling in a library.
local function PositionMinimapButton()
	local angle = math.rad(InitDB().config.minimapAngle or 200)
	local radius = (Minimap:GetWidth() / 2) + 10
	minimapButton:ClearAllPoints()
	minimapButton:SetPoint("CENTER", Minimap, "CENTER", math.cos(angle) * radius, math.sin(angle) * radius)
end

-- WHAT: Creates the round minimap button (scroll icon, standard tracking border).
-- WHY:  Requested on-demand save control. A scroll icon keeps it distinct from ATT's own minimap button.
local function CreateMinimapButton()
	if minimapButton or not Minimap then return end
	local b = CreateFrame("Button", "GlobalAltHelperMinimapButton", Minimap)
	b:SetSize(31, 31)
	b:SetFrameStrata("MEDIUM")
	b:SetFrameLevel(8)
	b:RegisterForClicks("AnyUp")
	b:RegisterForDrag("LeftButton")
	b:SetHighlightTexture("Interface\\Minimap\\UI-Minimap-ZoomButton-Highlight")
	local bg = b:CreateTexture(nil, "BACKGROUND")
	bg:SetSize(20, 20)
	bg:SetTexture("Interface\\Minimap\\UI-Minimap-Background")
	bg:SetPoint("TOPLEFT", 7, -5)
	local icon = b:CreateTexture(nil, "ARTWORK")
	icon:SetSize(17, 17)
	-- WHAT: The addon's own icon (media/icon.tga, built from art/icon.svg), cropped inside its gold rim.
	-- WHY:  Own identity for the public release; the round minimap border replaces the square tile's rim.
	icon:SetTexture("Interface\\AddOns\\GlobalAltHelper\\media\\icon")
	icon:SetTexCoord(0.1, 0.9, 0.1, 0.9)
	icon:SetPoint("TOPLEFT", 7, -6)
	local border = b:CreateTexture(nil, "OVERLAY")
	border:SetSize(53, 53)
	border:SetTexture("Interface\\Minimap\\MiniMap-TrackingBorder")
	border:SetPoint("TOPLEFT")

	b:SetScript("OnClick", function() ToggleOptions() end)
	b:SetScript("OnEnter", function(self) ShowSaveTooltip(self) end)
	b:SetScript("OnLeave", function() GameTooltip:Hide() end)
	-- WHAT: Drag along the ring: angle from minimap centre to the cursor, saved per account.
	b:SetScript("OnDragStart", function(self)
		self:SetScript("OnUpdate", function()
			local mx, my = Minimap:GetCenter()
			local cx, cy = GetCursorPosition()
			local scale = Minimap:GetEffectiveScale()
			InitDB().config.minimapAngle = math.deg(math.atan2(cy / scale - my, cx / scale - mx))
			PositionMinimapButton()
		end)
	end)
	b:SetScript("OnDragStop", function(self) self:SetScript("OnUpdate", nil) end)

	minimapButton = b
	PositionMinimapButton()
	if InitDB().config.minimapHidden then b:Hide() end
end

-- ---------------------------------------------------------------------------------------------
-- Events
-- ---------------------------------------------------------------------------------------------

-- WHAT: Helpers shared with this addon's other files (Crafting.lua) through the private namespace.
-- WHY:  One definition of the saved-data layout, character key and chat prefix for every file.
ns.InitDB = InitDB
ns.GetCharacterKey = GetCharacterKey
ns.Print = Print
ns.GetClassColorHex = GetClassColorHex

-- WHAT: Event frame for WoW events.
-- WHY:  Standard addon pattern; WoW only delivers events to frames.
local frame = CreateFrame("Frame")
frame:RegisterEvent("ADDON_LOADED")
frame:RegisterEvent("PLAYER_LOGIN")
frame:RegisterEvent("PLAYER_REGEN_ENABLED")
frame:RegisterEvent("PLAYER_LOGOUT")
frame:RegisterEvent("PLAYER_ENTERING_WORLD")
frame:RegisterEvent("SKILL_LINES_CHANGED")
frame:RegisterEvent("PLAYER_MONEY")
frame:RegisterEvent("PLAYER_GUILD_UPDATE")
frame:RegisterEvent("PLAYER_EQUIPMENT_CHANGED")
-- WHAT: XP / rested changes. WHY: Keep the session's XP reading current for the logout save (RefreshXP).
frame:RegisterEvent("PLAYER_XP_UPDATE")
frame:RegisterEvent("UPDATE_EXHAUSTION")
frame:RegisterEvent("PLAYER_UPDATE_RESTING")
frame:RegisterEvent("PLAYER_LEVEL_UP")
-- WHAT: Talent changes. WHY: Keep the session's talent reading current for the logout save (RefreshTalents).
-- NOTE: Registering an event the client doesn't have raises an error, so each is guarded.
-- WHY (trait events): WoW Forever's talents run on the trait system, which raises TRAIT_CONFIG_UPDATED instead.
local TALENT_EVENTS = { "CHARACTER_POINTS_CHANGED", "PLAYER_TALENT_UPDATE", "ACTIVE_TALENT_GROUP_CHANGED", "TRAIT_CONFIG_UPDATED", "ACTIVE_COMBAT_CONFIG_CHANGED" }
for _, ev in ipairs(TALENT_EVENTS) do
	pcall(frame.RegisterEvent, frame, ev)
end

frame:SetScript("OnEvent", function(_, event, arg1)
	if event == "ADDON_LOADED" and arg1 == ADDON_NAME then
		InitDB()
		-- WHAT: Remember which account-wide things were already collected when the session started.
		-- WHY:  Logout diffs against this to log the session's new collections (LogAccountWide).
		local ok, snap = pcall(SnapshotAccountWide)
		sessionBaseline = ok and snap or nil

	elseif event == "PLAYER_LOGIN" then
		-- WHAT: Create the minimap button once the UI (and Minimap) exists.
		CreateMinimapButton()
		-- WHAT: One-time hint on the very first login with the addon: the numbers are shown on the dashboard.
		-- WHY:  The addon itself shows no tables; a new player might not know the dashboard is a separate program.
		local db = InitDB()
		savedAtLoad = db.characters[GetCharacterKey()] ~= nil
		if not db.config.welcomed then
			db.config.welcomed = true
			Print("Saves every character's progress for the Global Alt Helper dashboard when you log out.")
			Print(DASHBOARD_HINT)
		end

	elseif event == "PLAYER_ENTERING_WORLD" then
		-- WHAT: Note the level on entering the world. WHY: A known-good reading early, before anything at logout.
		NoteLevel(UnitLevel("player"))
		-- WHAT: Capture profession ranks, gold and guild a few seconds after entering the world (data may not be
		--       ready instantly).
		C_Timer.After(5, function()
			RefreshProfessionRankCache()
			RefreshSessionStats()
			RefreshTalents()
		end)

	elseif event == "SKILL_LINES_CHANGED" then
		-- WHAT: A skill went up / was learned: refresh the cached ranks.
		RefreshProfessionRankCache()

	elseif event == "PLAYER_MONEY" then
		-- WHAT: Money changed (loot, vendor, mail...): record the new amount, including a real 0.
		sessionStats.moneyEventSeen = true
		RefreshSessionStats()

	elseif event == "PLAYER_GUILD_UPDATE" or event == "PLAYER_EQUIPMENT_CHANGED" then
		-- WHAT: Guild or gear changed: refresh guild / item level (and gold) in the session values.
		RefreshSessionStats()

	elseif event == "PLAYER_XP_UPDATE" or event == "UPDATE_EXHAUSTION" or event == "PLAYER_UPDATE_RESTING" or event == "PLAYER_LEVEL_UP" then
		-- WHAT: PLAYER_LEVEL_UP's first argument is the new level. WHY: UnitLevel may not have caught up yet when it fires.
		if event == "PLAYER_LEVEL_UP" then NoteLevel(arg1) end
		RefreshXP()

	elseif event == "CHARACTER_POINTS_CHANGED" or event == "PLAYER_TALENT_UPDATE" or event == "ACTIVE_TALENT_GROUP_CHANGED"
		or event == "TRAIT_CONFIG_UPDATED" or event == "ACTIVE_COMBAT_CONFIG_CHANGED" then
		-- WHAT: Coalesce bursts: at most one talent read per second, however many events arrive.
		-- WHY:  The trait system can raise several events per change; each read walks all ~52 talent nodes. The logout
		--       save reads talents again anyway, so a short delay loses nothing.
		if not talentRefreshPending then
			talentRefreshPending = true
			C_Timer.After(1, function() talentRefreshPending = false; RefreshTalents() end)
		end

	elseif event == "PLAYER_LOGOUT" then
		ScanOnLogout()

	elseif event == "PLAYER_REGEN_ENABLED" then
		-- WHAT: Run a manual /gah scan that was deferred because we were in combat.
		-- WHY:  RunScan refuses to start in combat; this completes the request afterwards.
		if pendingScan then
			local pending = pendingScan
			pendingScan = nil
			RunScan(pending)
		end
	end
end)

-- ---------------------------------------------------------------------------------------------
-- Slash commands
-- ---------------------------------------------------------------------------------------------

-- WHAT: Register /gah and the long form /globalalthelper (not /attexport).
-- WHY:  ATT itself registers /attexport for its Export window (src/UI/Windows/Export.lua), which shadowed ours.
SLASH_GLOBALALTHELPER1 = "/gah"
SLASH_GLOBALALTHELPER2 = "/globalalthelper"
SlashCmdList.GLOBALALTHELPER = function(msg)
	local db = InitDB()
	-- WHAT: Split "command argument" and normalise case.
	-- WHY:  A simple two-token grammar is all the commands need.
	local cmd, arg = (msg or ""):match("^%s*(%S*)%s*(.-)%s*$")
	cmd = (cmd or ""):lower()

	if cmd == "" or cmd == "scan" then
		-- WHAT: Recalculate now and print the numbers in chat (not written to disk until logout/reload).
		RunScan("manual")

	elseif cmd == "save" then
		SaveNow()

	elseif cmd == "options" or cmd == "config" then
		-- WHAT: Open the options window (also reachable when the minimap button is hidden).
		ToggleOptions()

	elseif cmd == "auto" then
		-- WHAT: Toggle or set the recalculation on logout.
		-- WHY:  Lets the user skip the short logout freeze; the button/`save` then still refreshes cheap stats only.
		if arg == "on" then db.config.autoScan = true
		elseif arg == "off" then db.config.autoScan = false
		else db.config.autoScan = not db.config.autoScan end
		Print("Recalculate on logout: " .. (db.config.autoScan and "ON" or "OFF"))

	elseif cmd == "minimap" then
		-- WHAT: Show/hide the minimap button.
		db.config.minimapHidden = not db.config.minimapHidden
		if minimapButton then minimapButton:SetShown(not db.config.minimapHidden) end
		Print("Minimap button: " .. (db.config.minimapHidden and "hidden" or "shown"))

	elseif cmd == "ignore" or cmd == "unignore" then
		-- WHAT: Exclude (or re-include) a character: the current one, or one named as "Name-Realm" or by its display
		--       name (e.g. "My Bank Alt"), matched case-insensitively against the export.
		-- WHY:  Bank alts etc. shouldn't appear on the dashboard or be scanned at logout. The data is kept (the dashboard
		--       hides ignored characters), so unignore restores the column straight away.
		local key, display = GetCharacterKey(), (GetUnitName and GetUnitName("player")) or UnitName("player")
		if arg ~= "" then
			key, display = nil, arg
			local wanted = arg:lower()
			for k, entry in pairs(db.characters) do
				if k:lower() == wanted or (entry.name and entry.name:lower() == wanted) then key, display = k, entry.name or k end
			end
			for k, name in pairs(db.ignored) do
				if k:lower() == wanted or (type(name) == "string" and name:lower() == wanted) then key, display = k, name end
			end
			if not key then
				Print("No exported character named '" .. arg .. "'. Log into it and type /gah " .. cmd .. " instead.")
				return
			end
		end
		if cmd == "ignore" then
			db.ignored[key] = display or key
			Print("Ignoring " .. (display or key) .. ": not scanned, hidden from the dashboard after the next save (its gold still counts in the total).")
		else
			db.ignored[key] = nil
			Print("No longer ignoring " .. (display or key) .. ". It will be scanned at its next logout.")
		end

	elseif cmd == "ignored" then
		-- WHAT: List ignored characters.
		local any = false
		for k, name in pairs(db.ignored) do Print("Ignored: " .. tostring(name) .. " (" .. k .. ")"); any = true end
		if not any then Print("No characters are ignored.") end

	elseif cmd == "forget" then
		-- WHAT: Remove a character's saved data ("forget Name-Realm", default current character).
		-- WHY:  Deleted/renamed alts would otherwise linger as dashboard columns forever.
		local key = (arg ~= "" and arg) or GetCharacterKey()
		if db.characters[key] then
			db.characters[key] = nil
			-- WHAT: Drop its progress history too. WHY: A forgotten character should leave nothing behind.
			db.history[key] = nil
			Print("Forgot " .. key .. ".")
		else
			Print("No data for " .. key .. ".")
		end
		-- WHAT: Drop its known recipes as well. WHY: A deleted crafter must stop appearing in tooltips.
		if db.crafters[key] then db.crafters[key] = nil; Print("Forgot " .. key .. "'s recipes.") end
		-- WHAT: And its bag/bank counts. WHY: A deleted character's materials must not appear in mail lists.
		if db.inventory[key] then db.inventory[key] = nil; Print("Forgot " .. key .. "'s bags and bank.") end
		-- WHAT: And its saved upgrade list. WHY: A deleted character mustn't keep asking for crafts on the dashboard.
		if db.upgrades[key] then db.upgrades[key] = nil; Print("Forgot " .. key .. "'s upgrade list.") end

	elseif cmd == "crafters" then
		-- WHAT: List every saved crafter, profession, skill and recipe count (Crafting.lua).
		-- WHY:  Lets the user check in-game what the tooltip line knows, without opening the dashboard.
		if ns.PrintCrafters then ns.PrintCrafters() end

	elseif cmd == "scanitems" then
		-- WHAT: Build or refresh the item database for the dashboard's Sets page (ItemScan.lua).
		if ns.ScanItemsCommand then ns.ScanItemsCommand(arg) end

	else
		Print("Commands: /gah [scan] | options | save | auto [on|off] | minimap | ignore [name] | unignore [name] | ignored | forget [Name-Realm] | crafters | scanitems [stop|status|full]")
	end
end
