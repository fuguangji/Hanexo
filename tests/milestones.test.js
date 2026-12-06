import test from "node:test";
import assert from "node:assert/strict";
import {
  createWorld, advanceWorld, buildAt, createAutoRoute, removeAutoRoute, upgradeBuilding, getUpgradeCost,
  repairBuilding, getRepairCost, getExtractionInfo, toggleAutoRoutePaused, toggleAutoRouteAir,
  enableDefaultAutoRoute, createAutoSupplyFromHQ, issueMove, selectAt, startScoutMission, selectSameKindInBounds,
  assignControlGroup, selectControlGroup, getControlGroupsSummary,
  getHQ, setBuildingOutput, getResourceFlowSummary, MAX_BUILDING_LEVEL
} from "../src/simulation/world.js";
import { BUILDING_DEFINITIONS, RESOURCE_DEFINITIONS, RECIPES } from "../src/simulation/economy.js";
import { UNIT_CAP, MAX_UNIT_CAP, UNIT_TYPES, createUnit, damageEntity, demolishBuilding, destroyBuilding, isHostile, launchSortie, setAutoTrain, trainUnit, unitCapFor, unitCount } from "../src/simulation/combat.js";
import { DEFAULT_SEED, ENDLESS_MAX_GROUPS, MAP_NODES, formatSeed, parseSeed, terrainAt } from "../src/data/map.js";
import { collectMinimapMarkers, computeMinimapBounds } from "../src/ui/minimap.js";
import { setPolicy, unlockAllTech, productionProfile, powerFactor } from "../src/simulation/tech.js";
import { computeVisibleSet, isCellExplored, isCellVisible, updateVision, visionRadiusForStructure } from "../src/simulation/vision.js";
import { iconNames } from "../src/ui/icons.js";
import { findPath } from "../src/simulation/pathfinding.js";
import { createSfxEngine } from "../src/audio/sfx.js";
import {
  serializeWorld, deserializeWorld, saveGameToStorage, loadGameFromStorage, listSaveSlots, deleteSaveFromStorage
} from "../src/simulation/save.js";

const rich = () => {
  const world = createWorld();
  unlockAllTech(world);
  const hq = getHQ(world);
  hq.capacity = 1e9;
  for (const r of Object.keys(RESOURCE_DEFINITIONS)) hq.inventory[r] = 5000;
  return world;
};

const run = (world, seconds, dt = 0.1) => {
  for (let t = 0; t < seconds - 1e-9; t += dt) advanceWorld(world, dt);
};

test("M4: auto-logistics dispatches transfers on schedule, respects reserves and cleans up when destroyed", () => {
  const world = rich();
  const mine = buildAt(world, "commonMine", 10, 10).building;
  setBuildingOutput(world, mine.id, "oil");
  mine.inventory.oil = 25;
  const plant = buildAt(world, "thermalPlant", 12, 10).building;

  const res = createAutoRoute(world, mine.id, plant.id, "oil", { batchSize: 10, minSourceReserve: 5, interval: 1 });
  assert.equal(res.ok, true);
  assert.equal(world.autoRoutes.length, 1);

  run(world, 6);
  assert.ok(plant.inventory.oil >= 10, "plant should receive automated oil batches");

  destroyBuilding(world, plant);
  assert.equal(world.autoRoutes.length, 0, "destroying endpoint cleans up autoRoutes");
});

test("M4 + policy: air auto-route uses oil by default and switches to battery with electricAircraft", () => {
  const world = rich();
  const hq = getHQ(world);
  const airfield = buildAt(world, "airfield", 14, 10).building;
  const turret = buildAt(world, "gunTurret", 22, 10).building;

  airfield.inventory.oil = 5;
  airfield.inventory.battery = 5;
  assert.equal(createAutoRoute(world, hq.id, turret.id, "bullet", { batchSize: 10, interval: 1, air: true }).ok, true);

  run(world, 0.2);
  assert.equal(airfield.inventory.oil, 4, "consumes oil before electricAircraft");

  setPolicy(world, "electricAircraft", true);
  run(world, 5);
  assert.ok(airfield.inventory.battery < 5, "consumes battery when electricAircraft active");
});

test("M6: building upgrade boosts level, quality, capacity, and maxHp up to MAX_BUILDING_LEVEL", () => {
  const world = rich();
  const hq = getHQ(world);
  const mine = buildAt(world, "commonMine", 10, 10).building;
  assert.equal(mine.level, 1);
  const baseCap = mine.capacity;
  const baseHp = mine.maxHp;

  const cost1 = getUpgradeCost(mine);
  assert.ok(cost1.wood > 0);
  const beforeWood = hq.inventory.wood;

  const up = upgradeBuilding(world, mine.id);
  assert.equal(up.ok, true);
  assert.equal(mine.level, 2);
  assert.equal(mine.quality, 1.25);
  assert.equal(hq.inventory.wood, beforeWood - cost1.wood);
  assert.ok(mine.capacity > baseCap && mine.maxHp > baseHp);

  while (mine.level < MAX_BUILDING_LEVEL) assert.equal(upgradeBuilding(world, mine.id).ok, true);
  assert.equal(getUpgradeCost(mine), null);
  assert.equal(upgradeBuilding(world, mine.id).ok, false);
});

