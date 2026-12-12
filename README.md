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

You need a Cloudflare account (the domain's DNS is already there) and Node 20 or newer.

```sh
cd worker
npx wrangler login
npx wrangler d1 create sadie-orders          # copy the database_id into wrangler.toml
npx wrangler d1 execute sadie-orders --remote --file=schema.sql
npx wrangler secret put STUDIO_PASSWORD      # the password Sadie will use
npx wrangler secret put SESSION_SECRET       # any long random string, e.g. from `openssl rand -hex 32`
```

Uncomment the `routes` line in `wrangler.toml` so the API answers at `api.signedbysadie.com`, then deploy:

```sh
npx wrangler deploy
```

`js/config.js` points the site at `https://api.signedbysadie.com`.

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
