import React from "react";
export function Progress({value=0,max=100,size="md",indeterminate=false,label,showValue=false}){
  const pct=Math.max(0,Math.min(100,(value/max)*100));
  return <div style={{display:"flex",flexDirection:"column",gap:6,width:"100%"}}>
    {(label||showValue)?<div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline"}}>
      {label?<span className="clp-caps">{label}</span>:<span/>}
      {showValue&&!indeterminate?<span className="clp-num" style={{fontSize:12,color:"var(--text-2)"}}>{Math.round(pct)}%</span>:null}
    </div>:null}
    <div className={["clp-progress",size!=="md"?"clp-progress--"+size:"",indeterminate?"clp-progress--ind":""].join(" ").trim()} role="progressbar" aria-valuenow={indeterminate?undefined:value} aria-valuemax={max}>
      <div className="clp-progress__fill" style={indeterminate?undefined:{width:pct+"%"}}/>
    </div>
  </div>;
}
