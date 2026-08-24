import React from "react";
export function Switch({label,checked,defaultChecked,onChange,disabled=false,...rest}){
  return <label className={["clp-switch",disabled?"is-disabled":""].join(" ").trim()}>
    <input type="checkbox" role="switch" checked={checked} defaultChecked={defaultChecked} onChange={onChange} disabled={disabled} {...rest}/>
    <span className="clp-switch__track"/>
    {label?<span>{label}</span>:null}
  </label>;
}
