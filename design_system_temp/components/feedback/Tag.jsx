import React from "react";
export function Tag({icon,onRemove,children}){
  return <span className="clp-tag">
    {icon||null}<span>{children}</span>
    {onRemove?<button type="button" className="clp-tag__x" aria-label="Remove" onClick={onRemove}><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg></button>:null}
  </span>;
}
