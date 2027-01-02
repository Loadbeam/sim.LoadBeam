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
| `cli-page` | The CLI page's approved stack: `failover` with six targets per zone, a 10 s health check interval, and Traffic doubles and Lose 1 zone. Its `stack.yaml` meets the goal in both |
| `cli-page-drift` | `cli-page` with the interval set to 30 s in the Terraform. Checked against `cli-page/stack.yaml`, it differs in both regions |

To make a plan again, in its folder:

```sh
tofu init
tofu plan -out tfplan
tofu show -json tfplan > plan.json
```

`applied/` holds states from a real `terraform apply`, written with
`terraform show -json` after applying `alias` and `failover` against the
[AWS emulator](https://github.com/aws/aws-emulator) (commit `116d8f3`), with
Terraform 1.17.3 and version 6.75.0 of the AWS provider. The emulator needs
real IDs, so a separate root made the VPCs, certificates, hosted zone and the
`alias` subnets first, and `failover` was changed to create its own subnets,
so its state holds each subnet's zone. Each `-drifted` state is the same stack
applied again with the us-east-1 health check interval changed from 30 to 10.
The emulator names a load balancer `127.0.0.1:<port>`, which Route 53 stores
escaped in the `alias` record. Account IDs and ARNs are the emulator's.

`scripts/terraform-pipeline.sh` runs every fixture as a user's pipeline would:
Terraform plans it, then `loadbeam run --plan` checks it. CI runs it with real
Terraform on every change to the command line or the export. Run it locally
after `pnpm build:cli`, with `TERRAFORM=tofu` to use OpenTofu.

`scripts/terraform-apply.sh` goes one step further, as a deploy job would. It
starts the [AWS emulator](https://github.com/aws/aws-emulator) and applies
`apply/prereq`: the VPCs, internet gateways, AMIs, imported certificates and
hosted zone the stack needs. Then it applies `failover` with the files in
`apply/stack`, which point it at the emulator and give each region three
subnets. It checks the state with `loadbeam run --state`: the matching file
passes, and a wrong zone count and a later health check change both exit 3.
CI runs it with AWS's emulator package, pinned by version and SHA-256. Run it
locally with the path to an emulator binary, after `pnpm build:cli`.
