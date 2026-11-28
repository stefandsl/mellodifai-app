---
slug: publish-youtube
order: 5
group: production
icon: arrow
title: Publish to YouTube with approvals
title_it: Pubblica su YouTube con approvazione
summary: Build a YouTube publishing plan, lint title and thumbnail pairing, schedule a Rome-time slot, and keep a veto window open until handoff.
summary_it: Prepara un piano di pubblicazione YouTube, verifica titolo e miniatura, fissa uno slot orario e mantieni aperta la finestra di veto fino all'invio.
readTime: 4 min
heroCover: /site/recipes/office-monday-satire/cover.jpg
heroAlt: Publishing dashboard preview showing title, thumbnail text, and approval status
heroAlt_it: Anteprima della dashboard di pubblicazione con titolo, testo miniatura e stato approvazione
---

## Create a draft plan on the Publish dashboard

Open `/projects/[id]/publish` for a song with a completed video render. YouTube is active today; other platforms are listed in the dashboard as coming soon behind the same provider interface.

1. Click Start plan to create a draft publication plan for YouTube with default metadata.
2. Fill in the four draft fields: `title` (1 to 100 characters, no `<` or `>`), `thumbnail_text` (up to 60 characters), `description` (up to 5000 characters), and comma-separated `tags` (up to 500 characters total).
3. Choose a cover frame from the extracted candidate frames or keep the default thumbnail, then inspect the phone preview card on the right to check mobile title truncation.

:::cards
- Live pairing lint | Flags empty fields, oversized tags, or titles that clash with the thumbnail text before you request approval.
- Automatic chapters | When a song has at least three chapters of 10 seconds or more starting at 0:00, requesting approval appends the chapter list once to the frozen description.
:::

## Set the slot and approve in the app

Pick a future date and time in the Slot field (always interpreted in `Europe/Rome` time regardless of browser timezone) and click Schedule.

- Every plan requires explicit owner approval in `/projects/[id]/publish` or `/settings/publishing` (or an active standing rule whose platform, price cap, and veto window all match).
- Any edit to title, description, tags, thumbnail text, or slot automatically cancels a pending approval card so the approved payload never drifts.
- After approval, the video uploads as **private** first and switches to public only at the scheduled slot by MellodifAI's own clock.

## Use the veto window or recover a held plan

While a plan is `scheduled`, the dashboard displays the veto deadline countdown. You or any token with `create` scope can veto the release right up until provider handoff begins.

- If the worker misses a slot by more than six hours, or a render fails QA, MellodifAI fails closed: the video stays private and the plan moves to `held` with a clear reason.
- From a `held` state (when no handoff reached YouTube), click Reopen in the dashboard to move the plan back to `draft` and request a fresh approval.

```bash label="Prepare and preview a publish plan with the CLI"
mellodifai publish-plan <version_id>
mellodifai publish-preview <schedule_id>
```

```bash label="Schedule a slot and request owner approval"
mellodifai publish-schedule <schedule_id> "2026-12-01T18:00:00+01:00"
mellodifai publish-request <schedule_id>
```
