// MDF_PUBLISHING=off (the desktop app until its owner configured his own engine and YouTube
// credentials): nothing may move a video toward YouTube. The worker refuses the upload and
// the privacy change and runs no publishing clock; here the ops that plan, approve, schedule
// or confirm a publication are refused and the Pubblica pages say why. Vetoes, cancels and
// rule deletions stay allowed: they only take publishing away.
export const PUBLISHING_OFF_MESSAGE =
  "La pubblicazione su YouTube è disattivata su questa installazione. Per attivarla, configura il tuo motore e il tuo account YouTube in Le tue chiavi, poi riavvia MellodifAI.";

export function publishingOffMessage(lang: "it" | "en"): string {
  return lang === "it"
    ? PUBLISHING_OFF_MESSAGE
    : "YouTube publishing is turned off on this installation. To turn it on, set up your engine and YouTube account in Your keys, then restart MellodifAI.";
}

export const PUBLISHING_OPS: ReadonlySet<string> = new Set([
  "publish_postiz",
  "publish_postiz_retry",
  "publish_plan",
  "publish_draft_edit",
  "publish_schedule",
  "publish_request_approval",
  "publish_approval_decide",
  "publish_reopen",
  "publish_rule_save",
  "admin_enqueue_publish",
  "admin_confirm_publication",
]);

export function publishingOff(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.MDF_PUBLISHING === "off";
}
