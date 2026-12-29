// Reads AWS's public price list and writes the few prices Loadbeam uses.
// Format: https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/using-the-aws-price-list-bulk-api-fetching-price-list-files-manually.html
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
// By path, not by package name: the Prices workflow runs this before
// installing anything, so there is no node_modules to find the package in.
import { VCPUS } from "../packages/engine/src/vendors/aws-instances.ts";
import { AWS_REGIONS } from "../packages/engine/src/vendors/aws-regions.ts";

const HOST = "https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws";
export const FILE = "packages/engine/src/vendors/aws-prices.json";

const INSTANCES = Object.keys(VCPUS);
/** Regions downloaded at once. EC2's file for one region is hundreds of MB. */
const AT_ONCE = 4;

/** @typedef {Record<string, string>} Row */
/** @typedef {(row: Row) => boolean} Test */

/**
 * Splits one line of CSV. AWS quotes cells, except empty ones.
 * @param {string} line
 */
export function splitCsv(line) {
  const cells = [];
  const cell = /(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/y;
  while (cell.lastIndex <= line.length) {
    const match = cell.exec(line);
    if (!match) throw new Error(`Unreadable line: ${line.slice(0, 200)}`);
    cells.push((match[1] ?? match[2] ?? "").replaceAll('""', '"'));
    if (match[3] === "") break;
  }
  return cells;
}

/**
 * Keeps only the lines that mention `hint`, since some files are over 300 MB.
 * @param {AsyncIterable<string>} lines
 * @param {string} hint
 */
export async function readRows(lines, hint) {
  /** @type {string[] | undefined} */
  let header;
  /** @type {Row[]} */
  const rows = [];
  for await (const line of lines) {
    if (!header) {
      if (line.startsWith('"SKU"')) header = splitCsv(line);
    } else if (line.includes(hint)) {
      const cells = splitCsv(line);
      const row = Object.fromEntries(
        header.map((name, i) => [name, cells[i] ?? ""]),
      );
      if (row.TermType === "OnDemand" && row.Currency === "USD") rows.push(row);
    }
  }
  if (!header) throw new Error("The file has no header.");
  return rows;
}

/**
 * The only price that fits. Anything else means AWS changed its files.
 * @param {Row[]} rows
 * @param {string} what
 * @param {Test} test
 */
export function onePrice(rows, what, test) {
  const prices = new Set(
    rows.filter(test).map((row) => Number(row.PricePerUnit)),
  );
  const [price] = prices;
  if (prices.size !== 1 || !price) {
    throw new Error(`Expected one price for ${what}, not ${[...prices]}.`);
  }
  return price;
}

/**
 * Every tier, which must connect. Only the first one may be free.
 * @param {Row[]} rows
 * @param {string} what
 * @param {Test} test
 */
export function priceTiers(rows, what, test) {
  const tiers = rows
    .filter(test)
    .map((row) => ({
      from: Number(row.StartingRange),
      upTo: row.EndingRange === "Inf" ? null : Number(row.EndingRange),
      price: Number(row.PricePerUnit),
    }))
    .sort((a, b) => a.from - b.from);
  const connected = tiers.every(
    ({ from, price }, i) =>
      from === (tiers[i - 1]?.upTo ?? 0) &&
      (price > 0 || (i === 0 && price === 0 && tiers.length > 1)),
  );
  if (!connected || tiers.at(-1)?.upTo !== null) {
    throw new Error(`Broken tiers for ${what}: ${JSON.stringify(tiers)}.`);
  }
  return tiers.map(({ upTo, price }) => ({ upTo, price }));
}

/** The usage type without its region prefix, such as USW2-. Ireland is EU-. */
const usage = (/** @type {Row} */ row) =>
  (row.usageType ?? "").replace(/^(EU|[A-Z]{2,4}\d)-/, "");

/**
 * @param {string} path
 * @param {string} hint
 */
async function download(path, hint) {
  // A hundred large files: one dropped or stalled connection should not end
  // the run, so each gets a time limit and three tries.
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(`${HOST}/${path}/index.csv`, {
        signal: AbortSignal.timeout(15 * 60_000),
      });
      if (!response.ok || !response.body) {
        throw new Error(`${path} answered ${response.status}.`);
      }
      const input = Readable.fromWeb(
        /** @type {import("node:stream/web").ReadableStream} */ (response.body),
      );
      return await readRows(createInterface({ input }), hint);
    } catch (error) {
      if (attempt === 3) throw error;
      console.log(`Retrying ${path}: ${error}`);
    }
  }
}

/**
 * @param {string} region
 * @param {Row[]} accelerator
 */
