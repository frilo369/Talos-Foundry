import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {listings,rankBases,findModules,count} from '../src/siteCodes';
import {download,combined,valid} from '../src/community';
import {deflateRawSync} from 'node:zlib';
import {alternatives as buildOptions,compareBuilds,copiesNeeded,readBuilds,steps} from '../src/buildComparison';
import {captureSites,commitStorage,mergeSites,siteWrites,readSiteBackup} from '../src/siteBackup';

test('Site backups merge both servers, reject malformed progress and preserve unrelated data on rollback',()=>{
  const west=listings.find(x=>x.server==='Americas/Europe')!;
  const asia=listings.find(x=>x.server==='Asia')!;
  const a={server:west.server,builds:[west],placed:[steps(west)[0].id]};
  const b={server:asia.server,builds:[asia],placed:[steps(asia)[0].id]};
  const merged=mergeSites(a,b);
  assert.deepEqual(mergeSites(merged,b),merged);
  assert.equal(merged.server,west.server);
  assert.equal(merged.builds.length,2);
  assert.equal(merged.placed.length,2);
  const backup=createWorkspaceBackup({profile:defaultProfile,saved:[],savedLines:[],checklist:{},sites:merged});
  assert.deepEqual(readWorkspaceBackup(JSON.parse(JSON.stringify(backup)),true).sites,merged);
  for(const bad of [{placed:['talos.v1.profile']},{placed:[...a.placed,...a.placed]},{builds:[west,west]},
    {builds:[{...asia,source:'file:///bad'}]},{server:'unknown'}]){
    assert.throws(()=>readSiteBackup({...merged,...bad}));
  }
  const data=new Map([['talos.community.v1','cached'],['talos.v1.profile','original']]);
  let fail=false;
  const storage={
    get length(){return data.size},key:(i:number)=>[...data.keys()][i]??null,
    getItem:(k:string)=>data.get(k)??null,removeItem:(k:string)=>data.delete(k),
    setItem(k:string,v:string){if(fail&&k==='talos.siteServer'){fail=false;throw Error('Quota')}data.set(k,v)}
  } as Storage;
  commitStorage(storage,siteWrites(storage,a));
  assert.deepEqual(captureSites(storage),a);
  fail=true;
  const writes=new Map([['talos.v1.profile','changed'],...siteWrites(storage,b)] as [string,string|null][]);
  assert.throws(()=>commitStorage(storage,writes),/Quota/);
  assert.deepEqual(captureSites(storage),a);
  assert.equal(data.get('talos.v1.profile'),'original');
  commitStorage(storage,writes);
  assert.deepEqual(captureSites(storage),b);
  assert.equal(data.get('talos.community.v1'),'cached');
});

test('Build comparisons preserve server, scene coverage and independent placement progress',()=>{
  const valley=listings.find(p=>p.name==='Valley reserves'&&p.server==='Americas/Europe')!;
  const candidates=buildOptions(valley,listings,'item_proc_battery_3');
  assert.deepEqual(candidates.map(p=>p.name),['Valley trade loop']);
  assert.equal(new Set(steps(valley).map(s=>s.id)).size,count(valley));
  assert.deepEqual(readBuilds(JSON.stringify([null,valley,{source:'invalid'}])),[valley]);
  const diff=compareBuilds(valley,candidates[0],'item_proc_battery_3');
  assert.equal(diff.metrics[1].before,undefined);
  assert.equal(diff.shared,0);
  assert.equal(compareBuilds(valley,valley,'').shared,count(valley));
});

test('Rate comparison scales production and costs by whole copies without scaling regional sets',()=>{
  const id='item_copper_nugget';
  const line={...listings[0],parts:{module:['one']},outputs:{[id]:30},inputs:{item_copper_ore:60},power:-40,size:[10,15]};
  const other={...line,parts:{module:['two']},outputs:{[id]:60},size:[12,20]};
  const result=compareBuilds(line,other,id,90);
  assert.deepEqual(result.metrics.map(m=>[m.before,m.after]),[[90,120],[3,2],[-120,-80],[3,2],[450,480]]);
  assert.equal(result.inputs[0].before,180);
  assert.equal(copiesNeeded({...line,outputs:{[id]:0.7}},id,2.1),3);
  assert.equal(copiesNeeded(listings[0],'item_proc_battery_3',900),1);
});

test('Regional refresh binds sheet IDs, rejects incomplete sets and preserves cached rankings',async()=>{
  function wrap(x:any):any{
    if(Array.isArray(x))return x.map(y=>[0,wrap(y)]);
    if(x&&typeof x==='object')return Object.fromEntries(Object.entries(x).map(([k,v])=>[k,[0,wrap(v)]]));
    return x;
  }
  const page=(x:any)=>'<div props="'+JSON.stringify(wrap(x)).replaceAll('"','&quot;')+'">';
  const codes=['EFO010000000000000001','EFO010000000000000002'].map((code,i)=>({code,region:'asia',sheetId:String(i)}));
  const row={shortId:'testSite01',title:'Two sites',authorName:'Test',publishedAt:'2026-12-14T12:00:00Z',
    sheetCount:2,gridWidth:80,gridHeight:80,powerProducedW:9000,powerConsumedW:1000,
    inGameBlueprintCodeCounts:{asia:2},inGameBlueprintCodes:codes.slice(0,1)};
  const sheets=[{i:'1',gp:['wuling_old_dam'],w:65,h:65},{i:'0',gp:['wuling_city'],w:80,h:80}];
  const layoutBlob='efp5.'+deflateRawSync(JSON.stringify({sheets})).toString('base64url');
  const fetch=async(id:string)=>id?page({blueprint:{...row,layoutBlob,publishedMetadata:{inGameBlueprintCodes:codes}}}):page({items:[row]});
  const first=await download(fetch,[]);
  assert.equal(first.changed,1);
  const plan=rankBases('map02_lv011','Asia','Power margin',combined(first.entries))[0];
  assert.deepEqual(plan.parts.map02_lv011,[codes[1].code]);
  assert.equal(valid({...first.entries[0],source:'https://example.com/'}),false);
  assert.equal((await download(fetch,first.entries)).changed,0);
  row.publishedAt='2026-12-15T12:00:00Z';
  codes.pop();
  await assert.rejects(download(fetch,first.entries));
  assert.equal(first.entries[0].power,8000);
});

test('Community sheets cover every AIC on both servers with resolved items',()=>{
  for(const server of ['Asia','Americas/Europe']) for(const site of zoneList){
    const [pick]=rankBases(site.scene,server,'Full region');
    assert.equal(Object.keys(pick.parts).length,site.region==='Wuling'?5:4);
    assert.ok(pick.parts[site.scene].length);
    if(site.region==='Wuling')assert.equal(count(pick),server==='Asia'?17:20);
  }
  for(const plan of listings){
    for(const key of Object.keys({...plan.outputs,...plan.inputs}))assert.ok(itemById.has(key),key);
    for(const code of Object.values(plan.parts).flat())assert.match(code,/^EFO01[a-zA-Z0-9]{14,18}$/);
  }
  const lines=findModules('Asia','','item_copper_nugget','Output per tile');
  assert.deepEqual(lines[0].size,[12,12]);
  assert.ok(lines.every(x=>x.server==='Asia'));
});
import itemArt from '../data/item-art.json';
import { blueprints, defaultTarget, facilityById, isArrayRecord, itemById, items, recipes, recommendedZoneFor, zoneList, zoneSpec } from '../src/catalog';
import { autoArchitectRegion, regionalConstructionBill, regionalMasterGuide, REGIONAL_ORE_CAPS, type RegionalAutoPlan } from '../src/architect';
import { baseRollup, createSavedLine, createWorkspaceBackup, readWorkspaceBackup } from '../src/base';
import { deliveredTargets, maximizeProduction, planProduction, planUtilization, scaleToFullCapacity, type Options, type Plan } from '../src/engine';
import { autoPlacePylons, autoRouteBoard, boardLinkSummary, boardZoneCheck, buildSheet, createBoard, dimensions,
  fitBoardBounds, inferRouteFlow, legalPlacement, masterAssemblyGuide, packPlan, portPoint, powerCoverage, readBoard,
  routeBridges, routePorts, splitBoardIntoModules, zoneBoardBounds, type Board, type Route } from '../src/layout';
import { allocatePlots, arrayOutput, plotPlan, rigOptions } from '../src/agriculture';
import { constructionBill, planConstructionBill, scaledBill } from '../src/crafting';
import { crafts, defaultProfile, equipment, extraction, layers, plots, removeResearchSet, researchSet } from '../src/systems';
import { productionDiagram } from '../src/ProductionFlow';
import { combineSiteLines, recommendZoneForGoals, strategyForZone, zoneStrategies } from '../src/strategy';

const defaults: Options = {
  goals: [{ item: defaultTarget, amount: 6 }], region: 'Valley IV', priority: 'power',
  limits: {}, supply: [], exclusions: [], includeEvents: false,
};

test('SC Valley Battery uses the v1.7 recipe and upstream rates', () => {
  const plan = planProduction(defaults);
  assert.equal(plan.machines, 8);
  assert.equal(plan.power, 85);
  assert.deepEqual(Object.fromEntries(plan.feed), { item_originium_ore: 90, item_iron_ore: 60 });
  assert.deepEqual(plan.missing, []);
  assert.equal(plan.stages.at(-1)?.recipe.outputs[0][0], defaultTarget);
});

test('the visual build sequence follows the solved feeds and joins both battery branches', () => {
  const diagram = productionDiagram(planProduction(defaults),defaults.goals);
  const ore = diagram.positions.get('item_originium_ore')!;
  const powder = diagram.positions.get('item_originium_powder')!;
  const ferrium = diagram.positions.get('item_iron_cmpt')!;
  const battery = diagram.positions.get(defaultTarget)!;
  assert.equal(diagram.positions.size,6);
  assert.equal(ore.y,powder.y);
  assert.ok(battery.y > powder.y && battery.y < ferrium.y);
  assert.deepEqual(diagram.edges.filter(edge=>edge.to===defaultTarget).map(edge=>edge.from).sort(),['item_iron_cmpt','item_originium_powder']);
});

test('the visual build sequence keeps both branches of a seed feedback loop', () => {
  const goals = [{ item:'item_plant_grass_1',amount:30 }];
  const diagram = productionDiagram(planProduction({...defaults,region:'Wuling',goals}),goals);
  assert.ok(diagram.positions.has('item_liquid_water'));
  assert.ok(diagram.edges.some(edge=>edge.feedback));
  assert.ok([...diagram.positions.values()].every(node=>node.x + node.width<=diagram.width));
});

test('the solver returns a partial plan when a raw input is capped', () => {
  const plan = planProduction({ ...defaults, limits: { item_originium_ore: 45 } });
  assert.deepEqual(plan.missing, [[defaultTarget, 3]]);
  assert.equal(Object.fromEntries(plan.feed).item_originium_ore, 45);
});

test('the tile outside an output faces away from its footprint before and after rotating', () => {
  const machine = facilityById.get('furnance_1')!;
  const output = machine.ports.find(port => port.out && port.i === 0)!;
  const piece = { id: 'f', facility: machine.id, x: 2, y: 3, rotation: 0 };
  assert.deepEqual(portPoint(piece, output).outside, { x: 4, y: 2 });
  assert.deepEqual(portPoint({ ...piece, rotation: 1 }, output).outside, { x: 5, y: 5 });
});

test('packing routes compatible production steps and exports something that can be reopened', () => {
  const { board, skipped } = packPlan(planProduction(defaults), createBoard());
  assert.equal(skipped, 0);
  assert.ok(board.routes.length >= 3);
  assert.ok(board.pieces.every(piece => legalPlacement(board, piece)));
  assert.match(buildSheet(board), /SC Valley Battery/);
  assert.deepEqual(readBoard(JSON.parse(JSON.stringify(board))), board);
});

test('Wuling fluid facilities include pipe ports', () => {
  assert.ok(facilityById.get('xiranite_oven_1')?.ports.some(port => port.pipe && !port.out));
});

test('all six AIC seed farms solve with available facilities, including pumped hydroponic water', () => {
  for (const crop of recipes.filter(recipe=>recipe.machine==='planter_1')) {
    const wet = crop.inputs.some(([id])=>id==='item_liquid_water');
    const options: Options = {...defaults,region:wet?'Wuling':'Valley IV',wholeMachines:true,goals:[{item:crop.outputs[0][0],amount:30}]};
    const plan = planProduction(options);
    assert.deepEqual(plan.missing,[],crop.id);
    if (wet) {
      assert.ok(plan.feed.some(([id,amount])=>id==='item_liquid_water' && amount>0),crop.id);
      const dry = planProduction({...options,limits:{item_liquid_water:0},profile:{...defaultProfile,cappedInputs:true}});
      assert.ok(dry.missing.length>0,crop.id);
    }
  }
});

test('whole-machine optimization respects power limits and keeps a feasible partial target', () => {
  const plan = planProduction({ ...defaults,wholeMachines:true,profile:{...defaultProfile,power:60} });
  assert.ok(plan.machines>0);
  assert.ok(plan.power<=60);
  assert.ok(plan.missing[0][1]>0 && plan.missing[0][1]<6);
});

test('a researched node activates its prerequisites and an unresearched facility blocks a chain', () => {
  const locked = {...defaultProfile,tracked:true};
  const plan = planProduction({ ...defaults,wholeMachines:true,profile:locked });
  assert.deepEqual(plan.missing,[[defaultTarget,6]]);
  assert.ok(plan.notes.some(note=>note.includes('Packaging Tech')));
  assert.ok(researchSet({...locked,researched:['tech_tundra_3_miner_3']}).has('tech_tundra_2_miner_2'));
});

test('the highest Wuling battery needs explicit array supply and has a feasible upstream-first build order with it', () => {
  const options: Options = {...defaults,region:'Wuling',goals:[{item:'item_proc_battery_6',amount:6}],wholeMachines:true};
  const missing = planProduction(options);
  assert.ok(missing.notes.some(note=>note.includes('Equiranite')));
  const plan = planProduction({...options,limits:{item_xiranite_enr_heng:30}});
  assert.deepEqual(plan.missing,[]);
  assert.equal(plan.stages.at(-1)?.recipe.id,'tools_proc_battery_6_1');
});

