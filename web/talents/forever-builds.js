// WHAT: Draft levelling talent builds for WoW Forever, one ordered list of 51 points per build (level 10 → 60).
// WHY:  User asked for "the standard levelling build" ahead of time. Three weeks after launch no site publishes a
//       per-level order, so these are drafts: the talents and their order follow Method.gg's Forever levelling guides
//       (updated 14–24 Nov 2026) where the guide names them, and Claude filled the remaining points so every build is a
//       legal 51-point path in talentsforever.com's 1.60.1 trees. `notes` says which parts are which.
//       Format: points = [talent name, number of points] in the order to take them. Names must match forever-trees.js;
//       the dashboard flags any that don't. Edit freely — the Talents view also lets you reorder in the page.
window.ATT_TALENT_BUILDS = {
	WARRIOR: [
		{
			id: 'warrior-arms', name: 'Arms (two-hander)', draft: true,
			source: { label: 'Method.gg – Warrior levelling', url: 'https://www.method.gg/wow-forever/wow-forever-warrior-leveling-guide-and-talents' },
			notes: 'Method order: Improved Rend, Tactical Mastery, Deep Wounds, Bloodthrill, Sweeping Strikes, Weaponmaster, Mortal Strike, then Fury (Unbridled Wrath, Enrage). Ranks and filler points by Claude (32/19/0, as Warcraft Tavern\'s image suggests).',
			points: [
				['Improved Rend', 3], ['Improved Heroic Strike', 2], ['Improved Tactical Mastery', 3], ['Improved Overpower', 2],
				['Deep Wounds', 3], ['Anger Management', 1], ['Improved Heroic Strike', 1], ['Two-Handed Weapon Specialization', 3],
				['Impale', 2], ['Sweeping Strikes', 1], ['Bloodthrill', 2], ['Weaponmaster', 5], ['Improved Slam', 2], ['Mortal Strike', 1],
				['Cruelty', 5], ['Unbridled Wrath', 5], ['Enrage', 5], ['Piercing Howl', 1], ['Furious Precision', 3], ['Improved Charge', 1],
			],
		},
		{
			id: 'warrior-fury', name: 'Fury (dual-wield)', draft: true,
			notes: 'Claude\'s draft (Method covers Arms and Protection; Warcraft Tavern\'s Fury build is an image, ~11/40/0): Fury first with Cruelty, Unbridled Wrath, Enrage, Piercing Howl, Dual Wield Specialization, Death Wish, Flurry and Bloodthirst at 40, then Arms for Tactical Mastery and Anger Management. Check it against a guide before relying on it.',
			points: [
				['Cruelty', 5], ['Unbridled Wrath', 5], ['Enrage', 5], ['Piercing Howl', 1], ['Dual Wield Specialization', 5], ['Death Wish', 1],
				['Blood Craze', 3], ['Flurry', 3], ['Improved Whirlwind', 2], ['Bloodthirst', 1], ['Gore Drinker', 2], ['Furious Precision', 3],
				['Improved Execute', 2], ['Reckless Swings', 1], ['Lingering Rage', 1],
				['Improved Heroic Strike', 3], ['Improved Rend', 2], ['Improved Tactical Mastery', 3], ['Improved Overpower', 2], ['Anger Management', 1],
			],
		},
		{
			id: 'warrior-prot', name: 'Protection (one-hander, solo)', draft: true,
			source: { label: 'Method.gg – Warrior levelling', url: 'https://www.method.gg/wow-forever/wow-forever-warrior-leveling-guide-and-talents' },
			notes: 'Method order: Shield Specialization, Improved Thunder Clap, Improved Bloodrage, then at 20 Master of Defense, Improved Revenge, Vanguard, then Bastion and Focused Rage. Shield Slam capstone and the Arms points by Claude.',
			points: [
				['Shield Specialization', 5], ['Improved Thunder Clap', 3], ['Improved Bloodrage', 2], ['Master of Defense', 2],
				['Improved Revenge', 3], ['Vanguard', 1], ['Last Stand', 1], ['Anticipation', 3], ['Focused Rage', 3],
				['Concussion Blow', 1], ['Anticipation', 2], ['Bastion', 5], ['Shield Slam', 1],
				['Improved Rend', 3], ['Improved Heroic Strike', 2], ['Improved Tactical Mastery', 3], ['Improved Overpower', 2],
				['Deep Wounds', 3], ['Anger Management', 1], ['Improved Heroic Strike', 1], ['Impale', 2], ['Deflection', 2],
			],
		},
	],
	MAGE: [
		{
			id: 'mage-fire', name: 'Fire → Arcane', draft: true,
			notes: 'Claude\'s draft (Method only covers Frost for Mage): Fire to Combustion by 40 (Accelerant, Ignite, Pyroblast, Heating Up, Master of Elements, Critical Mass, Blast Wave, Fire Power), then Arcane for Clearcasting and Arcane Meditation. Check it against a guide before relying on it.',
			points: [
				['Accelerant', 5], ['Ignite', 5], ['Pyroblast', 1], ['Improved Fire Blast', 2], ['Impact', 3], ['Heating Up', 1],
				['Master of Elements', 3], ['Critical Mass', 3], ['Blast Wave', 1], ['Incineration', 1], ['Fire Power', 3],
				['Incineration', 2], ['Combustion', 1], ['Incineration', 2],
				['Wand Specialization', 2], ['Arcane Resilience', 3], ['Arcane Concentration', 5], ['Magic Absorption', 2],
				['Arcane Subtlety', 2], ['Arcane Impact', 1], ['Arcane Meditation', 3],
			],
		},
		{
			id: 'mage-arcane', name: 'Arcane → Frost', draft: true,
			notes: 'Claude\'s draft: Arcane Blast / Missile Barrage early, Arcane Wrath, Presence of Mind, Arcane Mind and Arcane Power by 41, then Frost for Ice Lance, Ice Block and Shatter. Check it against a guide before relying on it.',
			points: [
				['Wand Specialization', 2], ['Improved Channeling', 3], ['Missile Barrage', 2], ['Arcane Concentration', 3], ['Arcane Blast', 1],
				['Arcane Impact', 3], ['Arcane Concentration', 2], ['Arcane Wrath', 1], ['Arcane Meditation', 3], ['Presence of Mind', 1],
				['Arcane Mind', 5], ['Arcane Instability', 3], ['Improved Channeling', 2], ['Arcane Power', 1],
				['Improved Frostbolt', 5], ['Precision', 3], ['Frostbite', 2], ['Ice Lance', 1], ['Ice Shards', 4], ['Ice Block', 1], ['Shatter', 3],
			],
		},
		{
			id: 'mage-frost', name: 'Frost → Arcane', draft: true,
			source: { label: 'Method.gg – Mage levelling', url: 'https://www.method.gg/wow-forever/wow-forever-mage-leveling-guide-and-talents' },
			notes: 'Follows Method closely: 10–25 Improved Frostbolt, Precision, Frostbite, Ice Lance, Ice Shards (3), Ice Block at 25; 26–42 Shatter, Fingers of Frost, Improved Cone of Cold, Winter\'s Chill, Cold Snap, Ice Barrier, then max Cone of Cold and Ice Shards; 43–60 Arcane (Improved Channeling, Arcane Concentration, Missile Barrage, Arcane Subtlety, Arcane Blast at 57, Arcane Meditation last). One Ice Shards point moved earlier so Fingers of Frost\'s row is unlocked.',
			points: [
				['Improved Frostbolt', 5], ['Precision', 3], ['Frostbite', 2], ['Ice Lance', 1], ['Frostbite', 1], ['Ice Shards', 3],
				['Ice Block', 1], ['Shatter', 3], ['Ice Shards', 1], ['Fingers of Frost', 2], ['Improved Cone of Cold', 2], ['Cold Snap', 1],
				['Winter\'s Chill', 5], ['Ice Barrier', 1], ['Improved Cone of Cold', 1], ['Ice Shards', 1],
				['Improved Channeling', 5], ['Arcane Concentration', 5], ['Missile Barrage', 2], ['Arcane Subtlety', 2],
				['Arcane Blast', 1], ['Arcane Meditation', 3],
			],
		},
	],
	HUNTER: [
		{
			id: 'hunter-bm', name: 'Beast Mastery → Marksmanship', draft: true,
			source: { label: 'Method.gg – Hunter levelling', url: 'https://www.method.gg/wow-forever/wow-forever-hunter-leveling-guide-and-talents' },
			notes: 'Follows Method: 10–24 Deadly Aspects, Focused Fire, Improved Revive Pet, Endurance Training (1), Pathfinding, Unleashed Fury; 25–40 Summon Hawk at 25, Bestial Swiftness, Unleashed Fury and Frenzy at 4/5, Intimidation, Bestial Discipline, Bestial Wrath; 41–60 Lethal Attacks, Careful Aim, Rapid Killing, Efficiency, Trueshot Aura, Mortal Shots 4/5. Ferocity 5/5 added by Claude: Frenzy requires it.',
			points: [
				['Deadly Aspects', 5], ['Focused Fire', 2], ['Improved Revive Pet', 2], ['Endurance Training', 1], ['Pathfinding', 2],
				['Unleashed Fury', 3], ['Summon Hawk', 1], ['Bestial Swiftness', 1], ['Unleashed Fury', 1], ['Ferocity', 2],
				['Intimidation', 1], ['Ferocity', 3], ['Bestial Discipline', 1], ['Frenzy', 4], ['Bestial Discipline', 1], ['Bestial Wrath', 1],
				['Lethal Attacks', 5], ['Careful Aim', 5], ['Rapid Killing', 2], ['Efficiency', 3], ['Trueshot Aura', 1], ['Mortal Shots', 4],
			],
		},
		{
			id: 'hunter-mm', name: 'Marksmanship → Beast Mastery', draft: true,
			notes: 'Claude\'s draft (Method only covers Beast Mastery): Marksmanship to Sniper Shot by 40 (Lethal Attacks, Careful Aim, Mortal Shots, Trueshot Aura, Barrage, Ranged Weapon Specialization), then Beast Mastery for Deadly Aspects, Bestial Swiftness and Unleashed Fury. Check it against a guide before relying on it.',
			points: [
				['Lethal Attacks', 5], ['Careful Aim', 5], ['Rapid Killing', 2], ['Efficiency', 3], ['Mortal Shots', 5], ['Trueshot Aura', 1],
				['Barrage', 3], ['Scatter Shot', 1], ['Ranged Weapon Specialization', 5], ['Sniper Shot', 1],
				['Deadly Aspects', 5], ['Focused Fire', 2], ['Improved Aspect of the Monkey', 3], ['Bestial Swiftness', 1],
				['Unleashed Fury', 5], ['Pathfinding', 2], ['Ferocity', 2],
			],
		},
		{
			id: 'hunter-sv', name: 'Survival → Beast Mastery', draft: true,
			notes: 'Claude\'s draft: Survival to Lacerating Strikes by 40 (Survivalist, Surefooted, Deterrence, Predator\'s Edge, Expose Prey, Lightning Reflexes), then Beast Mastery as in the Marksmanship draft. Check it against a guide before relying on it.',
			points: [
				['Improved Tracking', 5], ['Survivalist', 5], ['Surefooted', 3], ['Deterrence', 1], ['Savage Strikes', 2], ['Predator\'s Edge', 5],
				['Expose Prey', 2], ['Survivalist\'s Discipline', 2], ['Lightning Reflexes', 5], ['Lacerating Strikes', 1],
				['Deadly Aspects', 5], ['Focused Fire', 2], ['Improved Aspect of the Monkey', 3], ['Bestial Swiftness', 1],
				['Unleashed Fury', 5], ['Pathfinding', 2], ['Ferocity', 2],
			],
		},
	],
	PALADIN: [
		{
			id: 'paladin-ret', name: 'Retribution', draft: true,
			source: { label: 'Method.gg – Paladin levelling', url: 'https://www.method.gg/wow-forever/wow-forever-paladin-leveling-guide-and-talents' },
			notes: 'Method order: Benediction, Sanctified Judgement, Improved Judgement, Pursuit of Justice, Seal of Command, Conviction, Sacred Arbiter, Two-Handed Weapon Specialization, Vengeance, Champion of the Light, Unyielding Faith (1), Unsealed Wrath, then Holy (Divine Strength, Improved Seals, Holy Conduit). Repentance added (Unsealed Wrath requires it). Method\'s final Protection "Precision" needs 5 Protection points first, so Claude used Retribution Deflection and Holy Healing Light instead.',
			points: [
				['Benediction', 5], ['Sanctified Judgement', 3], ['Improved Judgement', 2], ['Pursuit of Justice', 2], ['Seal of Command', 1],
				['Conviction', 3], ['Sacred Arbiter', 1], ['Two-Handed Weapon Specialization', 3], ['Vengeance', 3], ['Repentance', 1],
				['Unyielding Faith', 1], ['Champion of the Light', 5], ['Unsealed Wrath', 1],
				['Divine Strength', 5], ['Improved Seals', 5], ['Holy Conduit', 2], ['Deflection', 5], ['Healing Light', 3],
			],
		},
		{
			id: 'paladin-holy', name: 'Holy → Retribution', draft: true,
			notes: 'Claude\'s draft (Method covers Retribution; its Protection dual-spec list wasn\'t readable): Holy to Light\'s Vigil by 40 (Divine Strength, Improved Seals, Holy Conduit, Holy Shock, Holy Power), then Retribution for Benediction, Judgement talents, Seal of Command and Two-Handed Weapon Specialization. Check it against a guide before relying on it.',
			points: [
				['Divine Strength', 5], ['Improved Seals', 5], ['Holy Conduit', 2], ['Divine Favor', 1], ['Reverence', 2], ['Divine Precision', 2],
				['Infusion of Light', 2], ['Oath of Light', 1], ['Holy Shock', 1], ['Boundless Light', 2], ['Consecrated Ground', 2],
				['Holy Power', 5], ['Light\'s Vigil', 1],
				['Benediction', 5], ['Sanctified Judgement', 3], ['Improved Judgement', 2], ['Pursuit of Justice', 2], ['Seal of Command', 1],
				['Conviction', 3], ['Sacred Arbiter', 1], ['Two-Handed Weapon Specialization', 3],
			],
		},
		{
			id: 'paladin-prot', name: 'Protection → Retribution', draft: true,
			notes: 'Claude\'s draft: Protection to Shieldsworn by 40 (Redoubt, Precision, Shield Specialization, Templar\'s Bulwark, Holy Shield, Iron Creed), then Retribution as in the Holy draft. Check it against a guide before relying on it.',
			points: [
				['Redoubt', 5], ['Precision', 3], ['Sacred Duty', 2], ['Shield Specialization', 2], ['Templar\'s Bulwark', 1], ['Toughness', 2],
				['Swift Judgement', 1], ['Anticipation', 4], ['Holy Shield', 1], ['Stoicism', 2], ['Toughness', 2], ['Iron Creed', 3],
				['Toughness', 1], ['Improved Righteous Fury', 1], ['Shieldsworn', 1],
				['Benediction', 5], ['Sanctified Judgement', 3], ['Improved Judgement', 2], ['Pursuit of Justice', 2], ['Seal of Command', 1],
				['Conviction', 3], ['Sacred Arbiter', 1], ['Two-Handed Weapon Specialization', 3],
			],
		},
	],
	WARLOCK: [
		{
			id: 'warlock-affliction', name: 'Affliction', draft: true,
			source: { label: 'Method.gg – Warlock levelling', url: 'https://www.method.gg/wow-forever/wow-forever-warlock-leveling-guide-and-talents' },
			notes: 'Follows Method\'s order point for point: Suppression 4, Improved Corruption 5, Improved Life Tap 1, Pandemic, Fel Concentration, Nightfall 2, Malevolence 2, Soul Siphon, Malevolence 2, Shadow Mastery 5, Malevolence 1, Siphon Life, Improved Life Tap, Improved Drains 3; at 46 Demonology (Unholy Power 5, Demonic Energies 2, Fel Vitality 3); finish with Improved Bane of Agony, Grim Reach, Suppression.',
			points: [
				['Suppression', 4], ['Improved Corruption', 5], ['Improved Life Tap', 1], ['Pandemic', 3], ['Fel Concentration', 3],
				['Nightfall', 2], ['Malevolence', 2], ['Soul Siphon', 3], ['Malevolence', 2], ['Shadow Mastery', 5], ['Malevolence', 1],
				['Siphon Life', 1], ['Improved Life Tap', 1], ['Improved Drains', 3],
				['Unholy Power', 5], ['Demonic Energies', 2], ['Fel Vitality', 3],
				['Improved Bane of Agony', 2], ['Grim Reach', 2], ['Suppression', 1],
			],
		},
		{
			id: 'warlock-demo', name: 'Demonology', draft: true,
			source: { label: 'Method.gg – Warlock levelling', url: 'https://www.method.gg/wow-forever/wow-forever-warlock-leveling-guide-and-talents' },
			notes: 'Follows Method\'s Demonology order: Suppression 4, Unholy Power 5, Fel Vitality, Demonic Energies 2, Master Summoner 2, Demonic Aegis, Demonic Embrace 1; from 29 Demonic Brand 3, Demonic Embrace 1, Fel Domination, Demonic Knowledge 3, Demonic Sacrifice, Soul Link, Master Demonologist, Demonic Pact; then Affliction (Improved Corruption 5, Suppression 1, Pandemic, Improved Bane of Agony, Malevolence 5). Ranks Method didn\'t state are filled to max.',
			points: [
				['Suppression', 4], ['Unholy Power', 5], ['Fel Vitality', 3], ['Demonic Energies', 2], ['Master Summoner', 2], ['Demonic Aegis', 2],
				['Demonic Embrace', 1], ['Demonic Brand', 3], ['Demonic Embrace', 1], ['Fel Domination', 1], ['Demonic Knowledge', 3],
				['Demonic Sacrifice', 1], ['Soul Link', 1], ['Master Demonologist', 5], ['Demonic Pact', 1],
				['Improved Corruption', 5], ['Suppression', 1], ['Pandemic', 3], ['Improved Bane of Agony', 2], ['Malevolence', 5],
			],
		},
		{
			id: 'warlock-destro', name: 'Destruction', draft: true,
			source: { label: 'Method.gg – Warlock levelling', url: 'https://www.method.gg/wow-forever/wow-forever-warlock-leveling-guide-and-talents' },
			notes: 'Follows Method\'s Destruction order: Suppression 4, Bane 5, Aftermath, Shadowburn at 24, Ruin 4, Conflagrate at 29, Ruin 1, Agonizing Flames, Fire and Brimstone, Bane of Havoc, Cataclysm 1, Shadow and Flame, fill Cataclysm, Improved Life Tap, Improved Corruption, Unholy Power 5, Demonic Energies 2. Claude added the Incinerate talent (the tree\'s capstone; Method says Shadow and Flame "unlocks Incinerate").',
			points: [
				['Suppression', 4], ['Bane', 5], ['Aftermath', 5], ['Shadowburn', 1], ['Ruin', 4], ['Conflagrate', 1], ['Ruin', 1],
				['Agonizing Flames', 3], ['Fire and Brimstone', 3], ['Bane of Havoc', 1], ['Cataclysm', 1], ['Shadow and Flame', 5],
				['Cataclysm', 2], ['Incinerate', 1],
				['Improved Life Tap', 2], ['Improved Corruption', 5], ['Unholy Power', 5], ['Demonic Energies', 2],
			],
		},
	],
	PRIEST: [
		{
			id: 'priest-shadow', name: 'Shadow (wand start)', draft: true,
			source: { label: 'Method.gg – Priest levelling', url: 'https://www.method.gg/wow-forever/wow-forever-priest-leveling-guide-and-talents' },
			notes: 'Method recommends Shadow for 41–60 but its build lists could not be read, so this whole build is Claude\'s: Wand Specialization first, Shadow to Shadowform at 40, then Discipline. Check it against a guide before relying on it.',
			points: [
				['Wand Specialization', 2], ['Spirit Tap', 5], ['Improved Shadow Word: Pain', 2], ['Improved Mind Blast', 3], ['Mind Flay', 1],
				['Improved Mind Blast', 2], ['Improved Mind Flay', 2], ['Vampiric Embrace', 1], ['Shadow Weaving', 3], ['Dark Inspiration', 1],
				['Devouring Contagion', 2], ['Dark Inspiration', 3], ['Darkness', 5], ['Shadowform', 1],
				['Twin Disciplines', 5], ['Mental Strength', 5], ['Improved Power Word: Shield', 3], ['Inner Focus', 1], ['Meditation', 3], ['Mental Agility', 1],
			],
		},
		{
			id: 'priest-disc', name: 'Discipline → Shadow', draft: true,
			notes: 'Claude\'s draft: Discipline to Power Infusion by 40 (Wand Specialization first, Mental Strength, Improved Power Word: Shield, Soul Warding, Penance, Renewed Hope, Divine Aegis), then Shadow for Spirit Tap, Mind Flay and Vampiric Embrace. Check it against a guide before relying on it.',
			points: [
				['Wand Specialization', 2], ['Twin Disciplines', 3], ['Mental Strength', 5], ['Improved Power Word: Shield', 3], ['Inner Focus', 1],
				['Twin Disciplines', 2], ['Soul Warding', 1], ['Improved Inner Fire', 3], ['Penance', 1], ['Renewed Hope', 4],
				['Divine Aegis', 3], ['Meditation', 2], ['Power Infusion', 1],
				['Spirit Tap', 5], ['Improved Shadow Word: Pain', 2], ['Improved Mind Blast', 3], ['Mind Flay', 1], ['Improved Mind Blast', 2],
				['Improved Mind Flay', 2], ['Vampiric Embrace', 1], ['Shadow Weaving', 3], ['Dark Inspiration', 1],
			],
		},
		{
			id: 'priest-holy', name: 'Holy (smite) → Discipline', draft: true,
			notes: 'Claude\'s draft (Method\'s levels 1–39 healing build couldn\'t be read): Holy to Prayer of Mending by 40 with the damage talents first (Holy Specialization, Divine Fury, Holy Nova, Searing Light, Holy Reach, Spiritual Guidance), then Discipline. Check it against a guide before relying on it.',
			points: [
				['Holy Specialization', 5], ['Divine Fury', 5], ['Holy Nova', 1], ['Improved Renew', 3], ['Twilight Focus', 1],
				['Searing Light', 2], ['Holy Reach', 2], ['Holy Binding', 1], ['Spiritual Guidance', 5], ['Spiritual Healing', 3], ['Spirit of Redemption', 1],
				['Litany of Light', 1], ['Prayer of Mending', 1],
				['Wand Specialization', 2], ['Twin Disciplines', 3], ['Mental Strength', 5], ['Improved Power Word: Shield', 3], ['Inner Focus', 1],
				['Mental Agility', 1], ['Improved Inner Fire', 3], ['Twin Disciplines', 2],
			],
		},
	],
	ROGUE: [
		{
			id: 'rogue-combat', name: 'Combat (swords, solo)', draft: true,
			source: { label: 'Method.gg – Rogue levelling', url: 'https://www.method.gg/wow-forever/wow-forever-rogue-leveling-guide-and-talents' },
			notes: 'Method recommends Combat for solo levelling with Blade Flurry as early as possible, Riposte, Lightning Reflexes 1 and Endurance 2, plus Cold Blood from Assassination. The order and the remaining points are Claude\'s. Dagger variant (Method): swap Lightning Reflexes 1 and Endurance 2 for Puncturing Wounds 3.',
			points: [
				['Coup de Grace', 3], ['Efficient Strikes', 2], ['Precision', 3], ['Deflection', 3], ['Riposte', 1], ['Endurance', 2],
				['Lightning Reflexes', 1], ['Weapon Expertise', 2], ['Aggression', 3], ['Blade Flurry', 1], ['Dual Wield Specialization', 2],
				['Hack and Slash', 2], ['Flash of Steel', 5], ['Adrenaline Rush', 1],
				['Malice', 5], ['Ruthlessness', 3], ['Improved Slice and Dice', 2], ['Lethality', 2], ['Vigor', 2], ['Blood Splatter', 1],
				['Cold Blood', 1], ['Improved Poisons', 4],
			],
		},
		{
			id: 'rogue-assassination', name: 'Assassination (daggers)', draft: true,
			source: { label: 'Method.gg – Rogue levelling', url: 'https://www.method.gg/wow-forever/wow-forever-rogue-leveling-guide-and-talents' },
			notes: 'Method lists Assassination (Backstab, Mutilate later) without an order; this order is Claude\'s: Malice, Ruthlessness, Slice and Dice, Lethality, Cold Blood, Relentless Strikes, Venom, Seal Fate, Mutilate at 40, then Combat with Puncturing Wounds for daggers. Check it against a guide before relying on it.',
			points: [
				['Malice', 5], ['Ruthlessness', 3], ['Improved Slice and Dice', 2], ['Lethality', 2], ['Vigor', 2], ['Improved Slice and Dice', 1],
				['Cold Blood', 1], ['Vile Poisons', 4], ['Relentless Strikes', 3], ['Venom', 1], ['Remorseless Attacks', 1], ['Seal Fate', 3],
				['Relentless Strikes', 2], ['Mutilate', 1],
				['Coup de Grace', 3], ['Efficient Strikes', 2], ['Precision', 3], ['Puncturing Wounds', 3], ['Endurance', 2],
				['Lightning Reflexes', 2], ['Weapon Expertise', 2], ['Aggression', 3],
			],
		},
		{
			id: 'rogue-sub', name: 'Subtlety', draft: true,
			source: { label: 'Method.gg – Rogue levelling', url: 'https://www.method.gg/wow-forever/wow-forever-rogue-leveling-guide-and-talents' },
			notes: 'Method recommends Subtlety for groups (or with a strong dagger by 30) and names Ghostly Strike, Preparation and Hemorrhage; the order and the rest are Claude\'s, with Combat as in the Assassination draft. Check it against a guide before relying on it.',
			points: [
				['Opportunity', 5], ['Improved Ambush', 3], ['Dirty Tricks', 2], ['Serrated Blades', 3], ['Premeditation', 1], ['Initiative', 1],
				['Ghostly Strike', 1], ['Elusiveness', 2], ['Initiative', 2], ['Hemorrhage', 1], ['Preparation', 1], ['Heightened Senses', 2],
				['Setup', 1], ['Boot Knife', 5], ['Death Mark', 1],
				['Coup de Grace', 3], ['Efficient Strikes', 2], ['Precision', 3], ['Puncturing Wounds', 3], ['Endurance', 2],
				['Lightning Reflexes', 2], ['Weapon Expertise', 2], ['Aggression', 3],
			],
		},
	],
	SHAMAN: [
		{
			id: 'shaman-enh', name: 'Enhancement', draft: true,
			source: { label: 'Method.gg – Shaman levelling', url: 'https://www.method.gg/wow-forever/wow-forever-shaman-leveling-guide-and-talents' },
			notes: 'Method recommends Enhancement, with Stormstrike at 25 and Improved Ghost Wolf 2/2 right after; everything else is Claude\'s. Check it against a guide before relying on it.',
			points: [
				['Thundering Strikes', 5], ['Mental Dexterity', 3], ['Ancestral Knowledge', 2], ['Elemental Weapons', 3], ['Shamanistic Focus', 1],
				['Ancestral Knowledge', 1], ['Stormstrike', 1], ['Improved Ghost Wolf', 2], ['Flurry', 2], ['Improved Stormstrike', 2],
				['Mental Quickness', 2], ['Flurry', 1], ['Maelstrom Weapon', 5], ['Rage of the Farseer', 1], ['Flurry', 2],
				['Toughness', 5], ['Ancestral Knowledge', 2],
				['Concussion', 5], ['Elemental Devastation', 3], ['Reverberation', 3],
			],
		},
		{
			id: 'shaman-ele', name: 'Elemental → Restoration', draft: true,
			notes: 'Claude\'s draft (Method recommends Enhancement for levelling): Elemental to Lightning Mastery by 40 (Concussion, Elemental Alacrity, Elemental Focus, Convection, Eye of the Storm, Call of Thunder, Lightning Overload, Elemental Fury), then Restoration for mana. Check it against a guide before relying on it.',
			points: [
				['Concussion', 5], ['Elemental Alacrity', 3], ['Reverberation', 2], ['Elemental Focus', 1], ['Convection', 4], ['Eye of the Storm', 3],
				['Elemental Warding', 2], ['Call of Thunder', 1], ['Lightning Overload', 3], ['Elemental Reach', 1], ['Elemental Fury', 5],
				['Lightning Mastery', 1],
				['Tidal Focus', 5], ['Mindfulness', 3], ['Totemic Focus', 2], ['Water Shield', 1], ['Healing Focus', 3], ['Totemic Focus', 1],
				['Tidal Mastery', 5],
			],
		},
		{
			id: 'shaman-resto', name: 'Restoration → Elemental', draft: true,
			notes: 'Claude\'s draft for healing while levelling: Restoration to Riptide by 40 (Tidal Focus, Mindfulness, Water Shield, Healing Focus, Tidal Mastery, Nature\'s Swiftness, Healing Way, Mana Tide Totem, Purification), then Elemental for damage. Check it against a guide before relying on it.',
			points: [
				['Tidal Focus', 5], ['Mindfulness', 3], ['Totemic Focus', 2], ['Water Shield', 1], ['Healing Focus', 3], ['Ancestral Healing', 1],
				['Tidal Mastery', 5], ['Nature\'s Swiftness', 1], ['Healing Way', 3], ['Mana Tide Totem', 1], ['Purification', 5], ['Riptide', 1],
				['Concussion', 5], ['Elemental Alacrity', 3], ['Reverberation', 2], ['Elemental Focus', 1], ['Convection', 4],
				['Eye of the Storm', 3], ['Elemental Warding', 2],
			],
		},
	],
	// WHAT: Druid drafts (added 2026-11-26, incident-007: Druid had been left out of the per-spec drafts).
	// WHY:  Method.gg's Forever Druid guide (updated 26 Nov 2026) recommends Feral for levelling and Balance after 30;
	//       it names talents in prose without point counts, so counts and fill-in points are Claude's.
	DRUID: [
		{
			id: 'druid-feral', name: 'Feral (cat levelling)', draft: true,
			source: { label: 'Method.gg – Druid levelling', url: 'https://www.method.gg/wow-forever/wow-forever-druid-leveling-guide-and-talents' },
			notes: 'Method recommends Feral: Ferocity first, Feral Swiftness, Savage Fury, Leader of the Pack, Predatory Strikes, Shifting Power as the capstone, then Genesis, Nature\'s Majesty and Nature\'s Reach in Balance and Heart of the Wild in Restoration. Point counts, the order of the rest and the fill-in talents are Claude\'s. Check it against a guide before relying on it.',
			points: [
				['Ferocity', 5], ['Feral Swiftness', 2], ['Feral Instinct', 3], ['Savage Fury', 2], ['Feral Charge', 1], ['Sharpened Claws', 2],
				['Predatory Strikes', 3], ['Predatory Discipline', 1], ['Blood Frenzy', 2], ['Leader of the Pack', 1], ['Shredding Attacks', 3],
				['Rend and Tear', 5], ['Shifting Power', 1], ['Natural Instinct', 2],
				['Genesis', 5], ['Nature\'s Majesty', 2], ['Nature\'s Reach', 2], ['Heart of the Wild', 5], ['Furor', 4],
			],
		},
		{
			id: 'druid-balance', name: 'Balance (Moonkin)', draft: true,
			source: { label: 'Method.gg – Druid levelling', url: 'https://www.method.gg/wow-forever/wow-forever-druid-leveling-guide-and-talents' },
			notes: 'Method gives Balance as the after-30 option: Genesis, Nature\'s Splendor, Nature\'s Reach, Moonglow, Insect Swarm at 25, plus Reflection and Naturalist in Restoration. Point counts, the path to Moonkin Form at 40 and the fill-in talents are Claude\'s. Check it against a guide before relying on it.',
			points: [
				['Genesis', 5], ['Starlight Wrath', 5], ['Nature\'s Majesty', 2], ['Nature\'s Reach', 2], ['Moon and Stars', 1], ['Insect Swarm', 1],
				['Moon and Stars', 1], ['Moonglow', 3], ['Nature\'s Splendor', 1], ['Vengeance', 5], ['Nature\'s Grace', 1], ['Eclipse', 3],
				['Moonkin Form', 1],
				['Heart of the Wild', 5], ['Naturalist', 5], ['Reflection', 3], ['Improved Starfire', 2], ['Dreamstate', 5],
			],
		},
		{
			id: 'druid-resto', name: 'Restoration (healing)', draft: true,
			notes: 'Claude\'s draft for healing (dungeons, or a dual-spec healing set): Restoration to Wild Growth by 43 (Heart of the Wild, Naturalist, Reflection, Gift of Nature, Swiftmend, Nature\'s Swiftness, Living Spirit, Improved Regrowth), then Genesis and Moonglow in Balance. Method\'s guide has no Restoration build. Check it against a guide before relying on it.',
			points: [
				['Heart of the Wild', 5], ['Nature\'s Focus', 5], ['Naturalist', 5], ['Reflection', 3], ['Gift of Nature', 5], ['Bloom', 1],
				['Improved Rejuvenation', 3], ['Swiftmend', 1], ['Tranquil Spirit', 5], ['Nature\'s Swiftness', 1], ['Living Spirit', 3],
				['Improved Regrowth', 5], ['Wild Growth', 1],
				['Genesis', 5], ['Moonglow', 3],
			],
		},
	],
};
