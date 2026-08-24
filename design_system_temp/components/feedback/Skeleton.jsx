import React from "react";
export function Skeleton({width="100%",height=14,circle=false,style}){
  return <span className="clp-skeleton" style={{display:"block",width,height,borderRadius:circle?"50%":undefined,...style}}/>;
}
