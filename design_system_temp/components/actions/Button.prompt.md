Core action button; brushed-gold primary for the single most important action, secondary/ghost for everything else.

```jsx
<Button variant="primary" size="md" onClick={save}>Save changes</Button>
<Button variant="secondary" iconLeft={<PlusIcon/>}>New record</Button>
```

variant: primary (gold, max one per view) | secondary (outline) | ghost (quiet) | danger (terracotta). loading swaps the left icon for a spinner.
