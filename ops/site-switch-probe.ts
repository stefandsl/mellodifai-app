import { probeSiteSwitch } from "./lib/site-switch-probe.js";

const result = await probeSiteSwitch(
  "http://127.0.0.1:3000",
  "http://127.0.0.1:3080",
);
console.log(JSON.stringify(result));
if (!result.ok) process.exitCode = 1;
