import {versionSnapshot} from './versions.ts'
import {versionIndex} from './messageVersions.ts'
import {sidebarRows,type Recent} from './workspace.ts'
import {logic} from '../platform/logic.ts'

export function recentState(rows:Recent[]){
  const duplicate=rows.some((row,i)=>i>0 && row.id===rows[0].id)
  return {rows,structure:rows,duplicate}
}

// Keep the actual rows for edits, sync and deletion. Only a provisional
// title on the first row may reuse the previous immutable grouping.
export function updateRecent(state:ReturnType<typeof recentState>,id:string,row?:Recent){
  const {recent_change,RecentChange}=logic()
  const change=state.duplicate?RecentChange.Rebuild:recent_change(state.rows[0],row)
  if(change===RecentChange.Same)return state
  if(row && change===RecentChange.DraftLabel){
    const rows=state.rows.slice()
    rows[0]=row
    return {...state,rows}
  }
  const others=state.rows.filter(c=>c.id!==id)
  if(row)others.unshift(row)
  return recentState(others)
}

// React replaces the input array whenever a row changes. Keep only one
// ordinary projection per snapshot. A selected revision can change the head
// of its own thread, but opening a different chat does not change any row.
export function prepareSidebar(rows:Recent[]){
  const index=versionSnapshot(rows)
  function navigation(active:string){
    const positions=index.native.navigation_rows(active)
    if(!positions.length)return
    return versionIndex(Array.from(positions,i=>{
      const row=index.snapshot[i]
      return row.thread ? row : {id:row.id}
    }))
  }
  // These two lookups describe the whole thread and do not depend on
  // which revision is selected. Keep the selection out of this handle.
  const groups={metadata:index.metadata,multiple:index.multiple,navigation}
  const ordinary={groups,recent:sidebarRows(index)}
  return (active:string,first=rows[0])=>{
    const view=index.native.selection_changes_head(active)?{groups,recent:sidebarRows(index,active)}:ordinary
    if(first===rows[0])return view
    // Metadata from a different revision takes precedence over a draft label.
    const at=view.recent.indexOf(rows[0])
    if(at<0 || groups.metadata(first.id))return view
    const recent=view.recent.slice()
    recent[at]=first
    return {groups,recent}
  }
}
