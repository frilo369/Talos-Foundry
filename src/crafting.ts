import { crafts, buildingItems, type Craft } from './systems';
import type { Flow, Region } from './catalog';
import type { Plan } from './engine';
import type { Board } from './layout';

export function scaledBill(craft: Craft, itemId: string, count: number, stock: Record<string,number> = {}) {
  const perCraft = craft.outputs.find(([id])=>id===itemId)?.[1] ?? 0;
  if (!perCraft || count<=0) return { batches:0, total:[] as Flow[], missing:[] as Flow[] };
  const batches = Math.ceil(count/perCraft);
  const total = new Map<string,number>();
  for (const [id,n] of craft.inputs) total.set(id,(total.get(id)??0)+n*batches);
  const missing: Flow[] = [...total].map(([id,n])=>[id,Math.max(0,n-(stock[id]??0))]);
  return { batches, total:[...total], missing:missing.filter(([,n])=>n>0) };
}

export function billForFacilities(count: ReadonlyMap<string, number>, region: Region) {
  const materials = new Map<string, number>();
  const unknown: Flow[] = [];
  for (const [facility, qty] of count) {
    const item = buildingItems[facility];
    const formula = crafts.find(craft => craft.method === 'PAC' && (!craft.region || craft.region === region)
      && craft.outputs.some(([id]) => id === item))
      ?? crafts.find(craft => craft.method === 'Backpack' && craft.outputs.some(([id]) => id === item));
    if (!formula) {
      unknown.push([facility, qty]);
      continue;
    }
    for (const [id, amount] of scaledBill(formula, item, qty).total) {
      materials.set(id, (materials.get(id) ?? 0) + amount);
    }
  }
  return { facilities: [...count] as Flow[], materials: [...materials] as Flow[], unknown };
}

export function constructionBill(board: Board) {
  const count = new Map<string,number>();
  for (const piece of board.pieces) count.set(piece.facility,(count.get(piece.facility)??0)+1);
  return {
    ...billForFacilities(count, board.region),
    belts:board.routes.filter(route=>!route.pipe).reduce((total,route)=>total+route.cells.length,0),
    pipes:board.routes.filter(route=>route.pipe).reduce((total,route)=>total+route.cells.length,0),
  };
}

export function planConstructionBill(plan: Plan, region: Region) {
  const count = new Map<string, number>();
  for (const stage of plan.stages) {
    count.set(stage.recipe.machine, (count.get(stage.recipe.machine) ?? 0) + stage.machines);
  }
  return {
    ...billForFacilities(count, region),
    totalMachines: plan.machines,
  };
}
