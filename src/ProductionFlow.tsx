import { useState } from 'react';
import { ArrowUpRight, ChevronDown, CircuitBoard, Package, Zap } from 'lucide-react';
import { canBuild, facilityById, facilityName, isArrayRecord, itemById, itemName, rate, recipes, zoneSpec, type Region } from './catalog';
import type { Goal, Plan, Stage } from './engine';
import { defaultProfile, missingRecipeTech, recipeMeta, researchSet, type Profile } from './systems';
import { FacilityArt, MaterialArt } from './ui';

type Node = {
  item: string;
  depth: number;
  lane: number;
  feed: number;
  target: number;
  stages: Stage[];
};
type Edge = { from: string; to: string; feedback: boolean };
type Positioned = Node & { x: number; y: number; width: number; height: number };

export function productionDiagram(plan: Plan, goals: Goal[]) {
  const nodes = new Map<string,Node>();
  const links = new Map<string, Edge>();
  function ensure(item: string) {
    const existing = nodes.get(item);
    if (existing) return existing;
    const node = { item, depth: 0, lane: -1, feed: 0, target: 0, stages: [] };
    nodes.set(item,node);
    return node;
  }

  plan.feed.forEach(([id,amount])=>{ensure(id).feed+=amount;});
  for (const stage of plan.stages) {
    for (const [id] of stage.recipe.outputs) ensure(id).stages.push(stage);
    for (const [id] of stage.recipe.inputs) ensure(id);
  }
  for (const goal of goals) ensure(goal.item).target+=goal.amount;
  for (const stage of plan.stages) {
    for (const [source] of stage.recipe.inputs) {
      for (const [target] of stage.recipe.outputs) {
        if (source!==target) links.set(source+'>'+target,{from:source,to:target,feedback:false});
      }
    }
  }
  const pending = new Set(nodes.keys());
  const parents = new Map<string, Edge[]>();
  for (const edge of links.values()) {
    const connected = parents.get(edge.to) ?? [];
    connected.push(edge);
    parents.set(edge.to,connected);
  }
  let lanes = 0;
  const used = new Map<number,Set<number>>();
  while (pending.size) {
    const ready = [...pending].filter(item=>(parents.get(item)??[]).every(link=>!pending.has(link.from)));
    if (!ready.length) {
      const [root] = pending;
      for (const link of parents.get(root) ?? []) if (pending.has(link.from)) link.feedback = true;
      ready.push(root);
    }
    for (const item of ready) {
      const node = nodes.get(item)!;
      const sources = (parents.get(item)??[]).filter(link=>!link.feedback).map(link=>nodes.get(link.from)!);
      node.depth = sources.length ? Math.max(...sources.map(source=>source.depth))+1 : 0;
      node.lane = sources.length ? sources.reduce((total,source)=>total+source.lane,0)/sources.length : lanes++;
      const occupied = used.get(node.depth) ?? new Set<number>();
      while ([...occupied].some(lane=>Math.abs(lane-node.lane)<0.8)) node.lane+=1;
      occupied.add(node.lane);
      used.set(node.depth,occupied);
      pending.delete(item);
    }
  }
  const columns = Math.max(1,...[...nodes.values()].map(node=>node.depth+1));
  const maxLane = Math.max(0,...[...nodes.values()].map(node=>node.lane));
  const width = Math.max(960,columns*238+48);
  const height = Math.max(336,Math.ceil(maxLane+1)*124);
  const positions = new Map<string,Positioned>();
  for (const node of nodes.values()) {
    const single = columns===1;
    const cardWidth = node.target ? 218 : 196;
    const jumpsColumn = [...links.values()].some(link=>!link.feedback && link.from===node.item && (nodes.get(link.to)?.depth ?? 0)-node.depth>1);
    const fourColumn = [32,250+(jumpsColumn?34:0),488,width-252];
    const x = single ? (width-cardWidth)/2 : columns===4 ? fourColumn[node.depth] : 30+(width-268)*node.depth/(columns-1);
    const step = height/(Math.ceil(maxLane)+1);
    const y = maxLane>0 && maxLane<=1 ? 92+node.lane*142 : (node.lane+.5)*step;
    positions.set(node.item, { ...node,x,y,width:cardWidth,height:node.target?108:82 });
  }
  return { positions, edges:[...links.values()], width,height };
}

function arrow(from: Positioned, to: Positioned, backwards: boolean, plotHeight: number) {
  const ax = from.x+from.width+4, bx = to.x-7;
  if (backwards || ax>=bx) {
    const track = Math.min(plotHeight-13,Math.max(from.y,to.y)+65);
    return `M ${ax} ${from.y} H ${ax+15} V ${track} H ${bx-15} V ${to.y} H ${bx}`;
  }
  const turn = bx-35;
  return `M ${ax} ${from.y} H ${turn} V ${to.y} H ${bx}`;
}

