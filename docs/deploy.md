# Deploy on merge

When CI passes on a push to `main`, the Deploy workflow deploys `main` to the Raspberry Pi. You can also start it by hand from the Actions tab (Deploy, then Run workflow).

## How it works

1. The GitHub runner joins the tailnet as an ephemeral node with the tag `tag:ci`. When the job ends, an ephemeral node leaves the tailnet.
2. The runner connects over SSH to `nate@100.124.254.77` with a deploy key.
3. On the Pi, `authorized_keys` gives that key one forced command: `scripts/pi-ci-deploy.sh`. A forced command runs in place of any command that the client sends.
4. `pi-ci-deploy.sh` runs `pi-deploy.sh` and then starts `winspool-scores` without waiting for it.

The deploy key cannot open a shell, forward ports, or run any other command.

## One-time setup

### Tailscale

1. In the tailnet policy file, add `tag:ci` to `tagOwners`.
2. Add a grant that lets `tag:ci` reach the Pi on port 22 only:

   ```json
   {"src": ["tag:ci"], "dst": ["100.124.254.77"], "ip": ["tcp:22"]}
   ```

3. Create an OAuth client with the `auth_keys` write scope and the tag `tag:ci`.

### GitHub secrets

| Secret | Value |
|---|---|
| `TS_OAUTH_CLIENT_ID` | The OAuth client ID |
| `TS_OAUTH_SECRET` | The OAuth client secret |
| `PI_SSH_KEY` | The private deploy key |
| `PI_KNOWN_HOSTS` | The Pi host key line from `ssh-keyscan -t ed25519 100.124.254.77` |

If the Pi gets a new tailnet address, set the repository variable `PI_HOST` to it and update `PI_KNOWN_HOSTS`.

### Pi

Add the public deploy key to `/home/nate/.ssh/authorized_keys` on one line:

```
restrict,command="/home/nate/awardwinninglisteners/scripts/pi-ci-deploy.sh" ssh-ed25519 AAAA... github-actions-deploy@awardwinninglisteners
```

## To revoke the deploy key

Remove its line from `authorized_keys` on the Pi. The workflow then fails at the SSH step, and nothing else changes.
