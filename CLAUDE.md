# LoadQ app — rules for every machine (iMac and MacBook)

## App updates (EAS Update / OTA): one branch, never publish a partial bundle

An `eas update` replaces the WHOLE JavaScript bundle on every driver's phone. If the branch you
publish from is missing a feature that another machine published, that feature disappears from
every phone. This happened on 2026-12-05/06: the iMac published the seat list in Mon chargement,
then the MacBook published probation + urgence from `ship-loadq-1.2.6` without it — drivers lost
the seat list; the next iMac update would have removed the probation card in turn.

Before ANY `eas update`:

1. `git fetch origin`
2. Make sure your branch contains both app branches:
   `git log --oneline HEAD..origin/ship-loadq-1.2.6` and
   `git log --oneline HEAD..origin/loadq-open-to-board` must both print nothing.
   If either prints commits, merge it first (no force-push, no rebase of shared history).
3. Commit what you are publishing and push it, so the other machine gets it on its next pull.
   Never publish from uncommitted work.
4. Keep `version` in app.json at the current runtime (1.2.26) unless a new store build is planned —
   a bump silently orphans every installed phone.

Since 2026-12-06 `ship-loadq-1.2.6` and `loadq-open-to-board` point at the same commit. Keep them
together: after you push one, fast-forward the other (`git push origin HEAD:<other-branch>`).

The `~/Desktop/LoadQ` checkout on the iMac (branch `loadq-tablet`) is the tablet site
(admin.loadq.ca, `admin-web/`) and SQL migrations only — its app code is stale. Never publish an
app update from it.