async function regionPrices(region, accelerator) {
  const [balancers, transfer, ec2] = await Promise.all([
    download(`AWSELB/current/${region}`, "LoadBalanc"),
    download(`AWSDataTransfer/current/${region}`, "DataTransfer-Out-Bytes"),
    download(`AmazonEC2/current/${region}`, "BoxUsage:"),
  ]);
  const balancer = (/** @type {string} */ operation) => {
    const fee = (/** @type {string} */ type) =>
      onePrice(
        balancers,
        `${type} for ${operation} in ${region}`,
        (row) =>
          usage(row) === type &&
          row.operation === `LoadBalancing:${operation}` &&
          row["Location Type"] === "AWS Region",
      );
    return { hour: fee("LoadBalancerUsage"), unit: fee("LCUUsage") };
  };
  const { area } =
    AWS_REGIONS[/** @type {keyof typeof AWS_REGIONS} */ (region)];
  const premium = new RegExp(`^${area}-([A-Z]{2})-OUT-Bytes-Internet$`);
  const edges = new Set(
    accelerator.flatMap((row) => premium.exec(row.usageType ?? "")?.[1] ?? []),
  );
  return {
    instances: instancePrices(ec2, region),
    ALB: balancer("Application"),
    NLB: balancer("Network"),
    dataOut: priceTiers(
      transfer,
      `data out of ${region}`,
      (row) =>
        usage(row) === "DataTransfer-Out-Bytes" &&
        row["To Location"] === "External",
    ),
    acceleratorPremium: Object.fromEntries(
      [...edges]
        .sort()
        .map((edge) => [
          edge,
          onePrice(
            accelerator,
            `the premium from ${area} to ${edge}`,
            (row) =>
              row.usageType === `${area}-${edge}-OUT-Bytes-Internet` &&
              Number(row.PricePerUnit) > 0,
          ),
        ]),
    ),
  };
}

/**
 * On-demand Linux prices of the types this region offers. Not every type is
 * in every region, so a missing one is left out.
 * @param {Row[]} rows
 * @param {string} region
 */
export function instancePrices(rows, region) {
  /** @type {Record<string, number>} */
  const prices = {};
  for (const type of INSTANCES) {
    const test = (/** @type {Row} */ row) =>
      usage(row) === `BoxUsage:${type}` &&
      // This operation, with nothing after it, is plain Linux.
      row.operation === "RunInstances" &&
      row.Unit === "Hrs";
    if (rows.some(test))
      prices[type] = onePrice(rows, `${type} in ${region}`, test);
  }
  return prices;
}

/**
 * GB a month that cost nothing, across all regions.
 * @param {Row[]} rows
 */
function freeDataOut(rows) {
  const free = rows.filter(
    (row) =>
      row.usageType === "Global-DataTransfer-Out-Bytes" &&
      Number(row.PricePerUnit) === 0,
  );
  const amount = Number(free[0]?.EndingRange);
  if (free.length !== 1 || !(amount > 0)) {
    throw new Error("The free data allowance has changed.");
  }
  return amount;
}

async function currentPrices() {
  const accelerator = await download("AWSGlobalAccelerator/current", "Global");
  const dns = await download("AmazonRoute53/current", "Route53");
  const allowance = await download(
    "AWSDataTransfer/current/us-east-1",
    "Global-DataTransfer-Out-Bytes",
  );
  /** @type {Record<string, Awaited<ReturnType<typeof regionPrices>>>} */
  const regions = {};
  // A few regions at a time, to go easy on AWS and finish within the job.
  const names = Object.keys(AWS_REGIONS);
  for (let i = 0; i < names.length; i += AT_ONCE) {
    const batch = names.slice(i, i + AT_ONCE);
    const found = await Promise.all(
      batch.map((region) => regionPrices(region, accelerator)),
    );
    batch.forEach((region, j) => {
      regions[region] = /** @type {(typeof found)[number]} */ (found[j]);
    });
  }
  // A type priced nowhere is a typo, or AWS has renamed it.
  const priced = new Set(
    Object.values(regions).flatMap((one) => Object.keys(one.instances)),
  );
  const unknown = INSTANCES.filter((type) => !priced.has(type));
  if (unknown.length > 0) {
    throw new Error(`No region prices ${unknown.join(", ")}.`);
  }
  // Every region must price Global Accelerator to every place customers are.
  const edges = new Set(
    Object.values(regions).flatMap((one) =>
      Object.keys(one.acceleratorPremium),
    ),
  );
  for (const [region, { acceleratorPremium }] of Object.entries(regions)) {
    const missing = [...edges].filter((edge) => !(edge in acceleratorPremium));
    if (missing.length > 0) {
      throw new Error(`No accelerator premium from ${region} to ${missing}.`);
    }
  }
  const dnsPrice = (/** @type {string} */ type) =>
    onePrice(dns, type, (row) => row.usageType === type);
  return {
    regions,
    freeDataOut: freeDataOut(allowance),
    acceleratorHour: onePrice(
      accelerator,
      "an accelerator",
      (row) => /hour/i.test(row.Unit ?? "") || row.Unit === "Hrs",
    ),
    route53: {
      hostedZone: priceTiers(
        dns,
        "hosted zones",
        (row) => row.usageType === "HostedZone",
      )[0]?.price,
      healthChecks: priceTiers(
        dns,
        "health checks",
        (row) => row.usageType === "Health-Check-AWS",
      ),
      healthCheckOption: dnsPrice("Health-Check-Option-AWS"),
      queries: priceTiers(
        dns,
        "queries",
        (row) => row.usageType === "DNS-Queries",
      ),
      latencyQueries: priceTiers(
        dns,
        "latency queries",
        (row) => row.usageType === "LBR-Queries",
      ),
    },
  };
}

if (import.meta.main) {
  const prices = await currentPrices();
  /** @type {{ checkedOn?: string }} */
  let old = {};
  try {
    old = JSON.parse(readFileSync(FILE, "utf8"));
  } catch {
    // The first run has nothing to compare with.
  }
  const { checkedOn: _, ...before } = old;
  if (JSON.stringify(before) === JSON.stringify(prices)) {
    console.log("No price changed.");
  } else {
    const checkedOn = new Date().toISOString().slice(0, 10);
    const text = JSON.stringify({ checkedOn, ...prices }, null, 2);
    writeFileSync(FILE, `${text}\n`);
    console.log(`Prices changed. Wrote ${FILE}.`);
  }
}