test('field calculations account for plot limits, crop co-products and shared-belt recirculation', () => {
  const cabbage = plots.find(plot=>plot.id==='soil-corp-cabbage-1')!;
  const basic = plotPlan(cabbage,'Cabbage',180,24,2);
  assert.equal(basic.output,120);
  assert.equal(basic.shortfall,60);
  const allocation = allocatePlots([cabbage],[['Cabbage',60],['Cabbage [A]',60]],24,1,true)!;
  assert.equal(allocation.plots[0].count,1);
  assert.equal(allocation.plots[0].gas,true);
  assert.deepEqual(allocation.shortfall,[]);
  assert.ok(Math.abs(arrayOutput(.2,3,30,true).output-6)<1e-9);
});

test('extraction filters unavailable rigs and uses measured output as a supply cap', () => {
  const legal = rigOptions('item_iron_ore','Valley IV',25,70,2,defaultProfile);
  assert.equal(legal[0].perMinute,50);
  assert.equal(legal[0].count,2);
  assert.ok(rigOptions('item_iron_ore','Valley IV',null,60,3,{...defaultProfile,tracked:true}).every(row=>row.disabled));
});

test('crafting and construction bills aggregate whole operations and deduct inventory', () => {
  const formula = crafts.find(c=>c.id==='battle_cannon_1'&&c.method==='PAC')!;
  const bill = scaledBill(formula,formula.outputs[0][0],2,{item_glass_cmpt:3});
  assert.equal(bill.batches,2);
  assert.deepEqual(bill.missing,[['item_glass_cmpt',17]]);
  const board = packPlan(planProduction(defaults),createBoard()).board;
  assert.ok(constructionBill(board).materials.length>0);
});

test('in-game item and facility icons cover core gameplay assets and exist on disk', () => {
  const itemIcons = itemArt.items as Record<string, string>;
  const facilityIcons = itemArt.facilities as Record<string, string>;
  for (const id of [
    'item_iron_ore',
    'item_iron_nugget',
    'item_iron_cmpt',
    'item_originium_ore',
    'item_originium_powder',
    'item_proc_battery_2',
    'item_liquid_water',
  ]) {
    assert.ok(itemIcons[id], `missing icon mapping for ${id}`);
  }
  for (const item of items) {
    assert.ok(itemIcons[item.id], `missing AIC item icon for ${item.id}`);
  }
  for (const entry of equipment) {
    assert.ok(itemIcons[entry.id], `missing equipment icon for ${entry.id}`);
  }
  for (const row of extraction) {
    assert.ok(itemIcons[row.item], `missing extraction item icon for ${row.item}`);
  }
  for (const recipe of recipes) {
    if (!isArrayRecord(recipe)) {
      assert.ok(facilityIcons[recipe.machine], `missing facility icon for ${recipe.machine}`);
    }
  }

  const root = process.cwd();
  const iconDir = join(root, 'public', 'game-icons');
  const assets = new Set([...Object.values(itemIcons), ...Object.values(facilityIcons)]);
  assert.ok(assets.size > 0);
  for (const rel of assets) {
    const filePath = join(iconDir, rel);
    assert.ok(existsSync(filePath), `missing game icon file ${rel}`);
    const head = readFileSync(filePath).subarray(0, 12);
    assert.equal(head.subarray(0, 4).toString('ascii'), 'RIFF', `invalid RIFF header for ${rel}`);
    assert.equal(head.subarray(8, 12).toString('ascii'), 'WEBP', `invalid WEBP header for ${rel}`);
  }
  assert.equal(existsSync(join(root, 'public', 'items')), false);
  assert.equal(existsSync(join(root, 'public', 'materials')), false);
});

test('SC Valley Battery packPlan routes all 7 internal links and autoRouteBoard preserves existing routes', () => {
  const plan = planProduction(defaults);
  const { board, skipped } = packPlan(plan, createBoard());
  assert.equal(skipped, 0);
  assert.equal(board.pieces.length, 8);
  assert.equal(board.routes.length, 7);
  const summary = boardLinkSummary(board);
  assert.deepEqual(summary.unroutedInternal, []);

  // Remove one route and verify autoRouteBoard restores it while keeping existing routes
  const partial = { ...board, routes: board.routes.slice(0, 5) };
  const { board: restored, added } = autoRouteBoard(partial);
  assert.equal(added, 2);
  assert.equal(restored.routes.length, 7);
});

test('solver recovery hints pinpoint Wuling, array supplies, and event formulas', () => {
  const valley = planProduction({ ...defaults, goals: [{ item: 'item_proc_battery_6', amount: 6 }], wholeMachines: true });
  assert.equal(valley.hints.needsWuling, true);

  const wuling = planProduction({ ...defaults, region: 'Wuling', goals: [{ item: 'item_proc_battery_6', amount: 6 }], wholeMachines: true });
  assert.deepEqual(wuling.hints.missingArrayItems, ['item_xiranite_enr_heng']);
  assert.equal(wuling.hints.needsEvents, undefined);

  const eventOnly = planProduction({ ...defaults, region: 'Wuling', goals: [{ item: 'item_activity_xiranite_bottle', amount: 6 }], wholeMachines: true });
  assert.equal(eventOnly.hints.needsEvents, true);
});

test('blueprint catalog deduplicates share codes and Hydro Mining Rig water consumption stays fixed per rig', () => {
  const codes = blueprints.map(b => b.code);
  assert.equal(new Set(codes).size, codes.length);

  const rows = rigOptions('item_iron_ore', 'Wuling', 45, 90, 2, defaultProfile);
  const hydro = rows.find(row => row.machine === 'miner_4')!;
  assert.equal(hydro.count, 2);
  assert.equal(hydro.perMinute, 90);
  assert.deepEqual(hydro.consumePerMinute, [['item_liquid_water', 40]]);
});

test('maximizeProduction solves maximum feasible rate under ore caps and rejects uncapped models', () => {
  assert.throws(() => maximizeProduction(defaults), /Add at least one supply cap/);
  const maxed = maximizeProduction({
    ...defaults,
    goals: [{ item: defaultTarget, amount: 1 }],
    limits: { item_originium_ore: 90, item_iron_ore: 60 },
  });
  assert.equal(maxed.goals[0].amount, 6);
  assert.deepEqual(maxed.plan.missing, []);
});

test('maximum output follows fractional caps and target ratios even far below the requested rate', () => {
  const sameTarget = [{item: defaultTarget, amount: 30000}, {item: defaultTarget, amount: 10000}];
  const options = { ...defaults, goals: sameTarget, wholeMachines: true };
  const result = maximizeProduction({ ...options, limits: { item_iron_ore: 1.2345 } });
  assert.deepEqual(result.plan.missing, []);
  assert.ok(Math.abs(result.goals[0].amount / result.goals[1].amount - 3) < 1e-8);
  assert.ok(Math.abs(result.goals.reduce((n, g) => n + g.amount, 0) - 0.12345) < 1e-8);
  assert.equal(maximizeProduction({ ...options, limits: { item_iron_ore: 0 } }).scale, 0);
  assert.throws(() => maximizeProduction({ ...defaults, limits: { item_proc_battery_3: 12 } }), /do not bound/);
});

test('shortfalls for repeated targets are deducted once from run totals and saved line deliveries', () => {
  const options = { ...defaults, goals: [{item: defaultTarget, amount: 4}, {item: defaultTarget, amount: 2}],
    limits: { item_originium_ore: 45 } };
  const plan = planProduction(options);
  assert.deepEqual(deliveredTargets(options.goals, plan), [[defaultTarget, 3]]);
  assert.deepEqual(createSavedLine('Partial line', 'The Hub', options, plan).summary.outputs, [[defaultTarget, 3]]);
});

test('a partially loaded line keeps its solved rates through packing, routing, power, saving and export', () => {
  const plan = planProduction({ ...defaults, wholeMachines: true, goals: [{item: defaultTarget, amount: 4}] });
  const {board} = packPlan(plan, createBoard());
  const first = board.routes[0];
  const partial = { ...board, routes: board.routes.slice(1) };
  assert.deepEqual(inferRouteFlow(partial, first.from, first.to), { material: first.material, perMinute: first.perMinute });
  const restored = readBoard(JSON.parse(JSON.stringify(fitBoardBounds(autoPlacePylons(autoRouteBoard(partial).board).board))));
  const summary = boardLinkSummary(restored);
  assert.deepEqual(Object.fromEntries(summary.externalInputs), Object.fromEntries(plan.feed));
  assert.deepEqual(summary.finalOutputs, [[defaultTarget, 4]]);
  assert.deepEqual(summary.unroutedInternal, []);
  assert.deepEqual(summary.missingFacilities, []);
  assert.equal(summary.openPorts.length, 5);
  const sheet = buildSheet(restored);
  assert.match(sheet, /Supply 40\/min Ferrium Ore/);
  assert.match(sheet, /Collect 4\/min SC Valley Battery/);
  assert.match(sheet, /0 facilities outside power coverage/);
  assert.match(sheet, /placed belt tiles/);
});

test('partial layouts retain the outstanding facility list and legacy layouts use their recipe pace', () => {
  const plan = planProduction(defaults);
  const {board, skipped} = packPlan(plan, { ...createBoard(), width: 8, height: 8 });
  assert.ok(skipped > 0);
  const loaded = readBoard(JSON.parse(JSON.stringify(board)));
  assert.equal(boardLinkSummary(loaded).missingFacilities.reduce((n, row) => n + row.count, 0), skipped);
  assert.match(buildSheet(loaded), /Still to place/);
  const full = packPlan(plan, createBoard()).board;
  const legacy = readBoard({ ...full, plannedFacilities: undefined, pieces: full.pieces.map(({cyclesPerMinute, ...piece}) => piece) });
  assert.deepEqual(boardLinkSummary(legacy).finalOutputs, [[defaultTarget, 6]]);
  assert.throws(() => readBoard({ ...full, pieces: [{ ...full.pieces[0], cyclesPerMinute: -1 }] }), /facility rate/);
});

test('planConstructionBill totals facility crafting materials for SC Valley Battery', () => {
  const plan = planProduction(defaults);
  const bill = planConstructionBill(plan, 'Valley IV');
  assert.equal(bill.totalMachines, 8);
  assert.deepEqual(Object.fromEntries(bill.materials), {
    item_crystal_shell: 35,
    item_originium_ore: 10,
    item_glass_cmpt: 20,
  });
});

test('baseRollup nets intermediate outputs across active saved lines and ignores paused lines', () => {
  const ferriumPlan = planProduction({ ...defaults, goals: [{ item: 'item_iron_nugget', amount: 30 }] });
  const batteryPlan = planProduction(defaults);
  const lineA = createSavedLine('Ferrium Forge', 'The Hub', { ...defaults, goals: [{ item: 'item_iron_nugget', amount: 30 }] }, ferriumPlan);
  const lineB = createSavedLine('Battery Line', 'The Hub', defaults, batteryPlan);
  const rollup = baseRollup([lineA, lineB], 'Valley IV');
  assert.equal(rollup.activeCount, 2);
  assert.equal(rollup.totalPower, ferriumPlan.power + batteryPlan.power);
  const pausedRollup = baseRollup([{ ...lineA, active: false }, lineB], 'Valley IV');
  assert.equal(pausedRollup.activeCount, 1);
  assert.equal(pausedRollup.totalPower, batteryPlan.power);
});

test('fitBoardBounds trims excess grid padding and powerCoverage flags unpowered vs covered machines', () => {
  const plan = planProduction(defaults);
  const { board } = packPlan(plan, { ...createBoard(), width: 50, height: 50 });
  const fitted = fitBoardBounds(board, 2);
  assert.ok(fitted.width < 50 && fitted.height < 50);
  assert.equal(fitted.pieces.length, 8);
  assert.equal(fitted.routes.length, 7);

  const initialCov = powerCoverage(fitted);
  assert.equal(initialCov.uncoveredIds.size, 8);
  const withPylon = {
    ...fitted,
    pieces: [...fitted.pieces, { id: 'pylon1', facility: 'power_diffuser_1', x: 1, y: 1, rotation: 0 }],
  };
  const nextCov = powerCoverage(withPylon);
  assert.equal(nextCov.providers.length, 1);
  assert.ok(nextCov.uncoveredIds.size < 8);
});

test('readBoard round-trips fitBoardBounds layouts without dropping valid routes', () => {
  for (const item of ['item_carbon_enr_powder', 'item_plant_moss_enr_powder_1', 'item_plant_moss_enr_powder_2']) {
    const plan = planProduction({ ...defaults, region: 'Valley IV', goals: [{ item, amount: 6 }], wholeMachines: true });
    const packed = packPlan(plan, { ...createBoard('Valley IV', 'The Hub'), width: 50, height: 50 });
    const fitted = fitBoardBounds(packed.board, 2);
    const reloaded = readBoard(JSON.parse(JSON.stringify(fitted)));
    assert.equal(reloaded.pieces.length, fitted.pieces.length);
    assert.equal(reloaded.routes.length, fitted.routes.length);
  }
});

test('inferRouteFlow assigns matching material and capped rate for manual port links', () => {
  const plan = planProduction(defaults);
  const packed = packPlan(plan, { ...createBoard(), width: 50, height: 50 });
  const firstRoute = packed.board.routes[0];
  assert.ok(firstRoute);
  const inferred = inferRouteFlow({ ...packed.board, routes: [] }, firstRoute.from, firstRoute.to);
  assert.equal(inferred.material, firstRoute.material);
  assert.ok(inferred.perMinute && inferred.perMinute > 0 && inferred.perMinute <= 30);
});

test('removeResearchSet cascades dependent unlocks when clearing a tier', () => {
  const valleyLayers = layers.filter(l => l.region === 'Valley IV').sort((a, b) => a.order - b.order);
  const allValleyIds = valleyLayers.flatMap(l => l.techs);
  const profile = { ...defaultProfile, tracked: true, researched: allValleyIds };
  const tier1 = valleyLayers[0];
  const nextResearched = removeResearchSet(profile, tier1.techs);
  const unlockedAfterClear = researchSet({ ...profile, researched: nextResearched });
  for (const techId of tier1.techs) {
    if (defaultProfile.researched.includes(techId) || researchSet(defaultProfile).has(techId)) continue;
    assert.equal(unlockedAfterClear.has(techId), false, `Expected tier 1 tech ${techId} to remain cleared`);
  }
});

