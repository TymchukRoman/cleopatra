import React from "react";
export function EmptyState({icon,title,description,action}){
  return <div className="clp-empty">
    <div className="clp-empty__icon">{icon||<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><circle cx="12" cy="10" r="5"/><circle cx="12" cy="10" r="1.6" fill="currentColor" stroke="none"/><path d="M4 18.5 Q12 22.5 20 18.5"/></svg>}</div>
    <div className="clp-empty__title">{title}</div>
    {description?<div className="clp-empty__desc">{description}</div>:null}
    {action?<div className="clp-empty__action">{action}</div>:null}
  </div>;
}