test("M5: airfield sorties, AA interception, shuttle immunity, and combat/air policies", () => {
  const world = rich();
  const airfield = buildAt(world, "airfield", 12, 10).building;
  airfield.inventory.jet = 2;
  airfield.inventory.shuttle = 1;
  airfield.inventory.steel = 10;
  airfield.inventory.battery = 10;

  setPolicy(world, "reinforce", true);
  setPolicy(world, "empPod", true);

  const s1 = launchSortie(world, airfield.id, "jet");
  assert.equal(s1.ok, true);
  assert.equal(s1.aircraft.maxAmmo, 6, "reinforce scales jet ammo from 5 to 6");
  assert.equal(s1.aircraft.empLoaded, true, "empPod equips EMP strike");

  // Enemy AA tower shoots interceptable jet, skips uninterceptable shuttle
  const enemyHq = world.structures.find(s => s.id === "hq-enemy");
  for (const r of Object.keys(RESOURCE_DEFINITIONS)) enemyHq.inventory[r] = 500;
  const aa = buildAt(world, "aaTower", 40, 16, "enemy").building;
  aa.inventory.missile = 20;
  const jetCraft = s1.aircraft;
  jetCraft.x = 40; jetCraft.y = 16;
  jetCraft.targetX = 40; jetCraft.targetY = 16;

  const s2 = launchSortie(world, airfield.id, "shuttle", { x: 40, y: 16 });
  assert.equal(s2.ok, true);
  const shuttle = s2.aircraft;
  shuttle.x = 40; shuttle.y = 16;

  run(world, 3);
  assert.equal(shuttle.hp, shuttle.maxHp, "shuttle is uninterceptable by AA tower");
  assert.ok(jetCraft.hp < jetCraft.maxHp || !world.aircraft.includes(jetCraft), "AA tower damages or shoots down enemy jet");
});

test("M5 policies: amateurPlant, coolingChip, bruteForce, takeoffTest, spacePhoto, nationalNet", () => {
  const world = rich();
  const flame = buildAt(world, "flamethrower", 12, 10).building;
  flame.inventory.oil = 20;
  const wire = buildAt(world, "razorWire", 13, 10).building;
  const enemyUnit = createUnit("e-test", "敵兵", 14, 10, "enemy");
  world.units.push(enemyUnit);

  assert.equal(powerFactor(world, "razorWire"), 0);
  setPolicy(world, "amateurPlant", true);
  setPolicy(world, "coolingChip", true);
  assert.equal(powerFactor(world, "razorWire"), 2);

  run(world, 0.2);
  assert.ok(flame.surgeTimer > 0, "flamethrower firing creates surge power");
  assert.ok(world.power.capacity >= 2.4, "amateurPlant supplies 20% of thermal plant output");

  const hiTech = buildAt(world, "hiTechFactory", 10, 12).building;
  setPolicy(world, "spacePhoto", true);
  const profile = productionProfile(world, hiTech, RECIPES.highAltFighter);
  assert.equal(profile.outputs.shuttle, 1);

  setPolicy(world, "takeoffTest", true);
  const jetFac = buildAt(world, "jetFactory", 11, 12).building;
  jetFac.inventory.jet = 1;
  assert.equal(launchSortie(world, jetFac.id, "jet", null, { randomFn: () => 0.5 }).ok, true);

  const baseVis = visionRadiusForStructure(world, hiTech);
  assert.equal(setPolicy(world, "amateurPlant", false).ok, true);
  assert.equal(setPolicy(world, "nationalNet", true).ok, true);
  assert.ok(visionRadiusForStructure(world, hiTech) > baseVis);
  assert.equal(isCellVisible(world, 10, 12), true);
  assert.equal(isCellExplored(world, 10, 12), true);
});

test("M7: save/load serializes full world state cleanly and restores storage slots", () => {
  const world = rich();
  const mine = buildAt(world, "commonMine", 10, 10).building;
  upgradeBuilding(world, mine.id);
  const wh = buildAt(world, "warehouse", 11, 10).building;
  createAutoRoute(world, mine.id, wh.id, "wood", { batchSize: 8 });
  run(world, 1.5);

  const raw = serializeWorld(world);
  const restored = deserializeWorld(raw);

  assert.equal(restored.seed, world.seed);
  assert.equal(restored.autoRoutes.length, 1);
  assert.equal(restored.structures.find(s => s.id === mine.id).level, 2);
  assert.ok(restored.cells[10][10].blocked);

  // Storage round-trip via in-memory Storage stub
  const store = new Map();
  const mockStorage = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, v)
  };
  assert.equal(saveGameToStorage(world, "slot-1", mockStorage).ok, true);
  assert.equal(listSaveSlots(mockStorage).length, 1);
  const loaded = loadGameFromStorage("slot-1", mockStorage);
  assert.equal(loaded.ok, true);
  assert.equal(loaded.world.structures.length, world.structures.length);
  assert.equal(deleteSaveFromStorage("slot-1", mockStorage), true);
  assert.equal(listSaveSlots(mockStorage).length, 0);
});

