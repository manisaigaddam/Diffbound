# Solana Change Impact Lab

Run the same Solana workflows before and after a proposed change to see what breaks downstream.

The first experiment changes a Token-2022 transfer fee from 0% to 5%. LiteSVM executes the transfers. The report compares spendable and withheld balances, then checks how those balances affect invoice reconciliation and a one-to-one vault accounting model in JavaScript. The expected result is baseline pass, candidate fail, corrected pass. The corrected invoice remains open when it receives less than the amount due.

## Replay and store the evidence

On AWS Linux with Node 22 or newer, run `npm ci --include=optional` and `npm run demo`. The deterministic replay writes `artifacts/report.json`.

Apply `supabase/schema.sql` in the Supabase SQL Editor. Copy `.env.example` to `.env` on the runner and fill in the Supabase credentials. If Firecrawl is configured, `npm run upstream` checks the official Token-2022 documentation and attaches the source evidence to a matching replay.

Run `npm run publish` to store a private run. To share that demo evidence, run `npm run publish -- --public` and keep the printed run ID.

## Host the report on Vercel

Import the repository using the Next.js preset, Root Directory `web`, and Node.js 22 or newer. Set these production environment variables before deployment:

- `SUPABASE_URL` for the same Supabase project.
- `SUPABASE_PUBLISHABLE_KEY` for read access to published reports.
- `IMPACT_DEFAULT_RUN_ID` for the demo run ID printed by the publisher.

Supabase write credentials and the Firecrawl key belong on the AWS runner. Open the deployed site in an incognito window and download the evidence JSON from the report to verify the judge experience.
