import intelligence from '../data/intelligence.json';
import {readScenario,type Scenario} from './forecast';
import { canonicalSite, isPipe, itemById, laneRate, zoneList, canBuild, facilityById, facilityName, itemName, rate, recipeById, transportCapacity,
  zoneMeetsNeeds, zoneSpec, zoneUtilities, type Flow, type Port, type Region } from './catalog';
import { constructionBill } from './crafting';
import type { Plan } from './engine';
import { recipeMeta } from './systems';

export type Point = { x: number; y: number };
export type Piece = Point & { id: string; facility: string; rotation: number; recipe?: string; cyclesPerMinute?: number };
export type Endpoint = { piece: string; port: number };
export type Route = { from: Endpoint; to: Endpoint; pipe: boolean; cells: Point[]; material?: string; perMinute?: number };
export type Board = { width: number; height: number; region: Region; zone: string; pieces: Piece[]; routes: Route[];
  scenario?:Scenario;
  feedCaps?:Record<string,number>;
  blocked?: Point[]; plannedFacilities?: Record<string, number> };

export const maxBoardSize = Math.max(...zoneList.map(site=>Math.max(site.gridWidth,site.gridHeight)));

export function createBoard(region: Region = 'Valley IV', zone?: string): Board {
  return { width: 26, height: 18, region, zone: zoneSpec(zone, region).name, pieces: [], routes: [] };
}

export function zoneBoardBounds(zone?: string, region?: Region) {
  const spec = zoneSpec(zone, region);
  return { width: spec.gridWidth, height: spec.gridHeight };
}

export function dimensions(piece: Piece) {
  const { width, height } = facilityById.get(piece.facility)!;
  return piece.rotation % 2 ? { width: height, height: width } : { width, height };
}

const key = ({ x, y }: Point) => x + ',' + y;
const inside = (p: Point, board: Board) => p.x >= 0 && p.y >= 0 && p.x < board.width && p.y < board.height;
const directions = [{ x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }];
const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });

function footprint(piece: Piece) {
  const { width, height } = dimensions(piece);
  return Array.from({ length: width * height }, (_, i) => ({ x: piece.x + i % width, y: piece.y + Math.floor(i / width) }));
}

export function legalPlacement(board: Board, piece: Piece) {
  const facility = facilityById.get(piece.facility);
  if (!facility || !canBuild(facility, board.region)) return false;
  const {width,height}=dimensions(piece);
  if(!Number.isInteger(piece.x)||!Number.isInteger(piece.y)||!Number.isInteger(piece.rotation)||piece.rotation<0||piece.rotation>3
    ||piece.x<0||piece.y<0||piece.x+width>board.width||piece.y+height>board.height) return false;
  const bounds={...piece,width,height};
  return !board.blocked?.some(c=>c.x>=piece.x&&c.x<piece.x+width&&c.y>=piece.y&&c.y<piece.y+height)
    && !board.pieces.some(p=>p.id!==piece.id && overlaps(bounds,{...p,...dimensions(p)}))
    && !board.routes.some(route=>route.cells.some(c=>c.x>=piece.x&&c.x<piece.x+width&&c.y>=piece.y&&c.y<piece.y+height));
}

export function portPoint(piece: Piece, port: Port) {
  let { width, height } = facilityById.get(piece.facility)!;
  let x = width - 1 - port.x;
  let y = port.y;
  for (let turn = 0; turn < piece.rotation; turn++) {
    [x, y] = [height - 1 - y, x];
    [width, height] = [height, width];
  }
  const cell = { x: piece.x + x, y: piece.y + y };
  // Game rotations encode material flow. An output points along the flow,
  // while the tile outside an input lies in the opposite direction.
  const direction = directions[(Math.round(port.face / 90) + (port.out ? 2 : 0) + piece.rotation) % 4];
  const outside = add(cell, direction);
  return { cell, outside, direction };
}

function getPort(board: Board, endpoint: Endpoint, out: boolean) {
  const piece = board.pieces.find(piece => piece.id === endpoint.piece);
  const port = piece && facilityById.get(piece.facility)?.ports.find(port => port.i === endpoint.port && port.out === out);
  return piece && port ? { port, ...portPoint(piece, port) } : undefined;
}

export function inferRouteFlow(board: Board, from: Endpoint, to: Endpoint): { material?: string; perMinute?: number } {
  const start = getPort(board, from, true);
  const end = getPort(board, to, false);
  if (!start || !end || start.port.pipe !== end.port.pipe) return {};
  const pipe = start.port.pipe;
  const cap = laneRate(pipe);
  const srcPiece = board.pieces.find(p => p.id === from.piece);
  const dstPiece = board.pieces.find(p => p.id === to.piece);
  const srcRecipe = srcPiece?.recipe ? recipeById.get(srcPiece.recipe) : undefined;
  const dstRecipe = dstPiece?.recipe ? recipeById.get(dstPiece.recipe) : undefined;
  function remaining(flows: Flow[], cycles: number, endpoint: Endpoint, direction: 'from' | 'to') {
    return flows.filter(([id]) => isPipe(id) === pipe).map(([id, n]): Flow => {
      const allocated = board.routes.reduce((sum, route) => route[direction].piece === endpoint.piece && route.material === id
        ? sum + (route.perMinute ?? 0) : sum, 0);
      return [id, Math.max(0, n * cycles - allocated)];
    }).filter(([, n]) => n > 0.00001);
  }
  const srcOut = srcRecipe ? remaining(srcRecipe.outputs, srcPiece!.cyclesPerMinute ?? 60 / srcRecipe.seconds, from, 'from') : [];
  const dstIn = dstRecipe ? remaining(dstRecipe.inputs, dstPiece!.cyclesPerMinute ?? 60 / dstRecipe.seconds, to, 'to') : [];
  for (const [id, outRate] of srcOut) {
    const matchIn = dstIn.find(([inId]) => inId === id);
    if (matchIn) return { material: id, perMinute: Math.min(cap, outRate, matchIn[1]) };
  }
  if (srcOut.length === 1 && !dstRecipe) return { material: srcOut[0][0], perMinute: Math.min(cap, srcOut[0][1]) };
  if (dstIn.length === 1 && !srcRecipe) return { material: dstIn[0][0], perMinute: Math.min(cap, dstIn[0][1]) };
  return {};
}

type RoutingPort = { endpoint: Endpoint; pipe: boolean; outside: Point; tile: number; used: boolean };

const OPEN = 0, STRAIGHT_H = 1, STRAIGHT_V = 2, SOLID = 3;

function routeCellState(cells: Point[], index: number) {
  const previous = cells[index - 1], next = cells[index + 1];
  if (!previous || !next) return SOLID;
  const { x, y } = cells[index];
  if (previous.y === y && next.y === y && (previous.x - x) * (next.x - x) === -1) return STRAIGHT_H;
  if (previous.x === x && next.x === x && (previous.y - y) * (next.y - y) === -1) return STRAIGHT_V;
  return SOLID;
}

function orthogonal(a: number, b: number) {
  return (a === STRAIGHT_H && b === STRAIGHT_V) || (a === STRAIGHT_V && b === STRAIGHT_H);
}

function routingGrid(board: Board) {
  const { width, height } = board;
  const tileAt = ({ x, y }: Point) => y * width + x;
  const tileCount = width * height;
  const belts = new Uint8Array(tileCount), pipes = new Uint8Array(tileCount);
  for(const cell of board.blocked??[])belts[tileAt(cell)]=pipes[tileAt(cell)]=SOLID;
  const occupancy = (pipe: boolean) => pipe ? pipes : belts;
  const portMouths = new Uint8Array(tileCount);
  const ports = new Map<string, { inputs: RoutingPort[]; outputs: RoutingPort[] }>();
  for (const piece of board.pieces) {
    for (const cell of footprint(piece)) belts[tileAt(cell)] = pipes[tileAt(cell)] = SOLID;
    const entry: { inputs: RoutingPort[]; outputs: RoutingPort[] } = { inputs: [], outputs: [] };
    for (const port of facilityById.get(piece.facility)!.ports) {
      const { outside } = portPoint(piece, port);
      if (!inside(outside, board)) continue;
      const tile = tileAt(outside);
      portMouths[tile] = 1;
      (port.out ? entry.outputs : entry.inputs).push({
        endpoint: { piece: piece.id, port: port.i }, pipe: port.pipe, outside, tile, used: false,
      });
    }
    ports.set(piece.id, entry);
  }
  function occupy(route: Route, onOverlap?: (tile: number, crossing: boolean) => void) {
    const occupied = occupancy(route.pipe);
    for (const [index, cell] of route.cells.entries()) {
      const tile = tileAt(cell);
      const previous = occupied[tile];
      const state = portMouths[tile] ? SOLID : routeCellState(route.cells, index);
      if (previous !== OPEN) onOverlap?.(tile, orthogonal(previous, state));
      occupied[tile] = previous === OPEN ? state : SOLID;
    }
  }
  return { tileAt, occupancy, portMouths, ports, occupy };
}