test("Enhancements: repairBuilding, extraction quality readout, route toggles, aircraft fallback & 3-state fog", () => {
  const world = rich();
  const mine = buildAt(world, "commonMine", 10, 10).building;
  setBuildingOutput(world, mine.id, "wood");
  run(world, 0.2);
  const info1 = getExtractionInfo(world, mine);
  upgradeBuilding(world, mine.id);
  run(world, 0.2);
  const info2 = getExtractionInfo(world, mine);
  assert.ok(info2.nominalPerMinute > info1.nominalPerMinute, "upgrade quality reflects in getExtractionInfo");

  // Repair building restores HP and spends HQ wood/stone
  mine.hp = Math.max(10, mine.maxHp - 80);
  const rCost = getRepairCost(mine);
  assert.ok(rCost && rCost.wood > 0 && rCost.stone > 0);
  assert.equal(repairBuilding(world, mine.id).ok, true);
  assert.equal(mine.hp, mine.maxHp);
  assert.equal(getRepairCost(mine), null);

  // Auto-route pause & air toggle
  const wh = buildAt(world, "warehouse", 11, 10).building;
  const routeRes = createAutoRoute(world, mine.id, wh.id, "wood", { batchSize: 5 });
  assert.equal(routeRes.ok, true);
  assert.equal(toggleAutoRoutePaused(world, routeRes.route.id).route.paused, true);
  assert.equal(toggleAutoRouteAir(world, routeRes.route.id).ok, false, "cannot switch to air without airfield");

  const af1 = buildAt(world, "airfield", 12, 12).building;
  const af2 = buildAt(world, "airfield", 14, 12).building;
  assert.equal(toggleAutoRouteAir(world, routeRes.route.id).ok, true);
  assert.equal(routeRes.route.air, true);

  // Returning aircraft falls back to surviving airfield and retires cleanly if none exist
  af1.inventory.jet = 1;
  const sortie = launchSortie(world, af1.id, "jet", { x: 20, y: 12 });
  assert.equal(sortie.ok, true);
  sortie.aircraft.returning = true;
  sortie.aircraft.x = 14; sortie.aircraft.y = 12;
  destroyBuilding(world, af1);
  run(world, 0.5);
  assert.equal(af2.inventory.jet, 1, "redirected jet lands at backup airfield");

  af2.inventory.jet = 1;
  const stranded = launchSortie(world, af2.id, "jet", { x: 20, y: 12 });
  stranded.aircraft.returning = true;
  destroyBuilding(world, af2);
  run(world, 0.2);
  assert.equal(world.aircraft.includes(stranded.aircraft), false, "stranded aircraft retires when no airfield survives");

  // 3-state fog: enemy HQ starts unseen and becomes seenByPlayer once scouted
  const enemyHq = world.structures.find(s => s.id === "hq-enemy");
  assert.notEqual(enemyHq.seenByPlayer, true);
  const visBefore = computeVisibleSet(world, "player");
  assert.equal(visBefore.has(`${enemyHq.x},${enemyHq.y}`), false);
  const scout = createUnit("scout-1", "偵察兵", enemyHq.x - 1, enemyHq.y, "player");
  world.units.push(scout);
  updateVision(world);
  assert.equal(enemyHq.seenByPlayer, true);

  // Verify required UI icons exist
  const names = new Set(iconNames());
  for (const key of ["repair", "crosshair", "route", "aviation", "pause", "play", "upgrade", "send", "sound", "soundOff", "attackMove", "supply"]) {
    assert.equal(names.has(key), true, `icon ${key} registered`);
  }
});

test("Fun Overhaul: multi-unit types, auto-supply, focus-fire, attack-move, salvage & outpost trickle", () => {
  const world = rich();
  const hq = getHQ(world);

  // Train vanguard & artillery
  assert.equal(trainUnit(world, "player", "vanguard").ok, true);
  run(world, UNIT_TYPES.vanguard.duration + 0.5);
  const vanguard = world.units.find(u => u.kind === "vanguard");
  assert.ok(vanguard && vanguard.armor === 2 && vanguard.hp === 190, "vanguard spawned with armored stats");

  assert.equal(trainUnit(world, "player", "artillery").ok, true);
  run(world, UNIT_TYPES.artillery.duration + 0.5);
  const arty = world.units.find(u => u.kind === "artillery");
  assert.ok(arty && arty.range === 5.5 && arty.splash > 0, "artillery spawned with long range & splash");

  // Select same kind in bounds
  const sameCount = selectSameKindInBounds(world, "infantry", { minX: 0, maxX: 30, minY: 0, maxY: 30 });
  assert.equal(sameCount, 3);

  // Auto default return route & 1-click auto-supply from HQ
  const mine = buildAt(world, "commonMine", 10, 10).building;
  setBuildingOutput(world, mine.id, "wood");
  assert.equal(enableDefaultAutoRoute(world, mine.id).ok, true);
  assert.equal(world.autoRoutes.some(r => r.fromId === mine.id && r.toId === hq.id && r.resource === "wood"), true);

  const plant = buildAt(world, "thermalPlant", 12, 10).building;
  const sup = createAutoSupplyFromHQ(world, plant.id);
  assert.equal(sup.ok, true);
  assert.ok(sup.count >= 1);
  assert.equal(world.autoRoutes.some(r => r.fromId === hq.id && r.toId === plant.id && r.resource === "oil"), true);

  // Focus-fire & combat salvage reward
  const foe = createUnit("foe-salvage", "敵兵", vanguard.x + 2, vanguard.y, "enemy");
  foe.hp = 5;
  world.units.push(foe);
  const woodBefore = hq.inventory.wood;
  assert.equal(issueMove(world, [vanguard.id], foe.x, foe.y, { targetId: foe.id }), true);
  run(world, 1.2);
  assert.equal(world.units.includes(foe), false, "focus-fired enemy killed");
  assert.ok(hq.inventory.wood >= woodBefore + 5, "combat kill awards salvage wood");

  // Captured outpost supplies HQ every 5s
  const outpost = world.structures.find(s => s.type === "outpost");
  const scout = createUnit("cap-1", "步兵", outpost.x + 1, outpost.y, "player");
  world.units.push(scout);
  const woodCapBefore = hq.inventory.wood;
  run(world, 5.5);
  assert.equal(outpost.owner, "player");
  assert.ok(hq.inventory.wood >= woodCapBefore + 3, "captured outpost trickles resources");

  // Safe headless SFX engine
  const sfx = createSfxEngine();
  assert.doesNotThrow(() => { sfx.play("shoot"); sfx.play("explode"); sfx.toggleMuted(); });
});

