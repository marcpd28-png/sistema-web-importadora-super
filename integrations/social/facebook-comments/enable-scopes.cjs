// For the self-hosted builder image with its reduced Messenger permission list.
// Restore just the Page comment permissions, including the SSO reuse check.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const original = ["public_profile", "pages_manage_metadata", "pages_read_engagement",
  "pages_messaging", "pages_show_list", "business_management"];
const previous = JSON.stringify(original);
const updated = JSON.stringify([...original, "pages_read_user_content", "pages_manage_engagement"]);

function enableScopes(root) {
  let chunks = 0;
  let dialogs = 0;
  for (const file of fs.readdirSync(root, { recursive: true })) {
    if (!file.endsWith(".js")) continue;
    const target = path.join(root, file);
    const source = fs.readFileSync(target, "utf8");
    if (!source.includes(previous) && !source.includes(updated)) continue;
    const output = source.replaceAll(previous, updated);
    if (source !== output) fs.writeFileSync(target, output);
    const checked = fs.readFileSync(target, "utf8");
    assert(!checked.includes(previous) && checked.includes(updated));
    if (checked.includes("dialog/oauth") && checked.includes("rerequest")) dialogs++;
    chunks++;
  }
  // Fail the image build on upstream bundle drift. Never deploy a partial patch.
  assert.equal(chunks, 7, "Review Messenger bundles before updating this image");
  assert.equal(dialogs, 5, "Review OAuth dialog generation before updating this image");
  console.log("Verified Messenger comment scopes", { chunks, dialogs });
}

if (require.main === module) enableScopes("/app/apps/builder/.next/server/chunks");
module.exports = { enableScopes };
