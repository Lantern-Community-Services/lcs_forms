# Forms as code

Built forms kept as `lcs-form` JSON. Push one to the app (from `backend/`):

    npm run forms -- push ../forms/<name>.json [--publish] [--note "what changed"]

The file name is the form's URL name (`intake.json` → `/f/intake`). See the root README,
"Form builder → Forms as code", and Admin → AI form builder for the format reference.

## Code forms (`forms/code/<slug>/`)

Copies of code forms (form.json, pages, lib, server) kept for review alongside the platform
changes they need. The site is still where they live: change one in Admin → Code forms or
through the lantern-forms MCP (`write_files`, `publish_code_form`), and every site backs its
forms up to `lcs_forms_form_backup` on its own. Nothing here is built or deployed by CI.

- `client-forms`: the release, acknowledgement and medical refusal forms, in English and
  Spanish (Anish's 12/19 requests). On Azure dev.
- `resources`: the staff links page (123 links, 49 sites). Its form.json lists all 49 sites in
  "links", so it needs the raised limit in `backend/src/apps/project.ts` (20 → 200). On Azure
  dev as a draft with 20 until then.
