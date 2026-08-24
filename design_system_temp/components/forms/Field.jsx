import React from "react";
export function Field({label,hint,error,required=false,htmlFor,children}){
  return <div className="clp-field">
    {label?<label className="clp-field__label" htmlFor={htmlFor}>{label}{required?<span className="clp-field__req">*</span>:null}</label>:null}
    {children}
    {error?<div className="clp-field__error">{error}</div>:hint?<div className="clp-field__hint">{hint}</div>:null}
  </div>;
}
