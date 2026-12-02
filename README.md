# ai-ideas-hub

Shared hub for AI ideas: projects, owners and tasks.
Live site: https://uriyastapps.github.io/ai-ideas-hub/

## Stack
- Static site in `docs/` served by GitHub Pages
- Supabase Auth (Google provider) + Postgres with Row Level Security
- Realtime updates via Supabase Realtime

## Access
Only `uriya19@gmail.com` and `orichayun@gmail.com`.
Enforced in the database by `ideas_is_team()` in `supabase/schema.sql`; the UI list is `TEAM` in `docs/config.js`. Change both together.
The publishable key in `docs/config.js` is public by design. Nothing is readable without signing in as a team member.

## Tables
- `ideas_projects`: name, idea, owner, status
- `ideas_tasks`: project_id, title, assignee, status, notes
- `ideas_updates`: project_id, text, author
