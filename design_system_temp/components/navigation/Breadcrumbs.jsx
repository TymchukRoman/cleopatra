import React from "react";
export function Breadcrumbs({items=[]}){
  return <nav className="clp-crumbs" aria-label="Breadcrumb">
    {items.map((it,i)=>{
      const last=i===items.length-1;
      return <React.Fragment key={i}>
        {last?<span className="is-current">{it.label}</span>:<a href={it.href||"#"} onClick={it.onClick}>{it.label}</a>}
        {last?null:<span className="clp-crumbs__sep">◆</span>}
      </React.Fragment>;
    })}
  </nav>;
}
