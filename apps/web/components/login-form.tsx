import { t } from "@mellodifai/shared";

// Native POST is also the no-script fallback. The island enhances pending and error feedback.
export function LoginForm({ lang }: { lang: "it" | "en" }) {
  return (
    <form
      method="post"
      data-auth-form
      data-unavailable={t(lang, "auth.unavailable")}
    >
      <label htmlFor="email">{t(lang, "auth.email")}</label>
      <input
        id="email"
        name="email"
        type="email"
        autoComplete="email"
        required
        maxLength={254}
      />
      <button type="submit" name="intent" value="send">
        {t(lang, "auth.sendLink")}
      </button>
      <label htmlFor="code">{t(lang, "auth.code")}</label>
      <input
        id="code"
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
      />
      <button type="submit" name="intent" value="verify">
        {t(lang, "auth.verifyCode")}
      </button>
      <p role="status"></p>
    </form>
  );
}
