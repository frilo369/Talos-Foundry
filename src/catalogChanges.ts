import comparison from '../data/catalog-changes.json';
import {recipeById,revision} from './catalog';
import type {Board} from './layout';

export type Change={
  id:string;group:string;name:string;status:string;
  fields:{field:string;from:string;to:string}[];
};
export const changes:Change[]=comparison.changes;
export const baseline=comparison.from;
export const current=comparison.to===revision;

export function affectedRecords(board:Board){
  const facilities=new Set(board.pieces.map(p=>p.facility));
  const recipes=new Set([...board.pieces.map(p=>p.recipe),...Object.keys(board.plannedFacilities??{})]);
  const materials=new Set([...board.routes.map(r=>r.material),...Object.keys(board.feedCaps??{}),...Object.keys(board.scenario?.space??{})]);
  for(const id of recipes){
    const r=recipeById.get(id??'');
    if(r)for(const [item] of [...r.inputs,...r.outputs])materials.add(item);
  }
  return changes.filter(change=>change.group==='facilities'?facilities.has(change.id):
    change.group==='recipes'?recipes.has(change.id):materials.has(change.id));
}