test("Barracks & Balance: barracks parallel fast training, auto-train loop, and softer AI pacing", () => {
  const world = rich();
  const hq = getHQ(world);
  const startCount = unitCount(world, "player");
  const barracks = buildAt(world, "barracks", 10, 10).building;

  // Barracks trains infantry at 1.5x speed (~4.67s vs HQ 7s)
  const res = trainUnit(world, "player", "infantry", barracks.id);
  assert.equal(res.ok, true);
  assert.ok(res.duration < UNIT_TYPES.infantry.duration, "barracks reduces training duration");
  assert.equal(setAutoTrain(world, barracks.id, "infantry").ok, true);

  // Also train simultaneously at HQ
  assert.equal(trainUnit(world, "player", "infantry", hq.id).ok, true);
  run(world, 10);
  assert.ok(unitCount(world, "player") >= startCount + 3, "parallel HQ + barracks + auto-train produces rapidly");

  // AI now ramps faster with balanced standard timing (~170s first wave)
  const aiWorld = createWorld({ enemyAI: true });
  assert.ok(aiWorld.ai.waveTimer <= 180 && aiWorld.ai.waveTimer >= 120);
  run(aiWorld, 110);
  assert.equal(aiWorld.ai.wave, 0, "enemy first wave prepares economy before launching");
  assert.ok(unitCount(aiWorld, "enemy") <= 6, "enemy early standing cap remains capped");
});

test("Walls, Signal Scout, Engineer/Combat Robots & Multi-Enemy Campaign Mode", () => {
  const world = rich();
  const hq = getHQ(world);

  // Wall high HP & armor
  const wall = buildAt(world, "wall", 10, 10).building;
  assert.equal(wall.maxHp, 380);

  // Engineer bot patches damaged wall automatically
  wall.hp = 200;
  const eng = createUnit("eng-1", "工程機器人", 14, 10, "player", "engineerBot");
  world.units.push(eng);
  run(world, 6);
  assert.ok(wall.hp > 200, "engineerBot patrols to damaged wall and repairs it for free");

  // Signal scout runs round-trip mission to enemy base, returns, reports, and earns +3 techPoints
  const scout = createUnit("sig-1", "通訊兵", hq.x + 1, hq.y, "player", "signalScout");
  world.units.push(scout);
  const techBefore = hq.inventory.techPoints;
  assert.equal(startScoutMission(world, [scout.id], 38, 16), true);
  run(world, 15);
  assert.equal(scout.scout, null, "scout finished round trip back to HQ");
  assert.ok(hq.inventory.techPoints >= techBefore + 3, "scout return grants +3 techPoints");

  // Combat robot unlocks only after battery tech
  const fresh = createWorld();
  assert.equal(trainUnit(fresh, "player", "combatRobot").ok, false, "combatRobot locked without battery tech");
  const bot = createUnit("bot-1", "戰鬥機器人", 10, 12, "player", "combatRobot");
  assert.equal(bot.armor, 3);
  assert.equal(bot.hp, 300);

  // Multi-enemy mode spawns 3 enemy HQs; destroying 1 keeps match running until all 3 fall
  const multi = createWorld({ enemyAI: true, multiEnemy: true });
  const enemyHqs = multi.structures.filter(s => s.type === "hq" && s.owner === "enemy");
  assert.equal(enemyHqs.length, 3, "multiEnemy spawns 3 enemy HQs");
  damageEntity(multi, enemyHqs[0], 99999);
  assert.equal(multi.winner, null, "destroying 1 of 3 enemy HQs keeps battle active");
  damageEntity(multi, enemyHqs[1], 99999);
  assert.equal(multi.winner, null);
  damageEntity(multi, enemyHqs[2], 99999);
  assert.equal(multi.winner, "player", "destroying final enemy HQ wins multi-enemy campaign");
});