test('chance-output byproducts report missingByproductItems until supplied', () => {
  const plan = planProduction({ ...defaults, region: 'Wuling', goals: [{ item: 'item_gas_copper_bright_turbid', amount: 6 }], wholeMachines: true });
  assert.ok(plan.hints.missingByproductItems.includes('item_gas_copper_bright_turbid'));
  const supplied = planProduction({
    ...defaults,
    region: 'Wuling',
    goals: [{ item: 'item_gas_copper_bright_turbid', amount: 6 }],
    supply: ['item_gas_copper_bright_turbid'],
    limits: { item_gas_copper_bright_turbid: 30 },
  });
  assert.deepEqual(supplied.missing, []);
});

test('planUtilization averages clamped per-stage loads and identifies the busiest stage', () => {
  const plan = planProduction(defaults);
  const [first, second, third] = plan.stages;
  const stages = [
    { ...first, load: -1, machines: 1 },
    { ...second, load: 1, machines: 2 },
    { ...third, load: 2, machines: 1 },
  ];
  assert.deepEqual(planUtilization({ ...plan, stages }), { averageLoad: 0.5, peakLoad: 1, bottleneckStage: stages[2] });
  assert.deepEqual(planUtilization({ ...plan, stages: [] }), { averageLoad: 0, peakLoad: 0 });
});

test('scaleToFullCapacity raises an installed battery line from 4/min to 6/min within its machine and power budget', () => {
  const options = { ...defaults, goals: [{ item: defaultTarget, amount: 4 }] };
  const installed = planProduction(defaults);
  const runningFraction = 4 / 6;
  const running: Plan = {
    ...installed,
    stages: installed.stages.map(stage => ({ ...stage, load: stage.load * runningFraction, cycles: stage.cycles * runningFraction })),
    feed: installed.feed.map(([id, amount]) => [id, amount * runningFraction]),
  };
  assert.equal(scaleToFullCapacity(options).scale, 1);
  const full = scaleToFullCapacity(options, running);
  assert.equal(full.scale, 1.5);
  assert.deepEqual(full.goals, defaults.goals);
  assert.deepEqual(full.plan.missing, []);
  assert.equal(full.plan.machines, running.machines);
  assert.equal(full.plan.machines, 8);
  assert.equal(full.plan.power, running.power);
  assert.equal(full.plan.power, 85);

  const oreCap = 75;
  const capped = scaleToFullCapacity({ ...options, limits: { item_originium_ore: oreCap } }, running);
  assert.deepEqual(capped.plan.missing, []);
  assert.ok(capped.goals[0].amount >= 4.999 && capped.goals[0].amount <= 5);
  assert.ok(capped.plan.feed.find(([id]) => id === 'item_originium_ore')![1] <= oreCap);
  assert.ok(capped.plan.machines <= running.machines);
  assert.ok(capped.plan.power <= running.power);
});

test('excludedRecipes switches a multi-recipe item to its alternate formula', () => {
  const options = { ...defaults, goals: [{ item: 'item_crystal_powder', amount: 6 }] };
  const original = planProduction(options);
  const preferred = original.stages.at(-1)?.recipe.id;
  assert.equal(preferred, 'grinder_crystal_powder_1');
  assert.deepEqual(planProduction({ ...options, excludedRecipes: [] }), original);

  const alternate = planProduction({ ...options, excludedRecipes: [preferred] });
  assert.deepEqual(alternate.missing, []);
  assert.equal(alternate.stages.at(-1)?.recipe.id, 'furnance_crystal_powder_1');
  assert.ok(alternate.stages.every(stage => stage.recipe.id !== preferred));
});

test('autoPlacePylons powers all eight battery machines while preserving ports and routes', () => {
  const { board: packed } = packPlan(planProduction(defaults), { ...createBoard(), width: 50, height: 50 });
  const board = fitBoardBounds(packed);
  assert.equal(powerCoverage(board).uncoveredIds.size, 8);
  const result = autoPlacePylons(board);
  assert.ok(result.added > 0);
  assert.equal(result.remaining, 0);
  assert.equal(powerCoverage(result.board).uncoveredIds.size, 0);
  assert.deepEqual(result.board.routes, board.routes);

  const pylons = result.board.pieces.slice(board.pieces.length);
  assert.equal(pylons.length, result.added);
  for (const pylon of pylons) {
    assert.equal(pylon.facility, 'power_diffuser_1');
    assert.ok(legalPlacement(result.board, pylon));
    const { width, height } = dimensions(pylon);
    for (const piece of board.pieces) {
      for (const port of facilityById.get(piece.facility)!.ports) {
        const { x, y } = portPoint(piece, port).outside;
        assert.ok(x < pylon.x || x >= pylon.x + width || y < pylon.y || y >= pylon.y + height);
      }
    }
  }
  assert.deepEqual(readBoard(JSON.parse(JSON.stringify(result.board))), result.board);
  const repeated = autoPlacePylons(result.board);
  assert.strictEqual(repeated.board, result.board);
  assert.equal(repeated.added, 0);
});

test('workspace backup round-trips planner options, profile, boards, lines and checklist', () => {
  const options = { ...defaults, excludedRecipes: ['furnance_iron_nugget_2'], wholeMachines: false };
  const plan = planProduction(options);
  const profile = { ...defaultProfile, tracked: true, researched: ['tech_tundra_3_miner_3'], power: 100, tiles: 180 };
  const board = packPlan(plan, createBoard()).board;
  const savedLines = [createSavedLine('Battery Line', board.zone, options, plan)];
  const saved = [{ id: 'battery', name: 'Battery layout', board, code: 'EF01', server: 'Asia' }];
  const planner = { zone: board.zone, options };
  const backup = createWorkspaceBackup({ profile, board, planner, saved, savedLines, checklist: { built: true, pending: false } });

  assert.equal(backup.app, 'talos-foundry');
  assert.equal(backup.schema, 1);
  assert.equal(new Date(backup.exportedAt).toISOString(), backup.exportedAt);
  assert.deepEqual(backup.profile, profile);
  assert.deepEqual(backup.board, board);
  assert.deepEqual(backup.planner, planner);
  assert.deepEqual(backup.saved, saved);
  assert.deepEqual(backup.savedLines, savedLines);
  assert.deepEqual(backup.checklist, { built: true });
  assert.deepEqual(readWorkspaceBackup(JSON.parse(JSON.stringify(backup))), backup);
});

test('workspace backup rejects invalid envelopes and working boards and safely filters invalid entries', () => {
  const line = createSavedLine('Battery Line', 'The Hub', defaults, planProduction(defaults));
  const board = createBoard();
  const backup = createWorkspaceBackup({ profile: defaultProfile, saved: [], savedLines: [], checklist: {} });
  assert.throws(() => readWorkspaceBackup(null), /workspace backup/);
  assert.throws(() => readWorkspaceBackup({ ...backup, app: 'other-app' }), /workspace backup/);
  assert.throws(() => readWorkspaceBackup({ ...backup, schema: 2 }), /schema/);
  assert.throws(() => readWorkspaceBackup({ ...backup, board: {} }), /layout/);
  const restored = readWorkspaceBackup({
    ...backup,
    planner: { zone: 'The Hub', options: { ...defaults, excludedRecipes: [null, 'recipe-a', 5] } },
    saved: [{ id: 'ok', name: 'Empty board', board, code: 4 }, { id: 'bad', name: 'Broken board', board: {} }, null],
    savedLines: [line, { ...line, id: 'with-exclusions', options: { ...line.options, excludedRecipes: ['recipe-a', {}] } }, null],
    checklist: { built: true, pending: false, invalid: 1 },
  });
  assert.deepEqual(restored.saved, [{ id: 'ok', name: 'Empty board', board }]);
  assert.deepEqual(restored.savedLines, [line, { ...line, id: 'with-exclusions', options: { ...line.options, excludedRecipes: ['recipe-a'] } }]);
  assert.deepEqual(restored.checklist, { built: true });
  assert.deepEqual(restored.planner?.options.excludedRecipes, ['recipe-a']);
  assert.equal(readWorkspaceBackup({ ...backup, planner: { zone: 'The Hub', options: { goals: [] } } }).planner, undefined);
});

const wuling: Options = { ...defaults, region: 'Wuling', zone: 'Wuling City', wholeMachines: true };
const water = 'item_liquid_water';
const xiragen = 'item_gas_xiranite';
const inergen = 'item_gas_inert';
const acid = 'item_liquid_acid';
const dryPlateau = 'Sky King Flats';
const cloudseeder = 'Xiranflow Cloudseeder Station';
const cardiac = 'Cardiac Remediation Station';

test('zone profiles resolve historical defaults and recommend sites for combined utilities', () => {
  assert.equal(zoneList.length, 9);
  assert.equal(zoneSpec(undefined, 'Valley IV').name, 'The Hub');
  assert.equal(zoneSpec('unknown', 'Wuling').name, 'Wuling City');
  assert.deepEqual(zoneBoardBounds('The Hub'), { width: 70, height: 70 });
  assert.deepEqual(zoneBoardBounds(dryPlateau), { width: 50, height: 50 });
  assert.equal(zoneSpec(dryPlateau).waterAccess, 'none');
  assert.match(zoneSpec(dryPlateau).note, /Bottled Water/);
  assert.equal(recommendedZoneFor({ water: true }).name, 'Wuling City');
  assert.equal(recommendedZoneFor({ acid: true }).name, cardiac);
  assert.equal(recommendedZoneFor({ gas: true }).name, cloudseeder);
  assert.equal(recommendedZoneFor({ gas: true, acid: true, water: true }).name, 'Old Dam');
  assert.equal(recommendedZoneFor({ water: true, gas: true, catalytic: true }).name, cloudseeder);
});

test('Wuling City uses water and real processing for Xiranite, Liquid Xiranite, Jincao Drink and LC Wuling Battery', () => {
  for (const [item, stageIds] of [
    ['item_xiranite_powder', ['xiranite_oven_xiranite_powder_1']],
    ['item_liquid_xiranite', ['xiranite_oven_xiranite_powder_1', 'pool_liquid_liquid_xiranite_1']],
    ['item_bottled_food_4', ['planter_plant_grass_1_1', 'seedcollector_plant_grass_1_1', 'grinder_plant_grass_powder_1_1', 'pool_liquid_plant_grass_1_1']],
    ['item_proc_battery_4', ['xiranite_oven_xiranite_powder_1', 'tools_proc_battery_4_1']],
  ] as const) {
    const plan = planProduction({ ...wuling, goals: [{ item, amount: 6 }] });
    assert.deepEqual(plan.missing, [], item);
    const actualStages = plan.stages.map(stage => stage.recipe.id);
    assert.deepEqual(actualStages.filter(id => (stageIds as readonly string[]).includes(id)), [...stageIds], item);
    const feed = new Map(plan.feed);
    assert.ok(feed.get(water)! > 0, item);
    assert.ok(!feed.has(xiragen) && !feed.has('item_liquid_plant_grass_1') && !feed.has('item_liquid_xiranite'), item);
    if (item === 'item_bottled_food_4') assert.ok(feed.get('item_iron_ore')! > 0);
    if (item === 'item_proc_battery_4') assert.ok(feed.get('item_originium_ore')! > 0);
  }
});

test('manufactured fluids require a processing recipe or an explicit external feed', () => {
  const exclusions = [...new Set(recipes.map(recipe => recipe.machine))];
  for (const item of ['item_liquid_plant_grass_1', 'item_liquid_plant_grass_2', 'item_liquid_xiranite',
    'item_liquid_xiranite_enr', 'item_liquid_copper', 'item_liquid_copper_enr', 'item_liquid_sewage']) {
    const options = { ...wuling, exclusions, goals: [{ item, amount: 6 }] };
    assert.deepEqual(planProduction(options).missing, [[item, 6]]);
    assert.deepEqual(planProduction({ ...options, supply: [item] }).feed, [[item, 6]]);
    const capped = planProduction({ ...options, limits: { [item]: 4 } });
    assert.deepEqual(capped.feed, [[item, 4]]);
    assert.deepEqual(capped.missing, [[item, 2]]);
  }
});

test('dry Plateau chains suggest shoreline water and accept a measured pipe feed', () => {
  const options = { ...wuling, zone: dryPlateau, goals: [{ item: 'item_bottled_food_4', amount: 6 }] };
  const dry = planProduction(options);
  assert.ok(dry.missing.length);
  assert.equal(dry.hints.needsWater, true);
  assert.equal(dry.hints.suggestedZone, 'Wuling City');
  assert.ok(dry.notes.some(note => note.includes(dryPlateau) && note.includes('Wuling City') && note.includes('Pipe in Clean Water')));

  const piped = planProduction({ ...options, limits: { [water]: 45 } });
  assert.deepEqual(piped.missing, []);
  assert.equal(new Map(piped.feed).get(water), 45);
  assert.equal(piped.hints.needsWater, undefined);

  const bounded = { ...options, limits: { item_iron_ore: 120 } };
  assert.equal(maximizeProduction(bounded).scale, 0);
  assert.equal(maximizeProduction({ ...bounded, zone: 'Wuling City' }).goals[0].amount, 6);
  assert.deepEqual(scaleToFullCapacity(options).plan.missing, dry.missing);
  assert.deepEqual(scaleToFullCapacity({ ...options, limits: { [water]: 45 } }).plan.missing, []);
});

