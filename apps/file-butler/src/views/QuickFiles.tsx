import { useState } from 'react';
import type { ProfileSummary } from '@shull/shared-types';
import { readPref, writePref } from '../lib/prefs';
import { FileText, Folder, X } from '../lib/icons';

type Place = { id:string; path:string; folder:boolean };
type Kind = 'favorites' | 'recent';
const places = (kind: Kind) => readPref<Place[]>(kind, []);
const without = (kind: Kind, id:string, path:string) => places(kind).filter(p => p.id !== id || p.path !== path);
export function remember(id:string,path:string,folder:boolean) {
  writePref('recent', [{id,path,folder}, ...without('recent',id,path)].slice(0,40));
}
export const isFavorite = (id:string,path:string) => places('favorites').some(p => p.id === id && p.path === path);
export function toggleFavorite(id:string,path:string,folder:boolean) {
  writePref('favorites',isFavorite(id,path) ? without('favorites',id,path) : [{id,path,folder},...places('favorites')]);
}

export function QuickFiles({kind,profiles,jump}:{kind:Kind; profiles:ProfileSummary[]; jump:(id:string,path:string,file:boolean)=>void}) {
  const [items,setItems] = useState(() => places(kind).filter(place => profiles.some(p => p.id === place.id)));
  return <div>
    <h1 className="page-title">{kind === 'favorites' ? 'Favorites' : 'Recent'}</h1>
    <p className="page-sub">{kind === 'favorites' ? 'Right-click a file or folder and choose Add to Favorites.' : 'Files and folders opened on this computer.'}</p>
    <div className="card">
      {!items.length && 'No shortcuts yet.'}
      {items.map(({id,path,folder}) => <div className="profile-row" key={id+path}>
        {folder ? <Folder size={22}/> : <FileText size={22}/>}
        <div><button className="linkish" onClick={() => jump(id,path,!folder)}>{path.split('/').pop()}</button>
          <div className="ppath">{profiles.find(p=>p.id===id)?.name} / {path}</div></div>
        <button className="btn icon ghost press" aria-label={'Remove shortcut to '+path} onClick={() => {
          const next = without(kind,id,path); writePref(kind,next); setItems(next);
        }}><X size={16}/></button>
      </div>)}
    </div>
  </div>;
}
