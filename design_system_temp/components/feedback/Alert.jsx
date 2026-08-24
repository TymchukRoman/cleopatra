import React from "react";
const icons={
  info:<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 8h.01M12 11.5V16"/></svg>,
  ok:<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/><path d="m8.5 12.5 2.5 2.5 5-5.5"/></svg>,
  warn:<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3.5 22 20H2Z"/><path d="M12 10v4M12 17h.01"/></svg>,
  danger:<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"><circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/></svg>
};
export function Alert({tone="info",title,onDismiss,children}){
  return <div className={"clp-alert clp-alert--"+tone} role="alert">
    <span className="clp-alert__icon">{icons[tone]||icons.info}</span>
    <div style={{flex:1}}>
      {title?<div className="clp-alert__title">{title}</div>:null}
      {children?<div className="clp-alert__body">{children}</div>:null}
    </div>
    {onDismiss?<button type="button" aria-label="Dismiss" onClick={onDismiss} className="clp-iconbtn clp-iconbtn--ghost clp-iconbtn--sm" style={{margin:"-4px -6px 0 0"}}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg></button>:null}
  </div>;
}
export const alertIcons=icons;
