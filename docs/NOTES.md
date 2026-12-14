# Notes

The public navigation link points to https://blyg.anthonymaiorana.com/. Studio runs independently of Astro. Publishing an article does not require a site build.

## Write in the browser

1. Sign in at https://blyg.anthonymaiorana.com/studio.
2. In Compose, choose **thread**. Write or paste Markdown, starting with a heading such as `# Article title`.
3. Choose **Full Editor** to check the preview. On a small screen, choose the preview pane.
4. Save a draft. Check the visibility and use **publish** yourself when ready.

## Send a new draft from Codex

Keep article files outside this public repository. Use Node 22.12 or later. In Studio, under **More → Client access**, create a manual REST API token with only the permission to create and edit drafts (`owner:draft`). Clear the default read permission. Keep the token in a private credential store and make it available to the command as `BLYGGER_DRAFT_TOKEN`. Never paste it into chat, site code, Git, or a command argument.

```sh
node scripts/blygger-draft.mjs /path/to/article.md
```

The command verifies the grant before sending text, requests a Markdown preview, creates one new unpublished Thread, and prints its owner-only editing URL. It never updates an existing item. If a request times out, check Studio before retrying. The token itself also permits editing and deleting drafts and uploading media. Keep it private. Manual tokens expire after 30 days in Studio 0.80.0. Revoke or replace them in Client access.

An unpublished draft is distinct from a version published to Studio's private notebook. The helper creates drafts only. No publishing or notebook permission is needed.

## Maintenance

Use the [official release](https://github.com/blygger/blygger-studio/releases) and check its SHA256SUMS, migration notes and upgrade instructions. Back up Studio before upgrading. Keep the Worker, DB and MEDIA bindings independent of the website and other services. Never use the site deployment or build environment to send a draft. After a change, check the public home, feed, logged-out Studio redirect and a private draft preview.
