import React from "react";
export function Select({options=[],placeholder,size="md",invalid=false,className="",value,defaultValue,...rest}){
  const cls=["clp-input",size!=="md"?"clp-input--"+size:"",invalid?"clp-input--invalid":"",className].join(" ").trim();
  const dv=value===undefined&&defaultValue===undefined&&placeholder?"":defaultValue;
  return <div className="clp-inputwrap clp-inputwrap--trail" style={{display:"inline-flex"}}>
    <select className={cls} value={value} defaultValue={dv} {...rest}>
      {placeholder?<option value="" disabled>{placeholder}</option>:null}
      {options.map(o=><option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
    </select>
    <span className="clp-inputwrap__trail" style={{pointerEvents:"none"}}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="m6 9 6 6 6-6"/></svg></span>
  </div>;
}
