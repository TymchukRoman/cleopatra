import React from "react";
export function Spinner({size=24,label}){
  return <span style={{display:"inline-flex",alignItems:"center",gap:10}} role="status" aria-label={label||"Loading"}>
    <span className="clp-spinner" style={{width:size,height:size,borderWidth:size>=32?3:2}}/>
    {label?<span style={{fontSize:13,color:"var(--text-2)"}}>{label}</span>:null}
  </span>;
}
