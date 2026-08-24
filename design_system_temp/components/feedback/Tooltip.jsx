import React from "react";
export function Tooltip({content,side="top",children}){
  return <span className={["clp-tip",side==="bottom"?"clp-tip--bottom":""].join(" ").trim()} tabIndex={0}>
    {children}
    <span className="clp-tip__bubble" role="tooltip">{content}</span>
  </span>;
}
