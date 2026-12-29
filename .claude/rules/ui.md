---

paths:

- "apps/*/src/**"
- "apps/*/**/*.html"
- "apps/*/public/**"
- "packages/ui/**"
- "packages/cockpit/**"

---

# Interface rules

- Share links are untrusted. Parse them against the strict schema, reject
  unknown fields and never render them as HTML.
- No inline scripts and no inline `style` attributes in HTML: the content
  security policy blocks them.
- Simulation runs in the worker. Nothing on the main thread takes over 50 ms.
- WCAG 2.2 AA: full keyboard use, visible focus, reduced motion respected, no
  meaning carried by colour alone, and a table for every chart.
- Explanations come from engine events. Never infer a cause in the interface.
- Test at 360 px wide, in light and dark.
