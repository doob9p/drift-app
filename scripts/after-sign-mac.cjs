/**
 * electron-builder afterSign hook (mac).
 *
 * The app is ad-hoc signed (identity "-") because there is no Developer ID yet.
 * An ad-hoc signature's default designated requirement is its own cdhash, which
 * changes every build. Squirrel.Mac (electron-updater) only installs an update
 * that satisfies the running app's designated requirement, and macOS keys TCC
 * permissions (microphone) on it too — so with the default every update would
 * be rejected and permissions re-prompted.
 *
 * Re-sign only the outer bundle (nested helpers/frameworks keep their own
 * signatures) with a stable requirement: the bundle identifier.
 */
const { execFileSync } = require("node:child_process");
const path = require("node:path");

exports.default = async function afterSign(context) {
  if (context.electronPlatformName !== "darwin") return;
  const appId = context.packager.appInfo.id;
  if (!appId) throw new Error("after-sign-mac: appId is missing");
  const appPath = path.join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`
  );
  execFileSync(
    "codesign",
    [
      "--force",
      "--sign",
      "-",
      "--preserve-metadata=entitlements,flags",
      `-r=designated => identifier "${appId}"`,
      appPath,
    ],
    { stdio: "inherit" }
  );
  execFileSync("codesign", ["--verify", "--deep", "--strict", appPath], {
    stdio: "inherit",
  });
  console.log(`  • ad-hoc designated requirement set  identifier=${appId}`);
};
