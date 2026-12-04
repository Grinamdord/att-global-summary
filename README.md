# Global Alt Helper

A WoW companion addon for [AllTheThings](https://www.curseforge.com/wow/addons/all-the-things), plus a local web dashboard. It shows ATT completion % for every character, broken down by zone, dungeon/raid, and profession.

## Layout

```
addon/GlobalAltHelper/   WoW addon (copy or junction into Interface/AddOns)
web/                      Dashboard (vanilla HTML/JS + a small Python helper)
art/                      Icon source (icon.svg) and the CurseForge logo
tools/                    build-art.ps1 (icon → in-game TGA, logo PNG), build-release.ps1 (release zips)
```

## Dashboard

Double-click **`Start Dashboard.cmd`**. It starts a small local helper (`web/serve.py`, Python standard library only) and opens the dashboard in your browser. Keep that console window open while you use the dashboard; closing it stops the helper.

- The helper finds every `GlobalAltHelper.lua` under `C:\Program Files (x86)\World of Warcraft\<_forever_|_retail_>\WTF\Account\*\SavedVariables\` by itself, for all accounts.
  - WoW installed somewhere else? Copy `data/settings.example.json` to `data/settings.json` and put your WoW folder in `wowRoots`.
- It needs Python 3 (python.org; tick *Add python.exe to PATH*). `Start Dashboard.cmd` tries `python` and then `py`.
- The page checks for changes every 5 seconds, so a `/reload` or logout in game shows up on its own.
- The helper listens only on `127.0.0.1:8765` (your own machine). It serves only the `web/` folder and those export files.

The helper exists because Edge and Chrome won't let a web page open files under Program Files ("system files"). If you open `web/index.html` directly instead, the page falls back to a **Choose file…** button, which only works for a copy of the file kept outside Program Files.

What it shows:
- **Columns:** characters, grouped under a merged race header (Alliance races first, then Horde). Characters are ordered by class within each race and coloured with the in-game class colour.
- **Rows:**
  - **Zones** are grouped by continent. Retail can switch to grouping by expansion.
  - **Dungeons & Raids** are grouped by expansion in Retail, and by Dungeons/Raids in Forever.
  - **Professions** has a Primary row and a Secondary row for each character's two main professions, then one row each for Cooking, Fishing, First Aid and Archaeology. Each profession cell shows the icon, skill level and %.
    - The crafting profession goes in Primary and the gathering one (Herbalism, Mining, Skinning) in Secondary.
    - Two crafting or two gathering professions are placed alphabetically.
    - A character with only one main profession has it in the Primary row.
- **Totals:** each character's total is ATT's overall %. The "All characters" column adds up every character's collected items and totals (weighted, not an average of the %s). The Primary profession rows have no all-characters total, because their characters have different professions.
- **Colours and levels:** cells run red → yellow → green by %. A "—" means nothing in that row is collectible for that character. The recommended level appears next to each zone and instance, and **Sort: Level** orders the rows within each group by level.
- **Layout:** sections and groups are collapsible, and **Collapse all** shows only the group summaries. Thick lines separate race groups and continent/expansion groups. ◉ marks the zone a character was in at their last scan.
- **Gold total:** the "All characters" header shows the gold of every character together, including ignored (hidden) ones such as a bank alt. Hover it to see which hidden characters are included.
- **Rested XP:** a thin blue bar under each levelling character's name shows banked rested XP. A full bar is WoW's cap of 1.5 levels.
  - The addon saves XP and rested XP at logout, and whether the character was in an inn or city.
  - The dashboard estimates what has built up since then: 5% of a level per 8 hours in an inn or city, a quarter of that elsewhere.
  - The hover card shows the % into the level, rested XP as % of a level, and when it will be full.
  - Max-level characters have no bar.
- **Hover card:** hover a character name to see their level, last scan, location, gold, XP and rested XP, guild, deaths, item level, zones and instances at 100%, closest and furthest zone, profession levels, and progress over time (items collected in the last 7 and 30 days, and since tracking began).
- **Needs a login (↻):** a banner above the table lists characters whose numbers are probably out of date, and their names get a ↻ marker. The hover card's *Data* line says why, e.g. "2 appearances, 1 mount". A character is flagged when:
  - another character of the same WoW account collected something account-wide (appearances, recipes, mounts, pets, toys, titles, per ATT's settings) since its last save **that this character can use**; or
  - it was scanned with an older ATT version than the one now installed.

  "Can use" follows ATT's own filters for that character: armour and weapon types for its class, plus class, race, faction and profession limits. A mail piece doesn't flag a mage, and a Blacksmithing recipe only flags blacksmiths.
  - The addon logs each logout's new account-wide collections with these details.
  - A character saved before the log existed falls back to counting every new collection, of any type, until its next login.
  - Characters saved before staleness tracking show "not checked yet".

  Log in and out with the character to refresh.
- **Trend chart:** the hover card ends with a small chart of the character's overall % over time, with its lowest and highest % and the first and latest save dates on the axes.
- **History view:** the **Table | History** switch in the toolbar opens a chart with one line per character, drawn in class colours. Characters of the same class get dashed lines.
  - Choose the range (24 hours, 7 / 30 / 90 days, all) and the measure (overall %, or items collected).
  - The time axis adapts to the range shown: minutes and hours, then days, months and years.
  - Click a name in the legend to hide or show that character.
  - Hover the chart: it snaps to the nearest save and shows every character's value at that moment, with "+N" for that save's gains.

  History starts with the first save after installing this version. The addon records a snapshot at every save (logout, **Save now**, `/reload`), even when nothing changed, so each save shows as a dot on the chart.

### Talents (Forever only)

The **Talents** view (third option in the Table | History | Talents switch) tells you which talent to take next while levelling.
- **Pick builds:** each character card has a *Primary* and a *Secondary* build picker. The secondary is for dual spec; until it's learned, the card says so, but you can choose its build in advance.
- **Next talent:** once a character has logged out with this addon version, the card shows its current point split. It also shows **"N points to spend:"** with the next talents and their ranks, or "Next at level N" when no point is waiting, plus the two talents after that.
- **Off-plan points:** points the character has in talents the build doesn't plan are listed as "Not in the plan".
- **Character pages:** a sidebar on the left lists *Overview* (the cards), then the characters grouped by race in the table's order (Alliance races first). Race headings are faction-coloured. Each character shows its level, and ● marks one with a talent point to spend.
  - A character's page shows its three trees for the Primary or Secondary spec (● marks the active one).
  - Talent states: the **next** talent glows gold; **in progress** has a green border; **finished** (every point the plan puts there) is greyed out with ✓; **planned later** is dimmed with a dashed border; points **beyond the plan** have an orange border.
  - Beside the trees is the build's point list by level: done steps are greyed, the next ones highlighted, and it opens scrolled to the next step.
- **Draft builds:** every class has one draft per specialization, three each, all legal 51-point paths in the Forever trees.
  - **From Method.gg's guides** (WoW Forever levelling guides, updated 14–24 Nov 2026): Warrior Arms and Protection, Mage Frost, Hunter Beast Mastery, Paladin Retribution, all three Warlock specs, and Druid Feral and Balance (Method.gg names the talents; the point counts are Claude's). Claude filled in any points the guides didn't name.
  - **Mostly Claude's own**, because no guide covers them: the rest, including all Priest, Rogue and Shaman drafts and Druid Restoration. Check them against a guide.
  - Each draft's note in the editor says which parts came from where.
- **Edit:** opens the build editor, with the three trees and the ordered list of 51 points by level.
  - **Click a talent** to add a point, after the selected step if one is selected. **Right-click** removes its last point.
  - **↑ ↓ ×** on a step move it or remove it.
  - Points that break the tree rules (row not unlocked yet, prerequisite not maxed) are moved to the first legal level and marked ↧.
  - **Save** keeps your version. **Reset to draft** brings back the draft. **Save as new build** keeps both.
- **Where it's saved:** your choices go to `data/talent-plans.json` in the project folder (through the helper), with a copy in the browser.
- **Tree data:** talent trees and icons are WoW Forever 1.60.1 data from [talentsforever.com](https://talentsforever.com/) (CC BY 4.0), stored in `web/talents/`. Talent and profession icons load from Wowhead's icon server (`wow.zamimg.com`) when shown, so they need an internet connection; the project doesn't redistribute Blizzard's art.

### Character renders (what the character looks like)

A character's Talents page can show Blizzard's own render of the character, the image the armory uses. Blizzard updates it each time the character logs out. It comes from the official Battle.net API, so it needs a free API client. One-time setup:

1. Go to <https://develop.battle.net/access/clients> and sign in with your Battle.net account.
2. Click **Create Client**.
   - Any name works (e.g. "ATT dashboard").
   - For **Redirect URLs**, enter `http://localhost`. It isn't used, but the form requires one.
   - Leave **Service URL** empty, and describe the intended use as "personal dashboard".
3. Copy the **Client ID** and **Client Secret**.
4. In the project's `data` folder, copy `blizzard-api.example.json` to **`blizzard-api.json`** and paste both values in.
   - `region` is your WoW region (`us`, `eu`, `kr` or `tw`). Remove the line to have the helper try each one.
   - The file is git-ignored. The secret stays on your PC and is only used by the helper (`serve.py`); the page never sees it.
5. Restart the dashboard (close the console window, then double-click **Start Dashboard.cmd**).

How it works:
- Forever characters are looked up by name alone, e.g. "Example Name" → `example-name` in namespace `profile-forever-<region>` ([wowdb.dev's Forever API guide](https://wowdb.dev/forever-api)).
- Image links are cached in `data/media-cache.json` for 6 hours ("not found" for 1 hour). The images themselves load from Blizzard's render server.
- A character that has never logged out since Forever launched may have no render yet.
- **Backdrop:** Forever's API gives only the figure, on a transparent background. A **Class | Faction | Scenery** switch on the render chooses what's drawn behind it, and the page remembers the choice:
  - **Class:** a glow in the class colour.
  - **Faction:** blue or red with a simple drawn shield or banner (not Blizzard's crests).
  - **Scenery:** a drawn landscape of the race's home zone: Elwynn, Dun Morogh, Teldrassil, Durotar, Tirisfal or Mulgore.

Firefox has no File System Access API, so the page falls back to a plain file picker there and you have to pick the file again on each visit.

## Install the addon

Link the addon folder into each flavor you play. A junction means edits here apply everywhere. Run in PowerShell:

```powershell
$src = "$env:USERPROFILE\Desktop\GlobalAltHelper\addon\GlobalAltHelper"
foreach ($f in '_retail_','_forever_') {
  New-Item -ItemType Junction -Path "C:\Program Files (x86)\World of Warcraft\$f\Interface\AddOns\GlobalAltHelper" -Target $src
}
```

After moving this folder, re-aim the junctions with `powershell -ExecutionPolicy Bypass -File tools\migrate-to-globalalthelper.ps1 -Relink` (game closed).

## License

MIT, see [LICENSE](LICENSE).

Third-party content, not covered by the MIT license:
- `web/talents/forever-trees.js`: WoW: Forever talent tree data from [talentsforever.com](https://talentsforever.com/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- World of Warcraft names, icons and character renders belong to Blizzard Entertainment. Icons and renders load from Wowhead's and Blizzard's servers at run time and aren't included in this project.

## Releasing

1. Bump `## Version:` in `addon/GlobalAltHelper/GlobalAltHelper.toc`.
2. If `art/icon.svg` changed: `powershell -ExecutionPolicy Bypass -File tools\build-art.ps1`. This writes `addon/GlobalAltHelper/media/icon.tga`, `art/curseforge-logo.png` and `web/icon.svg`.
3. Run `node tools\check-builds.js`. It fails if a class in the tree data has no builds, or if a build has an unknown talent, the wrong number of points, or points out of legal order.
4. Run `powershell -ExecutionPolicy Bypass -File tools\build-release.ps1`. It writes two zips into `dist/`:
   - `GlobalAltHelper-<version>.zip`: the addon. Upload this to CurseForge.
   - `GlobalAltHelper-Dashboard-<version>.zip`: the dashboard, as a separate download.
   - Both are built from an allow-list. The build stops if a private file gets in: `blizzard-api.json`, `media-cache.json`, `talent-plans.json`, `settings.json`, `__pycache__`.
5. The CurseForge page text is in `docs/curseforge-description.md`.

## In-game commands

| Command | Effect |
|---|---|
| Minimap button (ring-and-bars icon) | Opens the **options window**. It has **Save now for dashboard** (asks Yes/Cancel, then recalculates and reloads the UI; not available in combat), *Recalculate on logout*, *Show minimap button*, and a character list where you **uncheck a character to ignore it**. Drag the button to move it around the minimap. |
| `/gah options` | Open the options window (works even when the minimap button is hidden) |
| `/gah save` | Same as the button, without the confirmation |
| `/gah` | Recalculate and print the numbers in chat (written to disk at the next logout/reload) |
| `/gah auto on\|off` | Recalculate on logout (default on) |
| `/gah minimap` | Show or hide the minimap button |
| `/gah ignore [name]` | Ignore a character (e.g. a bank alt): it's no longer scanned and is hidden on the dashboard. Its data is kept, and its gold is still saved at each logout and counted in the gold total. Without a name it applies to the current character. The name can be the in-game name ("My Bank Alt") or `Name-Realm`. |
| `/gah unignore [name]` | Include it again; its kept data reappears straight away |
| `/gah ignored` | List ignored characters |
| `/gah forget [Name-Realm]` | Delete a character's saved data |

Don't use `/attexport`: that's ATT's own Export window.

WoW writes SavedVariables only on logout, exit, character switch, or `/reload`. The addon recalculates at exactly that moment, so a normal log-out always saves current numbers. WoW has no way to save without one of those, so the button does a UI reload.

## Output

The scan writes to `WTF/Account/<ACCOUNT>/SavedVariables/GlobalAltHelper.lua`. Retail and `_forever_` each have their own copy of this file.

```lua
GlobalAltHelper = {
  schemaVersion = 2,
  config = { autoScan = true },
  meta = { attVersion = "5.4.19", gameVersion = "...", projectID = 1 },
  characters = {
    ["Name-Realm"] = {
      class, classFile, race, faction, level, lastUpdated, mode,
      global      = { progress, total, percent },   -- ATT Main List total
      currentZone = uiMapID,                         -- key into zones (nearest listed ancestor of where the scan ran)
      name, realm, classColor, raceName,                         -- display name, realm, class colour (RRGGBB)
      stats       = { gold, zone, subzone, guild, deaths, itemLevel, itemLevelEquipped, lastSeen,
                      xp, xpMax, rested, resting, maxLevel },  -- refreshed on logout too; resting = in an inn/city
      zones       = { [uiMapID] = { name, level = "continent"|"zone"|"subzone", continentID, parentMapID,
                                    expansionID, expansion, levelMin, levelMax, progress, total, percent } },  -- every zone in ATT
      instances   = { [instanceID]  = { name, type = "dungeon"|"raid", expansionID, expansion, levelMin, levelMax, progress, total, percent } },
      professions = { [skillLineID] = { name, kind = "primary"|"secondary", rank, maxRank, progress, total, percent } },  -- known professions only
      attVersion, accountWide,   -- staleness signals: ATT version at the scan, account-wide collection count at the scan
      classID, raceID, factionID, filters,   -- ATT's class/race/faction IDs and the ATT item-type filter IDs this character shows
      talents     = { active, numGroups, unspent, groups = { [1] = { [talentName] = rank }, [2] = {...} } },  -- spent points per spec
    },
  },
  -- Account-wide things collected per session (written at logout). Trimmed once every character has saved past them.
  awLog = {
    start = firstLogTime,
    entries = { { ts = logoutTime, k = "Transmog", id = sourceID, f = filterID, loc, c = { classIDs }, races = { raceIDs }, r = factionID, sk = skillID },
                { ts = logoutTime, bulk = n }, ... },   -- bulk: too many in one session to list (e.g. ATT refresh); counts for everyone
  },
  -- One snapshot per save, even when nothing changed. rows holds every row in the first snapshot, then only rows that changed (empty when none did).
  history = {
    ["Name-Realm"] = { { ts = saveTime, d = "2026-11-25", p = collected, t = total, rows = { z = { [uiMapID] = { p, t } }, i = {...}, p = {...} } }, ... },
  },
}
```

## Where the numbers come from

- Everything comes from one read-only `TopLevelUpdateGroup` pass over ATT's **main window** (Main List) tree, after ATT finishes its background cost calculation. The overall number is verified against ATT's own saved `PrimeData`.
- **Zone numbers match the Zones section of ATT's main window, not the Mini List.** The Mini List also pulls in content linked to a zone from elsewhere in ATT, so its numbers differ; Elwynn, for example, is 126/155 in the main window and 193/272 in the Mini List.
  - Building Mini Lists for zones the player isn't in changed ATT's own in-game numbers until `/reload` (`docs/incidents/incident-004`), so the addon doesn't do it.
  - A collected item counts in every zone that lists it, so no character needs to visit a zone for its row to stay current.
- Every zone in ATT is exported for every character, including zones the character has never visited. A parent row's total already includes its children's totals.
- `expansionID` is the expansion the zone was introduced in. It comes from ATT's "added with patch" value on the zone or its continent. Group by `continentID` or by `expansionID`.
- All numbers respect the logged-in character's ATT filters. If ATT is in Account or Debug mode, the numbers are no longer per-character, and the `mode` field records that.