test("Polish fixes: fog selection mask, AI wall-breaking, per-HQ multi-base plan & sandboxContinue save", () => {
  const world = createWorld({ enemyAI: true });
  // Clicking unexplored cell does not leak hidden enemy HQ or ore vein
  const fogPick = selectAt(world, 43, 16);
  assert.equal(fogPick.type, "tile");
  assert.equal(world.selectedBuildingId, null);
  const nodePick = selectAt(world, 34, 6);
  assert.equal(nodePick.type, "tile");
  assert.equal(world.selectedNodeId, null);

  // Walled-in player HQ causes enemy attacker to break outer wall instead of freezing
  unlockAllTech(world);
  const hq = getHQ(world);
  for (const r of Object.keys(RESOURCE_DEFINITIONS)) hq.inventory[r] = 5000;
  hq.capacity = 1e9;
  world.units = [];
  const ringWalls = [];
  for (let dy = -3; dy <= 3; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== 3) continue;
      const w = buildAt(world, "wall", hq.x + dx, hq.y + dy);
      if (w.ok) ringWalls.push(w.building);
    }
  }
  const attacker = createUnit("e-wallbreaker", "敵兵", hq.x + 6, hq.y, "enemy");
  attacker.mission = "attack";
  world.units.push(attacker);
  world.ai.timer = 1.9;
  run(world, 6);
  assert.ok(ringWalls.some(w => w.hp < w.maxHp), "enemy attacker targets and damages outer wall when path is blocked");

  // Sandbox continue flag round-trips cleanly through save/load
  world.winner = "player";
  world.sandboxContinue = true;
  const restored = deserializeWorld(serializeWorld(world));
  assert.equal(restored.sandboxContinue, true);
  assert.equal(restored.winner, "player");
});

test("Bugfix regressions: output switch migrates route, bounded unreachable findPath & squad corridor queue", () => {
  const world = rich();
  const hq = getHQ(world);

  // 1. Switching extractor output migrates existing autoRoute cleanly
  const mine = buildAt(world, "commonMine", 10, 10).building;
  setBuildingOutput(world, mine.id, "wood");
  assert.equal(enableDefaultAutoRoute(world, mine.id).ok, true);
  assert.equal(world.autoRoutes.some(r => r.fromId === mine.id && r.toId === hq.id && r.resource === "wood"), true);
  assert.equal(setBuildingOutput(world, mine.id, "oil").ok, true);
  assert.equal(world.autoRoutes.some(r => r.fromId === mine.id && r.toId === hq.id && r.resource === "oil"), true);
  assert.equal(world.autoRoutes.some(r => r.fromId === mine.id && r.toId === hq.id && r.resource === "wood"), false);

  // 2. Completely walled-in unreachable target returns [] without generating dozens of outer chunks
  const room = createWorld({ infinite: true });
  unlockAllTech(room);
  const rhq = getHQ(room);
  rhq.capacity = 1e9;
  for (const r of Object.keys(RESOURCE_DEFINITIONS)) rhq.inventory[r] = 5000;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== 2) continue;
      buildAt(room, "wall", 12 + dx, 12 + dy);
    }
  }
  const chunksBefore = room.chunks.size;
  assert.deepEqual(findPath(room, { x: 8, y: 12 }, { x: 12, y: 12 }), []);
  assert.ok(room.chunks.size - chunksBefore <= 25, `chunk expansion stayed bounded (${room.chunks.size - chunksBefore})`);

  // 3. Two units marching through a 1-tile corridor wait smoothly without dropping path
  const corridor = createWorld();
  unlockAllTech(corridor);
  corridor.units = [];
  for (let x = 8; x <= 14; x++) {
    corridor.cells[9][x].blocked = true;
    corridor.cells[11][x].blocked = true;
  }
  const lead = createUnit("q-lead", "領隊", 9, 10, "player");
  const tail = createUnit("q-tail", "隨隊", 8, 10, "player");
  corridor.units.push(lead, tail);
  assert.equal(issueMove(corridor, [lead.id, tail.id], 13, 10), true);
  run(corridor, 6);
  assert.ok(lead.x >= 12 && tail.x >= 11, `both units cleared corridor cleanly (${lead.x}, ${tail.x})`);

  // 4. Outpost has hidden definition, cannot be built manually, and captured outpost selects/upgrades cleanly
  const outpost = world.structures.find(s => s.type === "outpost");
  assert.ok(outpost);
  assert.equal(BUILDING_DEFINITIONS.outpost?.hidden, true);
  assert.equal(buildAt(world, "outpost", 15, 15).ok, false);
  updateVision(world);
  world.explored.add(`${outpost.x},${outpost.y}`);
  const neutralPick = selectAt(world, outpost.x, outpost.y);
  assert.equal(neutralPick.type, "tile");
  assert.equal(getExtractionInfo(world, outpost), null);
  outpost.owner = "player";
  const capPick = selectAt(world, outpost.x, outpost.y);
  assert.equal(capPick.type, "building");
  assert.equal(capPick.entity.id, outpost.id);
  assert.equal(upgradeBuilding(world, outpost.id).ok, true);
});

