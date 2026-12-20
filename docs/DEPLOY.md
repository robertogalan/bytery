# Deploying with Bytery

Each project picks one deploy provider. You fill in a short form, Bytery does the rest when a task ships.

## The one rule

Deploy credentials never reach an agent. Tokens and keys are encrypted on disk (`secrets.json`, AES-256-GCM,
key in `<data dir>/key`, both readable only by your user). The server decrypts them only at the moment it
deploys, and it runs the deploy itself. No agent gets them in its prompt or its environment. The Shipper
agent only decides and reports. Secret fields are write-only in the UI: you can replace them, not read them back.

## Status at a glance

| Provider | Status | Notes |
|---|---|---|
| Linux server (SSH) | Ready | Local mode is covered by tests that run real commands. |
| GitHub Actions | Ready | Uses the `gh` CLI on the Bytery host. |
| None | Ready | Stops at the pull request. |
| Vercel | Untested | Written from Vercel's API reference. Never run against a real account. |
| AWS | Untested | Written from the AWS CLI reference. Never run against a real account. |
| Netlify, Cloudflare Pages, Fly.io, Render, Railway | Planned | The form exists, deploys answer "planned". |

## Linux server (SSH)

What to enter:
- Host, user and port (22 if left empty).
- Deploy command: what to run on the server, for example `cd /srv/app && git fetch && git checkout $BYTERY_SHA && ./restart.sh`.
- Health URL: a page that answers 200 when the app is up.
- Private key (secret): a key the server accepts for that user. It must not need a passphrase.

What Bytery does:
- Writes the key to a temp file only your user can read, runs
  `ssh -i <key> -p <port> -o StrictHostKeyChecking=accept-new -o BatchMode=yes user@host <command>`,
  shows the output live, then deletes the key file, also when the deploy fails.
- Your command can read `BYTERY_SHA` (the commit), `BYTERY_BRANCH` and `BYTERY_ENV`
  (`preview`, `staging` or `production`).
- Rollback runs the same command with `BYTERY_SHA` set to the last good commit and `BYTERY_ROLLBACK=1`.
  Your command decides what a rollback means.
- The first connection to a new host trusts its key (`accept-new`). A changed host key later stops the deploy.

Local mode: set Host to `local` (or leave it empty) and the command runs with `sh -c` on the Bytery machine,
inside the project checkout. No key needed. Good for an app that lives on the same box as Bytery.

## GitHub Actions

What to enter: the workflow file or name (for example `deploy.yml`) and a health URL.

What Bytery does: after the merge it finds the newest run of that workflow on the branch, checks it every
10 seconds for up to 20 minutes, and reads the result. Your workflow does the deploying, so your deploy
secrets stay in GitHub.

Limits:
- Rollback is not automatic. Revert the commit and the workflow redeploys.
- Bytery takes the newest run on the branch. If the run for the new commit has not been registered yet and
  an older run is already finished, it can read the older result.
- Needs `gh` installed and logged in on the Bytery host.

## Vercel (untested)

What to enter:
- Access token (secret), from vercel.com/account/tokens.
- Team ID, only when the project belongs to a team.
- Project name. Defaults to the Bytery project id.

A free Hobby account works, but Vercel limits Hobby to personal, non-commercial use. Use a paid plan for
anything that makes money.

The project repo must be on GitHub, and your Vercel account needs the Vercel GitHub app installed with
access to that repo.

What Bytery does:

| Step | Call |
|---|---|
| Setup: is there a project? | `GET /v9/projects/<name>` |
| Setup: create and link to the repo, when there is none | `POST /v11/projects` with `{ name, gitRepository: { type: "github", repo: "owner/repo" } }` |
| Deploy | `POST /v13/deployments` with `{ name, target, gitSource: { type: "github", ref, sha, repo, org } }`. `target` is `production` for production and left out for a preview |
| Wait | `GET /v13/deployments/<id>` every 3 seconds, up to 10 minutes, until `readyState` is `READY`, `ERROR` or `CANCELED` |
| Rollback | `GET /v9/projects/<name>` for the project id, then `POST /v1/projects/<projectId>/rollback/<deploymentId>` |

Every call sends `Authorization: Bearer <token>` and adds `?teamId=` when a team is set.

All five calls match Vercel's published API reference (the OpenAPI file at https://openapi.vercel.sh) as
read in December 2026. None of them has been run against a real Vercel account. Expect to fix small things
on first use. Known open points:
- The staging environment deploys as a Vercel preview.
- Setting environment variables on the Vercel project is not built.
- Rollback only makes sense for production deployments, and on Hobby Vercel only allows going back to the
  previous production deployment.
- Rollback returns once Vercel accepts the request. Bytery does not wait for it to finish; the health check
  that follows is the proof.

## AWS (untested)

What to enter: access key ID and secret access key (both secret), region, and a target.

The AWS CLI (`aws`) must be installed on the Bytery host. The keys are handed to that one `aws` process as
environment variables and nowhere else.

- Target `amplify`: enter the Amplify app ID and branch name. Bytery runs
  `aws amplify start-job --job-type RELEASE` and checks `aws amplify get-job` until the job succeeds or
  fails, up to 20 minutes.
- Target `s3`: enter the bucket, the build folder (for example `dist`) and, if you use CloudFront, the
  distribution ID. Bytery runs `aws s3 sync <folder> s3://<bucket> --delete`, then
  `aws cloudfront create-invalidation --paths '/*'`. Bytery does not build the site: the build folder must
  already exist in the checkout.
- Target `ec2`: use the Linux server provider with the instance's host and key.

Rollback is not built for AWS. Redeploy the earlier commit.

Nothing here has been run against a real AWS account, and the CLI was not installed on the machine where
this was written.

## Planned

Netlify, Cloudflare Pages, Fly.io, Render and Railway show up in the picker as planned. Each has a token
field, and a deploy answers "planned" without doing anything. Use Vercel, a Linux server or GitHub Actions
for now.

## None

Bytery opens the pull request and stops. You merge and deploy your own way.

## Health checks

After a deploy Bytery requests the health URL right away and then every 3 seconds until it gets a 2xx answer
or the timeout passes. A URL without `http://` or `https://` is read as `https://`. A redirect, a 4xx or a
5xx does not count as healthy.
