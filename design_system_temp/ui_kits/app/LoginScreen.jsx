function LoginScreen({onLogin}){
const {Button,Field,Input,Checkbox,IconButton}=window.CleopatraDesignSystem_e9996c;
const I=window.ClpIcons;
const [show,setShow]=React.useState(false);
return <div data-screen-label="Login" style={{display:"flex",height:"100vh"}}>
<div className="clp-texture" style={{flex:"1 1 46%",background:"linear-gradient(200deg,var(--obsidian-850),var(--bg-sunken))",display:"flex",flexDirection:"column",justifyContent:"space-between",padding:"48px 56px",borderRight:"1px solid var(--border-1)",position:"relative",overflow:"hidden"}}>
<div style={{position:"absolute",top:0,left:0,right:0,height:1,background:"var(--line-gold-fade)"}}></div>
<div style={{display:"flex",alignItems:"center",gap:12}}><img src="../../assets/mark.svg" width="26" height="26" alt=""/><span className="clp-brand" style={{fontSize:14,color:"var(--text-1)"}}>Cleopatra</span></div>
<div style={{maxWidth:420}}>
<div className="clp-display" style={{fontSize:"var(--fs-display)",lineHeight:"var(--lh-tight)",color:"var(--text-1)"}}>Rule your <span style={{color:"var(--gold-400)"}}>ledger</span>, not the other way around.</div>
<p style={{marginTop:18,color:"var(--text-2)",fontSize:15,maxWidth:360}}>Contracts, treasury and counsel — gathered into one quiet, sovereign surface.</p>
<hr className="clp-hairline" style={{margin:"28px 0 0",width:180,marginLeft:0}}/>
</div>
<div className="clp-caps" style={{letterSpacing:"var(--ls-caps)"}}>Alexandria · Est. MMXXVI</div>
</div>
<div style={{flex:"1 1 54%",display:"flex",alignItems:"center",justifyContent:"center",padding:32}}>
<form onSubmit={e=>{e.preventDefault();onLogin();}} style={{width:380,display:"flex",flexDirection:"column",gap:18}}>
<div><h2 style={{fontSize:26}}>Welcome back</h2><p style={{color:"var(--text-2)",fontSize:14,marginTop:6}}>Enter the palace. Your council awaits.</p></div>
<Field label="Email" htmlFor="em"><Input id="em" type="email" placeholder="you@company.com" leading={I.mail} defaultValue="naya@cleopatra.app"/></Field>
<Field label="Password" htmlFor="pw"><Input id="pw" type={show?"text":"password"} placeholder="••••••••" leading={I.lock} defaultValue="nileblue" trailing={<IconButton size="sm" icon={show?I.eyeOff:I.eye} label={show?"Hide password":"Show password"} onClick={()=>setShow(s=>!s)}/>}/></Field>
<div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><Checkbox label="Remember me" defaultChecked/><a href="#" onClick={e=>e.preventDefault()} style={{fontSize:13}}>Forgot password?</a></div>
<Button type="submit" size="lg" fullWidth>Enter</Button>
<div style={{display:"flex",alignItems:"center",gap:12}}><hr className="clp-hairline" style={{flex:1,margin:0}}/><span style={{fontSize:11,color:"var(--text-3)",letterSpacing:".1em"}}>OR</span><hr className="clp-hairline" style={{flex:1,margin:0}}/></div>
<Button variant="secondary" fullWidth onClick={onLogin}>Continue with SSO</Button>
<p style={{fontSize:12,color:"var(--text-3)",textAlign:"center"}}>No account? <a href="#" onClick={e=>e.preventDefault()}>Request an invitation</a></p>
</form>
</div>
</div>;}
window.LoginScreen=LoginScreen;