export function routeBridges(board: Board): { x: number; y: number; pipe: boolean }[] {
  if (board.routes.length < 2) return [];
  const grid = routingGrid(board);
  const bridges = new Map<number, { x: number; y: number; pipe: boolean }>();
  for (const route of board.routes) {
    grid.occupy(route, (tile, crossing) => {
      const id = tile * 2 + Number(route.pipe);
      if (crossing) bridges.set(id, { x: tile % board.width, y: Math.floor(tile / board.width), pipe: route.pipe });
      else bridges.delete(id);
    });
  }
  return [...bridges.values()].sort((a, b) => a.y - b.y || a.x - b.x || Number(a.pipe) - Number(b.pipe));
}

function bridgeLines(board: Board): string[] {
  const bridges = routeBridges(board);
  return [false, true].flatMap(pipe => {
    const coordinates = bridges.filter(bridge => bridge.pipe === pipe);
    if (!coordinates.length) return [];
    return [coordinates.length + ' × ' + (pipe ? 'Pipe Bridge' : 'Belt Bridge') + ' · '
      + coordinates.map(({ x, y }) => '(' + (x + 1) + ', ' + (y + 1) + ')').join(', ')];
  });
}

function boardRouter(board: Board) {
  const { width, height } = board;
  const tileCount = width * height;
  const grid = routingGrid(board);
  const { portMouths, ports } = grid;
  const components = new Map<boolean, Uint16Array>();
  function reserve(route: Route) {
    components.delete(route.pipe);
    grid.occupy(route);
    const start = ports.get(route.from.piece)?.outputs.find(port => port.endpoint.port === route.from.port);
    const finish = ports.get(route.to.piece)?.inputs.find(port => port.endpoint.port === route.to.port);
    if (start) start.used = true;
    if (finish) finish.used = true;
  }
  board.routes.forEach(reserve);
  const free = (port: RoutingPort) => !port.used && grid.occupancy(port.pipe)[port.tile] === OPEN;

  const deltas = [-width, 1, width, -1];
  const crossingAxes = [STRAIGHT_H, STRAIGHT_V, STRAIGHT_H, STRAIGHT_V];
  function blockedDirection(direction: number, x: number, y: number) {
    return (direction === 0 && y === 0) || (direction === 1 && x === width - 1)
      || (direction === 2 && y === height - 1) || (direction === 3 && x === 0);
  }
  function connectedComponents(pipe: boolean) {
    const cached = components.get(pipe);
    if (cached) return cached;
    const occupied = grid.occupancy(pipe);
    const labels = new Uint16Array(tileCount);
    const queue = new Uint16Array(tileCount);
    let label = 0;
    for (let tile = 0; tile < tileCount; tile++) {
      if (labels[tile] || occupied[tile] === SOLID) continue;
      labels[tile] = ++label;
      queue[0] = tile;
      let end = 1;
      for (let i = 0; i < end; i++) {
        const current = queue[i];
        const x = current % width, y = Math.floor(current / width);
        for (let direction = 0; direction < 4; direction++) {
          const axis = crossingAxes[direction];
          if ((occupied[current] !== OPEN && occupied[current] !== axis) || blockedDirection(direction, x, y)) continue;
          const next = current + deltas[direction];
          if (labels[next] || (occupied[next] !== OPEN && occupied[next] !== axis)) continue;
          labels[next] = label;
          queue[end++] = next;
        }
      }
    }
    components.set(pipe, labels);
    return labels;
  }
  const costs = new Int32Array(tileCount * 4);
  const parents = new Int32Array(costs.length);
  const visited = new Uint32Array(costs.length);
  let search = 0;

  function route(start: RoutingPort, finish: RoutingPort): Route | undefined {
    if (start.pipe !== finish.pipe || start.endpoint.piece === finish.endpoint.piece || !free(start) || !free(finish)) return;
    const occupied = grid.occupancy(start.pipe);
    const path = (cells: Point[]): Route => ({ from: start.endpoint, to: finish.endpoint, pipe: start.pipe, cells });
    // A clear Manhattan path with at most one bend already achieves the
    // minimum possible cost. Most adjacent machines never need a queue.
    const a = start.outside, b = finish.outside;
    const corners = a.x === b.x || a.y === b.y ? [b] : [{ x: a.x, y: b.y }, { x: b.x, y: a.y }];
    for (const corner of corners) {
      const cells = [a];
      let { x, y } = a;
      for (const end of [corner, b]) {
        const dx = Math.sign(end.x - x), dy = Math.sign(end.y - y);
        while (x !== end.x || y !== end.y) {
          x += dx;
          y += dy;
          const tile = y * width + x;
          if (occupied[tile] !== OPEN || (tile !== finish.tile && portMouths[tile])) break;
          cells.push({ x, y });
        }
        if (cells.at(-1)!.x !== end.x || cells.at(-1)!.y !== end.y) break;
      }
      if (cells.at(-1)!.x === b.x && cells.at(-1)!.y === b.y) return path(cells);
    }
    // Dense Core layouts often leave several candidate ports isolated. Reuse
    // connectivity until the next reservation to skip failed Dijkstra searches.
    if (board.pieces.length >= 30 && tileCount >= 3600) {
      const labels = connectedComponents(start.pipe);
      if (labels[start.tile] !== labels[finish.tile]) return;
    }
    const initial = start.tile * 4;
    // Quarter-tile units keep all Dijkstra edge costs integral. The most
    // expensive edge costs 165 at a port mouth. A bridge costs at most 29.
    const bucketCount = 166;
    const buckets = Array<number[] | undefined>(bucketCount);
    buckets[0] = [initial];
    costs[initial] = 0;
    parents[initial] = -1;
    visited[initial] = ++search;
    let pending = 1;
    let cost = 0;
    while (pending) {
      const bucket = buckets[cost % bucketCount];
      if (!bucket?.length) {
        cost++;
        continue;
      }
      const state = bucket.pop()!;
      pending--;
      if (costs[state] !== cost) continue;
      const tile = state >> 2;
      const x = tile % width, y = Math.floor(tile / width);
      if (tile === finish.tile) {
        const cells: Point[] = [];
        for (let step = state; step >= 0; step = parents[step]) {
          const position = step >> 2;
          cells.push({ x: position % width, y: Math.floor(position / width) });
        }
        return path(cells.reverse());
      }
      for (let direction = 0; direction < 4; direction++) {
        if (occupied[tile] !== OPEN && direction !== (state & 3)) continue;
        if (blockedDirection(direction, x, y)) continue;
        const next = tile + deltas[direction];
        if (next === start.tile) continue;
        const nextTile = occupied[next];
        if (nextTile !== OPEN && (nextTile !== crossingAxes[direction] || next === finish.tile)) continue;
        const nextState = next * 4 + direction;
        const bend = state !== initial && direction !== (state & 3) ? 1 : 0;
        const mouth = next !== finish.tile && portMouths[next] ? 160 : 0;
        const bridge = nextTile === OPEN ? 0 : 24;
        const nextCost = cost + 4 + bend + mouth + bridge;
        if (visited[nextState] === search && costs[nextState] <= nextCost) continue;
        costs[nextState] = nextCost;
        parents[nextState] = state;
        visited[nextState] = search;
        const index = nextCost % bucketCount;
        (buckets[index] ??= []).push(nextState);
        pending++;
      }
    }
  }
  return { ...grid, free, reserve, route };
}

export function routePorts(board: Board, from: Endpoint, to: Endpoint): Route | undefined {
  const router = boardRouter(board);
  const start = router.ports.get(from.piece)?.outputs.find(port => port.endpoint.port === from.port);
  const finish = router.ports.get(to.piece)?.inputs.find(port => port.endpoint.port === to.port);
  if (start && finish) return router.route(start, finish);
}

function packRows(plan: Plan, base: Board, rowGap: number, rotation: number, columnGap = rowGap) {
  const board = { ...base, pieces: [] as Piece[], routes: [] as Route[] };
  const used = new Set<string>();
  for (const stage of plan.stages) {
    const spec = { facility: stage.recipe.machine, recipe: stage.recipe.id, rotation };
    const size = dimensions({ ...spec, id: '', x: 0, y: 0 });
    let placed = 0;
    for (let y = 1; placed < stage.machines && y + size.height < board.height; y++) {
      for (let x = 1; placed < stage.machines && x + size.width < board.width; x++) {
        if (Array.from({ length: size.width * size.height }, (_, i) => key({
          x: x + i % size.width, y: y + Math.floor(i / size.width),
        })).some(cell => used.has(cell))) continue;
        board.pieces.push({ ...spec, id: 'm' + (board.pieces.length + 1), x, y });
        placed++;
        for (let row = y - rowGap; row < y + size.height + rowGap; row++) {
          for (let col = x - columnGap; col < x + size.width + columnGap; col++) used.add(key({x: col, y: row}));
        }
      }
    }
  }
  return board;
}

