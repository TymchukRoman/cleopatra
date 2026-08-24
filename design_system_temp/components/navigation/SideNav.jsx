import React from "react";
export function SideNav({sections=[],value,onChange,header,footer,style}){
  return <nav className="clp-sidenav" style={style}>
    {header?<div className="clp-sidenav__brand">{header}</div>:null}
    {sections.map((s,i)=><React.Fragment key={i}>
      {s.label?<div className="clp-sidenav__label">{s.label}</div>:null}
      {s.items.map(it=><button key={it.id} type="button"
        className={["clp-sidenav__item",value===it.id?"is-active":""].join(" ").trim()}
        onClick={()=>onChange&&onChange(it.id)}>
        {it.icon||null}<span>{it.label}</span>
        {it.end?<span className="clp-sidenav__end">{it.end}</span>:null}
      </button>)}
    </React.Fragment>)}
    {footer?<div className="clp-sidenav__foot">{footer}</div>:null}
  </nav>;
}