test('Cloudseeder enables catalytic recipes and vent feeds while the City gates them', () => {
  const pyrrolite = 'item_gas_copper_enr2';
  const options = { ...wuling, goals: [{ item: pyrrolite, amount: 6 }] };
  const city = planProduction(options);
  assert.deepEqual(city.missing, [[pyrrolite, 6]]);
  assert.ok(city.stages.every(stage => stage.recipe.env <= 0));
  assert.equal(city.hints.needsCatalyticEnv, true);
  assert.equal(city.hints.suggestedZone, cloudseeder);
  const local = planProduction({ ...options, zone: cloudseeder });
  assert.deepEqual(local.missing, []);
  assert.ok(local.stages.some(stage => stage.recipe.id === 'gas_reactor_gas_copper_enr2_1' && stage.recipe.env > 0));
  assert.ok(new Map(local.feed).get(xiragen)! > 0);
  assert.ok(new Map(local.feed).get(inergen)! > 0);

  const gasTarget = { ...wuling, goals: [{ item: inergen, amount: 6 }] };
  const blocked = planProduction(gasTarget);
  assert.equal(blocked.hints.needsGasVents, true);
  assert.equal(blocked.hints.suggestedZone, cloudseeder);
  assert.deepEqual(planProduction({ ...gasTarget, zone: cloudseeder }).feed, [[inergen, 6]]);
  const locked = planProduction({ ...gasTarget, zone: cloudseeder, profile: { ...defaultProfile, tracked: true } });
  assert.deepEqual(locked.missing, [[inergen, 6]]);
  assert.equal(locked.hints.suggestedZone, undefined);
  assert.deepEqual(planProduction({ ...gasTarget, supply: [inergen] }).feed, [[inergen, 6]]);
});

test('acid pools supply acid-dependent crucibles and Old Dam can meet both acid and vent needs', () => {
  const liquidCopper = 'item_liquid_copper';
  const options = { ...wuling, exclusions: ['transmuter_1'], goals: [{ item: liquidCopper, amount: 6 }] };
  const city = planProduction(options);
  assert.deepEqual(city.missing, [[liquidCopper, 6]]);
  assert.equal(city.hints.needsAcidPools, true);
  assert.equal(city.hints.suggestedZone, cardiac);

  const local = planProduction({ ...options, zone: cardiac });
  assert.deepEqual(local.missing, []);
  assert.equal(new Map(local.feed).get(acid), 6);
  assert.ok(local.stages.some(stage => stage.recipe.id === 'pool_liquid_copper_1'));

  const combination = planProduction({ ...options, goals: [...options.goals, { item: inergen, amount: 6 }] });
  assert.equal(combination.hints.needsAcidPools, true);
  assert.equal(combination.hints.needsGasVents, true);
  assert.equal(combination.hints.suggestedZone, 'Old Dam');
});

test('a port route detours around other machines’ port mouths even when the straight path is shorter', () => {
  const board = { ...createBoard(), pieces: [
    { id: 'source', facility: 'grinder_1', x: 2, y: 8, rotation: 1 },
    { id: 'target', facility: 'grinder_1', x: 17, y: 8, rotation: 1 },
    { id: 'neighbor', facility: 'grinder_1', x: 10, y: 6, rotation: 0 },
  ] };
  const from = { piece: 'source', port: 1 }, to = { piece: 'target', port: 1 };
  const route = routePorts(board, from, to)!;
  assert.ok(route);
  assert.deepEqual(route.cells[0], { x: 5, y: 9 });
  assert.deepEqual(route.cells.at(-1), { x: 16, y: 9 });
  assert.equal(route.cells.length, 14);
  assert.ok(!route.cells.some(({ x, y }) => y === 9 && x >= 10 && x <= 12));
  const directions = route.cells.slice(1).map(({ x, y }, i) => [x - route.cells[i].x, y - route.cells[i].y].join(','));
  assert.equal(directions.filter((direction, i) => i > 0 && directions[i - 1] !== direction).length, 4);
  const linked = { ...board, routes: [route] };
  assert.deepEqual(readBoard(JSON.parse(JSON.stringify(linked))).routes[0].cells, route.cells);
  assert.equal(routePorts(linked, from, { piece: 'target', port: 0 }), undefined);
});

function crossingBoard(horizontalPipe = false, verticalPipe = horizontalPipe): Board {
  function endpoints(pipe: boolean, vertical: boolean) {
    const [from, to] = vertical ? ['north', 'south'] : ['west', 'east'];
    const port = pipe ? 3 : 1;
    const rotation = (pipe ? 2 : 1) + Number(vertical);
    const piece = (id: string, x: number, y: number) => ({
      id, x, y, rotation, facility: pipe ? 'furnance_1' : 'grinder_1', recipe: undefined,
    });
    const pieces = vertical ? [piece(from, 6, 1), piece(to, 6, 11)] : [piece(from, 1, 6), piece(to, 11, 6)];
    return { from: { piece: from, port }, to: { piece: to, port }, pieces };
  }
  const horizontal = endpoints(horizontalPipe, false), vertical = endpoints(verticalPipe, true);
  const board: Board = {
    ...createBoard(horizontalPipe || verticalPipe ? 'Wuling' : 'Valley IV'), width: 15, height: 15,
    pieces: [...horizontal.pieces, ...vertical.pieces],
  };
  for (const { from, to } of [horizontal, vertical]) {
    const route = routePorts(board, from, to);
    assert.ok(route);
    board.routes.push({ ...route, material: undefined, perMinute: undefined });
  }
  return board;
}

test('perpendicular belts and pipes form bridges and round-trip; mixed transport stays independent', () => {
  for (const pipe of [false, true]) {
    const board = crossingBoard(pipe);
    const [horizontal, vertical] = board.routes;
    assert.deepEqual(horizontal.cells, Array.from({ length: 7 }, (_, i) => ({ x: i + 4, y: 7 })));
    assert.deepEqual(vertical.cells, Array.from({ length: 7 }, (_, i) => ({ x: 7, y: i + 4 })));
    assert.deepEqual(routeBridges(board), [{ x: 7, y: 7, pipe }]);
    assert.deepEqual(readBoard(JSON.parse(JSON.stringify(board))), board);
    assert.deepEqual(readBoard({ ...board, routes: [vertical, horizontal] }).routes, [vertical, horizontal]);
    const listing = new RegExp('1 × ' + (pipe ? 'Pipe Bridge' : 'Belt Bridge') + ' · \\(8, 8\\)');
    assert.match(buildSheet(board), listing);
    assert.match(masterAssemblyGuide(splitBoardIntoModules(board)), listing);
  }
  const mixed = crossingBoard(false, true);
  assert.deepEqual(mixed.routes.map(route => route.cells[3]), [{ x: 7, y: 7 }, { x: 7, y: 7 }]);
  assert.deepEqual(routeBridges(mixed), []);
  assert.deepEqual(readBoard(JSON.parse(JSON.stringify(mixed))), mixed);
});

test('a short flat detour costs less than a belt bridge', () => {
  const board: Board = { ...createBoard(), width: 15, height: 20, pieces: [
    { id: 'west', facility: 'log_conditioner', x: 6, y: 8, rotation: 2 },
    { id: 'east', facility: 'log_conditioner', x: 8, y: 10, rotation: 2 },
    { id: 'north', facility: 'grinder_1', x: 6, y: 1, rotation: 2 },
    { id: 'south', facility: 'grinder_1', x: 6, y: 16, rotation: 2 },
  ] };
  const horizontal = routePorts(board, { piece: 'west', port: 0 }, { piece: 'east', port: 0 })!;
  board.routes.push(horizontal);
  const vertical = routePorts(board, { piece: 'north', port: 1 }, { piece: 'south', port: 1 })!;
  board.routes.push(vertical);
  assert.equal(vertical.cells.length, 16);
  assert.ok(vertical.cells.every(cell => !horizontal.cells.some(shared => cell.x === shared.x && cell.y === shared.y)));
  assert.deepEqual(routeBridges(board), []);
});

test('layout import rejects parallel overlaps, turns, endpoints, port mouths and triple overlaps', () => {
  const board = crossingBoard();
  const [horizontal, vertical] = board.routes;
  const points = (cells: number[][]) => cells.map(([x, y]) => ({ x, y }));
  const withVertical = (cells: number[][]) => ({ ...board, routes: [horizontal, { ...vertical, cells: points(cells) }] });
  const turn = withVertical([[7, 4], [7, 5], [7, 6], [7, 7], [8, 7], [8, 8], [8, 9], [8, 10], [7, 10]]);
  const parallel = withVertical([[7, 4], [7, 5], [7, 6], [6, 6], [6, 7], [7, 7], [8, 7], [9, 7], [9, 8], [9, 9], [9, 10], [8, 10], [7, 10]]);
  assert.throws(() => readBoard(turn), /overlaps/);
  assert.throws(() => readBoard(parallel), /overlaps/);

  const nearby = { id: 'blocker', facility: 'log_connector', x: 7, y: 8, rotation: 0 };
  assert.equal(legalPlacement(board, nearby), false);
  const mouth = { ...board, pieces: [...board.pieces, nearby] };
  assert.deepEqual(routeBridges(mouth), []);
  assert.throws(() => readBoard(mouth), /overlaps/);

  const endpoint = withVertical([[7, 4], [6, 4], [5, 4], [4, 4], [4, 5], [4, 6], [4, 7],
    [4, 8], [4, 9], [4, 10], [5, 10], [6, 10], [7, 10]]);
  assert.throws(() => readBoard(endpoint), /overlaps/);

  const third: Route = {
    from: { piece: 'extra-source', port: 3 }, to: { piece: 'extra-target', port: 3 }, pipe: false,
    cells: points([[4, 5], [5, 5], [5, 6], [5, 7], [6, 7], [7, 7], [8, 7], [9, 7], [9, 6], [9, 5], [10, 5]]),
  };
  const triple = { ...board, pieces: [...board.pieces,
    { ...nearby, id: 'extra-source', x: 3, y: 5 }, { ...nearby, id: 'extra-target', x: 11, y: 5 }],
  routes: [...board.routes, third] };
  assert.deepEqual(routeBridges(triple), []);
  assert.throws(() => readBoard(triple), /overlaps/);
});

test('auto-routing connects the nearest compatible port pair before earlier, distant jobs', () => {
  const board = { ...createBoard(), pieces: [
    { id: 'long-target', facility: 'component_mc_1', recipe: 'component_iron_cmpt_1', x: 20, y: 2, rotation: 1 },
    { id: 'left-source', facility: 'furnance_1', recipe: 'furnance_iron_nugget_1', x: 2, y: 2, rotation: 1 },
    { id: 'short-target', facility: 'component_mc_1', recipe: 'component_iron_cmpt_1', x: 16, y: 10, rotation: 1 },
    { id: 'right-source', facility: 'furnance_1', recipe: 'furnance_iron_nugget_1', x: 12, y: 10, rotation: 1 },
  ] };
  const { board: routed } = autoRouteBoard(board);
  assert.deepEqual(routed.routes.map(route => [route.from.piece, route.to.piece]),
    [['right-source', 'short-target'], ['left-source', 'long-target']]);
  assert.equal(routed.routes[0].cells.length, 1);
  assert.deepEqual(readBoard(JSON.parse(JSON.stringify(routed))), routed);
});

test('large battery layouts route more of their solved production and reopen without rerouting', () => {
  for (const [item, options, size, machines, links, maxUnrouted] of [
    ['item_proc_battery_3', { ...defaults, wholeMachines: true }, 50, 32, 28, 200],
    ['item_proc_battery_4', wuling, 40, 27, 21, 325],
    ['item_proc_battery_4', wuling, 50, 27, 22, 300],
  ] as const) {
    const plan = planProduction({ ...options, goals: [{ item, amount: 6 }] });
    const base = { ...createBoard(options.region, options.zone), width: size, height: size };
    const { board, skipped } = packPlan(plan, base);
    assert.equal(skipped, 0, item);
    assert.equal(board.pieces.length, machines, item);
    assert.ok(board.routes.length >= links, item);
    assert.ok(boardLinkSummary(board).unroutedInternal.reduce((sum, [, n]) => sum + n, 0) <= maxUnrouted, item);
    assert.deepEqual(readBoard(JSON.parse(JSON.stringify(board))), board);
  }
});

test('construction sheets show zone grid fit, pump counts and dry-site water supply', () => {
  const plan = planProduction({ ...wuling, goals: [{ item: 'item_bottled_food_4', amount: 12 }] });
  const { board } = packPlan(plan, { ...createBoard('Wuling', 'Yinglung Pass'), width: 40, height: 40 });
  const pump = { item: water, rate: 90, machine: 'pump_1', count: 2, availableInZone: true };
  assert.equal(boardZoneCheck(board).exceedsGrid, false);
  assert.deepEqual(boardZoneCheck(board).utilities, [pump]);
  assert.match(buildSheet(board), /90\/min Clean Water uses 2 × Fluid Pump/);

  const dry = { ...board, zone: dryPlateau, width: 51 };
  assert.equal(boardZoneCheck(dry).exceedsGrid, true);
  assert.deepEqual(boardZoneCheck(dry).utilities, [{ ...pump, availableInZone: false }]);
  assert.match(buildSheet(dry), /exceeds the 50 × 50 grid at Sky King Flats/);
  assert.match(buildSheet(dry), /Sky King Flats has no local source for 90\/min Clean Water/);

  const oldDam = { ...createBoard('Wuling', 'Old Dam'), pieces: [
    { id: 'crucible', facility: 'mix_pool_1', recipe: 'pool_liquid_copper_1', x: 1, y: 1, rotation: 0 },
    { id: 'gas-reactor', facility: 'gas_reactor_1', recipe: 'gas_reactor_gas_copper_enr2_1', x: 10, y: 1, rotation: 0 },
  ] };
  assert.deepEqual(boardZoneCheck(oldDam).utilities, [
    { item: acid, rate: 30, machine: 'pump_2', count: 1, availableInZone: true },
    { item: xiragen, rate: 30, machine: 'gas_pump_1', count: 2, availableInZone: true },
  ]);

  const core = { ...createBoard(), width: 70, height: 70, pieces: [
    { id: 'a', facility: 'grinder_1', x: 0, y: 0, rotation: 0, recipe: undefined },
    { id: 'b', facility: 'grinder_1', x: 67, y: 67, rotation: 0, recipe: undefined },
  ] };
  assert.deepEqual(fitBoardBounds(core), core);
  assert.deepEqual(readBoard(JSON.parse(JSON.stringify(core))), core);
  assert.equal(boardZoneCheck(core).exceedsGrid, false);
  assert.throws(() => readBoard({ ...core, width: 71 }), /layout/);
});