test("UX & Expansion: demolish 50% refund, dynamic barracks unit cap & HQ resource flow diagnostics", () => {
  const world = rich();
  const hq = getHQ(world);

  // 1. Demolish building refunds 50% cost, frees grid cell, and forbids HQ/outpost
  assert.equal(demolishBuilding(world, hq.id).ok, false, "HQ cannot be demolished");
  const outpost = world.structures.find(s => s.type === "outpost");
  outpost.owner = "player";
  assert.equal(demolishBuilding(world, outpost.id).ok, false, "outpost cannot be demolished");

  const mine = buildAt(world, "commonMine", 10, 10).building;
  enableDefaultAutoRoute(world, mine.id);
  const woodBefore = hq.inventory.wood;
  const stoneBefore = hq.inventory.stone;
  const demo = demolishBuilding(world, mine.id, "player");
  assert.equal(demo.ok, true);
  assert.equal(hq.inventory.wood, woodBefore + Math.floor(BUILDING_DEFINITIONS.commonMine.cost.wood * 0.5));
  assert.equal(hq.inventory.stone, stoneBefore + Math.floor(BUILDING_DEFINITIONS.commonMine.cost.stone * 0.5));
  assert.equal(world.cells[10][10].blocked, false);
  assert.equal(world.autoRoutes.some(r => r.fromId === mine.id), false);

  // 2. Dynamic unit cap scales +6 per intact barracks up to MAX_UNIT_CAP (48)
  assert.equal(unitCapFor(world, "player"), UNIT_CAP);
  const b1 = buildAt(world, "barracks", 11, 10).building;
  assert.equal(unitCapFor(world, "player"), UNIT_CAP + 6);
  for (let i = 0; i < 4; i++) buildAt(world, "barracks", 12 + i, 10);
  assert.equal(unitCapFor(world, "player"), MAX_UNIT_CAP);

  // Verify training succeeds past base 24 when barracks boosts cap
  while (unitCount(world, "player") < UNIT_CAP) {
    const idx = unitCount(world, "player");
    world.units.push(createUnit(`fill-${idx}`, "步兵", 6 + (idx % 5), 14 + Math.floor(idx / 5), "player"));
  }
  assert.equal(trainUnit(world, "player", "infantry", b1.id).ok, true, "barracks lifts cap past base 24");

  // 3. Resource flow diagnostics report extractor output and active training drain
  const woodMine = buildAt(world, "commonMine", 9, 10).building;
  setBuildingOutput(world, woodMine.id, "wood");
  setAutoTrain(world, b1.id, "infantry");
  const flow = getResourceFlowSummary(world, "player");
  assert.ok(flow.rates.wood < 0, "auto-training infantry at barracks shows negative net wood");
  assert.ok(flow.drains.some(d => d.resource === "wood" && d.label.includes(b1.label)), "drain breakdown names barracks");
});

test("Three-way FFA mode, smarter multi-unit/defense AI, richer map & rare resource rates", () => {
  // 1. Three-way FFA spawns player, enemy (red) and rival (purple) with independent power & mutual hostility
  const ffa = createWorld({ enemyAI: true, threeWay: true });
  const enemyHq = ffa.structures.find(s => s.owner === "enemy" && s.type === "hq");
  const rivalHq = ffa.structures.find(s => s.owner === "rival" && s.type === "hq");
  assert.ok(enemyHq && rivalHq && ffa.rivalAi, "threeWay spawns both enemy and rival HQs + rivalAi");
  assert.equal(isHostile("player", "enemy"), true);
  assert.equal(isHostile("player", "rival"), true);
  assert.equal(isHostile("enemy", "rival"), true);
  assert.equal(isHostile("player", "neutral"), false);

  // Enemy and rival units fight each other cleanly; destroying one AI HQ leaves battle going until both fall
  const redUnit = createUnit("red-1", "紅兵", 20, 10, "enemy");
  const purpleUnit = createUnit("pur-1", "紫兵", 21, 10, "rival");
  purpleUnit.hp = 4;
  ffa.units.push(redUnit, purpleUnit);
  run(ffa, 1.5);
  assert.equal(ffa.units.includes(purpleUnit), false, "enemy and rival fight each other");

  damageEntity(ffa, rivalHq, 99999);
  assert.equal(ffa.winner, null, "defeating rival keeps match running while enemy HQ stands");
  damageEntity(ffa, enemyHq, 99999);
  assert.equal(ffa.winner, "player", "defeating both hostile factions wins threeWay match");

  // 2. Smarter AI: vein-aware building, intruder defense recall & base repair
  const smart = createWorld({ enemyAI: true, threeWay: true });
  const rHq = smart.structures.find(s => s.owner === "rival" && s.type === "hq");
  rHq.inventory.wood = 2000;
  rHq.inventory.stone = 2000;
  rHq.inventory.iron = 2000;
  rHq.inventory.copper = 1000;
  rHq.hp = 500;
  const defender = createUnit("r-def", "紫兵", rHq.x + 1, rHq.y, "rival");
  const intruder = createUnit("p-atk", "偵察", rHq.x + 6, rHq.y, "player");
  smart.units.push(defender, intruder);
  smart.rivalAi.timer = 1.95;
  run(smart, 3);
  assert.ok(rHq.hp > 500, "AI repairs damaged HQ when resources allow");
  assert.ok(defender.path.length > 0 || defender.targetId === intruder.id || !smart.units.includes(intruder), "AI recalls nearby idle force to intercept intruder");

  // 3. Richer mineral deposits, faster rare mining & diverse terrain biomes
  assert.ok(MAP_NODES.length >= 10, "starter battlefield includes 10+ mineral deposits");
  assert.ok(BUILDING_DEFINITIONS.refinery.extractor.outputs.titanium >= 1.0, "refinery rare metal rate boosted");
  const terrains = new Set();
  for (let y = 0; y < 32; y++) for (let x = 0; x < 48; x++) terrains.add(terrainAt(x, y));
  assert.equal(terrains.size, 3, "start zone has plain, rough and water biome variety");
});

