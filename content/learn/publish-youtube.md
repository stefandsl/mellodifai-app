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
heroAlt: Cover art for Monday office satire
heroAlt_it: Copertina di Satira sul lunedi d'ufficio
---

## Prepare the YouTube draft

Open **Publish** for a project whose video has been approved. On the YouTube dashboard, select **Prepare the publication**.

1. Enter **Title** and **Thumbnail text**. Use the phone preview to check that the two phrases work together at thumbnail size.
2. Fill in **Description** and **Tags, comma separated**. Resolve the errors beside the draft before scheduling.
3. In **Cover**, choose a candidate frame if one is available or use **Default thumbnail**. Select **Save draft** to keep the edits.

:::cards
- Title and thumbnail | Give the viewer a reason to read both. The editor flags repeated wording.
- Phone preview | Inspect the small image and title before requesting approval.
:::

## Schedule and approve

Set a future date and time in **Publication slot (Rome time)**, then select **Schedule**. This saves your edits and requests approval for that slot.

- Review the approval card in the dashboard or publishing settings. Choose **Approve** to authorize the plan or **Reject** to decline it.
- The approved video uploads privately. It becomes public at the scheduled time.

## Stop or revise a release

Use **Veto** before provider handoff to stop a scheduled release. If the plan is held, check the reason. When the handoff has not reached YouTube, **Back to draft** returns it to draft for a fresh approval.

```bash label="Prepare and preview a publish plan with the CLI"
mellodifai publish-plan <version_id>
mellodifai publish-preview <schedule_id>
```

```bash label="Schedule a slot and request owner approval"
mellodifai publish-schedule <schedule_id> "<future-slot-in-ISO-8601-format>"
mellodifai publish-request <schedule_id>
```
