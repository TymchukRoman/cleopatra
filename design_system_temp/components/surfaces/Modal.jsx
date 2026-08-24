import React from "react";
export function Modal({open=false,onClose,title,footer,size="md",children}){
  if(!open)return null;
  return <div className="clp-modal-scrim" onClick={onClose}>
    <div className={["clp-modal",size!=="md"?"clp-modal--"+size:""].join(" ").trim()} role="dialog" aria-modal="true" onClick={e=>e.stopPropagation()}>
      <div className="clp-modal__head">
        <div className="clp-modal__title">{title}</div>
        {onClose?<button type="button" aria-label="Close" onClick={onClose} className="clp-iconbtn clp-iconbtn--ghost clp-iconbtn--sm"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg></button>:null}
      </div>
      <div className="clp-modal__body">{children}</div>
      {footer?<div className="clp-modal__foot">{footer}</div>:null}
    </div>
  </div>;
}
