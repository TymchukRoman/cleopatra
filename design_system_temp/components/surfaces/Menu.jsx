import React from "react";
export function Menu({trigger,items=[],align="left",defaultOpen=false}){
  const[open,setOpen]=React.useState(defaultOpen);
  return <div className="clp-menu">
    <span onClick={()=>setOpen(o=>!o)}>{trigger}</span>
    {open?<>
      <div style={{position:"fixed",inset:0,zIndex:55}} onClick={()=>setOpen(false)}/>
      <div className={["clp-menu__panel",align==="right"?"clp-menu__panel--right":""].join(" ").trim()} role="menu">
        {items.map((it,i)=>it.divider?<div key={i} className="clp-menu__div"/>
          :<button key={i} type="button" role="menuitem" className={["clp-menu__item",it.danger?"is-danger":""].join(" ").trim()}
            onClick={()=>{setOpen(false);it.onSelect&&it.onSelect();}}>
            {it.icon||null}{it.label}
          </button>)}
      </div>
    </>:null}
  </div>;
}
