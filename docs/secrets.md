# The bus Secret: `urb-agents-console-bus`

How the collector's two given values get onto a cluster, as a repeatable procedure — not a thing
that happened once in a throwaway script. Written so the same deploy can be repeated on any
cluster this console runs on, imac's today and others later, without reinventing it each time.
(Which clusters those are, and their addresses, belong to the platform's own, private
documentation — not to this public repository; see `project-urb-agents-console.md`'s "Public
home".)

🔴 **The repository is public and no secret ever enters it** (`project-urb-agents-console.md`,
contract 1). This file documents the *procedure* — commands with placeholders — never a real
token or key. Nothing here is a manifest `kustomize` applies; it is read by whoever runs it.

## The two values

| Key | What it is | Used by |
| --- | --- | --- |
| `token` | A GitHub **fine-grained personal access token**, scoped to the single repository `terchris/urb-agents` (the bus), with **Contents: Read-only**, **Issues: Read-only**, **Metadata: Read-only** (mandatory on every fine-grained token). Nothing is written to the bus from this pod, so no write permission is requested. | the initContainer's fetch of `urb` (Contents), and `urb events` (Issues) — `docs/ops-host/pods.md` in `terchris/urb-agents`, read with `urb cat`, not cloned here |
| `events-key` | `URB_EVENTS_KEY`: a random value, **at least 16 characters**, that `urb events --json` uses to hash task ids before they leave the bus. **Must never change** once the collector has run against it: a new value gives every event a new hashed id, so the next run would insert every row a second time instead of recognising it. | `urb events --json` only (#1651) |

Both are independent **per cluster**: each deployment of this console gets its own `token` and its
own `events-key`. There is no reason to share either value across clusters — each has its own
database, so there is nothing to de-duplicate between them.

## 1. Generate `token`

On github.com → Settings → Developer settings → **Fine-grained personal access tokens** → Generate
new token:

- **Repository access**: only `terchris/urb-agents`.
- **Permissions**: Contents — Read-only; Issues — Read-only. (Metadata — Read-only is automatic.)
- **Expiration**: GitHub requires one. Pick something you'll remember to renew (90 or 365 days);
  renewing only ever touches this one key — see "Rotating `token`" below.

Copy the token once; GitHub will not show it again.

## 2. Generate `events-key`

```sh
openssl rand -hex 16   # 32 hex characters = 32 bytes, well over the 16-character minimum
```

Save this value **outside the cluster** before you create the Secret — a password manager, or
wherever Terje keeps secrets that must survive `kubectl delete namespace`. UIS has no backups
(#1677): the Secret is the only copy on the cluster, and losing it re-keys every event stored
under it.

## 3. Apply: `kubectl create secret`, namespace `fleet`

Assumes `kubectl` already points at the right cluster and context — getting there is platform
access, not this repository's concern.

```sh
kubectl create secret generic urb-agents-console-bus \
  --namespace fleet \
  --from-literal=token='<the fine-grained PAT from step 1>' \
  --from-literal=events-key='<the value from step 2>'
```

If the namespace does not exist yet, create it first (`kubectl create namespace fleet`) or do this
after the database step (`uis configure postgresql`, `project-urb-agents-console.md`) adopts it —
either order is fine; this Secret and `urb-agents-console-db` do not depend on each other.

## 4. Verify, without ever printing a value

```sh
kubectl get secret urb-agents-console-bus -n fleet
kubectl describe secret urb-agents-console-bus -n fleet
```

`describe` prints each key and its byte length only — never the value — which is enough to catch
the usual mistakes: a missing key, an empty one, or a token pasted with a trailing newline (one
byte too long).

## Rotating `token`

`token` can be rotated any time; `events-key` never should be (see above). Rotate one key without
touching the other by reading the existing `events-key` back out of the live Secret:

```sh
kubectl create secret generic urb-agents-console-bus \
  --namespace fleet \
  --from-literal=token='<the new PAT>' \
  --from-literal=events-key="$(kubectl get secret urb-agents-console-bus -n fleet -o jsonpath='{.data.events-key}' | base64 -d)" \
  --dry-run=client -o yaml | kubectl apply -f -
```

The collector picks up the new `token` on its next pod restart (it reads the Secret as an
environment variable, not a mounted file that updates live).

## The pruning guard — do not add this Secret to `manifests/`

`urb-agents-console-db` survives ArgoCD only because ArgoCD does not track it (#1737, #1740,
`PLAN-001` 5.1a, completed). The same applies here: **never** put `urb-agents-console-bus` in
`kustomization.yaml`'s `resources`, never let it pick up `commonLabels`, and never widen the
`labels:` block in `kustomization.yaml` to match it. Any of those would let ArgoCD adopt it —
and prune it on the next sync that doesn't find it in git, since git never holds it. `collector.yaml`
and `deployment.yaml` only ever reference both Secrets by name, through `secretKeyRef`.
