import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { isIP } from "node:net";
const domain = process.argv[2];
if (
  !domain ||
  isIP(domain) ||
  !/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(domain)
)
  throw Error("Pass a DNS domain such as lab.example.org");
const roots = ["site", "caller0", "caller1", "caller2", "publisher"];
const hosts = roots.map((r, i) => (i ? r + "." + domain : domain));
execFileSync(process.execPath, ["build.mjs"], {
  stdio: "inherit",
  env: { ...process.env, ORIGINS: hosts.map((h) => "https://" + h).join(",") },
});
writeFileSync(
  "dist/Caddyfile",
  hosts
    .map(
      (h, i) =>
        h +
        " {\n root * /srv/" +
        roots[i] +
        '\n header Access-Control-Allow-Origin "*"\n header Cache-Control "no-store"\n header Referrer-Policy "no-referrer"\n file_server\n}',
    )
    .join("\n"),
);
console.log("Deployment prepared for " + hosts.join(", "));