test('workspace backups preserve optional solver zones in both planner options and saved lines', () => {
  const options = { ...wuling, zone: dryPlateau, limits: { [water]: 45 }, goals: [{ item: 'item_bottled_food_4', amount: 6 }] };
  const line = createSavedLine('Piped Jincao line', dryPlateau, options, planProduction(options));
  const backup = createWorkspaceBackup({
    profile: defaultProfile, planner: { zone: dryPlateau, options }, saved: [], savedLines: [line], checklist: {},
  });
  const restored = readWorkspaceBackup(JSON.parse(JSON.stringify(backup)));
  assert.equal(restored.schema, 1);
  assert.equal(restored.planner?.options.zone, dryPlateau);
  assert.equal(restored.savedLines[0].options.zone, dryPlateau);
  assert.deepEqual(restored, backup);
});

test('the v1.7 strategy playbook provides a fully deliverable whole-machine plan for every zone', () => {
  assert.deepEqual(zoneStrategies.map(strategy => strategy.zone), zoneList.map(zone => zone.name));
  assert.equal(new Set(zoneStrategies.map(strategy => strategy.id)).size, 9);
  assert.equal(strategyForZone('Unknown site'), undefined);
  for (const strategy of zoneStrategies) {
    assert.equal(strategyForZone(strategy.zone), strategy);
    assert.equal(strategy.region, zoneSpec(strategy.zone).region);
    assert.equal(strategy.tier, strategy.zone === 'Refugee Camp' ? 'Mid-game' : 'Endgame');
    for (const { item } of strategy.goals) assert.ok(itemById.has(item), strategy.zone + ' · ' + item);
    const plan = planProduction({ ...defaults, ...strategy, wholeMachines: true });
    assert.deepEqual(plan.missing, [], strategy.zone);
    assert.deepEqual(deliveredTargets(strategy.goals, plan), strategy.goals.map(({ item, amount }) => [item, amount]));
    if (strategy.zone === 'Originium Science Park') {
      const { board, skipped } = packPlan(plan, { ...createBoard(strategy.region, strategy.zone), ...zoneBoardBounds(strategy.zone) });
      assert.equal(skipped, 0);
      assert.equal(boardZoneCheck(board).exceedsGrid, false);
    }
  }
});

test('the zone advisor finds Cloudseeder vent and catalytic paths and measures their savings', () => {
  const options = { ...wuling, wholeMachines: true, goals: [{ item: 'item_xiranite_powder', amount: 15 }] };
  const vent = recommendZoneForGoals(options);
  assert.equal(vent.best.name, cloudseeder);
  assert.equal(vent.currentCanBuild, true);
  assert.equal(vent.betterThanCurrent, true);
  assert.match(vent.reason, /gas vents/i);
  assert.match(vent.savesResources ?? '', /less power.*less external feed/);
  assert.deepEqual(vent.bestPlan.feed, [[xiragen, 15]]);

  const catalyticOptions = { ...options, excludedRecipes: ['liquid_transmuter_2_solid_xiranite_powder_1'] };
  const catalytic = recommendZoneForGoals(catalyticOptions);
  assert.equal(catalytic.best.name, cloudseeder);
  assert.deepEqual(catalytic.bestPlan.missing, []);
  assert.ok(catalytic.bestPlan.stages.some(({ recipe }) => recipe.id === 'xiranite_oven_xiranite_powder_2' && recipe.env > 0));
  const woodFeed = (plan: Plan) => new Map(plan.feed).get('item_plant_tundra_wood');
  assert.equal(woodFeed(catalytic.bestPlan), 15);
  assert.equal(woodFeed(planProduction(catalyticOptions)), 30);
  assert.match(catalytic.reason, /catalytic Forge of the Sky/);

  const pyrrolite = recommendZoneForGoals({ ...options, goals: [{ item: 'item_gas_copper_enr2', amount: 6 }] });
  assert.equal(pyrrolite.best.name, cloudseeder);
  assert.equal(pyrrolite.currentCanBuild, false);
  assert.equal(pyrrolite.betterThanCurrent, true);
  assert.deepEqual(pyrrolite.bestPlan.missing, []);
});

test('the zone advisor recognizes acid pools, avoids equivalent moves, and preserves Wuling canals', () => {
  const acidResult = recommendZoneForGoals({ ...wuling, goals: [{ item: acid, amount: 6 }] });
  assert.equal(acidResult.best.name, cardiac);
  assert.equal(acidResult.betterThanCurrent, true);
  assert.deepEqual(acidResult.bestPlan.feed, [[acid, 6]]);
  assert.match(acidResult.reason, /native acid pools/i);

  const hetonite = recommendZoneForGoals({ ...wuling, goals: [{ item: 'item_copper_enr', amount: 6 }] });
  assert.equal(hetonite.best.name, cardiac);
  assert.equal(hetonite.currentCanBuild, true);
  assert.equal(hetonite.betterThanCurrent, false);
  assert.equal(hetonite.savesResources, undefined);

  const solids = strategyForZone(dryPlateau)!;
  const options = { ...wuling, goals: solids.goals };
  const dry = recommendZoneForGoals(options);
  assert.equal(dry.best.name, dryPlateau);
  assert.equal(dry.betterThanCurrent, true);
  assert.ok(dry.bestPlan.feed.every(([item]) => itemById.get(item)?.transport === 'belt'));
  assert.match(dry.reason, /leaving canal space available/i);
  assert.equal(recommendZoneForGoals({ ...options, zone: dryPlateau }).betterThanCurrent, false);
  assert.equal(recommendZoneForGoals({ ...wuling, goals: [] }).betterThanCurrent, false);
});

test('the zone advisor keeps same-region caps and carries other options across region boundaries', () => {
  const item = inergen;
  const options: Options = {
    ...defaults, goals: [{ item, amount: 6 }], zone: 'The Hub',
    limits: { [item]: 3 }, supply: [item], priority: 'materials', wholeMachines: true,
    profile: { ...defaultProfile, power: 300 }, includeEvents: true, exclusions: ['mix_pool_2'],
    excludedRecipes: ['liquid_transmuter_2_solid_xiranite_powder_1'],
  };
  const result = recommendZoneForGoals(options);
  assert.equal(result.currentCanBuild, false);
  assert.equal(result.best.name, cloudseeder);
  assert.deepEqual(result.bestPlan, planProduction({ ...options, region: 'Wuling', zone: cloudseeder, limits: {}, supply: [] }));
  assert.deepEqual(result.bestPlan.missing, []);
  assert.deepEqual(result.bestPlan.feed, [[item, 6]]);
  const capped = recommendZoneForGoals({ ...options, profile: { ...defaultProfile, cappedInputs: true } });
  assert.equal(capped.best.region, 'Valley IV');
  assert.deepEqual(capped.bestPlan.missing, [[item, 3]]);
  assert.deepEqual(capped.bestPlan.feed, [[item, 3]]);
});

test('the zone advisor recommends a Core grid for a feasible line that overflows an outpost', () => {
  const strategy = strategyForZone('The Hub')!;
  const result = recommendZoneForGoals({ ...defaults, goals: strategy.goals, zone: 'Originium Science Park' });
  assert.equal(result.currentCanBuild, true);
  assert.equal(result.best.name, 'The Hub');
  assert.ok(result.bestPlan.area * 2.1 > 40 * 40);
  assert.equal(result.betterThanCurrent, true);
  assert.match(result.reason, /exceeds the grid at Originium Science Park/);
});

test('combining saved lines pools whole facilities and uses one shared cap per input', () => {
  const zone = 'The Hub';
  const first = {
    ...defaults, zone, goals: [{ item: defaultTarget, amount: 2 }], limits: { item_originium_ore: 75 },
    supply: ['item_quartz_sand'], wholeMachines: true,
  };
  const second = {
    ...first, goals: [{ item: defaultTarget, amount: 2 }], limits: { item_originium_ore: 95, item_iron_ore: 100 },
    supply: ['item_quartz_sand', 'item_iron_ore'],
  };
  const a = createSavedLine('Shift A', zone, first, planProduction(first));
  const b = createSavedLine('Shift B', zone, second, planProduction(second));
  const profile = { ...defaultProfile, power: 1000 };
  const result = combineSiteLines([a, b, { ...a, active: false }, { ...b, zone: 'Refugee Camp' }], zone, profile);
  assert.equal(result.mergedCount, 2);
  assert.equal(result.options.zone, zone);
  assert.equal(result.options.region, 'Valley IV');
  assert.equal(result.options.profile, profile);
  assert.equal(result.options.wholeMachines, true);
  assert.deepEqual(result.options.goals, [{ item: defaultTarget, amount: 4 }]);
  assert.deepEqual(result.options.supply, ['item_quartz_sand', 'item_iron_ore']);
  assert.deepEqual(result.options.limits, { item_originium_ore: 95, item_iron_ore: 100 });
  assert.deepEqual(deliveredTargets(result.options.goals, result.plan), [[defaultTarget, 4]]);
  assert.equal(result.savedMachines, a.summary.machines + b.summary.machines - result.plan.machines);
  assert.equal(result.savedPower, a.summary.power + b.summary.power - result.plan.power);
  assert.ok(result.savedMachines > 0 && result.savedPower > 0);

  const empty = combineSiteLines([a], 'Wuling City');
  assert.equal(empty.mergedCount, 0);
  assert.equal(empty.options.region, 'Wuling');
  assert.deepEqual(empty.options.goals, []);
  assert.equal(empty.plan.machines, 0);
  assert.equal(empty.savedPower, 0);
});

for (const [zone, machines] of [['The Hub', 77], ['Wuling City', 32]] as const) {
  test(zone + ' full-base modules preserve every piece, planned rate and connection', () => {
    const strategy = strategyForZone(zone)!;
    const plan = planProduction({ ...defaults, ...strategy, wholeMachines: true });
    const { board, skipped } = packPlan(plan, { ...createBoard(strategy.region, zone), width: 70, height: 70 });
    assert.equal(skipped, 0);
    assert.equal(board.pieces.length, machines);
    assert.deepEqual(readBoard(JSON.parse(JSON.stringify(board))), board);

    const caps = { maxWidth: 26, maxHeight: 26, maxFacilities: 24 };
    const pack = splitBoardIntoModules(board, caps);
    assert.ok(pack.modules.length >= 2);
    assert.ok(pack.stitches.length > 0);
    const placedIds = pack.modules.flatMap(module => module.board.pieces.map(piece => piece.id));
    const originals = new Map(board.pieces.map(piece => [piece.id, piece]));
    assert.deepEqual(placedIds.sort(), [...originals.keys()].sort());
    const counts: Record<string, number> = {};
    const routes = [...pack.stitches.map(({ fromModule, toModule, ...route }) => route), ...pack.detours.map(detour => detour.route)];
    const guide = masterAssemblyGuide(pack);
    for (const [i, module] of pack.modules.entries()) {
      const bounds = fitBoardBounds({ ...module.board, routes: [] }, 0);
      assert.equal(module.index, i + 1);
      assert.ok(bounds.width <= caps.maxWidth && bounds.height <= caps.maxHeight);
      assert.ok(module.board.pieces.length <= caps.maxFacilities);
      assert.deepEqual(readBoard(JSON.parse(JSON.stringify(module.board))), module.board);
      assert.match(module.name, new RegExp('^Module ' + (i + 1) + ' · '));
      const previous = pack.modules[i - 1]?.origin;
      assert.ok(!previous || previous.x < module.origin.x || (previous.x === module.origin.x && previous.y <= module.origin.y));
      const toMaster = ({ x, y }: { x: number; y: number }) => ({ x: x + module.origin.x - 1, y: y + module.origin.y - 1 });
      for (const piece of module.board.pieces) assert.deepEqual({ ...piece, ...toMaster(piece) }, originals.get(piece.id));
      for (const [id, count] of Object.entries(module.board.plannedFacilities!)) counts[id] = (counts[id] ?? 0) + count;
      for (const { cells, ...link } of module.board.routes) {
        const recovered = pack.recoveredDetours.find(({ module: index, route }) => index === module.index
          && route.from.piece === link.from.piece && route.from.port === link.from.port);
        if (recovered) {
          const { cells: originalCells, ...originalLink } = recovered.route;
          assert.deepEqual(link, originalLink);
          routes.push({ ...link, cells: originalCells });
        } else {
          routes.push({ ...link, cells: cells.map(toMaster) });
        }
      }
      assert.deepEqual(module.incomingStitches, pack.stitches.filter(stitch => stitch.toModule === module.index));
      assert.deepEqual(module.outgoingStitches, pack.stitches.filter(stitch => stitch.fromModule === module.index));
      assert.ok(guide.includes('Stamp at (' + (module.origin.x + 1) + ', ' + (module.origin.y + 1) + ')'));
    }
    assert.deepEqual(counts, board.plannedFacilities);
    const routeKeys = (routes: Route[]) => routes
      .map(({ from, to, pipe, cells, material, perMinute }) => JSON.stringify([from, to, pipe, cells, material, perMinute]))
      .sort();
    assert.deepEqual(routeKeys(routes), routeKeys(board.routes));
    const bounds = fitBoardBounds(board, 0);
    assert.equal(pack.footprintTiles, bounds.width * bounds.height);
    assert.equal(pack.zoneAreaRatio, pack.footprintTiles / (zoneSpec(zone).gridWidth * zoneSpec(zone).gridHeight));
    assert.match(guide, /Inter-Module Stitch Connections/);
    assert.match(guide, zone==='The Hub'?/70 × 70 zone cap · .+% space saved/:/80 × 80 zone cap · .+% space saved/);
    assert.ok(guide.includes(machines + ' facilities · '));
    for (const stitch of pack.stitches) {
      assert.ok(guide.includes('Module ' + stitch.fromModule + ' [' + stitch.from.piece + ':' + stitch.from.port + ']'
        + ' → Module ' + stitch.toModule + ' [' + stitch.to.piece + ':' + stitch.to.port + ']'));
    }
    if (zone === 'Wuling City') {
      assert.ok(pack.footprintTiles <= 1800);
      assert.match(guide, /45\/min Clean Water uses 1 × Fluid Pump/);
    }
  });
}

