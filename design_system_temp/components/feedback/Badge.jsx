import React from "react";
export function Badge({tone="neutral",variant="soft",dot=false,className="",children}){
  return <span className={["clp-badge","clp-badge--"+tone,"clp-badge--"+variant,className].join(" ").trim()}>
    {dot?<span className="clp-badge__dot"/>:null}{children}
  </span>;
}
