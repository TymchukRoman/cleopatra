function AppShell({route,onRoute,crumbs,actions,onLogout,children}){
const {SideNav,TopBar,Breadcrumbs,IconButton,Avatar,Input,Badge,Menu,Tooltip}=window.CleopatraDesignSystem_e9996c;
const I=window.ClpIcons;
return <div style={{display:"flex",height:"100vh",overflow:"hidden"}}>
<SideNav value={route} onChange={onRoute}
 header={<span style={{display:"flex",alignItems:"center",gap:10}}><img src="../../assets/mark.svg" width="22" height="22" alt=""/><span className="clp-brand" style={{fontSize:13,color:"var(--text-1)"}}>Cleopatra</span></span>}
 sections={[
 {label:"Overview",items:[{id:"dashboard",label:"Dashboard",icon:I.home},{id:"insights",label:"Insights",icon:I.chart,end:<Badge tone="gold">3</Badge>},{id:"reports",label:"Reports",icon:I.doc}]},
 {label:"Ledger",items:[{id:"contracts",label:"Contracts",icon:I.scroll},{id:"treasury",label:"Treasury",icon:I.vault},{id:"council",label:"Council",icon:I.users}]},
 {label:"System",items:[{id:"settings",label:"Settings",icon:I.gear}]}]}
 footer={<div style={{display:"flex",alignItems:"center",gap:10,padding:"2px 10px"}}>
  <Avatar name="Naya Hassan" size={32} status="online"/>
  <div style={{flex:1,minWidth:0}}><div style={{fontSize:13,fontWeight:500,whiteSpace:"nowrap"}}>Naya Hassan</div><div style={{fontSize:11,color:"var(--text-3)"}}>Sovereign plan</div></div>
  <Tooltip content="Sign out"><IconButton icon={I.logout} label="Sign out" size="sm" onClick={onLogout}/></Tooltip>
 </div>}/>
<div style={{flex:1,display:"flex",flexDirection:"column",minWidth:0}}>
<TopBar left={<Breadcrumbs items={crumbs}/>} actions={<>
 <Input size="sm" placeholder="Search…" leading={I.search} style={{width:200}}/>
 <Tooltip content="Notifications"><IconButton icon={I.bell} label="Notifications"/></Tooltip>
 <Tooltip content="Help"><IconButton icon={I.help} label="Help"/></Tooltip>
 {actions}
 <Menu align="right" trigger={<span style={{cursor:"pointer",display:"inline-flex"}}><Avatar name="Naya Hassan" size={32}/></span>}
  items={[{label:"Profile",icon:I.users,onSelect:()=>onRoute("settings")},{label:"Settings",icon:I.gear,onSelect:()=>onRoute("settings")},{divider:true},{label:"Sign out",icon:I.logout,danger:true,onSelect:onLogout}]}/>
</>}/>
<main style={{flex:1,overflowY:"auto",padding:"28px 32px",background:"var(--bg)"}}>{children}</main>
</div>
</div>;}
window.AppShell=AppShell;