test('Core layouts above the old 80-piece cutoff still use layered packing and routing', () => {
  const strategy = strategyForZone('The Hub')!;
  const goals = strategy.goals.map(goal => ({ ...goal, amount: 6.11 }));
  const plan = planProduction({ ...defaults, ...strategy, goals, wholeMachines: true });
  assert.equal(plan.machines, 91);
  const { board, skipped } = packPlan(plan, { ...createBoard(), width: 70, height: 70 });
  assert.equal(skipped, 0);
  assert.ok(board.pieces.some(piece => piece.rotation === 1));
  assert.ok(board.routes.length > 0);
  assert.deepEqual(readBoard(JSON.parse(JSON.stringify(board))), board);
});

test('the module cutter cuts a low-flow link before breaking the heavily connected group', () => {
  const board: Board = { ...createBoard(), width: 31,
    pieces: Array.from({ length: 6 }, (_, i) => ({ id: 'g' + i, facility: 'grinder_1', x: 1 + i * 5, y: 3, rotation: 1 })),
  };
  for (const [i, weight] of [30, 1, 30, 30, 30].entries()) {
    const route = routePorts(board, { piece: 'g' + i, port: 1 }, { piece: 'g' + (i + 1), port: 1 });
    assert.ok(route);
    board.routes.push({ ...route, perMinute: weight });
  }
  for (const options of [{ targetModules: 2 }, { maxFacilities: 2 }]) {
    const pack = splitBoardIntoModules(board, { ...options, maxWidth: 70 });
    assert.deepEqual(pack.modules.map(module => module.board.pieces.map(piece => piece.id)), [['g0', 'g1'], ['g2', 'g3', 'g4', 'g5']]);
    assert.deepEqual(pack.stitches.map(route => [route.from.piece, route.to.piece, route.perMinute]), [['g1', 'g2', 1]]);
  }
});

test('module detours can recover inside a stamp and outstanding facility counts are assigned once', () => {
  const recipe = 'grinder_iron_powder_1';
  const board: Board = { ...createBoard(), plannedFacilities: { [recipe]: 3 }, pieces: [
    { id: 'source', facility: 'grinder_1', recipe, cyclesPerMinute: 10, x: 2, y: 2, rotation: 1 },
    { id: 'target', facility: 'grinder_1', recipe, cyclesPerMinute: 10, x: 10, y: 2, rotation: 1 },
  ], routes: [{
    from: { piece: 'source', port: 1 }, to: { piece: 'target', port: 1 }, pipe: false,
    material: 'item_iron_powder', perMinute: 10,
    cells: [[5, 3], [5, 2], [5, 1], [5, 0], [6, 0], [7, 0], [8, 0], [9, 0], [9, 1], [9, 2], [9, 3]]
      .map(([x, y]) => ({ x, y })),
  }] };
  assert.deepEqual(readBoard(JSON.parse(JSON.stringify(board))).routes[0].cells, board.routes[0].cells);
  const detour = splitBoardIntoModules(board);
  assert.deepEqual(detour.modules[0].board.routes, [{ ...board.routes[0],
    cells: Array.from({ length: 5 }, (_, i) => ({ x: i + 4, y: 2 })),
  }]);
  assert.deepEqual(detour.stitches, []);
  assert.deepEqual(detour.detours, []);
  assert.deepEqual(detour.recoveredDetours, [{ module: 1, route: board.routes[0] }]);
  assert.deepEqual(readBoard(JSON.parse(JSON.stringify(detour.modules[0].board))), detour.modules[0].board);
  assert.match(masterAssemblyGuide(detour), /Standalone Reroutes on the Master Grid/);
  assert.match(masterAssemblyGuide(detour), /Module 1 \[source:1\] → Module 1 \[target:1\]/);

  const spread = { ...board, pieces: [board.pieces[0], { ...board.pieces[1], x: 16 }], routes: [] };
  const split = splitBoardIntoModules(spread, { maxWidth: 1, targetModules: 12 });
  assert.equal(split.modules.length, 2);
  assert.deepEqual(split.modules.map(module => module.board.plannedFacilities?.[recipe]), [2, 1]);
  assert.deepEqual(split.modules.map(module => module.board.pieces[0].cyclesPerMinute), [10, 10]);
  for (const module of split.modules) assert.deepEqual(readBoard(JSON.parse(JSON.stringify(module.board))), module.board);
  const expanded = splitBoardIntoModules({ ...spread, plannedFacilities: { [recipe]: 1 } }, { maxWidth: 12 });
  assert.deepEqual(expanded.modules.map(module => module.board.plannedFacilities?.[recipe]), [1, undefined]);
});

test('empty and pylon-only boards produce valid module packs', () => {
  const empty = splitBoardIntoModules(createBoard(), { targetModules: 5 });
  assert.deepEqual(empty.modules, []);
  assert.deepEqual(empty.stitches, []);
  assert.equal(empty.footprintTiles, 0);
  assert.equal(empty.zoneAreaRatio, 0);
  const board: Board = { ...createBoard(), pieces: [
    { id: 'pylon', facility: 'power_diffuser_1', x: 3, y: 4, rotation: 0, recipe: undefined },
  ] };
  const utility = splitBoardIntoModules(board, { targetModules: 5 });
  assert.equal(utility.modules.length, 1);
  assert.equal(utility.modules[0].name, 'Module 1 · Power & Utility');
  assert.deepEqual(utility.modules[0].origin, { x: 3, y: 4 });
  assert.deepEqual(readBoard(JSON.parse(JSON.stringify(utility.modules[0].board))), utility.modules[0].board);
});

const valleyZones = zoneList.filter(zone => zone.region === 'Valley IV').map(zone => zone.name);
const wulingZones = zoneList.filter(zone => zone.region === 'Wuling').map(zone => zone.name);

function zoneTargets(autoPlan: RegionalAutoPlan, name: string) {
  const site = autoPlan.zones.find(({ zone }) => zone.name === name);
  assert.ok(site, name);
  return Object.fromEntries(site.goals.map(({ item, amount }) => [item, amount]));
}

function assertRegionalBalance(autoPlan: RegionalAutoPlan, expectedCaps = REGIONAL_ORE_CAPS[autoPlan.region]) {
  const { battery, zones, regionalFeed, oreUsage } = autoPlan;
  assert.deepEqual(zones.map(({ zone }) => zone.name), autoPlan.unlockedZones);
  for (const { zone, plan, options, goals } of zones) {
    assert.deepEqual(plan.missing, [], zone.name);
    assert.equal(options.zone, zone.name);
    assert.equal(options.wholeMachines, true);
    assert.deepEqual(options.goals, goals);
  }
  assert.equal(autoPlan.totalMachines, zones.reduce((total, { plan }) => total + plan.machines, 0));
  assert.equal(autoPlan.totalModules, zones.reduce((total, { pack }) => total + (pack?.modules.length ?? 0), 0));
  assert.equal(battery.selfPowered, true);
  assert.equal(battery.factoryPower, zones.reduce((total, { plan }) => total + plan.power, 0));
  assert.equal(battery.totalPowerNeeded, battery.factoryPower + battery.miningHeadroom);
  assert.equal(battery.banksNeeded, Math.ceil(battery.totalPowerNeeded / battery.powerPerBank));
  assert.equal(battery.powerGenerated, battery.banksNeeded * battery.powerPerBank);
  assert.ok(battery.powerGenerated >= battery.totalPowerNeeded);
  assert.equal(battery.powerSurplus, battery.powerGenerated - battery.totalPowerNeeded);
  assert.equal(battery.batteryBurned, battery.banksNeeded * battery.burnPerBank);
  assert.equal(battery.netBatterySurplus, battery.batteryProduced - battery.batteryBurned);
  assert.ok(battery.netBatterySurplus >= 0);
  assert.deepEqual(Object.fromEntries(oreUsage.map(({ item, cap }) => [item, cap])), expectedCaps);
  for (const { item, cap, used, ratio } of oreUsage) {
    const zoneFeed = zones.reduce((amount, { plan }) => amount + (new Map(plan.feed).get(item) ?? 0), 0);
    assert.equal(used, new Map(regionalFeed).get(item) ?? 0);
    assert.equal(used, zoneFeed);
    assert.ok(used <= cap, item);
    assert.equal(ratio, cap ? used / cap : 0);
  }
}

function assertRegionalBlueprints(autoPlan: RegionalAutoPlan, maxFacilities = 40) {
  const guide = regionalMasterGuide(autoPlan);
  for (const { zone, board, pack, plan, pylonsAdded, skippedFacilities, uncoveredFacilities } of autoPlan.zones) {
    assert.ok(board && pack?.modules.length, zone.name);
    assert.ok(board.width <= zone.gridWidth && board.height <= zone.gridHeight);
    assert.equal(board.pieces.length - pylonsAdded, plan.machines);
    assert.equal(skippedFacilities, 0);
    assert.equal(uncoveredFacilities, 0);
    assert.equal(uncoveredFacilities, powerCoverage(board).uncoveredIds.size);
    assert.deepEqual(pack.master, board);
    assert.equal(pack.modules.flatMap(module => module.board.pieces).length, board.pieces.length);
    assert.ok(guide.includes(zone.name));
    if (pack.detours.length) assert.match(masterAssemblyGuide(pack), /Module Detours to Reconnect on the Master Grid/);
    for (const module of pack.modules) {
      assert.ok(module.board.pieces.length <= maxFacilities);
      assert.deepEqual(readBoard(JSON.parse(JSON.stringify(module.board))), module.board, zone.name);
      assert.ok(guide.includes('Stamp at (' + (module.origin.x + 1) + ', ' + (module.origin.y + 1) + ')'), zone.name);
    }
  }
  assert.match(guide, /Regional Power & Thermal Bank Balance/);
  assert.match(guide, new RegExp(autoPlan.battery.banksNeeded + ' Thermal Banks'));
  assert.match(guide, /3-Pillar Outputs/);
  assert.match(guide, /Regional Ore Budget\nOriginium Ore/);
  assert.match(guide, /Inter-Module Stitch Connections/);
}

test('the four-zone Valley IV architect balances fuel, equipment and Stock Bill targets', () => {
  const plan = autoArchitectRegion({ region: 'Valley IV', unlockedZones: [...valleyZones].reverse().concat('The Hub', 'Wuling City', 'Unknown') });
  assert.deepEqual(plan.unlockedZones, valleyZones);
  assert.equal(plan.focus, 'balanced');
  assertRegionalBalance(plan);
  assert.equal(plan.battery.fuelId, 'item_proc_battery_3');
  assert.equal(plan.battery.miningHeadroom, 400);
  assert.equal(plan.battery.banksNeeded, 4);
  assert.equal(plan.battery.powerGenerated, 4400);
  assert.equal(plan.battery.batteryBurned, 6);
  assert.equal(plan.battery.netBatterySurplus, 6);
  assert.deepEqual(Object.fromEntries(plan.pillars.batteries), { item_proc_battery_3: 6 });
  assert.deepEqual(Object.fromEntries(plan.pillars.gear), { item_equip_script_3: 6 });
  assert.deepEqual(Object.fromEntries(plan.pillars.trade), { item_bottled_rec_hp_3: 12, item_bottled_food_3: 6 });
  assert.deepEqual(plan.oreUsage.map(({ used, cap }) => [used, cap]), [[480, 560], [960, 1080], [120, 240]]);
  assert.deepEqual(zoneTargets(plan, 'The Hub'), { item_proc_battery_3: 12, item_equip_script_3: 6 });
  assert.deepEqual(zoneTargets(plan, 'Originium Science Park'), { item_bottled_rec_hp_3: 6 });
  assert.deepEqual(zoneTargets(plan, 'Refugee Camp'), { item_bottled_rec_hp_3: 6 });
  assert.deepEqual(zoneTargets(plan, 'Power Plateau'), { item_bottled_food_3: 6 });
  assertRegionalBlueprints(plan);
});

test('Valley IV Core and Buck Capsule A Outpost route more links and recover more module detours', () => {
  const plan = autoArchitectRegion({ region: 'Valley IV', unlockedZones: valleyZones });
  const baselines = [
    { name: 'The Hub', size: 70, links: 43, internal: 18, detours: 6, minExtraLinks: 15 },
    { name: 'Originium Science Park', size: 40, links: 18, internal: 7, detours: 11, minExtraLinks: 4 },
  ];
  // Baselines measured on v1.0.0 with the same four-zone targets and module caps.
  for (const baseline of baselines) {
    const site = plan.zones.find(({ zone }) => zone.name === baseline.name)!;
    const { board, pack, zone } = site;
    assert.ok(board && pack);
    assert.equal(zone.gridWidth, baseline.size);
    assert.equal(zone.gridHeight, baseline.size);
    assert.ok(board.routes.length >= baseline.links + baseline.minExtraLinks);
    assert.ok(routeBridges(board).length > 0);
    assert.ok(pack.modules.reduce((total, module) => total + module.board.routes.length, 0) > baseline.internal);
    assert.ok(pack.detours.length < baseline.detours);
    for (const module of pack.modules) assert.deepEqual(readBoard(JSON.parse(JSON.stringify(module.board))), module.board);
  }
  assert.equal(zoneTargets(plan, 'Originium Science Park').item_bottled_rec_hp_3, 6);
});

test('reduced regional ore caps keep Valley IV self-powered with fully supplied targets', () => {
  const oreCaps = { item_originium_ore: 300, item_iron_ore: 600, item_quartz_sand: 120 };
  const input = { region: 'Valley IV' as const, unlockedZones: valleyZones, packLayouts: false };
  const plan = autoArchitectRegion({ ...input, oreCaps, metastorageBoost: true });
  assertRegionalBalance(plan, oreCaps);
  assert.deepEqual(plan.oreUsage.map(({ used }) => used), [300, 600, 120]);
  assert.equal(plan.metastorageTransfer, undefined);

  const partial = autoArchitectRegion({ ...input, oreCaps: { item_originium_ore: 300, item_quartz_sand: -1,
    item_iron_ore: Number.POSITIVE_INFINITY } });
  assertRegionalBalance(partial, { ...REGIONAL_ORE_CAPS['Valley IV'], item_originium_ore: 300, item_quartz_sand: 0 });
  assert.equal(new Map(partial.regionalFeed).get('item_quartz_sand') ?? 0, 0);
});

