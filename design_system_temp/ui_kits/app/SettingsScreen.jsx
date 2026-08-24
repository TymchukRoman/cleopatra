function SettingsScreen({toast}){
const {Card,Tabs,Field,Input,Textarea,Select,Switch,Radio,Slider,Button,Avatar,Badge,Progress,Alert,Modal}=window.CleopatraDesignSystem_e9996c;
const I=window.ClpIcons;
const [tab,setTab]=React.useState("profile");
const [confirm,setConfirm]=React.useState(false);
return <div data-screen-label="Settings" style={{display:"flex",flexDirection:"column",gap:24,maxWidth:860,margin:"0 auto"}}>
<div><h1 style={{fontSize:28}}>Settings</h1><p style={{color:"var(--text-2)",fontSize:14,marginTop:4}}>Your profile, notifications and billing.</p></div>
<Tabs value={tab} onChange={setTab} items={[{id:"profile",label:"Profile"},{id:"notifications",label:"Notifications"},{id:"billing",label:"Billing"}]}/>
{tab==="profile"?<Card title="Profile" subtitle="How you appear to your council" footer={<><Button variant="ghost">Cancel</Button><Button onClick={()=>toast("ok","Profile saved","Your changes are live.")}>Save changes</Button></>}>
<div style={{display:"flex",flexDirection:"column",gap:18}}>
<div style={{display:"flex",alignItems:"center",gap:16}}><Avatar name="Naya Hassan" size={56}/><div style={{display:"flex",gap:8}}><Button variant="secondary" size="sm">Upload photo</Button><Button variant="ghost" size="sm">Remove</Button></div></div>
<div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:16}}>
<Field label="First name"><Input defaultValue="Naya"/></Field>
<Field label="Last name"><Input defaultValue="Hassan"/></Field>
<Field label="Email" hint="Used for sign-in and receipts."><Input type="email" defaultValue="naya@cleopatra.app" leading={I.mail}/></Field>
<Field label="Role"><Select defaultValue="admin" options={[{value:"admin",label:"Administrator"},{value:"scribe",label:"Scribe"},{value:"viewer",label:"Viewer"}]}/></Field>
</div>
<Field label="Bio" hint="Visible to your council only."><Textarea rows={3} defaultValue="Steward of the Alexandria ledger."/></Field>
</div>
</Card>:null}
{tab==="notifications"?<Card title="Notifications" subtitle="When Cleopatra may speak" footer={<Button onClick={()=>toast("ok","Preferences saved","Notification rules updated.")}>Save preferences</Button>}>
<div style={{display:"flex",flexDirection:"column",gap:20}}>
<div style={{display:"flex",flexDirection:"column",gap:12}}>
<Switch label="Contract status changes" defaultChecked/>
<Switch label="Treasury threshold alerts" defaultChecked/>
<Switch label="Oracle briefings"/>
<Switch label="Council mentions" defaultChecked/>
</div>
<hr className="clp-hairline" style={{margin:0}}/>
<div style={{display:"flex",flexDirection:"column",gap:10}}>
<span className="clp-caps">Digest frequency</span>
<div style={{display:"flex",gap:20}}><Radio name="digest" label="Daily"/><Radio name="digest" label="Weekly" defaultChecked/><Radio name="digest" label="Monthly"/></div>
</div>
<Field label="Quiet hours end" hint="No notifications before this hour."><div style={{maxWidth:320}}><Slider min={5} max={12} defaultValue={8} showValue unit=":00"/></div></Field>
</div>
</Card>:null}
{tab==="billing"?<div style={{display:"flex",flexDirection:"column",gap:16}}>
<Alert tone="warn" title="Payment method expiring" onDismiss={()=>{}}>Your card ending 4021 expires this month. Update it before 1 September.</Alert>
<Card title="Plan" subtitle="Billed annually">
<div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:12}}>
{[{n:"Scribe",p:"$29",d:"For a single steward",cur:false},{n:"Consul",p:"$79",d:"Small councils, 5 seats",cur:false},{n:"Sovereign",p:"$199",d:"Full palace, unlimited seats",cur:true}].map(pl=>
<div key={pl.n} style={{border:"1px solid "+(pl.cur?"var(--border-gold)":"var(--border-1)"),borderRadius:"var(--r-md)",padding:16,display:"flex",flexDirection:"column",gap:8,background:pl.cur?"var(--gold-wash)":"transparent"}}>
<div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}><span style={{fontWeight:600,fontSize:14}}>{pl.n}</span>{pl.cur?<Badge tone="gold">Current</Badge>:null}</div>
<div><span className="clp-num" style={{fontSize:22,fontWeight:500}}>{pl.p}</span><span style={{fontSize:12,color:"var(--text-3)"}}> /mo</span></div>
<span style={{fontSize:12,color:"var(--text-2)"}}>{pl.d}</span>
{pl.cur?<Button size="sm" variant="ghost" disabled>Selected</Button>:<Button size="sm" variant="secondary" onClick={()=>toast("info","Plan change","A steward will confirm your change by email.")}>Switch</Button>}
</div>)}
</div>
</Card>
<Card title="Usage">
<div style={{display:"flex",flexDirection:"column",gap:16}}>
<Progress label="Document storage" value={62} showValue/>
<Progress label="Oracle queries" value={31} showValue/>
</div>
</Card>
<Card title="Danger zone" subtitle="Irreversible actions">
<div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:16}}>
<p style={{fontSize:13,color:"var(--text-2)",maxWidth:420}}>Archiving the workspace seals the ledger and revokes all council access.</p>
<Button variant="danger" onClick={()=>setConfirm(true)}>Archive workspace</Button>
</div>
</Card>
<Modal open={confirm} onClose={()=>setConfirm(false)} title="Archive workspace" footer={<><Button variant="ghost" onClick={()=>setConfirm(false)}>Cancel</Button><Button variant="danger" onClick={()=>{setConfirm(false);toast("danger","Workspace archived","The ledger has been sealed.");}}>Archive</Button></>}>
Type is not required — this is a demonstration. Archiving seals all 86 contracts and cannot be undone.
</Modal>
</div>:null}
</div>;}
window.SettingsScreen=SettingsScreen;