test("Endless mode: defeating all HQs never ends match, respawns in varied sectors capped at 4 groups & saves", () => {
  const endless = createWorld({ enemyAI: true, endless: true });
  const hostile = () => endless.structures.filter(s => s.type === "hq" && isHostile("player", s.owner) && s.hp > 0);
  assert.equal(hostile().length, 2, "endless starts with 2 enemy HQs (red + purple)");

  // Destroying both starting enemy HQs does not end the game and triggers quick respawn
  for (const hq of hostile()) damageEntity(endless, hq, 99999);
  assert.equal(hostile().length, 0);
  assert.equal(endless.winner, null, "endless mode never sets player winner when clearing all enemy HQs");
  assert.ok(endless.endlessRespawnTimer <= 12, "clearing field schedules quick respawn");

  // Running simulation respawns enemies across varied positions, capped strictly at 4 groups
  run(endless, 140);
  const spawned = hostile();
  assert.equal(spawned.length, ENDLESS_MAX_GROUPS, "endless caps active hostile HQs at 4");
  assert.ok(endless.endlessWave >= 4);
  const coords = new Set(spawned.map(h => `${h.x},${h.y}`));
  assert.equal(coords.size, ENDLESS_MAX_GROUPS, "each respawned group sits at a distinct location");

  // Save/load preserves endless state
  const restored = deserializeWorld(serializeWorld(endless));
  assert.equal(restored.endless, true);
  assert.equal(restored.endlessWave, endless.endlessWave);
});

test("Epic pace scale, farther frontline bases, tougher HQs & AI wall/barracks fortification", () => {
  const std = createWorld({ enemyAI: true });
  const epic = createWorld({ enemyAI: true, threeWay: true, epic: true });
  const stdHq = std.structures.find(s => s.id === "hq-enemy");
  const epicEnemy = epic.structures.find(s => s.id === "hq-enemy");
  const epicRival = epic.structures.find(s => s.id === "hq-rival");
  assert.ok(stdHq.hp >= 1800, "standard enemy HQ fortified");
  assert.ok(epicEnemy.x >= 70, `epic mode pushes frontline farther (${epicEnemy.x})`);
  assert.ok(epicEnemy.hp >= 3600 && epicRival.hp >= 3600, "epic HQs get 1.5x durability");

  run(std, 260);
  assert.ok(std.structures.some(s => s.owner === "enemy" && s.type === "wall"), "AI constructs outer defense walls");
  assert.ok(std.structures.some(s => s.owner === "enemy" && s.type === "barracks"), "AI constructs barracks");

  const restored = deserializeWorld(serializeWorld(epic));
  assert.equal(restored.epic, true);
});

