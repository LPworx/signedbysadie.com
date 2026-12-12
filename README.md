# signedbysadie.com

The website for Signed by Sadie, plus a small order system.

| Path | What it is |
| --- | --- |
| `/` | The public website. The order form creates an order and opens the customer's order page. |
| `/track/?c=CODE` | The customer's private order page: progress, mock-up approval and messages with Sadie. |
| `/studio/` | Sadie's studio, behind a password: order board, messages, mock-ups, stages, prices and notes. |
| `worker/` | The API, a Cloudflare Worker with a D1 database. |

Orders move through five stages: Request received, Mock-up, Approval, Started and Complete.
Sending a picture marked as the mock-up moves an order to Approval.
The customer's Approve button moves it to Started. Asking for changes moves it back to Mock-up.

If the API cannot be reached, the order form falls back to copying the request for an Instagram message.

## Set up the API (once)

GitHub deploys the API to Cloudflare by itself (`.github/workflows/deploy-api.yml`).
It runs when `worker/` changes on main, and from the Actions tab with "Run workflow".
It needs two repository secrets, under Settings > Secrets and variables > Actions:

| Secret | Value |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | A Cloudflare API token from the "Edit Cloudflare Workers" template, with "D1: Edit" added. |
| `STUDIO_PASSWORD` | The password Sadie will type to open the studio. |
| `RESEND_API_KEY` | Optional. Turns on the order-received email. Verify signedbysadie.com in Resend first. |
| `CLOUDFLARE_ACCOUNT_ID` | Optional. Only needed if the token can see more than one account. |

The workflow creates the `sadie-orders` database, its tables, the Worker, the `api.signedbysadie.com` domain and a login key.

To deploy by hand instead: `cd worker`, `npx wrangler login`, `npx wrangler d1 create sadie-orders`,
put the id in `wrangler.toml`, then run `d1 execute sadie-orders --remote --file=schema.sql`,
`deploy`, and `secret put` for `STUDIO_PASSWORD` and `SESSION_SECRET`.

## Run it locally

```sh
cd worker
printf 'STUDIO_PASSWORD=test-password\nSESSION_SECRET=dev-secret\n' > .dev.vars
npx wrangler d1 execute sadie-orders --local --file=schema.sql
npx wrangler dev --port 8787                 # API
python3 -m http.server 8788 --directory ..    # site, in another terminal
node test/flow.mjs                           # end-to-end API check
```

Open http://localhost:8788/ for the site and http://localhost:8788/studio/ for the studio.
