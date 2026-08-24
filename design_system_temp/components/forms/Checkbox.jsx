import React from "react";
export function Checkbox({label,checked,defaultChecked,onChange,disabled=false,indeterminate=false,...rest}){
  return <label className={["clp-check",disabled?"is-disabled":""].join(" ").trim()}>
    <input type="checkbox" checked={checked} defaultChecked={defaultChecked} onChange={onChange} disabled={disabled} {...rest}/>
    <span className={["clp-check__box",indeterminate?"is-ind":""].join(" ").trim()}>
      {indeterminate
        ?<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><path d="M5 12h14"/></svg>
        :<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 5 5 9-11"/></svg>}
    </span>
    {label?<span>{label}</span>:null}
  </label>;
}
