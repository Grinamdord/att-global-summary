# Global Alt Helper

**Everything about all your alts on one page: AllTheThings progress, transmog sets and weapons in 3D, crafting for your alts, gold, rested XP and talent plans.**

AllTheThings shows the character you're logged in on. Global Alt Helper saves each character's progress when you log out. A companion dashboard on your own PC then puts them all together: every zone, dungeon, raid and profession, one column per character, plus pages for item sets, weapons and crafting.

> Unofficial companion addon. It isn't made by or affiliated with the AllTheThings team. **AllTheThings is required.**

## What you get

- **One table for all your alts.** Completion % for every zone, dungeon/raid and profession, with characters grouped by race and coloured by class. Hover a name for level, gold, location, item level, deaths and recent gains.
- **"Needs a login" hints.** When one character collects something account-wide that another can use (armour type, class, race, faction and profession all count), the other character is flagged, so you know whose numbers are out of date.
- **History chart.** Progress over time for every character, from the last 24 hours to all time.
- **Gold total** across the account, including hidden bank alts.
- **Rested XP** at a glance, estimated up to the present, including when it will be full.
- **Talent planner (WoW: Forever).** Choose a levelling build per character, primary and secondary. The dashboard highlights the next talent to take, with full trees and an editor for your own builds.
- **Optional character renders.** Your character's armory image on its talent page, using your own free Battle.net API key.

### Transmog: sets and weapons (WoW: Forever)

- **Every item set**, with or without a set bonus: white, green, blue and purple sets, Tier 0.5 styles included. Each set shows which looks your account has collected (looks are account-wide, so one scan covers everyone), its level range and armour type. Hover a piece to see where it drops.
- **Every weapon, shield and off-hand look**, collected or not, with a filter for what each class can use. Items that share a look are grouped, since you only need one of them.
- **Filters** for character, quality, level, set bonus, completed / not completed, and a search box.

### 3D preview (WoW: Forever)

- **See any of your characters in a set.** Their own race (Skyborne included) and body type, on the high-resolution models, with the set over their current gear or on its own.
- **Try on any weapon or off-hand** over whatever is showing, to plan a whole outfit. Pick versions of a piece, hide the helm or cloak, or switch to another alt.
- **Weapons on their own**, turnable and zoomable, for a close look at daggers, wands and off-hands.

### Crafting for your alts

- **Who can make what.** Each crafter's recipes are saved when you open the profession window. Any item tooltip, on any character, then says which of your characters can craft it, or why not yet (recipe not learned, skill too low).
- **What to craft.** With the GearQuest addon installed, each alt's crafted gear upgrades are listed so you can tick them.
- **Who mails what.** Tick crafts and the dashboard works out the materials from every character's bags, bank and mailbox, and the fewest mails to get them to the crafter. Anything nobody has is listed as missing.

## How it works

1. The addon recalculates each character's numbers at logout and saves them with WoW's normal SavedVariables. There's no extra load while you play.
2. The dashboard is a small local program. It reads those saved files and shows them in your browser. Nothing is uploaded anywhere; it only listens on your own PC (127.0.0.1). A light in its toolbar shows whether it's running; if you close its window, the page says so and reconnects by itself when you start it again. In game, the minimap button's tooltip shows how up to date the dashboard's copy of your character is.
3. For the Sets and Weapons pages, press **Scan items** once in the addon's window (minimap button). It reads every item AllTheThings knows, takes a few minutes, and only needs repeating after big game patches; collected looks update at every logout.
4. The 3D preview uses Wowhead's model viewer and needs an internet connection. The dashboard fetches the models for you and keeps a copy, so a look you've viewed opens instantly next time. Only item numbers are sent, nothing about you or your characters.

## Installing

**Addon:** install from CurseForge as usual. Make sure AllTheThings is installed too.

**Dashboard (Windows):**
1. Install [Python 3](https://www.python.org/downloads/) and tick *Add python.exe to PATH*.
2. Download the dashboard zip: [latest release on GitHub](https://github.com/Grinamdord/global-alt-helper/releases/latest) (the *GlobalAltHelper-Dashboard* zip). Unzip it anywhere.
3. Double-click **Start Dashboard.cmd**. Your browser opens the dashboard. Keep the console window open while you use it.
4. Log out of each character once, so the addon saves its numbers.

If WoW isn't in `C:\Program Files (x86)\World of Warcraft`, copy `data\settings.example.json` to `data\settings.json` and enter your WoW folder.

## In game

- **Minimap button:** options, **Save now** (reloads the UI so the dashboard updates straight away), **Scan items** with a progress bar, and a list where you can hide characters such as bank alts.
- `/gah options`: the same window, even when the minimap button is hidden.
- `/gah save`: save now.
- `/gah ignore [name]` and `/gah unignore [name]`: hide or show a character. A hidden character's gold still counts in the total.
- `/gah forget Name-Realm`: delete a character's saved data.
- `/gah scanitems`: the item scan (`stop`, `status`, `full` to redo everything).

## Supported versions

Retail and WoW: Forever, the same as AllTheThings. The talent planner, the Sets and Weapons pages and the 3D preview are for Forever only.

## Credits

- [AllTheThings](https://www.curseforge.com/wow/addons/all-the-things), which provides all the collection data. This addon only reads it.
- Talent tree data for WoW: Forever comes from [talentsforever.com](https://talentsforever.com/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Icons load from Wowhead's icon server.
- Draft levelling builds are partly based on Method.gg's WoW: Forever guides. They're editable, so check them against a current guide.
- 3D models and the model viewer are [Wowhead](https://www.wowhead.com/forever)'s, loaded at run time for personal viewing; nothing of theirs is included in this download.
- Crafted-upgrade suggestions come from the GearQuest addon, when installed.

Author: Grinamdord · Source and issues: [github.com/Grinamdord/global-alt-helper](https://github.com/Grinamdord/global-alt-helper)