test('Wuling’s capped Metastorage transfer raises net battery output within the local ore budget', () => {
  const input = { region: 'Wuling' as const, unlockedZones: wulingZones, packLayouts: false };
  const local = autoArchitectRegion(input);
  const boosted = autoArchitectRegion({ ...input, metastorageBoost: true });
  assertRegionalBalance(local);
  assertRegionalBalance(boosted);
  const powder = 'item_originium_enr_powder', battery = 'item_proc_battery_4';
  assert.equal(local.metastorageTransfer, undefined);
  const [id, imported] = boosted.metastorageTransfer?.[0] ?? [];
  assert.equal(id, powder);
  assert.ok(imported && imported <= 60);
  assert.equal(new Map(boosted.regionalFeed).get(powder), imported);
  const hub = boosted.zones.find(({ zone }) => zone.name === 'Wuling City')!;
  assert.equal(hub.options.limits[powder], 60);
  assert.ok(hub.options.supply.includes(powder));
  assert.equal(new Map(hub.plan.feed).get(powder), imported);
  assert.ok(boosted.zones.filter(site => site !== hub).every(({ plan }) => !plan.feed.some(([item]) => item === powder)));
  assert.equal(zoneTargets(boosted, 'Wuling City')[battery], 12);
  assert.ok(boosted.battery.netBatterySurplus > local.battery.netBatterySurplus);
  assert.ok(new Map(boosted.pillars.gear).get('item_equip_script_4')! >= new Map(local.pillars.gear).get('item_equip_script_4')!);
  assert.match(regionalMasterGuide(boosted), /Metastorage Transfer from Valley IV \| 60\/min Dense Originium Powder/);
});

test('regional construction totals placed facilities, planned fallbacks, pylons and transport bridges', () => {
  const region = 'Wuling';
  const autoPlan = autoArchitectRegion({ region, unlockedZones: wulingZones.slice(0, 3), packLayouts: false });
  const [beltZone, pipeZone, unpacked] = autoPlan.zones;
  const belts = crossingBoard(), pipes = crossingBoard(true);
  const pylon = { id: 'pylon', x: 1, y: 1, rotation: 0 };
  const fallback = planProduction({ ...defaults, region, zone: unpacked.zone.name, wholeMachines: true,
    goals: [{ item: 'item_iron_powder', amount: 60 }], limits: { item_iron_nugget: 60 } });
  const plan = { ...autoPlan, zones: [
    { ...beltZone, board: { ...belts, region, zone: beltZone.zone.name,
      pieces: [...belts.pieces, { ...pylon, facility: 'power_diffuser_1' }] } },
    { ...pipeZone, board: { ...pipes, zone: pipeZone.zone.name,
      pieces: [...pipes.pieces, { ...pylon, facility: 'power_diffuser_2' }] } },
    { ...unpacked, plan: fallback },
  ] };
  const bill = regionalConstructionBill(plan);
  assert.deepEqual(bill, {
    totalFacilities: 13, totalPylons: 2, beltBridges: 1, pipeBridges: 1,
    facilities: [['grinder_1', 6], ['power_diffuser_1', 1], ['furnance_1', 4], ['power_diffuser_2', 1], ['log_connector', 1]],
    materials: [['item_crystal_shell', 30], ['item_originium_ore', 25], ['item_xiranite_powder', 5]],
    unknown: [['log_connector', 1]],
  });
  assert.match(regionalMasterGuide(plan), /Regional Construction Summary\n13 facilities total · 2 pylons · 1 × Belt Bridge · 1 × Pipe Bridge/);
});

test('one- and two-zone Valley IV allocations stay self-powered and move trade to the unlocked outpost', () => {
  const one = autoArchitectRegion({ region: 'Valley IV', unlockedZones: ['The Hub'], packLayouts: false });
  const two = autoArchitectRegion({ region: 'Valley IV', unlockedZones: ['The Hub', 'Originium Science Park'], packLayouts: false });
  assertRegionalBalance(one);
  assertRegionalBalance(two);
  assert.deepEqual(zoneTargets(one, 'The Hub'), { item_proc_battery_3: 6, item_equip_script_3: 6, item_bottled_rec_hp_3: 6 });
  assert.deepEqual(zoneTargets(two, 'The Hub'), { item_proc_battery_3: 6, item_equip_script_3: 6 });
  assert.deepEqual(zoneTargets(two, 'Originium Science Park'), { item_bottled_rec_hp_3: 6 });
  assert.equal(one.totalModules, 0);
  assert.ok(one.zones.every(site => !site.board && !site.pack));
  assert.throws(() => autoArchitectRegion({ region: 'Valley IV', unlockedZones: ['Old Dam', 'Unknown'] }),
    { message: 'Select at least one unlocked AIC area in this region.' });
});

test('three Valley IV zones switch trade and gear priorities with focus, and an outpost can act as the hub', () => {
  const input = { region: 'Valley IV' as const, unlockedZones: valleyZones.slice(0, 3), packLayouts: false };
  const balanced = autoArchitectRegion(input);
  const profit = autoArchitectRegion({ ...input, focus: 'profit' });
  const gear = autoArchitectRegion({ ...input, focus: 'gear' });
  const outpost = autoArchitectRegion({ ...input, unlockedZones: ['Refugee Camp'] });
  for (const plan of [balanced, profit, gear, outpost]) assertRegionalBalance(plan);
  assert.deepEqual(zoneTargets(balanced, 'The Hub'), { item_proc_battery_3: 12, item_equip_script_3: 6 });
  assert.deepEqual(zoneTargets(balanced, 'Refugee Camp'), { item_bottled_food_3: 6 });
  assert.deepEqual(zoneTargets(profit, 'Refugee Camp'), { item_bottled_rec_hp_3: 6 });
  assert.deepEqual(zoneTargets(gear, 'The Hub'), { item_proc_battery_3: 6, item_equip_script_3: 12 });
  assert.deepEqual(zoneTargets(outpost, 'Refugee Camp'), { item_proc_battery_3: 6, item_equip_script_3: 3 });
});

test('the five-zone Wuling architect uses modeled water, acid and catalytic conditions under the regional ore budget', () => {
  const plan = autoArchitectRegion({ region: 'Wuling', unlockedZones: wulingZones, cutOptions: { maxFacilities: 18 } });
  assertRegionalBalance(plan);
  assert.equal(plan.battery.fuelId, 'item_proc_battery_4');
  assert.equal(plan.battery.miningHeadroom, 600);
  assert.deepEqual(zoneTargets(plan, 'Wuling City'), { item_proc_battery_4: 6, item_equip_script_4: 6, item_bottled_food_4: 6 });
  assert.equal(plan.zones.length,5);
  assert.deepEqual(zoneTargets(plan, 'Sky King Flats'), { item_equip_script_3: 3 });
  assert.equal(zoneTargets(plan, 'Cardiac Remediation Station').item_bottled_rec_hp_5, 6);
  assert.equal(zoneTargets(plan, 'Xiranflow Cloudseeder Station').item_equip_script_4_3, 6);
  assert.equal(zoneTargets(plan, 'Old Dam').item_equip_script_4_1, 6);
  assert.equal(zoneTargets(plan, 'Old Dam').item_equip_script_4_2, 1.5);
  const dry = plan.zones.find(({ zone }) => zone.waterAccess === 'none')!;
  assert.ok(!dry.plan.feed.some(([item]) => item === 'item_liquid_water'));
  assert.ok(!dry.plan.stages.some(({ recipe }) => recipe.inputs.some(([item]) => item === 'item_liquid_water')));
  assert.ok(plan.zones.find(({ zone }) => zone.catalyticEnv)?.plan.stages.some(({ recipe }) => recipe.env > 0));
  assert.match(plan.notes.join('\n'), /Dense Originium Powder from Valley IV via Metastorage/);
  assertRegionalBlueprints(plan, 18);
});

test('Wuling powers the dry-only plateau with Valley batteries and the City/Pass pair with Wuling batteries', () => {
  const dry = autoArchitectRegion({ region: 'Wuling', unlockedZones: ['Sky King Flats'], packLayouts: false });
  const wet = autoArchitectRegion({ region: 'Wuling', unlockedZones: ['Yinglung Pass', 'Wuling City'], packLayouts: false });
  assertRegionalBalance(dry);
  assertRegionalBalance(wet);
  assert.equal(dry.battery.fuelId, 'item_proc_battery_3');
  assert.deepEqual(zoneTargets(dry, 'Sky King Flats'), { item_proc_battery_3: 6, item_equip_script_3: 3 });
  assert.ok(!dry.regionalFeed.some(([item]) => item === 'item_liquid_water'));
  assert.deepEqual(wet.unlockedZones, ['Wuling City', cloudseeder]);
  assert.equal(wet.battery.fuelId, 'item_proc_battery_4');
  assert.deepEqual(zoneTargets(wet, 'Wuling City'), { item_proc_battery_4: 6, item_equip_script_4: 6, item_bottled_food_4: 6 });
  assert.ok(zoneTargets(wet, cloudseeder).item_equip_script_4_3 > 0);
});

test('profit and gear focus move the regional output mix while honoring all ore caps', () => {
  for (const [region, unlockedZones] of [['Valley IV', valleyZones], ['Wuling', wulingZones]] as const) {
    const run = (focus: RegionalAutoPlan['focus']) => autoArchitectRegion({ region, unlockedZones, focus, packLayouts: false });
    const balanced = run('balanced'), profit = run('profit'), gear = run('gear');
    for (const plan of [balanced, profit, gear]) assertRegionalBalance(plan);
    const allocations = [balanced, profit, gear].map(plan => JSON.stringify(plan.zones.map(({ goals }) => goals)));
    assert.equal(new Set(allocations).size, 3);
    if (region === 'Valley IV') {
      assert.equal(new Map(profit.pillars.batteries).get('item_proc_battery_2'), 6);
      assert.deepEqual(profit.pillars.trade, [['item_bottled_rec_hp_3', 18]]);
      assert.deepEqual(gear.pillars.gear, [['item_equip_script_3', 12]]);
      assert.equal(new Map(gear.regionalFeed).get('item_quartz_sand'), 240);
    } else {
      assert.deepEqual(zoneTargets(profit, 'Xiranflow Cloudseeder Station'), { item_equip_script_4_3: 3, item_xiranite_powder: 15 });
      assert.ok(new Map(gear.pillars.gear).get('item_equip_script_4_1')! > new Map(balanced.pillars.gear).get('item_equip_script_4_1')!);
    }
  }
});

test('the architect falls back to the highest deliverable tiers with tracked research', () => {
  const profile = { ...defaultProfile, tracked: true,
    researched: ['tech_tundra_2_asm_1', 'tech_tundra_1_winder_1', 'tech_tundra_3_miner_3', 'tech_tundra_2_plant_1'] };
  const plan = autoArchitectRegion({ region: 'Valley IV', unlockedZones: ['The Hub'], profile, packLayouts: false });
  assertRegionalBalance(plan);
  assert.equal(plan.battery.fuelId, 'item_proc_battery_2');
  assert.deepEqual(zoneTargets(plan, 'The Hub'), { item_proc_battery_2: 6, item_equip_script_2: 6, item_bottled_rec_hp_2: 6 });
  const locked = autoArchitectRegion({
    region: 'Valley IV', unlockedZones: ['The Hub'], profile: { ...profile, power: 0 }, packLayouts: false,
  });
  assert.deepEqual(locked.zones[0].goals, []);
  assert.equal(locked.battery.selfPowered, false);
  assert.match(locked.notes.join('\n'), /fuel deficit/);
});

test('thermal sizing re-solves the battery hub and includes the power drawn by the extra battery facilities', () => {
  const input = { region: 'Valley IV' as const, unlockedZones: ['The Hub'], packLayouts: false };
  const initial = autoArchitectRegion(input);
  const miningPowerHeadroom = 4900;
  const plan = autoArchitectRegion({ ...input, miningPowerHeadroom });
  assertRegionalBalance(plan);
  assert.equal(Math.ceil((initial.battery.factoryPower + miningPowerHeadroom) / plan.battery.powerPerBank), 6);
  assert.equal(plan.battery.banksNeeded, 7);
  assert.equal(plan.battery.batteryBurned, 10.5);
  assert.equal(plan.battery.batteryProduced, 12);
  assert.ok(plan.battery.factoryPower > initial.battery.factoryPower);
});

test('a higher Wuling mining reserve reallocates Originium to fuel and moves the dry site to Steel', () => {
  const plan = autoArchitectRegion({ region: 'Wuling', unlockedZones: wulingZones, miningPowerHeadroom: 6500, packLayouts: false });
  assertRegionalBalance(plan);
  assert.equal(zoneTargets(plan, 'Wuling City').item_proc_battery_4, 9);
  assert.equal(plan.battery.batteryBurned, 9);
  assert.deepEqual(zoneTargets(plan, 'Sky King Flats'), { item_iron_enr: 30 });
  assert.equal(new Map(plan.regionalFeed).get('item_originium_ore'), 330);
});

test('workspace backup round-trips optional unlocked zones and filters invalid entries by region', () => {
  const legacy = createWorkspaceBackup({ profile: defaultProfile, saved: [], savedLines: [], checklist: {} });
  assert.ok(!('unlockedZones' in readWorkspaceBackup(JSON.parse(JSON.stringify(legacy)))));

  const unlockedZones = { 'Valley IV': ['Originium Science Park', 'The Hub'], Wuling: [] };
  const backup = createWorkspaceBackup({ profile: defaultProfile, saved: [], savedLines: [], checklist: {}, unlockedZones });
  assert.deepEqual(readWorkspaceBackup(JSON.parse(JSON.stringify(backup))), backup);
  assert.deepEqual(backup.unlockedZones, unlockedZones);
  const filtered = readWorkspaceBackup({ ...backup, unlockedZones: {
    'Valley IV': ['The Hub', 'Old Dam', 'The Hub', 'Unknown', 3],
    Wuling: ['Old Dam', 'The Hub'], Unknown: ['The Hub'],
  } });
  assert.deepEqual(filtered.unlockedZones, { 'Valley IV': ['The Hub'], Wuling: ['Old Dam'] });
});

