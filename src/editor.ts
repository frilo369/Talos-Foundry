import { canBuild, facilityById, zoneSpec } from './catalog';
import { dimensions, legalPlacement, readBoard, type Board, type Piece, type Point } from './layout';

export function selection(board:Board,ids:Set<string>) {
  return {pieces:board.pieces.filter(p=>ids.has(p.id)),
    routes:board.routes.filter(r=>ids.has(r.from.piece)&&ids.has(r.to.piece))};
}
export type Selection=ReturnType<typeof selection>;
export function without(board:Board,ids:Set<string>):Board {
  return {...board,pieces:board.pieces.filter(p=>!ids.has(p.id)),routes:board.routes.filter(r=>!ids.has(r.from.piece)&&!ids.has(r.to.piece))};
}
export function boxIds(board:Board,a:Point,b:Point) {
  return board.pieces.filter(p=>p.x<=Math.max(a.x,b.x)&&p.y<=Math.max(a.y,b.y)
    &&p.x+dimensions(p).width>Math.min(a.x,b.x)&&p.y+dimensions(p).height>Math.min(a.y,b.y)).map(p=>p.id);
}
export function placeGroup(board:Board,group:Selection,offset:Point,copy:boolean){
  if(!group.pieces.length) throw Error('Select at least one facility.');
  const mapping=new Map(group.pieces.map(p=>[p.id,copy?crypto.randomUUID():p.id]));
  const next=copy?{...board,pieces:[...board.pieces],routes:[...board.routes]}:without(board,new Set(mapping.keys()));
  const translate=(p:Point)=>({x:p.x+offset.x,y:p.y+offset.y});
  for(const p of group.pieces){
    const piece={...p,id:mapping.get(p.id)!,...translate(p)};
    if(!canBuild(facilityById.get(p.facility)!,board.region)||!legalPlacement(next,piece)) throw Error('Group needs clear tiles within this site.');
    next.pieces.push(piece);
  }
  for(const r of group.routes) next.routes.push({...r,from:{...r.from,piece:mapping.get(r.from.piece)!},
    to:{...r.to,piece:mapping.get(r.to.piece)!},cells:r.cells.map(translate)});
  const zone=zoneSpec(board.zone,board.region);
  if(next.width>zone.gridWidth||next.height>zone.gridHeight)throw Error('Fit the board to its site before editing this group.');
  return {board:readBoard(next,true),ids:[...mapping.values()],disconnected:copy?0:board.routes.length-next.routes.length};
}
export function alignGroup(board:Board,ids:Set<string>,axis:'x'|'y'){
  const group=selection(board,ids);
  const value=Math.min(...group.pieces.map(p=>p[axis]));
  const next=without(board,ids);
  for(const p of group.pieces){
    const placed:Piece={...p,[axis]:value};
    if(!legalPlacement(next,placed)) throw Error('Alignment would overlap a facility or route.');
    next.pieces.push(placed);
  }
  return next;
}
export function signature(board:Board){
  const id=new Map(board.pieces.map(p=>[p.id,[p.x,p.y,p.facility,p.rotation,p.recipe??'',p.cyclesPerMinute??null]]));
  const sorted=(values:unknown[])=>values.map(v=>JSON.stringify(v)).sort();
  return JSON.stringify([board.region,board.zone,board.width,board.height,
    board.scenario?[board.scenario.minutes,board.scenario.inventory,board.scenario.collect,board.scenario.buffer,sorted(Object.entries(board.scenario.space))]:null,
    board.feedCaps?sorted(Object.entries(board.feedCaps)):null,sorted((board.blocked??[]).map(c=>[c.x,c.y])),sorted([...id.values()]),
    sorted(board.routes.map(r=>[id.get(r.from.piece),r.from.port,id.get(r.to.piece),r.to.port,r.pipe,r.material,r.perMinute,r.cells.map(c=>[c.x,c.y])])),
    sorted(Object.entries(board.plannedFacilities??{}))]);
}
