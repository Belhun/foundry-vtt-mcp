/**
 * Paste into Foundry DevTools console (F12) while the Lunareth world is loaded as GM.
 * Clones Belhun exactly and fills in background details.
 */
(async () => {
  const source = game.actors.getName('Belhun') ?? game.actors.get('pe6GasYoMh8UmlSy');
  if (!source) {
    ui.notifications.error('Belhun not found in this world.');
    return;
  }

  const existing = game.actors.getName('Belhun Thornhammer');
  if (existing) {
    ui.notifications.warn(`"${existing.name}" already exists (id: ${existing.id}).`);
    return existing;
  }

  const sourceData = source.toObject();
  const actorData = {
    name: 'Belhun Thornhammer',
    type: sourceData.type,
    img: sourceData.img,
    system: foundry.utils.deepClone(sourceData.system),
    items: foundry.utils.deepClone(sourceData.items),
    effects: [],
    prototypeToken: foundry.utils.deepClone(sourceData.prototypeToken),
  };

  if (actorData.prototypeToken?.texture?.src?.startsWith('http')) {
    actorData.prototypeToken.texture.src = null;
  }

  const copy = await Actor.create(actorData);

  const biography = `<h2>Belhun Thornhammer</h2>
<p><strong>Mountain dwarf cleric of Lathander</strong> | Life Domain | Scribe background</p>
<p>Belhun grew up in the shadow of Citadel Felbarr's western trade road, where his clan Thornhammer maintained the only scriptorium for fifty leagues. He learned to copy mining charters, marriage oaths, and temple litanies before he could properly hold a warhammer. When plague swept through Neverwinter's Dock Ward, a harried priest of Lathander named Sister Cala kept the quarantine tallies; Belhun volunteered as her scribe and watched her heal the dying with nothing but prayer, lamp-oil, and stubborn mercy.</p>
<p>He took the Life Domain not from doctrine alone but from the night Sister Cala collapsed from exhaustion and he finished her rounds alone, reading her annotations by candlelight until dawn. She recovered. He did not leave the temple for three years.</p>
<p>Now Belhun travels the Sword Coast as a <em>field chronicler</em> for the Order of the Gauntlet, documenting frontier settlements, recording the names of the dead, and mending bodies when ink runs dry. He arrived in Phandalin during its rebuilding and stayed because the town's records were a disaster of crossed-out names and missing ledgers. He keeps a personal codex of every soul he has healed or buried.</p>
<p>He speaks Common and Dwarvish fluently, reads Dethek runes, and quietly judges anyone who misquotes the Morninglord's Canticle of Dawn.</p>`;

  await copy.update({
    'system.details.biography.value': biography,
    'system.details.appearance':
      'A broad-shouldered mountain dwarf with iron-gray hair in a tight braid, amber eyes, and ink-stained fingers. He wears fine robes over practical chain, carries a mace and shield, and keeps a leather-bound prayer book filled with marginal notes in precise calligraphy.',
    'system.details.gender': 'Male',
    'system.details.faith': 'Lathander (Morninglord)',
    'system.details.age': '142 years',
    'system.details.height': '4 ft 2 in',
    'system.details.weight': '165 lb',
    'system.details.eyes': 'Amber',
    'system.details.skin': 'Weathered tan',
    'system.details.hair': 'Iron-gray, braided',
    'system.details.trait':
      'Quotes scripture under his breath when nervous and corrects misquoted lines without apology.',
    'system.details.ideal':
      'Every life is worth preserving, even when the person does not deserve it.',
    'system.details.bond':
      'Owes his calling to Sister Cala of Neverwinter, who taught him that healing begins with remembering names.',
    'system.details.flaw':
      'Trusts written records over living witnesses and grows visibly angry at sloppy bookkeeping.',
  });

  ui.notifications.info(
    `Created "${copy.name}" (${copy.id}) — open the sheet for full background.`
  );
  copy.sheet?.render(true);
  return copy;
})();
