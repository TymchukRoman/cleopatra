import React from "react";
export function Card({title,subtitle,actions,footer,hover=false,padded=true,className="",style,children}){
  const hasHead=title||subtitle||actions;
  return <div className={["clp-card",hover?"clp-card--hover":"",className].join(" ").trim()} style={style}>
    {hasHead?<div className="clp-card__head">
      <div><div className="clp-card__title">{title}</div>{subtitle?<div className="clp-card__sub">{subtitle}</div>:null}</div>
      {actions?<div style={{display:"flex",gap:6}}>{actions}</div>:null}
    </div>:null}
    {padded?<div className="clp-card__body">{children}</div>:children}
    {footer?<div className="clp-card__foot">{footer}</div>:null}
  </div>;
}
