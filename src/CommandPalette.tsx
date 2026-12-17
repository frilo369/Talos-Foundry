import { useEffect, useMemo, useRef, useState } from 'react';
import { Braces, MapPin, Search, X } from 'lucide-react';
import { blueprints, facilities, isArrayRecord, itemName, items, recipes, zoneList, type Region } from './catalog';
import { crafts, itemIndex } from './systems';
import { FacilityArt, MaterialArt } from './ui';

type CommandEntry = {
  id: string;
  kind: 'Target' | 'Recipe' | 'Material' | 'Facility' | 'Site' | 'Code';
  title: string;
  subtitle: string;
  search: string;
  itemId?: string;
  facilityId?: string;
  run: () => void;
};

const producibleIds = new Set(recipes.filter(r => !isArrayRecord(r)).flatMap(r => r.outputs.map(([id]) => id)));
const nonEventProducibleIds = new Set(recipes.filter(r => !isArrayRecord(r) && !r.event).flatMap(r => r.outputs.map(([id]) => id)));

export function CommandPalette({ open, onClose, onSelectTarget, onSelectCraft, onSelectMaterial, onSelectFacility, onSelectSite, onCopyCode }: {
  open: boolean;
  onClose: () => void;
  onSelectTarget: (itemId: string) => void;
  onSelectCraft: (method: string, query: string, craftId: string) => void;
  onSelectMaterial: (itemId: string) => void;
  onSelectFacility: (name: string) => void;
  onSelectSite: (zone: string, region: Region) => void;
  onCopyCode: (name: string, code: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const entries = useMemo<CommandEntry[]>(() => {
    const targetRows: CommandEntry[] = items
      .filter(it => producibleIds.has(it.id))
      .sort((a, b) => Number(nonEventProducibleIds.has(b.id)) - Number(nonEventProducibleIds.has(a.id)))
      .map(it => ({
        id: 't:' + it.id,
        kind: 'Target',
        title: it.name,
        subtitle: nonEventProducibleIds.has(it.id) ? 'Plan factory production' : 'Event formula · Plan factory production',
        search: it.name.toLowerCase(),
        itemId: it.id,
        run: () => onSelectTarget(it.id),
      }));
    const siteRows: CommandEntry[] = zoneList.map(z => ({
      id: 's:' + z.name,
      kind: 'Site',
      title: z.name,
      subtitle: `${z.region} · Switch build location`,
      search: (z.name + ' ' + z.region).toLowerCase(),
      run: () => onSelectSite(z.name, z.region),
    }));
    const facilityRows: CommandEntry[] = facilities.map(f => ({
      id: 'f:' + f.id,
      kind: 'Facility',
      title: f.name,
      subtitle: `${f.width}×${f.height} · ${f.power}W · Open in Field Database`,
      search: (f.name + ' ' + f.id).toLowerCase(),
      facilityId: f.id,
      run: () => onSelectFacility(f.name),
    }));
    const codeRows: CommandEntry[] = blueprints.map(b => ({
      id: 'c:' + b.code,
      kind: 'Code',
      title: b.name,
      subtitle: `${b.server} · ${b.tier} · Copy ${b.code}`,
      search: (b.name + ' ' + b.topic + ' ' + b.code).toLowerCase(),
      run: () => onCopyCode(b.name, b.code),
    }));
    const craftRows: CommandEntry[] = crafts.map(c => {
      const title = c.outputs.map(([id]) => itemName(id)).join(' + ');
      return {
        id: 'r:' + c.id,
        kind: 'Recipe',
        title,
        subtitle: `${c.method} formula · Open in Crafting Desk`,
        search: (title + ' ' + c.method).toLowerCase(),
        itemId: c.outputs[0]?.[0],
        run: () => onSelectCraft(c.method, title, c.id),
      };
    });
    const materialRows: CommandEntry[] = itemIndex
      .filter(it => !producibleIds.has(it.id))
      .map(it => ({
        id: 'm:' + it.id,
        kind: 'Material',
        title: it.name,
        subtitle: `${it.group || 'Item'} · View sources & uses`,
        search: (it.name + ' ' + it.group).toLowerCase(),
        itemId: it.id,
        run: () => onSelectMaterial(it.id),
      }));
    return [...targetRows, ...siteRows, ...facilityRows, ...codeRows, ...craftRows, ...materialRows];
  }, [onSelectTarget, onSelectCraft, onSelectMaterial, onSelectFacility, onSelectSite, onCopyCode]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries.slice(0, 12);
    const exact: CommandEntry[] = [];
    const prefix: CommandEntry[] = [];
    const sub: CommandEntry[] = [];
    for (const entry of entries) {
      if (!entry.search.includes(q)) continue;
      const lowerTitle = entry.title.toLowerCase();
      if (lowerTitle === q) exact.push(entry);
      else if (lowerTitle.startsWith(q)) prefix.push(entry);
      else sub.push(entry);
      if (exact.length + prefix.length + sub.length >= 40) break;
    }
    return [...exact, ...prefix, ...sub].slice(0, 16);
  }, [entries, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setCursor(0);
      window.setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  useEffect(() => {
    setCursor(0);
  }, [query]);

  if (!open) return null;

  function trigger(entry?: CommandEntry) {
    if (!entry) return;
    onClose();
    entry.run();
  }

  return <div className="palette-backdrop" role="dialog" aria-modal="true" aria-label="Quick command palette" onClick={onClose}>
    <div className="palette panel bevel" onClick={e => e.stopPropagation()}>
      <div className="palette-input">
        <Search size={18}/>
        <input ref={inputRef} aria-label="Jump to item, recipe, facility, site, or code"
          placeholder="Jump to target, recipe, facility, site, or blueprint code…"
          value={query}
          onChange={e => setQuery(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Escape') { e.preventDefault(); onClose(); }
            else if (e.key === 'ArrowDown') { e.preventDefault(); setCursor(c => results.length ? (c + 1) % results.length : 0); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor(c => results.length ? (c - 1 + results.length) % results.length : 0); }
            else if (e.key === 'Enter') { e.preventDefault(); trigger(results[cursor]); }
          }}/>
        <button type="button" className="bare-button" aria-label="Close quick jump" onClick={onClose}><X size={16}/></button>
      </div>
      <div className="palette-list" role="listbox">
        {results.map((entry, index) => <button key={entry.id} type="button" role="option" aria-selected={index === cursor}
          className={'palette-row' + (index === cursor ? ' active' : '')}
          onMouseEnter={() => setCursor(index)}
          onClick={() => trigger(entry)}>
          {entry.itemId ? <MaterialArt id={entry.itemId}/>
            : entry.facilityId ? <FacilityArt id={entry.facilityId}/>
            : <span className="palette-icon">{entry.kind === 'Site' ? <MapPin size={16}/> : <Braces size={16}/>}</span>}
          <span className="palette-text"><strong>{entry.title}</strong><small>{entry.subtitle}</small></span>
          <span className="palette-kind">{entry.kind}</span>
        </button>)}
        {!results.length && <div className="empty">No matching items, formulas, facilities, or codes.</div>}
      </div>
    </div>
  </div>;
}
