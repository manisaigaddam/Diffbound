<p align="center"><img src="web/app/icon.svg" width="76" alt="Diffbound"></p>

# Diffbound

Rehearse a Solana change with the same starting accounts and transactions. Compare what moved, what downstream workflows recorded, and what the runtime charged before you ship.

## What the demo does

An invoice asks for 100 tokens. The sender pays 100, but a new 5% token fee leaves the receiver with 95 spendable tokens. The old invoice logic marks it paid and the old vault logic hands out 100 shares. The replay compares those decisions with the actual balances.

| Replay | Spendable credit | Invoice records | Vault issues | Accounting result |
| --- | ---: | --- | ---: | --- |
| Before the fee | 100 | Paid | 100 shares | Pass |
| Fee with gross accounting | 95 | Paid | 100 shares | Fail |
| Fee with net accounting | 95 | Open | 95 shares | Pass |

LiteSVM executes the real Token-2022 transfers. The invoice and the first vault calculations are application models. The separate vault rehearsal compiles a custom Rust program with two versions and exercises deposit, migration, and withdrawal through Token-2022 CPIs.

## Try the public demo

Open [Diffbound](https://diffbound.vercel.app), enter a transfer amount, invoice amount, and fee policy, and click **Run replay**. The form creates a Supabase job. The GitHub Actions worker runs fresh Token-2022 transfers with your inputs. The result appears below the form with measured spendable balances, compute use, and the invoice and vault accounting outcomes. Open the shareable report for the full execution trace and evidence download.

Run [the live queue migration](supabase/live-replays.sql) after the report schema. The scheduled worker checks the queue about every five minutes depending on runner scheduling. For an interactive demo, start **Actions → Live Replay Worker → Run workflow** to keep a runner polling for twelve minutes. The public form accepts fixture values and dispatches only the fixed Token-2022 workloads.

## Publish a demo without AWS

1. In GitHub, open **Settings → Secrets and variables → Actions**. Add `FIRECRAWL_API_KEY` and `SUPABASE_SECRET_KEY` under **Secrets**. Add `SUPABASE_URL` under **Variables**. Apply [the schema](supabase/schema.sql) to that Supabase project if it has not been set up.
2. Open **Actions → Publish Demo → Run workflow** on `main`. GitHub runs the replay, Firecrawl records the source documentation, and the workflow publishes the report to Supabase. Copy the 64-character report ID from the workflow's **Summary**.
3. In Vercel, set the production variables `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `IMPACT_DEFAULT_RUN_ID`. Redeploy and open the public site in incognito. Check that it shows **Published run**, both accounting buttons respond, and **Download JSON** works.

## Run it from a fork

1. Open **Actions → Release Replay**. Enable workflows in the fork if prompted.
2. Choose **Run workflow** and enter `500` basis points. Select **gross** for the accounting regression or **net** for the fix.
3. Open the job summary and download **release-trace-evidence**, even on a failed gate. Unzip the artifact and open `report.json` in **Run the same test → Inspect your evidence** on the site.

The job runs on GitHub's Linux runner. It needs no AWS account, wallet, faucet, Firecrawl key, or Supabase project. PRs run the settings committed in `scenarios/transfer-fee.json`. To require the check before merging, add the replay job as a required status check in your repository.

Run the same check on Linux or macOS with Node 22+:

```sh
npm ci --include=optional
npm run demo
npm run gate -- --fee-bps 500 --accounting gross
npm run gate -- --fee-bps 500 --accounting net
npm run verify -- ./artifacts/report.json
```

`npm run demo` writes the comparison without making a red candidate exit with an error. The `gate` command exits unsuccessfully on a failed or inconclusive release. Each report includes the selected fixture, the dependency lock hash, starting token account and mint bytes, the runtime clock, observed program invocations, before and after balances, and measured compute units. The token program is supplied by the locked LiteSVM package. The comparison checks the scoped fixture accounts and clock.

## Rehearse a program upgrade

The Diffbound vault program is deployed at [`CQ6sGUKxrnY8jtkEuLozXMEGsRxX6RAzYcvPCdCtZY72` on Solana devnet](https://explorer.solana.com/address/CQ6sGUKxrnY8jtkEuLozXMEGsRxX6RAzYcvPCdCtZY72?cluster=devnet). The completed migration and redemption rehearsal runs in LiteSVM.

Run **Actions → Vault Rehearsal** to compile and execute both versions in LiteSVM. The harness checks a fee-free deposit in v1, confirms v1 safely declines a fee-bearing deposit in simulation, migrates the same vault accounts to v2, and checks that existing shares survived. It then deposits 100 fee-bearing tokens for 95 shares and withdraws 50 gross tokens for 47.50 spendable credit. The workflow archives both compiled binaries and the measured rehearsal report.

For an optional public devnet rehearsal, use the two build artifacts, a machine with the Solana CLI and Node 22+, and a dedicated devnet signer funded for two program deployments and the fixture transactions. The runner creates a fresh program ID and deploys both versions at that address. Keep the signer and generated program keypair out of Git. Verify the result with the printed confirmed transaction signatures.

```sh
npm ci --include=optional
npm run vault:rehearse -- --devnet-keypair /path/to/devnet-keypair.json artifacts/v1/rehearsal_vault.so artifacts/v2/rehearsal_vault.so
```

## Serve the report on Vercel

1. Import this repository using the Next.js preset and set Root Directory to `web` with Node.js 22 or newer. Set `IMPACT_GITHUB_REPOSITORY` to your `owner/repo` so the site can open the Actions workflow.
2. To serve a published run, apply `supabase/schema.sql` and set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in Vercel. The site can also inspect action artifacts locally in the browser.
3. On a trusted runner, download and extract the Action artifact into `artifacts/`. Use the root `.env.example` to set the Supabase write credentials there. Run `npm run publish` to store a private copy or `npm run publish -- --public` after reviewing the evidence.
4. Set `IMPACT_DEFAULT_RUN_ID` in Vercel to the published run ID and redeploy. Open the production URL and download the evidence in an incognito window.

Firecrawl is optional. `npm run upstream` checks Solana's transfer-fee documentation, reruns the fixture when the captured content changes, and attaches the documentation hash. Keep its key and Supabase write credentials on the trusted runner.

## Record the demo

1. **0:00–0:25.** Show the 100-token payment and the 5% fee. Point at the 95 spendable tokens.
2. **0:25–0:55.** Open the replay results. Explain why an invoice for 100 stays open and a vault with 95 tokens should issue 95 shares.
3. **0:55–1:30.** Show the red and green Actions runs, starting accounts, and compute measurements. Download one run and open its evidence on the site.
4. **1:30–2:00.** If the vault job has completed, show the migration output and preserved shares. Use a devnet explorer link only for a confirmed live rehearsal.

## Next workloads

Add a reproducible oracle-slot coherence scenario, then a protocol upgrade fixture owned by a second team. Require explicitly declared dependencies alongside observed program invocations before using the graph to skip CI work. Treat capacity as measured instruction compute today and add write contention only with an independent benchmark.
