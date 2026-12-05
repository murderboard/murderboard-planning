# TODO

Things decided or noticed but not built yet. Newest thinking first within each group.

## Hosting and setup (needs you)
- [ ] Set `CRON_SECRET` in Vercel and redeploy, so the nightly backup runs. Check Vercel's Cron Jobs page that it fires with the multi-service setup.
- [ ] Turn on the hosted MCP: add the server in Clerk, set `MCP_RESOURCE_URL` in Vercel, add the connector in claude.ai (steps in `docs/MCP.md`).
- [ ] Check in a private window that a signed-out visitor sees the Clerk sign-in form, and that a share link opens without sign-in.
- [ ] Add the plothack.com domain: app on a subdomain (e.g. `plan.plothack.com`), share links at `plothack.com/s/<token>`, MCP at `mcp.plothack.com`. Update the address in Clerk, Vercel and claude.ai together if the MCP address changes.

## Backups
- [ ] Git backup: nightly job commits each project's `project.json` to a separate private GitHub repo through the API, only when it changed. Fine-grained PAT with Contents read/write on that one repo (`BACKUP_GITHUB_REPO`, `BACKUP_GITHUB_TOKEN`). The backup includes the answer key, so the repo must be private.
- [ ] Restore from a backup file (there is no in-app restore yet).
- [ ] Back up published board images and other generated files, or confirm they can always be regenerated.

## Offline
- [ ] Phase 1: read-only offline cache (the installed app opens and shows the last-seen plan with no connection).
- [ ] Phase 2: offline editing with a local copy (PGlite) and replay sync when back online.

## Cleanups
- [ ] Prefix board and image file names with the project (`boards/NN-title.png` can collide across projects in one bucket).
- [ ] Show the server's real error in the web app when hosted, instead of "Is it running? (`npm run dev`)".
- [ ] Drop the two leftover git stashes and the redundant `fix/bundle-migrations` branch in the repo.

## Features not yet requested
- [ ] Soft delete / trash for cards and chapters.
- [ ] Import beyond cards.
- [ ] A dynamic interactive board for readers.
