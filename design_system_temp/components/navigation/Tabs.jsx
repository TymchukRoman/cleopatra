import React from "react";
export function Tabs({items=[],value,onChange,variant="underline"}){
  return <div className={["clp-tabs",variant==="contained"?"clp-tabs--contained":""].join(" ").trim()} role="tablist">
    {items.map(t=><button key={t.id} type="button" role="tab" disabled={t.disabled} aria-selected={value===t.id}
      className={["clp-tab",value===t.id?"is-active":""].join(" ").trim()} onClick={()=>onChange&&onChange(t.id)}>
      {t.icon||null}{t.label}
    </button>)}
  </div>;
}
