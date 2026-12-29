// The companies' own files, from their press kits. See brands/README.md.
const MARKS = import.meta.glob<string>("./brands/*.{svg,png}", {
  eager: true,
  import: "default",
});

const mark = (file: string): string => {
  const url = MARKS[`./brands/${file}`];
  if (!url) throw new Error(`Missing brand file: ${file}`);
  return url;
};

export const GITHUB_BLACK = mark("github-black.svg");
export const GITHUB_WHITE = mark("github-white.svg");
export const LINKEDIN_BLUE = mark("linkedin-in-bug.png");
export const LINKEDIN_WHITE = mark("linkedin-in-bug-white.png");
export const X_BLACK = mark("x-logo-black.png");
export const X_WHITE = mark("x-logo-white.svg");
export const CLOUDFLARE = mark("cloudflare.png");
export const TERRAFORM_ON_LIGHT = mark("terraform-mark-on-light.svg");
export const TERRAFORM_ON_DARK = mark("terraform-mark-on-dark.svg");
