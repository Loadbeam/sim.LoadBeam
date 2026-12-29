export interface Option {
  name: string;
  /** Seconds until clients are served again, or null when they never are. */
  recovery: number | null;
  /** Dollars a month, rounded as the cockpit shows them. */
  cost: number;
}

export interface LandingResults {
  /** When the prices were last compared with AWS. */
  checkedOn: string;
  one: Option;
  dns: Option;
  accelerated: Option;
  faster: Option;
}