test('workspace backup round-trips true module build checkmarks while keeping schema 1 compatible', () => {
  const data = { profile: defaultProfile, saved: [], savedLines: [], checklist: {} };
  const legacy = createWorkspaceBackup(data);
  assert.equal(legacy.schema, 1);
  assert.ok(!('builtModules' in readWorkspaceBackup(JSON.parse(JSON.stringify(legacy)))));
  const backup = createWorkspaceBackup({ ...data, builtModules: { 'the-hub:1': true, 'the-hub:2': false } });
  assert.deepEqual(backup.builtModules, { 'the-hub:1': true });
  assert.deepEqual(readWorkspaceBackup(JSON.parse(JSON.stringify(backup))), backup);
  assert.deepEqual(readWorkspaceBackup({ ...backup, builtModules: { good: true, no: false, number: 1, text: 'true' } }).builtModules, { good: true });
  assert.deepEqual(readWorkspaceBackup({ ...backup, builtModules: {} }).builtModules, {});
  assert.ok(!('builtModules' in readWorkspaceBackup({ ...backup, builtModules: [true] })));
});
import {boxIds,placeGroup,selection,signature} from '../src/editor';
import {simulate} from '../src/simulation';
import {development,emptyPlayer,plausible,readPlayer,runsFor,targets} from '../src/player';
import intelligence from '../data/intelligence.json';

test('every rotated catalog port sits on an outward facing edge',()=>{
  for(const f of facilityById.values())for(const rotation of [0,1,2,3]){
    const piece={id:f.id,facility:f.id,x:0,y:0,rotation};
    const {width,height}=dimensions(piece);
    for(const port of f.ports){
      const {cell,direction}=portPoint(piece,port);
      const inside=(x:number,y:number)=>x>=0&&x<width&&y>=0&&y<height;
      assert.ok(inside(cell.x,cell.y),f.id);
      assert.ok(!inside(cell.x+direction.x,cell.y+direction.y),f.id);
    }
  }
});
test('site expansions, legacy mapping and strict route import',()=>{
  assert.equal(new Set(zoneList.map(z=>z.name)).size,9);
  for(const z of zoneList)for(const [width,height] of z.expansions)
    assert.equal(readBoard({...createBoard(z.region,z.name),width,height},true).height,height);
  assert.equal(zoneSpec('Origin Lodespring').name,'Power Plateau');
  const source=autoRouteBoard(packPlan(planProduction(defaults),createBoard()).board).board;
  const board=readBoard(source,true);
  assert.ok(board.routes.length);
  for(const bad of [{material:'xx'},{perMinute:5000},{cells:[]},{pipe:!board.routes[0].pipe}])
    assert.throws(()=>readBoard({...board,routes:[{...board.routes[0],...bad}]},true));
  assert.throws(()=>readBoard({...board,plannedFacilities:{bad:1}},true));
  assert.throws(()=>readBoard({...board,width:71},true));
});
test('group edits preserve connections, reject overlap and ignore synthetic IDs in duplicates',()=>{
  const source=autoRouteBoard(packPlan(planProduction(defaults),createBoard()).board).board;
  const board={...source,width:70,height:70};
  const ids=boxIds(board,{x:0,y:0},{x:69,y:69});
  const group=selection(board,new Set(ids));
  assert.throws(()=>placeGroup(board,group,{x:0,y:0},true));
  const copy=placeGroup(board,group,{x:30,y:0},true);
  assert.equal(copy.board.routes.length,board.routes.length*2);
  assert.equal(signature(board),signature({...board,pieces:[...board.pieces].reverse()}));
  const moved=placeGroup(board,group,{x:0,y:1},false);
  assert.equal(moved.disconnected,0);
  assert.equal(moved.board.routes[0].cells[0].y,board.routes[0].cells[0].y+1);
});
test('fixed routes propagate ore loss, disconnected stages and missing power',()=>{
  const packed=packPlan(planProduction({...defaults,priority:'space'}),{...createBoard(),width:55,height:55},{reservePylonSpace:true});
  const wired=autoRouteBoard(packed.board).board;
  const board=autoPlacePylons(wired).board;
  const output=(b:Board,limits={})=>new Map(simulate(b,defaultProfile,limits).realized).get(defaultTarget)??0;
  assert.equal(output({...wired,pieces:wired.pieces.filter(p=>!Object.hasOwn(intelligence.pylons,p.facility))}),0);
  assert.ok(output(board)>0);
  assert.equal(output({...board,routes:[]}),0);
  assert.equal(output(board,{item_iron_ore:0}),0);
  assert.ok(output(board,{item_iron_ore:30})<output(board));
});
test('development combines goals before stock, uses fixed rewards and enforces budgets',()=>{
  assert.equal(targets.length,122);
  const goals=targets.slice(0,2).map(t=>({id:t.id,from:0,to:4}));
  const player=readPlayer({...emptyPlayer,goals,stock:{item_gold:100},daily:100,level:85});
  const result=development(player);
  const credits=result.rows.find(r=>r.id==='item_gold')!;
  assert.equal(credits.n-credits.need,100);
  assert.ok(result.days.length>0&&result.days.every(d=>d.spent<=100));
  assert.equal(result.days.reduce((s,d)=>s+d.spent,0),result.sanity);
  assert.equal(runsFor('item_gold',8501,85,0).reduce((s,r)=>s+r.stage.cost*r.count,0),50);
  assert.deepEqual(runsFor('item_gold',8501,85,39),[]);
  assert.deepEqual(readWorkspaceBackup(createWorkspaceBackup({profile:defaultProfile,saved:[],savedLines:[],checklist:{},player})).player,player);
  assert.throws(()=>readPlayer({...player,stock:{item_gold:-1}}));
  assert.ok(intelligence.stages.every(s=>s.cost>0&&s.items.every(([,n])=>Number(n)>0)));
  assert.ok(plausible(blueprints[0].code));
  assert.ok(!plausible('EFO01#'));
});
import {comparePlans,transfers} from '../src/advisor';
test('reserved terrain excludes facilities, links and pylons and survives strict imports',()=>{
 const blocked=Array.from({length:75},(_,i)=>({x:i%5+1,y:Math.floor(i/5)+1}));
 const base={...createBoard(),width:45,height:45,blocked};
 const {board,skipped}=packPlan(planProduction(defaults),base,{reservePylonSpace:true});
 assert.equal(skipped,0);
 assert.ok(board.routes.length>0);
 assert.deepEqual(readBoard(board,true).blocked,blocked);
 assert.equal(fitBoardBounds(board),board);
 assert.throws(()=>readBoard({...board,blocked:[board.routes[0].cells[0]]},true));
 assert.throws(()=>readBoard({...board,blocked:[{x:-1,y:1}]},true));
 assert.throws(()=>readBoard({...board,blocked:[{x:board.pieces[0].x,y:board.pieces[0].y}]},true));
});
test('whole machine comparison and same-region transfer accounting',()=>{
 const rows=comparePlans(defaults);
 assert.equal(rows.length,4);
 assert.ok(rows.every(r=>r.plan.missing.length===0&&r.options.wholeMachines));
 const line=createSavedLine('A','The Hub',defaults,rows[0].plan);
 const make=(zone:string,supply:number,need:number)=>({...line,zone,summary:{...line.summary,outputs:[[defaultTarget,supply]] as [string,number][],feed:[[defaultTarget,need]] as [string,number][]}});
 assert.deepEqual(transfers([make('The Hub',20,5),make('Power Plateau',0,25),{...make('Wuling City',20,0),region:'Wuling'}]),
   [{region:'Valley IV',from:'The Hub',to:'Power Plateau',item:defaultTarget,amount:15}]);
});
test('manual restore rejects partial workspace loss',()=>{
 const backup=createWorkspaceBackup({profile:defaultProfile,saved:[],savedLines:[],checklist:{}});
 assert.throws(()=>readWorkspaceBackup({...backup,saved:[null]},true));
 assert.throws(()=>readWorkspaceBackup({...backup,savedLines:[null]},true));
});
import {shareLayout,parseShare} from '../src/share';
import {proposeLayout} from '../src/advisor';
test('a generated layout carries its feed limits through offline link sharing',async()=>{
 const layout=proposeLayout(planProduction(defaults),defaults);
 const board=layout.board;
 assert.equal(layout.skipped,0);
 assert.ok(layout.fraction>.99);
 assert.equal(new Map(simulate(board).realized).get(defaultTarget),6);
 assert.equal(new Map(simulate(board,defaultProfile,{item_iron_ore:0}).realized).get(defaultTarget),undefined);
 const link=await shareLayout({name:'铁 · Hub',board,id:'private',code:'private'});
 const raw=await parseShare(link);
 assert.ok(!raw.includes('private'));
 assert.equal(JSON.parse(raw).name,'铁 · Hub');
 assert.equal(signature(readBoard(JSON.parse(raw).board,true)),signature(board));
 await assert.rejects(()=>parseShare('EFO01'));
});

import {alternatives,forecast,initialRun,readScenario} from '../src/forecast';

function batteryRun(){
  const {board}=proposeLayout(planProduction(defaults),defaults);
  return {board,model:simulate(board)};
}
test('timed continuous run agrees with the connected battery plan and measured supply',()=>{
  const {board,model}=batteryRun();
  const result=forecast(model,initialRun);
  assert.equal(result.made.get(defaultTarget),360);
  assert.equal(result.used.get('item_iron_ore'),3600);
  assert.equal(result.events.length,0);
  assert.equal(forecast(simulate(board,defaultProfile,{item_iron_ore:30}),initialRun).made.get(defaultTarget),180);
  assert.throws(()=>forecast(simulate(board,{...defaultProfile,power:0}),initialRun),/power deficit/);
});
test('storage backs up through zero or finite queues and preserves input mass',()=>{
  const {model}=batteryRun();
  const scenario={...initialRun,space:{[defaultTarget]:12},buffer:0};
  const stopped=forecast(model,scenario);
  assert.equal(stopped.made.get(defaultTarget),12);
  assert.equal(stopped.used.get('item_iron_ore'),120);
  assert.equal(stopped.events[0].minute,2);
  assert.ok(stopped.machines.every(m=>m.minutes===2));
  const buffered=forecast(model,{...scenario,buffer:5});
  assert.ok(buffered.lanes.every(l=>Math.abs(l.stored-5)<1e-7));
  assert.equal(buffered.made.get(defaultTarget),12);
  assert.equal(buffered.used.get('item_iron_ore'),140);
  assert.equal(buffered.used.get('item_originium_ore'),195);
  assert.ok(buffered.events.some(e=>e.message.includes('Route')));
});
test('periodic pickup resumes production and comparison keeps current limits intact',()=>{
  const {model}=batteryRun();
  const s={...initialRun,space:{[defaultTarget]:12},buffer:0,collect:5};
  const r=forecast(model,s);
  assert.equal(r.made.get(defaultTarget),144);
  assert.equal(r.held.size,0);
  const options=alternatives(model,s,{},r);
  const pickup=options.find(o=>o.scenario.collect===2)!;
  assert.equal(pickup.result.made.get(defaultTarget),360);
  assert.equal(pickup.scenario.space[defaultTarget],12);
  assert.equal(s.collect,5);
  assert.equal(options[0].scenario.space[defaultTarget],360);
  assert.equal(forecast(model,{...s,minutes:6}).held.get(defaultTarget),6);
});
test('shared stock is exhausted once across parallel machines without mutating inventory',()=>{
  const {model}=batteryRun();
  const s={...initialRun,inventory:true,buffer:0};
  const stock=Object.freeze({item_iron_ore:90,item_originium_ore:9000});
  const result=forecast(model,s,stock);
  assert.equal(result.made.get(defaultTarget),9);
  assert.equal(result.used.get('item_iron_ore'),90);
  assert.equal(result.events[0].minute,1.5);
  assert.equal(result.events[0].piece!==undefined,true);
  assert.equal(alternatives(model,s,stock,result)[0].result.made.get(defaultTarget),360);
  assert.equal(forecast(model,s).made.get(defaultTarget),0);
  assert.equal(forecast(model,{...s,space:{[defaultTarget]:0}},stock).used.get('item_iron_ore'),0);
});
test('forecast settings survive JSON and offline links while malformed limits are refused',async()=>{
  const {board}=batteryRun();
  const scenario={...initialRun,buffer:0,collect:5,inventory:true,space:{[defaultTarget]:12}};
  const saved={...board,scenario};
  const raw=await parseShare(await shareLayout({name:'Timed',id:'test',board:saved}));
  assert.deepEqual(readBoard(JSON.parse(raw).board,true).scenario,scenario);
  assert.notEqual(signature(board),signature(saved));
  for(const bad of [{minutes:0},{minutes:10081},{collect:-1},{buffer:Infinity},{space:{bad:1}},{space:{[defaultTarget]:-1}},{inventory:1}])
    assert.throws(()=>readScenario({...scenario,...bad}));
});
import {affectedRecords,current} from '../src/catalogChanges';
test('catalog changes identify affected records on a board',()=>{
  assert.ok(current);
  assert.deepEqual(affectedRecords(createBoard()),[]);
  const board={...createBoard('Wuling'),feedCaps:{item_activity_copper_poly_gas:30},
    pieces:[{id:'a',facility:'log_pipe_connector',rotation:0,x:2,y:2}]};
  assert.deepEqual(affectedRecords(board).map(c=>c.id).sort(),['item_activity_copper_poly_gas','log_pipe_connector']);
});
test('finite queue report separates delivered from buffered goods',()=>{
  const {model}=batteryRun();
  const r=forecast(model,{...initialRun,space:{[defaultTarget]:12},buffer:5});
  assert.ok(r.lanes.every(l=>Math.abs(l.peak-5)<1e-7));
  const powder=r.lanes.filter(l=>l.id==='item_originium_powder');
  assert.equal(powder.reduce((n,l)=>n+l.delivered,0),180);
  assert.equal(powder.reduce((n,l)=>n+l.stored,0),15);
});
