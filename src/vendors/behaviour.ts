export interface Behaviour {
  /** What the engine does. */
  rule: string;
  label: "documented" | "approximated";
  /** For an approximated rule, the closest page the vendor has. */
  source: string;
  checkedOn: string;
}
