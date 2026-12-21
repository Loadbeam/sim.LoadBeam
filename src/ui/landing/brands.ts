// Official marks are added by hand, from each company's own brand page. See
// brands/README.md. Until one is there, its name is shown as text.
const MARKS = import.meta.glob<string>("./brands/*.svg", {
  eager: true,
  import: "default",
});

export const markOf = (name: "github" | "cloudflare"): string | undefined =>
  MARKS[`./brands/${name}.svg`];