export function ProductionFlow({ plan, goals, onInspectItem, onExcludeRecipe, region, zone, includeEvents, excludedRecipes, excludedFacilities, profile }: {
  plan: Plan; goals: Goal[]; onInspectItem?: (itemId: string) => void; onExcludeRecipe?: (recipeId: string) => void;
  region?: Region; zone?: string; includeEvents?: boolean; excludedRecipes?: string[]; excludedFacilities?: string[]; profile?: Profile;
}) {
  const [active,setActive] = useState('');
  const graph = productionDiagram(plan,goals);
  const selected = graph.positions.get(active);
  const missing = new Map(plan.missing);
  const catalyticEnv = zoneSpec(zone, region).catalyticEnv;
  const unlocked = selected?.stages.length && onExcludeRecipe ? researchSet(profile ?? defaultProfile) : undefined;
  const availableRecipes = unlocked ? recipes.filter(recipe => {
    if (isArrayRecord(recipe) || recipe.seconds <= 0 || (recipe.event && !includeEvents) || (recipe.env > 0 && !catalyticEnv)
      || excludedRecipes?.includes(recipe.id) || excludedFacilities?.includes(recipe.machine)
      || !recipe.outputs.some(([id]) => id === selected?.item)) return false;
    const facility = facilityById.get(recipe.machine);
    return facility && (!region || canBuild(facility, region)) && !missingRecipeTech(recipe, unlocked).length;
  }) : [];
  if (!plan.stages.length && !plan.feed.length) return <div className="empty flow-empty"><CircuitBoard size={26}/>
    <strong>No production route available</strong><span>Check required research, supply and placement limits.</span></div>;

  return <>
    <div className="flow-scroll" aria-label="Calculated material flow">
      <div className="flow-board" style={{height:graph.height,minWidth:graph.width}}>
        <i className="plot-corner plot-tl"/><i className="plot-corner plot-tr"/><i className="plot-corner plot-bl"/><i className="plot-corner plot-br"/>
        <svg aria-hidden="true" className="flow-links" viewBox={`0 0 ${graph.width} ${graph.height}`} preserveAspectRatio="none">
          <defs><marker id="flow-arrow" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="5" markerHeight="5" orient="auto">
            <path d="M1 1 7 4 1 7" fill="none" stroke="var(--signal)" strokeWidth="1.5" strokeLinecap="square"/>
          </marker></defs>
          {graph.edges.map(link=>{
            const source = graph.positions.get(link.from)!, destination = graph.positions.get(link.to)!;
            return <path key={link.from+'>'+link.to} d={arrow(source,destination,link.feedback,graph.height)} markerEnd="url(#flow-arrow)"
              className={link.feedback?'feedback-link':''}/>;
          })}
        </svg>
        {[...graph.positions.values()].map(node=>{
          const producedRate = node.stages.reduce((sum, stage) => sum + stage.cycles * stage.recipe.outputs
            .filter(([id]) => id === node.item).reduce((s, [, n]) => s + n, 0), 0);
          const machineTotal = node.stages.reduce((sum, stage) => sum + stage.machines, 0);
          const shortAmt = missing.get(node.item);
          const meta = shortAmt ? `${rate(shortAmt)}/min short`
            : node.stages.length ? `${rate(producedRate)}/min · ${machineTotal} ${machineTotal === 1 ? 'unit' : 'units'}${node.feed > 0 ? ` + ${rate(node.feed)} feed` : ''}`
            : node.feed > 0 ? `${rate(node.feed)}/min · Feed` : '';
          return <button key={node.item} type="button"
            className={`flow-node bevel ${node.target?'flow-target':''} ${shortAmt?'flow-short':''}`}
            style={{left:node.x*100/graph.width+'%',top:node.y-node.height/2,width:node.width*100/graph.width+'%',height:node.height}}
            aria-label={`${itemName(node.item)} production details`} aria-expanded={active===node.item}
            onClick={()=>setActive(active===node.item?'':node.item)}>
            <MaterialArt id={node.item} transport={itemById.get(node.item)?.transport}/>
            <span className="flow-node-text"><strong>{itemName(node.item)}</strong>{meta&&<small className="flow-node-meta">{meta}</small>}</span>
          </button>;
        })}
      </div>
    </div>
    {selected&&<div className="flow-inspector" aria-live="polite">
      <div className="flow-inspector-title"><MaterialArt id={selected.item} transport={itemById.get(selected.item)?.transport}/><strong>{itemName(selected.item)}</strong>
        <span className="flow-inspector-actions">
          {onInspectItem && <button type="button" className="button outline small" onClick={()=>onInspectItem(selected.item)}>Sources &amp; uses <ArrowUpRight size={13}/></button>}
          <button type="button" className="button outline small" onClick={()=>setActive('')}><ChevronDown size={14}/> Close details</button>
        </span></div>
      {selected.feed>0&&<div><Package size={17}/>External feed <strong>{rate(selected.feed)} / min</strong></div>}
      {selected.stages.map(stage=><div key={stage.recipe.id}><FacilityArt id={stage.recipe.machine}/>
        {stage.machines} × {facilityName(stage.recipe.machine)}
        <strong>{rate(stage.cycles*stage.recipe.outputs.filter(([id])=>id===selected.item).reduce((total,[,n])=>total+n,0))} / min</strong>
        <span><Zap size={13}/> {stage.power} power {recipeMeta[stage.recipe.id]?.mode && recipeMeta[stage.recipe.id].mode!=='normal'?' · '+recipeMeta[stage.recipe.id].mode+' mode':''}</span>
        <span className="mono muted">{Math.round(Math.min(1, stage.load / stage.machines) * 100)}% load</span>
        {onExcludeRecipe && !excludedRecipes?.includes(stage.recipe.id) && availableRecipes.some(recipe=>recipe.id!==stage.recipe.id) &&
          <button type="button" className="button outline small" onClick={()=>onExcludeRecipe(stage.recipe.id)}>Try alternate recipe</button>}
      </div>)}
      {selected.target>0&&<div>Target <strong>{rate(selected.target)} / min</strong>{missing.has(selected.item)&&<span className="danger">{rate(missing.get(selected.item)!)} / min short</span>}</div>}
    </div>}
  </>;
}
