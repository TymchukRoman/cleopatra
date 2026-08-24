import React from "react";
export function Frame({corners="top",wash=false,chamfer,padding,className="",style,children}){
  return <div className={["clp-frame",corners==="all"?"clp-frame--all":"",wash?"clp-frame--wash":"",className].join(" ").trim()} style={{...(chamfer?{"--ch":chamfer+"px"}:null),...style}}>
    <div className="clp-frame__inner" style={padding!==undefined?{padding}:null}>{children}</div>
  </div>;
}
