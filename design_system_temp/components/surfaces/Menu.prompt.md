Dropdown menu anchored to a trigger; closes on select or outside click.

```jsx
<Menu align="right" trigger={<IconButton icon={<MoreIcon/>} label="More"/>} items={[{label:"Rename",onSelect:rename},{divider:true},{label:"Delete",danger:true,onSelect:del}]}/>
```
