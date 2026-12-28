import {versionSnapshot} from './versions.ts'
import {versionIndex} from './messageVersions.ts'
import {sidebarRows,type Recent} from './workspace.ts'
import {logic} from '../platform/logic.ts'

export function recentState(rows:Recent[]){
  const duplicate=rows.some((row,i)=>i>0 && row.id===rows[0].id)
  projections.set(rows,undefined)
  return {rows,structure:rows,duplicate}
}

// Only immutable sidebar snapshots participate. Carry the original projection
// directly, never a chain of previous edits or a table keyed by chat ID.
const projections=new WeakMap<Recent[],ReturnType<typeof buildSidebar>|undefined>()

// Keep the actual rows for edits, sync and deletion.
export function updateRecent(state:ReturnType<typeof recentState>,id:string,row?:Recent){
  const {recent_change,RecentChange}=logic()
  const change=state.duplicate?RecentChange.Rebuild:recent_change(state.rows[0],row)
  if(change===RecentChange.Same)return state
  if(row && !state.duplicate && state.rows[0]?.id===id && row.id===id){
    const rows=state.rows.slice()
    rows[0]=row
    if(change===RecentChange.DraftLabel)return {...state,rows}
    const projection=projections.get(state.structure)
    projections.set(rows,projection?.patch(row)?projection:undefined)
    return {rows,structure:rows,duplicate:false}
  }
  const others=state.rows.filter(c=>c.id!==id)
  if(row)others.unshift(row)
  return recentState(others)
}

// React replaces the input array whenever a row changes. Keep only one
// ordinary projection per snapshot. A selected revision can change the head
// of its own thread, but opening a different chat does not change any row.
export function prepareSidebar(rows:Recent[]){
  const projection=projections.get(rows)??buildSidebar(rows)
  if(projections.has(rows))projections.set(rows,projection)
  return projection.prepare(rows[0])
}

function replace(rows:Recent[],from:number,to:number,row:Recent){
  const recent=rows.slice()
  if(from===to)recent[to]=row
  else {
    recent.splice(from,1)
    recent.splice(to,0,row)
  }
  return recent
}

function buildSidebar(rows:Recent[]){
  const index=versionSnapshot(rows)
  // Bounded to one connected component. Never share positions across snapshots.
  let cached:{key:number,at:ReturnType<typeof versionIndex>}|undefined
  function navigation(active:string){
    const key=index.native.navigation_group(active)
    if(!key)return
    if(cached?.key===key)return cached.at
    const positions=index.native.navigation_rows(active)
    const at=versionIndex(Array.from(positions,i=>{
      const row=index.snapshot[i]
      return row.thread ? row : {id:row.id}
    }))
    cached={key,at}
    return at
  }
  // These two lookups describe the whole thread and do not depend on
  // which revision is selected. Keep the selection out of this handle.
  const groups={metadata:index.metadata,multiple:index.multiple,navigation}
  const ordinary={groups,recent:sidebarRows(index)}
  function select(active:string){
    const change=index.native.sidebar_move(active)
    if(!change)return ordinary
    if(!change.length)return {groups,recent:sidebarRows(index,active)}
    const [from,to]=change
    const [replacement]=sidebarRows(index,active,change.subarray(2))
    return {groups,recent:replace(ordinary.recent,from,to,replacement)}
  }
  const patch=(first:Recent,active?:string)=>index.native.sidebar_patch(first,active)
  function refresh(view:typeof ordinary,active:string,first:Recent){
    if(first===rows[0])return view
    const position=patch(first,active)
    if(position){
      const [from,to,organized]=position
      const metadata=(id:string)=>id===first.id?(organized?first:undefined):groups.metadata(id)
      const current=organized || groups.metadata(first.id)?{...groups,metadata}:groups
      return {groups:current,recent:replace(view.recent,from,to,first)}
    }
    // Metadata from a different revision takes precedence over a draft label.
    const at=view.recent.indexOf(rows[0])
    if(at<0 || groups.metadata(first.id))return view
    return {groups,recent:replace(view.recent,at,at,first)}
  }
  function prepare(first:Recent){
    let common:typeof ordinary|undefined
    return (active:string,preview=first)=>{
      const view=select(active)
      if(first===rows[0] && preview===first)return view
      if(view===ordinary && preview===first)return common??=refresh(view,active,first)
      return refresh(view,active,preview)
    }
  }
  return {prepare,patch}
}
