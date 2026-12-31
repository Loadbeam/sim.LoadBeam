# Terraform fixtures

Real plans for `tests/unit/terraform-plan.test.ts`. Each folder holds a stack
exported by the simulator (`main.tf`), the `stack.yaml` it was exported with,
and `plan.json`, written by OpenTofu 1.11.2 with version 6.27.0 of the AWS
provider. The plans need no AWS account: `ci_override.tf` gives the provider
test keys and turns off its calls, and `terraform.tfvars` fills in the network.

| Folder | Stack |
|---|---|
| `failover` | Two regions, Route 53 failover, Auto Scaling |
| `drift` | `failover` with three settings changed, one value from a data source and one from a resource the same apply creates. Checked against `failover/stack.yaml` |
| `accelerator` | Two regions behind Global Accelerator |
| `latency` | Route 53 latency records, an ACM certificate, fixed instances |
| `alias` | One region, two zones, a Route 53 alias |
| `nlb` | Network Load Balancers |
| `module` | `alias`, inside a module. Checked against `alias/stack.yaml` |

To make a plan again, in its folder:

```sh
tofu init
tofu plan -out tfplan
tofu show -json tfplan > plan.json
```

The `state.json` files stand in for `terraform show -json` after an apply,
until one can be applied against an emulator. They are made from the plans:

```sh
node tests/fixtures/terraform/state-from-plan.mjs failover/plan.json > failover/state.json
```

`scripts/terraform-pipeline.sh` runs every fixture as a user's pipeline would:
Terraform plans it, then `loadbeam run --plan` checks it. CI runs it with real
Terraform on every change to the command line or the export. Run it locally
after `pnpm build:cli`, with `TERRAFORM=tofu` to use OpenTofu.
