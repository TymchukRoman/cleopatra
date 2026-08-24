import React from "react";
export function Radio({label,name,value,checked,defaultChecked,onChange,disabled=false,...rest}){
  return <label className={["clp-radio",disabled?"is-disabled":""].join(" ").trim()}>
    <input type="radio" name={name} value={value} checked={checked} defaultChecked={defaultChecked} onChange={onChange} disabled={disabled} {...rest}/>
    <span className="clp-radio__ctrl"/>
    {label?<span>{label}</span>:null}
  </label>;
}
