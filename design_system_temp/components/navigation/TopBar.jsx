import React from "react";
export function TopBar({left,actions,style}){
  return <header className="clp-topbar" style={style}>
    <div className="clp-topbar__side">{left}</div>
    <div className="clp-topbar__side">{actions}</div>
  </header>;
}