test("Custom seeds, AI difficulty presets, unit control groups & minimap FoW filtering", () => {
  // 1. Seed parsing & distinct map generation
  assert.equal(parseSeed("0x48414e45"), DEFAULT_SEED);
  assert.equal(formatSeed(DEFAULT_SEED), "0x48414E45");
  const namedSeed = parseSeed("Hanexo-Arena-99");
  assert.notEqual(namedSeed, DEFAULT_SEED);
  const wA = createWorld({ seed: "alpha-seed" });
  const wB = createWorld({ seed: "beta-seed" });
  assert.notEqual(wA.seed, wB.seed);
  const terrainsA = [];
  const terrainsB = [];
  for (let y = 0; y < 24; y++) {
    terrainsA.push(terrainAt(-10 + y, 35, wA.seed));
    terrainsB.push(terrainAt(-10 + y, 35, wB.seed));
  }
  assert.notDeepEqual(terrainsA, terrainsB, "different seeds produce distinct procedural terrain");

  // 2. AI difficulty tiers scale starting stock & aggression cadence
  const normalW = createWorld({ enemyAI: true, difficulty: "normal" });
  const brutalW = createWorld({ enemyAI: true, difficulty: "brutal", seed: "custom-brutal" });
  const normalHq = normalW.structures.find(s => s.id === "hq-enemy");
  const brutalHq = brutalW.structures.find(s => s.id === "hq-enemy");
  assert.ok(brutalHq.inventory.wood > normalHq.inventory.wood, "brutal difficulty boosts AI starting resources");
  assert.ok(brutalW.ai.waveTimer < normalW.ai.waveTimer, "brutal AI launches first wave sooner");

  // 3. Control groups: assign, prune dead units, select & serialize
  const cgWorld = createWorld({ enemyAI: true, difficulty: "hard", seed: "squad-seed" });
  const playerUnits = cgWorld.units.filter(u => u.owner === "player");
  assert.ok(playerUnits.length >= 2);
  cgWorld.selectedUnitIds = playerUnits.map(u => u.id);
  const setRes = assignControlGroup(cgWorld, 2);
  assert.equal(setRes.action, "set");
  assert.equal(setRes.count, playerUnits.length);

  // Remove first unit -> summary & recall prune dead unit cleanly
  cgWorld.units = cgWorld.units.filter(u => u.id !== playerUnits[0].id);
  const summary = getControlGroupsSummary(cgWorld);
  assert.equal(summary.length, 1);
  assert.equal(summary[0].slot, 2);
  assert.equal(summary[0].count, playerUnits.length - 1);

  const restoredCg = deserializeWorld(serializeWorld(cgWorld));
  assert.equal(restoredCg.difficulty, "hard");
  assert.equal(restoredCg.seed, cgWorld.seed);
  const recalled = selectControlGroup(restoredCg, 2);
  assert.equal(recalled.ok, true);
  assert.equal(recalled.ids.length, playerUnits.length - 1);

  // 4. Minimap markers & bounds respect Fog of War (never leak unseen enemy units or bases)
  const fogEnemy = createUnit("fog-e1", "伏兵", 43, 15, "enemy");
  cgWorld.units.push(fogEnemy);
  const bounds = computeMinimapBounds(cgWorld);
  assert.ok(bounds.width >= 64 && bounds.height >= 48);
  const markers = collectMinimapMarkers(cgWorld);
  assert.equal(markers.units.some(u => u.id === "fog-e1"), false, "minimap hides enemy units inside fog of war");
  assert.equal(markers.structures.some(s => s.id === "hq-enemy"), false, "minimap hides unscouted enemy HQ");
});

test("Energy Shields, Guardian auto-intercept units & smarter aggressive AI", () => {
  const world = rich();
  const hq = getHQ(world);

  // 1. Shield generator powers up nearby buildings & absorbs damage before HP
  const powerPlant = buildAt(world, "thermalPlant", 7, 13).building;
  assert.ok(powerPlant, "thermalPlant built cleanly");
  powerPlant.inventory.oil = 200;
  const wall = buildAt(world, "wall", 10, 13).building;
  const gen = buildAt(world, "shieldGen", 8, 13).building;
  assert.ok(gen && wall, "shieldGen and wall built cleanly");
  assert.ok(gen.maxShield > 0 && gen.shield > 0);
  run(world, 5);
  assert.ok(wall.maxShield > 0 && wall.shield >= 35, "shieldGen projects energy shield onto nearby wall");
  const wallHpBefore = wall.hp;
  damageEntity(world, wall, 30, 5, "enemy");
  assert.equal(wall.hp, wallHpBefore, "energy shield fully absorbs hit even against high pierce");
  assert.ok(wall.shield < wall.maxShield);

  // Shield recharges after cooldown expires
  const depletedShield = wall.shield;
  run(world, 6);
  assert.ok(wall.shield > depletedShield, "shield recharges once combat cooldown passes");

  // 2. Guardian unit automatically charges to intercept approaching enemies within 12 tiles
  const guard = createUnit("g-1", "護衛兵", 14, 16, "player", "guardian");
  const enemyRaider = createUnit("e-1", "敵襲", 22, 16, "enemy", "infantry");
  world.units.push(guard, enemyRaider);
  run(world, 2.5);
  assert.ok(guard.x > 14, `guardian automatically charges east toward intruder (x=${guard.x})`);
  assert.ok(guard.maxShield >= 90, "guardian carries personal energy shield");

  // 3. Smarter AI expands power grid, builds barracks early & defends outer mines
  const smartAi = createWorld({ enemyAI: true, difficulty: "hard" });
  run(smartAi, 150);
  const aiStructs = smartAi.structures.filter(s => s.owner === "enemy" && s.hp > 0);
  assert.ok(aiStructs.some(s => s.type === "barracks"), "hard AI builds barracks promptly");
  assert.ok(smartAi.powers.enemy.capacity >= 12, "AI sustains active power grid");
  assert.ok(smartAi.ai.wave >= 1, "hard AI launches first attack wave within 150s");

  // Outer building threat triggers defense response beyond HQ 12-tile radius
  const defWorld = createWorld({ enemyAI: true });
  const outer = buildAt(defWorld, "commonMine", 28, 16, "enemy", "hq-enemy").building;
  assert.ok(outer, "outer enemy building placed");
  const startDefX = outer.x + 1;
  const defender = createUnit("ai-guard", "敵衛", startDefX, outer.y, "enemy", "infantry");
  const flanker = createUnit("p-flank", "騷擾", outer.x - 5, outer.y, "player", "infantry");
  defWorld.units.push(defender, flanker);
  defWorld.ai.timer = 1.95;
  run(defWorld, 3);
  assert.ok(defender.x < startDefX || defender.path.length > 0 || defender.targetId === flanker.id || flanker.hp < flanker.maxHp,
    "AI responds to threats against outer structures, not just HQ");
});
