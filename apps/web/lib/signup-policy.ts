// D3: the web entry point is opt-in. The auth service retains its own policy.
export function signupOpen(): boolean {
  return process.env.MELLODIFAI_SIGNUP_OPEN === "1";
}
