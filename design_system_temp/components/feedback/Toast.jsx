import React from "react";
import {alertIcons} from "./Alert.jsx";
export function Toast({tone="info",title,description,action,onDismiss}){
  return <div className={"clp-toast clp-toast--"+tone} role="status">
    <span className="clp-toast__icon">{alertIcons[tone]||alertIcons.info}</span>
    <div style={{flex:1}}>
      <div style={{fontWeight:"var(--fw-semi)",fontSize:14,color:"var(--text-1)"}}>{title}</div>
      {description?<div style={{fontSize:13,color:"var(--text-2)",marginTop:2,lineHeight:1.5}}>{description}</div>:null}
      {action?<div style={{marginTop:10}}>{action}</div>:null}
    </div>
    {onDismiss?<button type="button" aria-label="Dismiss" onClick={onDismiss} className="clp-iconbtn clp-iconbtn--ghost clp-iconbtn--sm" style={{margin:"-4px -6px 0 0"}}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg></button>:null}
  </div>;
}
