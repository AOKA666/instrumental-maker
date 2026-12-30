import { spawnSync } from "node:child_process";

const env = {
  ...process.env,
  NEXT_PUBLIC_BUILD_ENV: "production",
  NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL || "https://instrumentalmaker.online",
};

function run(cmd, args) {
  const res = spawnSync(cmd, args, { stdio: "inherit", env, shell: process.platform === "win32" });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

run("npm", ["run", "build"]);
const major = Number(process.versions.node.split(".")[0]);
const wranglerPkg = major >= 22 ? "wrangler" : "wrangler@4.14.0";
run("npx", ["-y", wranglerPkg, "deploy", "--env", "production", "--keep-vars"]);
