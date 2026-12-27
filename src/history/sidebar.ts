import {versionGroups} from './versions.ts'
import {sidebarRows,type Recent} from './workspace.ts'

// React replaces the input array whenever a row changes. Keep only one
// ordinary projection per snapshot. A selected revision can change the head
// of its own thread, but opening a different chat does not change any row.
export function prepareSidebar(rows:Recent[]){
  const index=versionGroups(rows)
  // These two lookups describe the whole thread and do not depend on
  // which revision is selected. Keep the selection out of this handle.
  const groups={metadata:index.metadata,multiple:index.multiple}
  const ordinary={groups,recent:sidebarRows(index)}
  return (active:string)=>{
    if(!index.native.selection_changes_head(active))return ordinary
    return {groups,recent:sidebarRows(index,active)}
  }
}