function packColumns(plan: Plan, base: Board, gap: number, origin = 2) {
  const board = { ...base, pieces: [] as Piece[], routes: [] as Route[] };
  let x = origin;
  for (const stage of plan.stages) {
    const spec = { facility: stage.recipe.machine, recipe: stage.recipe.id, rotation: 1 };
    const {width, height} = dimensions({ ...spec, id: '', x: 0, y: 0 });
    if (x + width >= board.width) break;
    for (let i = 0; i < stage.machines; i++) {
      const y = origin + i * (height + 1);
      if (y + height >= board.height) break;
      board.pieces.push({ ...spec, id: 'm' + (board.pieces.length + 1), x, y });
    }
    x += width + gap;
  }
  return board;
}

function packLayered(plan: Plan, base: Board, colGap: number, rowGap: number, mode: 'asap' | 'alap') {
  const board = { ...base, pieces: [] as Piece[], routes: [] as Route[] };
  const stages = plan.stages;
  if (!stages.length) return board;
  const depth = Array<number>(stages.length).fill(0);
  const producers = new Map<string, number[]>();
  stages.forEach((stage, i) => {
    for (const [id] of stage.recipe.outputs) {
      const list = producers.get(id) ?? [];
      list.push(i);
      producers.set(id, list);
    }
  });
  const consumers = stages.map(() => new Set<number>());
  stages.forEach((stage, j) => {
    for (const [id] of stage.recipe.inputs) {
      for (const i of producers.get(id) ?? []) {
        if (i !== j) consumers[i].add(j);
      }
    }
  });
  // A seed loop still gets routed in both directions. Use its build order for
  // column assignment so feedback cannot push the whole chain into one column.
  function reaches(from: number, to: number) {
    const visited = new Set([from]);
    for (const node of visited) {
      if (node === to) return true;
      for (const next of consumers[node]) visited.add(next);
    }
    return false;
  }
  consumers.forEach((next, i) => {
    for (const j of next) if (j < i && reaches(j, i)) next.delete(j);
  });
  for (let pass = 0; pass < stages.length; pass++) {
    let changed = false;
    for (let i = 0; i < stages.length; i++) {
      for (const j of consumers[i]) {
        if (depth[j] < depth[i] + 1) {
          depth[j] = depth[i] + 1;
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  if (mode === 'alap') {
    for (let pass = 0; pass < stages.length; pass++) {
      for (let i = stages.length - 1; i >= 0; i--) {
        if (!consumers[i].size) continue;
        const earliest = Math.min(...[...consumers[i]].map(j => depth[j]));
        if (earliest - 1 > depth[i]) depth[i] = earliest - 1;
      }
    }
  }
  const columns = new Map<number, number[]>();
  depth.forEach((d, i) => {
    const list = columns.get(d) ?? [];
    list.push(i);
    columns.set(d, list);
  });
  const ordered = [...columns.entries()].sort(([a], [b]) => a - b).map(([, column]) => column);
  const upstream = stages.map(() => [] as number[]);
  consumers.forEach((next, i) => next.forEach(j => upstream[j].push(i)));
  const vertical = Array<number>(stages.length);
  function updateVertical(column: number[]) {
    column.forEach((stage, index) => { vertical[stage] = (index + 0.5) / column.length; });
  }
  function alignColumn(column: number[], neighbors: number[], links: (stage: number) => Iterable<number>) {
    const neighborSet = new Set(neighbors);
    const barycenters = new Map(column.map(stage => {
      const connected = [...links(stage)].filter(other => neighborSet.has(other));
      return [stage, connected.length
        ? connected.reduce((sum, other) => sum + vertical[other], 0) / connected.length : vertical[stage]];
    }));
    column.sort((a, b) => barycenters.get(a)! - barycenters.get(b)!);
    updateVertical(column);
  }
  for (const column of ordered) {
    column.sort((a, b) => stages[a].machines - stages[b].machines);
    updateVertical(column);
  }
  for (let sweep = 0; sweep < 2; sweep++) {
    for (let i = 1; i < ordered.length; i++) alignColumn(ordered[i], ordered[i - 1], stage => upstream[stage]);
    for (let i = ordered.length - 2; i >= 0; i--) alignColumn(ordered[i], ordered[i + 1], stage => consumers[stage]);
  }
  let x = 1;
  for (const column of ordered) {
    const colPieces: { spec: { facility: string; recipe: string; rotation: number }; size: { width: number; height: number } }[] = [];
    for (const stageIndex of column) {
      const stage = stages[stageIndex];
      const spec = { facility: stage.recipe.machine, recipe: stage.recipe.id, rotation: 1 };
      const size = dimensions({ ...spec, id: '', x: 0, y: 0 });
      if (size.height + 2 > board.height || size.width + 2 > board.width) continue;
      const fitLimit = Math.floor(board.width / size.width) * Math.floor(board.height / size.height);
      for (let i = 0; i < Math.min(fitLimit, stage.machines); i++) colPieces.push({ spec, size });
    }
    const subCols: typeof colPieces[] = [];
    let current: typeof colPieces = [];
    let usedH = 0;
    for (const item of colPieces) {
      const nextH = current.length ? usedH + rowGap + item.size.height : item.size.height;
      if (current.length && nextH + 2 > board.height) {
        subCols.push(current);
        current = [item];
        usedH = item.size.height;
      } else {
        current.push(item);
        usedH = nextH;
      }
    }
    if (current.length) subCols.push(current);
    for (const group of subCols) {
      const totalH = group.reduce((h, g) => h + g.size.height, 0) + Math.max(0, group.length - 1) * rowGap;
      const maxColWidth = Math.max(...group.map(g => g.size.width));
      if (x + maxColWidth >= board.width) return board;
      let y = Math.max(1, Math.floor((board.height - totalH) / 2));
      for (const item of group) {
        board.pieces.push({ ...item.spec, id: 'm' + (board.pieces.length + 1), x, y });
        y += item.size.height + rowGap;
      }
      x += maxColWidth + colGap;
    }
  }
  return board;
}

// Keep terrain coordinates fixed. Relocate conflicting machines to the
// closest clear footprint in each packing candidate before routing.
function clearTerrain(board:Board){
  if(!board.blocked?.length)return;
  const {width,height}=board;
  const used=new Uint8Array(width*height);
  for(const c of board.blocked)used[c.y*width+c.x]=1;
  const placed:Piece[]=[];
  for(const p of board.pieces){
    const d=dimensions(p);
    function fits(x:number,y:number){
      for(let j=0;j<d.height;j++)for(let i=0;i<d.width;i++)if(used[(y+j)*width+x+i])return false;
      return true;
    }
    let next:Piece|undefined;
    if(fits(p.x,p.y))next=p;
    else{
      let best=Infinity;
      for(let y=0;y<=height-d.height;y++)for(let x=0;x<=width-d.width;x++){
        const score=Math.abs(x-p.x)+Math.abs(y-p.y);
        if(score<best&&fits(x,y)){best=score;next={...p,x,y}}
      }
    }
    if(!next)continue;
    for(const c of footprint(next))used[c.y*width+c.x]=1;
    placed.push(next);
  }
  board.pieces=placed;
}

export function packPlan(plan: Plan, base: Board, { reservePylonSpace = false } = {}) {
  base = { ...base, plannedFacilities: Object.fromEntries(plan.stages.map(stage => [stage.recipe.id, stage.machines])) };
  let board = packRows(plan,base,1,0);
  if (board.pieces.length > 140) {
    clearTerrain(board);
    const placed = board.pieces.length;
    if (reservePylonSpace) board = fillPylons(board).board;
    board = connectPlan(board,plan);
    return { board, skipped: plan.machines - placed };
  }
  const candidates = [
    packLayered(plan, base, 2, 1, 'asap'),
    packLayered(plan, base, 3, 2, 'alap'),
    packLayered(plan, base, 3, 1, 'asap'),
    packLayered(plan, base, 3, 1, 'alap'),
    packLayered(plan, base, 4, 2, 'asap'),
    packLayered(plan, base, 4, 2, 'alap'),
    packLayered(plan, base, 5, 2, 'asap'),
    packLayered(plan, base, 5, 2, 'alap'),
    packLayered(plan, base, 2, 1, 'alap'),
    board,
    packRows(plan,base,2,0),
    packRows(plan,base,2,1),
    packColumns(plan,base,2),
    packColumns(plan,base,3,1),
    packColumns(plan,base,4),
    ...(reservePylonSpace ? [
      packRows(plan, base, 1, 0, 2),
      packRows(plan, base, 2, 0, 1),
      packRows(plan, base, 1, 1, 2),
      packRows(plan, base, 2, 1, 1),
    ] : []),
  ];
  for(const candidate of candidates)clearTerrain(candidate);
  const placed = Math.max(...candidates.map(candidate => candidate.pieces.length));
  // Routing dominates the cost on full Core grids. Keep the placement search
  // exhaustive, then try the first distinct full-count placements.
  const routeLimit = placed >= 30 && base.width * base.height >= 3600 ? 5 : candidates.length;
  const seen = new Set<string>();
  let best: { uncovered: number; layoutScore: number; links: number; length: number } | undefined;
  for (const candidate of candidates) {
    if (candidate.pieces.length < placed) continue;
    const signature = candidate.pieces.map(p => [p.recipe, p.x, p.y, p.rotation].join(',')).join('/');
    if (seen.has(signature)) continue;
    seen.add(signature);
    const powered = reservePylonSpace ? fillPylons(candidate) : undefined;
    const uncovered = powered?.remaining ?? 0;
    if (best && uncovered > best.uncovered) continue;
    const placement = powered?.board ?? candidate;
    // Route close to the placed facilities so a single link cannot make an
    // otherwise compact stamp fill unused rows or columns of the zone.
    const compact = fitBoardBounds(placement, 2);
    const linked = compact.width <= base.width && compact.height <= base.height
      ? { ...connectPlan(compact, plan), width: base.width, height: base.height }
      : connectPlan(placement, plan);
    const transport = linked.routes.reduce((total, route) => total + (route.perMinute ?? 0), 0);
    const length = linked.routes.reduce((total, route) => total + route.cells.length, 0);
    const { width: spanW, height: spanH } = boardBounds(linked);
    // A full belt of extra throughput is worth up to 100 additional footprint tiles.
    const score = { uncovered, layoutScore: transport - spanW * spanH * 0.3, links: linked.routes.length, length };
    const improvement = !best ? 1 : best.uncovered - uncovered
      || (Math.abs(score.layoutScore - best.layoutScore) > 0.00001 ? score.layoutScore - best.layoutScore
        : score.links - best.links || best.length - length);
    if (improvement > 0) {
      board = linked;
      best = score;
    }
    if (seen.size >= routeLimit && (!reservePylonSpace || best?.uncovered === 0)) break;
  }
  return { board, skipped: plan.machines - placed };
}

type LinkJob = {
  piece: Piece;
  inputs: LinkFlow[];
  outputs: LinkFlow[];
};
type LinkFlow = { id: string; remaining: number };

function routeJobs(board: Board, jobs: LinkJob[], preserveExisting: boolean) {
  const routes: Route[] = preserveExisting ? [...board.routes] : [];
  const layout = { ...board, routes };
  const jobByPiece = new Map(jobs.map(job => [job.piece.id, job]));
  if (preserveExisting) {
    for (const route of routes) {
      if (!route.material || !route.perMinute) continue;
      const amount = route.perMinute;
      const fromJob = jobByPiece.get(route.from.piece);
      const toJob = jobByPiece.get(route.to.piece);
      if (fromJob) {
        const out = fromJob.outputs.find(o => o.id === route.material);
        if (out) out.remaining = Math.max(0, out.remaining - amount);
      }
      if (toJob) {
        const inp = toJob.inputs.find(i => i.id === route.material);
        if (inp) inp.remaining = Math.max(0, inp.remaining - amount);
      }
    }
  }
  const router = boardRouter(layout);
  const sources = new Map<string, { output: LinkFlow; port: RoutingPort; recipe?: string }[]>();
  for (const job of jobs) {
    for (const output of job.outputs) {
      if (output.remaining <= 0.00001) continue;
      const pipe = isPipe(output.id);
      const group = sources.get(output.id) ?? [];
      for (const port of router.ports.get(job.piece.id)!.outputs) {
        if (port.pipe === pipe && router.free(port)) group.push({ output, port, recipe: job.piece.recipe });
      }
      sources.set(output.id, group);
    }
  }
  const pairs: { source: RoutingPort; target: RoutingPort; output: LinkFlow; input: LinkFlow; score: number }[] = [];
  for (const job of jobs) {
    for (const input of job.inputs) {
      const available = sources.get(input.id);
      if (!available?.length || input.remaining <= 0.00001) continue;
      const pipe = isPipe(input.id);
      for (const target of router.ports.get(job.piece.id)!.inputs) {
        if (target.pipe !== pipe || !router.free(target)) continue;
        for (const { output, port: source, recipe } of available) {
          if (source.endpoint.piece === job.piece.id) continue;
          const a = source.outside, b = target.outside;
          const aligned = a.x === b.x || a.y === b.y;
          const score = distance(a, b) + (aligned ? 0 : 0.5) - (pipe ? 0.1 : 0)
            - (recipe === job.piece.recipe ? 0.05 : 0);
          pairs.push({ source, target, output, input, score });
        }
      }
    }
  }
  // A pair that fails can never open up later, since routes only add obstacles.
  pairs.sort((a, b) => a.score - b.score);
  for (const { source, target, output, input } of pairs) {
    if (input.remaining <= 0.00001 || output.remaining <= 0.00001) continue;
    const route = router.route(source, target);
    if (!route) continue;
    const amount = Math.min(laneRate(route.pipe), input.remaining, output.remaining);
    input.remaining -= amount;
    output.remaining -= amount;
    router.reserve(route);
    routes.push({ ...route, material: input.id, perMinute: amount });
  }
  return layout;
}

export function connectPlan(board: Board, plan: Plan, preserveExisting = false) {
  const stageById = new Map(plan.stages.map(stage => [stage.recipe.id, stage]));
  const pieces = board.pieces.map(piece => {
    const stage = stageById.get(piece.recipe ?? '');
    return stage ? { ...piece, cyclesPerMinute: stage.cycles / stage.machines } : piece;
  });
  const placed = { ...board, pieces };
  return routeJobs(placed, jobsFromBoard(placed), preserveExisting);
}

function jobsFromBoard(board: Board): LinkJob[] {
  return board.pieces.flatMap(piece => {
    const recipe = piece.recipe ? recipeById.get(piece.recipe) : undefined;
    const facility = facilityById.get(piece.facility);
    if (!recipe || !facility || recipe.seconds <= 0) return [];
    const cycles = piece.cyclesPerMinute ?? 60 / recipe.seconds;
    return [{ piece, inputs: recipe.inputs.map(([id, count]) => ({ id, remaining: count * cycles })),
      outputs: recipe.outputs.map(([id, count]) => ({ id, remaining: count * cycles })) }];
  });
}

export function autoRouteBoard(board: Board) {
  const jobs = jobsFromBoard(board);
  const next = routeJobs(board, jobs, true);
  return { board: next, added: next.routes.length - board.routes.length };
}

export function boardLinkSummary(board: Board) {
  const produced = new Map<string, number>();
  const consumed = new Map<string, number>();
  const jobs = jobsFromBoard(board);
  const byPiece = new Map(jobs.map(job => [job.piece.id, job]));
  for (const job of jobs) {
    for (const {id, remaining} of job.outputs) produced.set(id, (produced.get(id) ?? 0) + remaining);
    for (const {id, remaining} of job.inputs) consumed.set(id, (consumed.get(id) ?? 0) + remaining);
  }
  const routed = new Map<string, number>();
  for (const route of board.routes) {
    const id = route.material;
    if (!id || !route.perMinute || route.pipe !== isPipe(id)) continue;
    const from = byPiece.get(route.from.piece);
    const to = byPiece.get(route.to.piece);
    const output = from?.outputs.find(flow => flow.id === id);
    const input = to?.inputs.find(flow => flow.id === id);
    if ((from && !output) || (to && !input)) continue;
    const amount = Math.min(route.perMinute, output?.remaining ?? Infinity, input?.remaining ?? Infinity);
    if (output) output.remaining -= amount;
    if (input) input.remaining -= amount;
    if (output && input) routed.set(id, (routed.get(id) ?? 0) + amount);
  }
  const unroutedInternal: [string, number][] = [];
  const externalInputs: [string, number][] = [];
  const finalOutputs: [string, number][] = [];
  for (const [id, need] of consumed) {
    const made = produced.get(id) ?? 0;
    if (made > 0) {
      const internalNeeded = Math.min(made, need);
      const missing = internalNeeded - (routed.get(id) ?? 0);
      if (missing > 0.00001) unroutedInternal.push([id, missing]);
      if (need - made > 0.00001) externalInputs.push([id, need - made]);
    } else {
      externalInputs.push([id, need]);
    }
  }
  for (const [id, made] of produced) {
    const used = consumed.get(id) ?? 0;
    if (made - used > 0.00001) finalOutputs.push([id, made - used]);
  }
  const openPorts = jobs.flatMap(job => {
    const inputs = job.inputs.filter(flow => flow.remaining > 0.00001);
    const outputs = job.outputs.filter(flow => flow.remaining > 0.00001);
    return inputs.length || outputs.length ? [{ piece: job.piece, inputs, outputs }] : [];
  });
  const missingFacilities = Object.entries(board.plannedFacilities ?? {}).flatMap(([id, count]) => {
    const missing = count - jobs.filter(job => job.piece.recipe === id).length;
    return missing > 0 ? [{ recipe: recipeById.get(id)!, count: missing }] : [];
  });
  return { routedCount: board.routes.length, unroutedInternal, externalInputs, finalOutputs, openPorts, missingFacilities };
}

export function boardZoneCheck(board: Board, externalInputs = boardLinkSummary(board).externalInputs) {
  const spec = zoneSpec(board.zone, board.region);
  const rates = new Map(externalInputs);
  const utilities = zoneUtilities.flatMap(({ item, machine, capacity, need }) => {
    const rate = rates.get(item);
    if (!rate) return [];
    return [{ item, rate, machine, count: Math.ceil(rate / capacity - 1e-9),
      availableInZone: zoneMeetsNeeds(spec, { [need]: true }) }];
  });
  return { spec, exceedsGrid: board.width > spec.gridWidth || board.height > spec.gridHeight, utilities };
}

function boardBounds(board: Board): Bounds {
  let bounds: Bounds | undefined;
  for (const piece of board.pieces) bounds = extendBounds(bounds, { ...piece, ...dimensions(piece) });
  for (const route of board.routes) {
    for (const cell of route.cells) bounds = extendBounds(bounds, { ...cell, width: 1, height: 1 });
  }
  return bounds ?? { x: 0, y: 0, width: 0, height: 0 };
}

export function fitBoardBounds(board: Board, margin = 2): Board {
  if (board.blocked?.length||(!board.pieces.length && !board.routes.length)) return board;
  const { x: minX, y: minY, width: spanW, height: spanH } = boardBounds(board);
  const cap=zoneSpec(board.zone,board.region);
  const width = Math.max(spanW,Math.min(cap.gridWidth, Math.max(8, spanW + margin * 2)));
  const height = Math.max(spanH,Math.min(cap.gridHeight, Math.max(8, spanH + margin * 2)));
  const dx = Math.max(0, Math.floor((width - spanW) / 2)) - minX;
  const dy = Math.max(0, Math.floor((height - spanH) / 2)) - minY;
  if (width === board.width && height === board.height && dx === 0 && dy === 0) return board;
  return {
    ...board,
    width,
    height,
    pieces: board.pieces.map(p => ({ ...p, x: p.x + dx, y: p.y + dy })),
    routes: board.routes.map(r => ({ ...r, cells: r.cells.map(c => ({ x: c.x + dx, y: c.y + dy })) })),
  };
}

const POWER_RADII: Record<string, number> = {
  ...intelligence.pylons,
  sp_hub_1: 5,
  sp_sub_hub_1: 5,
  sp_hub_2: 5,
};

type Bounds = Point & { width: number; height: number };

function extendBounds(bounds: Bounds | undefined, next: Bounds): Bounds {
  if (!bounds) return { x: next.x, y: next.y, width: next.width, height: next.height };
  const x = Math.min(bounds.x, next.x);
  const y = Math.min(bounds.y, next.y);
  return {
    x, y,
    width: Math.max(bounds.x + bounds.width, next.x + next.width) - x,
    height: Math.max(bounds.y + bounds.height, next.y + next.height) - y,
  };
}

function powerBounds({ x, y, width, height }: Bounds, radius: number): Bounds {
  return { x: x - radius, y: y - radius, width: width + radius * 2, height: height + radius * 2 };
}

function overlaps(a: Bounds, b: Bounds) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

export type ModuleCutOptions = { maxWidth?: number; maxHeight?: number; maxFacilities?: number; targetModules?: number };
export type ModuleStitch = Route & { fromModule: number; toModule: number };
export type BlueprintModule = {
  index: number;
  name: string;
  origin: Point;
  board: Board;
  power: number;
  incomingStitches: ModuleStitch[];
  outgoingStitches: ModuleStitch[];
};
export type ModularBlueprintPack = {
  master: Board;
  modules: BlueprintModule[];
  stitches: ModuleStitch[];
  detours: { module: number; route: Route }[];
  recoveredDetours: { module: number; route: Route }[];
  footprintTiles: number;
  zoneAreaRatio: number;
};

type ModulePiece = { piece: Piece; bounds: Bounds; edges: { piece: ModulePiece; weight: number }[] };
type ModuleCluster = { pieces: ModulePiece[]; bounds: Bounds };
type ModuleLimits = Required<Pick<ModuleCutOptions, 'maxWidth' | 'maxHeight' | 'maxFacilities'>>;

function cutCluster(cluster: ModuleCluster, limits: ModuleLimits): [ModuleCluster, ModuleCluster] {
  const { maxWidth, maxHeight, maxFacilities } = limits;
  function overflow({ width, height }: Bounds, count: number) {
    return Math.max(0, width - maxWidth) * maxHeight + Math.max(0, height - maxHeight) * maxWidth
      + Math.max(0, count - maxFacilities) * (maxWidth * maxHeight / maxFacilities);
  }
  const members = new Set(cluster.pieces);
  let best: { ordered: ModulePiece[]; split: number; left: Bounds; right: Bounds } | undefined;
  let bestScore = Infinity;
  const center = (bounds: Bounds, axis: 'x' | 'y') => bounds[axis] + (axis === 'x' ? bounds.width : bounds.height) / 2;
  for (const axis of ['x', 'y'] as const) {
    const other = axis === 'x' ? 'y' : 'x';
    const ordered = [...cluster.pieces].sort((a, b) => center(a.bounds, axis) - center(b.bounds, axis)
      || center(a.bounds, other) - center(b.bounds, other));
    const suffix: Bounds[] = [];
    for (let i = ordered.length - 1; i >= 0; i--) suffix[i] = extendBounds(suffix[i + 1], ordered[i].bounds);
    const left = new Set<ModulePiece>();
    let leftBounds: Bounds | undefined;
    let cutWeight = 0;
    for (let i = 1; i < ordered.length; i++) {
      const added = ordered[i - 1];
      left.add(added);
      leftBounds = extendBounds(leftBounds, added.bounds);
      for (const edge of added.edges) {
        if (members.has(edge.piece)) cutWeight += left.has(edge.piece) ? -edge.weight : edge.weight;
      }
      const rightBounds = suffix[i], rightCount = ordered.length - i;
      const overlapWidth = Math.min(leftBounds.x + leftBounds.width, rightBounds.x + rightBounds.width) - Math.max(leftBounds.x, rightBounds.x);
      const overlapHeight = Math.min(leftBounds.y + leftBounds.height, rightBounds.y + rightBounds.height) - Math.max(leftBounds.y, rightBounds.y);
      const overlapArea = Math.max(0, overlapWidth) * Math.max(0, overlapHeight);
      const leftOverflow = overflow(leftBounds, i), rightOverflow = overflow(rightBounds, rightCount);
      const sizeViolationPenalty = 20 * (leftOverflow + rightOverflow + Math.max(leftOverflow, rightOverflow));
      const score = cutWeight + overlapArea * 500 + sizeViolationPenalty + Math.abs(i - rightCount) * 0.5;
      if (score < bestScore) {
        bestScore = score;
        best = { ordered, split: i, left: leftBounds, right: rightBounds };
      }
    }
  }
  // Both axis sweeps always consider a nonempty partition of a splittable cluster.
  const { ordered, split, left, right } = best!;
  return [{ pieces: ordered.slice(0, split), bounds: left }, { pieces: ordered.slice(split), bounds: right }];
}

function moduleName(pieces: Piece[], index: number) {
  const recipes = pieces.flatMap(piece => recipeById.get(piece.recipe ?? '') ?? []);
  const localInputs = new Set(recipes.flatMap(recipe => recipe.inputs.map(([id]) => id)));
  const outputs = recipes.flatMap(recipe => recipe.outputs.map(([id]) => id));
  const finalOutputs = outputs.filter(id => !localInputs.has(id));
  const names = (finalOutputs.length ? finalOutputs : outputs).map(itemName);
  const counts = new Map<string, number>();
  for (const name of names.length ? names : pieces.filter(piece => !POWER_RADII[piece.facility])
    .map(piece => facilityName(piece.facility))) {
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const dominant = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([name]) => name);
  return 'Module ' + index + ' · ' + (dominant.join(' & ') || 'Power & Utility');
}

export function splitBoardIntoModules(board: Board, options: ModuleCutOptions = {}): ModularBlueprintPack {
  const { width, height } = boardBounds(board);
  const spec = zoneSpec(board.zone, board.region);
  const footprintTiles = width * height;
  const pack: ModularBlueprintPack = {
    master: board, modules: [], stitches: [], detours: [], recoveredDetours: [],
    footprintTiles, zoneAreaRatio: footprintTiles / (spec.gridWidth * spec.gridHeight),
  };
  if (!board.pieces.length) return pack;

  const clamp = (value: number, fallback: number, min: number, max: number) =>
    Number.isNaN(value) ? fallback : Math.max(min, Math.min(max, Math.round(value)));
  const limits = {
    maxWidth: clamp(options.maxWidth ?? 26, 26, 12, 50),
    maxHeight: clamp(options.maxHeight ?? 26, 26, 12, 50),
    maxFacilities: clamp(options.maxFacilities ?? 24, 24, 4, 160),
  };
  const target = clamp(options.targetModules ?? 1, 1, 1, 12);
  const pieces = board.pieces.map((piece): ModulePiece => ({ piece, bounds: { ...piece, ...dimensions(piece) }, edges: [] }));
  const byId = new Map(pieces.map(entry => [entry.piece.id, entry]));
  for (const route of board.routes) {
    const from = byId.get(route.from.piece), to = byId.get(route.to.piece);
    if (!from || !to || from === to) continue;
    const weight = route.perMinute ?? (laneRate(route.pipe));
    from.edges.push({ piece: to, weight });
    to.edges.push({ piece: from, weight });
  }
  const bounds = pieces.reduce<Bounds | undefined>((current, entry) => extendBounds(current, entry.bounds), undefined)!;
  const clusters = [{ pieces, bounds }];
  while (true) {
    let index = clusters.findIndex(({ pieces, bounds }) => pieces.length > 1
      && (pieces.length > limits.maxFacilities || bounds.width > limits.maxWidth || bounds.height > limits.maxHeight));
    if (index < 0 && clusters.length < target) {
      let largest = 3;
      clusters.forEach(({ pieces }, i) => {
        if (pieces.length > largest) {
          index = i;
          largest = pieces.length;
        }
      });
    }
    if (index < 0) break;
    clusters.splice(index, 1, ...cutCluster(clusters[index], limits));
  }
  clusters.sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y);

  const membership = new Map<string, BlueprintModule>();
  const plannedRemaining = new Map(Object.entries(board.plannedFacilities ?? {}));
  const unplaced = new Map(plannedRemaining);
  for (const piece of board.pieces) {
    if (piece.recipe && unplaced.has(piece.recipe)) unplaced.set(piece.recipe, unplaced.get(piece.recipe)! - 1);
  }
  clusters.forEach(({ pieces, bounds: { x, y, width, height } }, i) => {
    const index = i + 1;
    const shift = (point: Point) => ({ x: point.x - x + 1, y: point.y - y + 1 });
    const placed = pieces.map(({ piece }) => ({ ...piece, ...shift(piece) }));
    const standalone: Board = {
      zone: board.zone, region: board.region, pieces: placed, routes: [],
      width: Math.max(8, Math.min(maxBoardSize, width + 2)),
      height: Math.max(8, Math.min(maxBoardSize, height + 2)),
    };
    if (board.plannedFacilities) {
      const counts = new Map<string, number>();
      for (const { recipe } of placed) {
        if (recipe && board.plannedFacilities[recipe]) counts.set(recipe, (counts.get(recipe) ?? 0) + 1);
      }
      // Assign unfinished facilities once, to the first module already building that recipe.
      for (const [recipe, count] of counts) {
        const remaining = plannedRemaining.get(recipe)!;
        const assigned = Math.min(remaining, count + Math.max(0, unplaced.get(recipe) ?? 0));
        if (assigned > 0) counts.set(recipe, assigned);
        else counts.delete(recipe);
        plannedRemaining.set(recipe, remaining - assigned);
        unplaced.delete(recipe);
      }
      standalone.plannedFacilities = Object.fromEntries(counts);
    }
    const module: BlueprintModule = {
      index, name: moduleName(placed, index), origin: { x, y }, board: standalone,
      power: placed.reduce((total, piece) => total + facilityById.get(piece.facility)!.power, 0),
      incomingStitches: [], outgoingStitches: [],
    };
    pack.modules.push(module);
    for (const piece of placed) membership.set(piece.id, module);
  });

  const outsideModules: ModularBlueprintPack['detours'] = [];
  for (const route of board.routes) {
    const from = membership.get(route.from.piece), to = membership.get(route.to.piece);
    if (!from || !to) continue;
    if (from !== to) {
      const stitch = { ...route, fromModule: from.index, toModule: to.index };
      pack.stitches.push(stitch);
      from.outgoingStitches.push(stitch);
      to.incomingStitches.push(stitch);
    } else {
      const { x, y, width, height } = clusters[from.index - 1].bounds;
      if (route.cells.every(cell => cell.x >= x && cell.y >= y && cell.x < x + width && cell.y < y + height)) {
        from.board.routes.push({ ...route, cells: route.cells.map(cell => ({ x: cell.x - x + 1, y: cell.y - y + 1 })) });
      } else {
        outsideModules.push({ module: from.index, route });
      }
    }
  }
  // Keep the routes already inside each stamp before trying to recover its detours.
  for (const detour of outsideModules) {
    const standalone = pack.modules[detour.module - 1].board;
    const { route } = detour;
    const recovered = routePorts(standalone, route.from, route.to);
    if (recovered) {
      standalone.routes.push({ ...route, cells: recovered.cells });
      pack.recoveredDetours.push(detour);
    } else {
      pack.detours.push(detour);
    }
  }
  return pack;
}

export function masterAssemblyGuide(pack: ModularBlueprintPack): string {
  const { master, modules, stitches, detours, recoveredDetours, footprintTiles, zoneAreaRatio } = pack;
  const { spec, utilities } = boardZoneCheck(master);
  const { x, y, width, height } = boardBounds(master);
  const totalPower = modules.reduce((total, module) => total + module.power, 0);
  const spaceSaved = (1 - zoneAreaRatio) * 100;
  const masterBridges = bridgeLines(master);
  const moduleBridges = modules.flatMap(module => bridgeLines(module.board)
    .map(line => 'Module ' + module.index + ' · ' + line));
  const connection = (route: Route, from: number, to: number) =>
    'Module ' + from + ' [' + route.from.piece + ':' + route.from.port + '] → Module ' + to + ' ['
    + route.to.piece + ':' + route.to.port + '] · ' + (route.material ? itemName(route.material) : route.pipe ? 'Pipe' : 'Belt')
    + (route.perMinute === undefined ? ' · rate unspecified' : ' ' + rate(route.perMinute) + '/min');
  const masterPath = ({ module, route }: ModularBlueprintPack['detours'][number]) => connection(route, module, module)
    + ' · ' + route.cells.map(({ x, y }) => '(' + (x + 1) + ', ' + (y + 1) + ')').join(' → ');
  return [
    'TALOS FOUNDRY · MASTER ASSEMBLY GUIDE',
    master.region + ' / ' + master.zone,
    width + ' × ' + height + ' footprint (' + footprintTiles + ' tiles) / ' + spec.gridWidth + ' × ' + spec.gridHeight
      + ' zone cap · ' + rate(spaceSaved) + '% space saved',
    master.pieces.length + ' facilities · ' + rate(totalPower) + ' W facility draw',
    ...(x + width > spec.gridWidth || y + height > spec.gridHeight ? ['The master placement extends beyond the zone grid.'] : []),
    '', 'On-site utilities',
    ...(utilities.length ? utilities.map(utility => {
      const flow = rate(utility.rate) + '/min ' + itemName(utility.item);
      return utility.availableInZone ? flow + ' uses ' + utility.count + ' × ' + facilityName(utility.machine) : flow + ' needs an external supply.';
    }) : ['No on-site utilities required by the placed recipes.']),
    '', 'Module Stamp Order',
    'Use 1-based master-grid coordinates. Align the upper-left facility bounds of each stamp, inside its one-tile border.',
    'Module | Stamp position | Board size | Facilities | Power | Internal routes',
    '--- | --- | --- | ---: | ---: | ---:',
    ...modules.map(module => module.name + ' | Stamp at (' + (module.origin.x + 1) + ', ' + (module.origin.y + 1) + ') | '
      + module.board.width + ' × ' + module.board.height + ' | ' + module.board.pieces.length + ' | '
      + rate(module.power) + ' W | ' + module.board.routes.length),
    ...(masterBridges.length ? ['', 'Master Grid Bridges', ...masterBridges] : []),
    ...(moduleBridges.length ? ['', 'Module Bridges (local grid coordinates)', ...moduleBridges] : []),
    '', 'Inter-Module Stitch Connections',
    ...(stitches.length ? stitches.map(stitch => connection(stitch, stitch.fromModule, stitch.toModule)) : ['No inter-module connections.']),
    ...(detours.length ? ['', 'Module Detours to Reconnect on the Master Grid', ...detours.map(masterPath)] : []),
    ...(recoveredDetours.length ? ['', 'Standalone Reroutes on the Master Grid',
      'For the exact master layout, leave these routes out of the stamps and reconnect them at the coordinates below.',
      ...recoveredDetours.map(masterPath)] : []),
  ].join('\n');
}

export function powerCoverage(board: Board) {
  const providers = board.pieces.flatMap(piece => {
    const radius = POWER_RADII[piece.facility];
    if (!radius) return [];
    return [{ piece, ...powerBounds({ ...piece, ...dimensions(piece) }, radius) }];
  });
  const uncoveredIds = new Set<string>();
  let totalPower = 0;
  for (const piece of board.pieces) {
    const power = facilityById.get(piece.facility)?.power ?? 0;
    totalPower += power;
    if (power <= 0) continue;
    const bounds = { ...piece, ...dimensions(piece) };
    const covered = providers.some(rect => overlaps(bounds, rect));
    if (!covered) uncoveredIds.add(piece.id);
  }
  return { providers, uncoveredIds, totalPower };
}

export function autoPlacePylons(board: Board): { board: Board; added: number; remaining: number } {
  let current = board;
  let { uncoveredIds } = powerCoverage(current);
  if (!uncoveredIds.size) return { board, added: 0, remaining: 0 };

  const facility = board.region === 'Wuling' && facilityById.has('power_diffuser_2') ? 'power_diffuser_2' : 'power_diffuser_1';
  const { width, height } = facilityById.get(facility)!;
  const radius = POWER_RADII[facility];
  const reserved = new Set(board.pieces.flatMap(piece => [
    ...footprint(piece).map(key),
    ...facilityById.get(piece.facility)!.ports.map(port => key(portPoint(piece, port).outside)),
  ]));
  for(const cell of board.blocked??[])reserved.add(key(cell));
  for (const route of board.routes) for (const cell of route.cells) reserved.add(key(cell));
  const ids = new Set(board.pieces.map(piece => piece.id));
  let added = 0;

  while (added < 16 && uncoveredIds.size) {
    const uncovered = current.pieces.filter(piece => uncoveredIds.has(piece.id))
      .map(piece => ({ ...piece, ...dimensions(piece) }));
    let id = 'pylon-' + crypto.randomUUID().slice(0, 8);
    while (ids.has(id)) id = 'pylon-' + crypto.randomUUID().slice(0, 8);

    let best: { piece: Piece; count: number; distance: number } | undefined;
    for (let y = 0; y <= board.height - height; y++) {
      for (let x = 0; x <= board.width - width; x++) {
        const area = powerBounds({ x, y, width, height }, radius);
        let count = 0, centerX = 0, centerY = 0;
        for (const bounds of uncovered) {
          if (!overlaps(bounds, area)) continue;
          count++;
          centerX += bounds.x + bounds.width / 2;
          centerY += bounds.y + bounds.height / 2;
        }
        if (!count || (best && count < best.count)) continue;
        // Equal coverage counts let us compare distances without rounding the average center.
        const separation = distance({ x: (x + width / 2) * count, y: (y + height / 2) * count }, { x: centerX, y: centerY });
        // Row-major order keeps the earliest y and x when coverage and distance tie.
        if (best && count === best.count && separation >= best.distance) continue;
        const piece: Piece = { id, facility, x, y, rotation: 0, recipe: undefined };
        if (footprint(piece).some(cell => reserved.has(key(cell)))) continue;
        best = { piece, count, distance: separation };
      }
    }
    if (!best) break;
    current = { ...current, pieces: [...current.pieces, best.piece] };
    for (const cell of footprint(best.piece)) reserved.add(key(cell));
    ids.add(id);
    added++;
    ({ uncoveredIds } = powerCoverage(current));
  }

  return { board: current, added, remaining: uncoveredIds.size };
}

function fillPylons(board: Board) {
  let result = autoPlacePylons(board);
  while (result.remaining) {
    const next = autoPlacePylons(result.board);
    if (!next.added) break;
    result = { ...next, added: result.added + next.added };
  }
  return result;
}

export function powerModularLayout(board: Board) {
  const result = fillPylons(board);
  if (!result.remaining || !board.routes.length) return result;

  // Fit the remaining pylons before routing, then keep every link that still fits.
  const extra = fillPylons({ ...result.board, routes: [] });
  if (!extra.added) return result;
  const pylonTiles = new Set(extra.board.pieces.slice(result.board.pieces.length).flatMap(piece => footprint(piece).map(key)));
  const routes = board.routes.filter(route => !route.cells.some(cell => pylonTiles.has(key(cell))));
  return {
    board: autoRouteBoard({ ...extra.board, routes }).board,
    added: result.added + extra.added, remaining: extra.remaining,
  };
}

function distance(a: Point, b: Point) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

export function buildSheet(board: Board) {
  const bill = constructionBill(board);
  const coverage = powerCoverage(board);
  const summary = boardLinkSummary(board);
  const zone = boardZoneCheck(board, summary.externalInputs);
  const flowLines = (flows: Flow[]) => flows.map(([id, n]) => rate(n) + '/min ' + itemName(id));
  const lines = ['TALOS FOUNDRY · AIC BUILD SHEET', board.region + ' / ' + board.zone,
    board.width + ' × ' + board.height + ' tiles · 1-based coordinates from the upper left',
    ...(board.blocked?.length?['Keep clear (column,row): '+board.blocked.map(c=>(c.x+1)+','+(c.y+1)).join(' ')]:[]),
    ...(zone.exceedsGrid ? ['Layout exceeds the ' + zone.spec.gridWidth + ' × ' + zone.spec.gridHeight
      + ' grid at ' + zone.spec.name + '. Fit or split the layout before building.'] : []),
    ...zone.utilities.map(utility => {
      const feed = rate(utility.rate) + '/min ' + itemName(utility.item);
      if (utility.availableInZone) return 'Local utility: ' + feed + ' uses ' + utility.count + ' × ' + facilityName(utility.machine) + '.';
      return zone.spec.name + ' has no local source for ' + feed + '. '
        + (utility.item === 'item_liquid_water' ? 'Pipe in Clean Water or supply Bottled Water.' : 'Bring an external supply.');
    }),
    '',
    'BRING FOR PLACED FACILITIES',
    ...bill.facilities.map(([id, n]) => n + ' × ' + facilityName(id)),
    ...bill.materials.map(([id, n]) => n + ' × ' + itemName(id)),
    ...bill.unknown.map(([id, n]) => 'Check construction cost for ' + n + ' × ' + facilityName(id)),
    bill.belts + ' placed belt tiles · ' + bill.pipes + ' placed pipe tiles',
    coverage.totalPower + ' W facility draw · ' + coverage.uncoveredIds.size + ' facilities outside power coverage',
    ...summary.missingFacilities.map(({recipe, count}) => 'Still to place for original plan: ' + count + ' × ' + facilityName(recipe.machine) + ' for ' + recipe.outputs.map(([id]) => itemName(id)).join(' + ')),
    '', 'PLACEMENT',
    ...board.pieces.map((piece, index) => {
      const recipe = recipeById.get(piece.recipe ?? '');
      const mode = recipe && recipeMeta[recipe.id]?.mode;
      const formula = recipe ? ' · ' + recipe.outputs.map(([id]) => itemName(id)).join(' + ') + (mode && mode!=='normal' ? ' · '+mode+' mode' : '') : '';
      return (index + 1) + '. ' + piece.id + ' · ' + facilityName(piece.facility) + ' @ ' + (piece.x + 1) + ',' + (piece.y + 1)
        + ' · ' + piece.rotation * 90 + '°' + formula
        + (recipe ? ' · ' + rate(piece.cyclesPerMinute ?? 60 / recipe.seconds) + ' cycles/min' : '')
        + (coverage.uncoveredIds.has(piece.id) ? ' · needs power coverage' : '');
    }),
    '', 'ROUTES (output → input)',
    ...board.routes.map(route => (route.pipe ? 'Pipe ' : 'Belt ') + route.from.piece + ':' + route.from.port + ' → ' +
      route.to.piece + ':' + route.to.port +
      (route.material ? ' · ' + itemName(route.material) + (route.perMinute ? ' ' + rate(route.perMinute) + '/min' : '') : '') +
      ' · ' + route.cells.map(cell => (cell.x + 1) + ',' + (cell.y + 1)).join(' → ')),
    ...bridgeLines(board),
    '', 'MATERIAL BALANCE FOR PLACED FACILITIES',
    ...flowLines(summary.externalInputs).map(line => 'Supply ' + line),
    ...flowLines(summary.finalOutputs).map(line => 'Collect ' + line),
    ...flowLines(summary.unroutedInternal).map(line => 'Needs an internal connection: ' + line),
    ...summary.openPorts.flatMap(({piece, inputs, outputs}) => [
      ...inputs.map(flow => piece.id + ' needs ' + rate(flow.remaining) + '/min ' + itemName(flow.id)),
      ...outputs.map(flow => piece.id + ' has ' + rate(flow.remaining) + '/min ' + itemName(flow.id) + ' to route or collect'),
    ]),
    '', 'Check placement, power coverage and throughput in-game. Select the constructed layout in AIC mode and use Share Blueprint to obtain its game code.'];
  return lines.join('\n');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isInt(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= minimum && value <= maximum;
}

function readEndpoint(value: unknown): Endpoint {
  if (!isRecord(value) || typeof value.piece !== 'string' || !isInt(value.port, 0, 200)) throw new Error('Invalid route endpoint.');
  return { piece: value.piece, port: value.port };
}

function validateRouteCells(board: Board, router: ReturnType<typeof boardRouter>, rawCells: unknown,
  start: RoutingPort, finish: RoutingPort): Route | undefined {
  if (!Array.isArray(rawCells) || !rawCells.length || rawCells.length > board.width * board.height) return;
  const occupied = router.occupancy(start.pipe);
  const seen = new Set<number>();
  const cells: Point[] = [];
  let continuous = true;
  for (const raw of rawCells) {
    if (!isRecord(raw) || !isInt(raw.x, 0, board.width - 1) || !isInt(raw.y, 0, board.height - 1)) return;
    const pt = { x: raw.x, y: raw.y };
    const tile = router.tileAt(pt);
    if (seen.has(tile) || (cells.length && distance(cells[cells.length - 1], pt) !== 1)) continuous = false;
    seen.add(tile);
    cells.push(pt);
  }
  for (const [index, cell] of cells.entries()) {
    const tile = router.tileAt(cell);
    if (occupied[tile] !== OPEN && (router.portMouths[tile] || !orthogonal(occupied[tile], routeCellState(cells, index)))) {
      throw new Error('An imported route overlaps a facility or an incompatible transport tile.');
    }
  }
  if (!continuous || router.tileAt(cells[0]) !== start.tile || router.tileAt(cells[cells.length - 1]) !== finish.tile) return;
  return { from: start.endpoint, to: finish.endpoint, pipe: start.pipe, cells };
}

export function readBoard(value: unknown, strict = false): Board {
  if (!isRecord(value) || !isInt(value.width, 8, maxBoardSize) || !isInt(value.height, 8, maxBoardSize)
    || (value.region !== 'Valley IV' && value.region !== 'Wuling') || typeof value.zone !== 'string'
    || !Array.isArray(value.pieces) || !Array.isArray(value.routes) || value.pieces.length > 2500 || value.routes.length > 2500) {
    throw new Error('This file is not a Talos Foundry layout.');
  }
  const zone=canonicalSite(value.zone);
  if(strict && !zoneList.some(s=>s.name===zone && s.region===value.region)) throw new Error('Unknown AIC area for this region.');
  const board: Board = { width: value.width, height: value.height, region: value.region, zone, pieces: [], routes: [] };
  if(value.scenario!==undefined)board.scenario=readScenario(value.scenario);
  if(value.feedCaps!==undefined){
    if(!isRecord(value.feedCaps)||Object.entries(value.feedCaps).some(([id,n])=>!itemById.has(id)||typeof n!=='number'||!Number.isFinite(n)||n<0))throw Error('Invalid supply budget.');
    board.feedCaps=Object.fromEntries(Object.entries(value.feedCaps)) as Record<string,number>;
  }
  if(value.blocked!==undefined){
    if(!Array.isArray(value.blocked)||value.blocked.length>board.width*board.height)throw Error('Invalid terrain.');
    board.blocked=value.blocked.map(c=>{
      if(!isRecord(c)||!isInt(c.x,0,board.width-1)||!isInt(c.y,0,board.height-1))throw Error('Terrain is outside the layout.');
      return {x:c.x,y:c.y};
    });
    if(new Set(board.blocked.map(key)).size!==board.blocked.length)throw Error('Duplicate terrain cells.');
  }
  if (isRecord(value.plannedFacilities)) board.plannedFacilities = Object.fromEntries(Object.entries(value.plannedFacilities)
    .filter((entry): entry is [string, number] => recipeById.has(entry[0]) && typeof entry[1] === 'number' && Number.isSafeInteger(entry[1]) && entry[1] > 0));
  if(strict&&value.plannedFacilities!==undefined&&(!isRecord(value.plannedFacilities)||
    Object.keys(value.plannedFacilities).length!==Object.keys(board.plannedFacilities??{}).length))throw Error('Invalid planned facility counts.');
  for (const piece of value.pieces) {
    if (!isRecord(piece) || typeof piece.id !== 'string' || !piece.id.trim() || typeof piece.facility !== 'string'
      || !isInt(piece.x, 0, board.width - 1) || !isInt(piece.y, 0, board.height - 1)
      || !isInt(piece.rotation, 0, 3)) throw new Error('Invalid facility in the layout.');
    const recipe = typeof piece.recipe === 'string' ? recipeById.get(piece.recipe) : undefined;
    if (piece.recipe && (!recipe || recipe.machine !== piece.facility)) throw new Error('Invalid facility formula.');
    const restored: Piece = { id: piece.id, facility: piece.facility, x: piece.x, y: piece.y, rotation: piece.rotation, recipe: recipe?.id };
    if (piece.cyclesPerMinute !== undefined) {
      if (!recipe || typeof piece.cyclesPerMinute !== 'number' || !Number.isFinite(piece.cyclesPerMinute)
        || piece.cyclesPerMinute < 0 || piece.cyclesPerMinute > 60 / recipe.seconds + 0.00001) throw new Error('Invalid planned facility rate.');
      restored.cyclesPerMinute = piece.cyclesPerMinute;
    }
    if (board.pieces.some(existing => existing.id === restored.id) || !legalPlacement(board, restored)) throw new Error('An imported facility overlaps or falls outside the layout.');
    board.pieces.push(restored);
  }
  if((strict||board.width>70||board.height>70)&&boardZoneCheck(board,[]).exceedsGrid) throw new Error('This layout exceeds the area grid. Check its location and dimensions.');
  const router = boardRouter(board);
  for (const route of value.routes) {
    if (!isRecord(route)) throw new Error('Invalid route.');
    const from = readEndpoint(route.from), to = readEndpoint(route.to);
    const start = router.ports.get(from.piece)?.outputs.find(port => port.endpoint.port === from.port);
    const finish = router.ports.get(to.piece)?.inputs.find(port => port.endpoint.port === to.port);
    const checked = start && finish && start.pipe === finish.pipe && from.piece !== to.piece
      && router.free(start) && router.free(finish)
      ? validateRouteCells(board, router, route.cells, start, finish) ?? (strict ? undefined : router.route(start, finish)) : undefined;
    if (!checked) throw new Error('An imported route cannot connect its ports.');
    const material = typeof route.material === 'string' ? route.material : undefined;
    const perMinute = typeof route.perMinute === 'number' && route.perMinute > 0 && route.perMinute <= laneRate(checked.pipe) ? route.perMinute : undefined;
    if(strict){
      if(route.pipe!==checked.pipe || (route.perMinute!==undefined && (!perMinute || !material))) throw new Error('Invalid route type or lane rate.');
      if(route.material!==undefined){
        if(!material || !itemById.has(material) || checked.pipe!==isPipe(material)) throw new Error('Unknown or incompatible route material.');
        for(const [endpoint,field] of [[from,'outputs'],[to,'inputs']] as const){
          const id=board.pieces.find(p=>p.id===endpoint.piece)?.recipe;
          if(id && !recipeById.get(id)?.[field].some(([m])=>m===material)) throw new Error('Route material does not match its endpoint formula.');
        }
      }
    }
    const restored = { ...checked, material, perMinute };
    board.routes.push(restored);
    router.reserve(restored);
  }
  return board;
}
