
# Paper Bible (paper.bible)

Web application for creating customized, printable Bible documents in professional
book/booklet format. Users select Bible passages from 1,000+ languages, customize
styling (fonts, margins, columns), add decorative title pages and custom content,
then generate print-ready PDFs — compiled in the browser via Typst (WASM), with a
server fallback for low-memory devices.

Live at [paper.bible](https://paper.bible). MIT No Attribution license.


## Architecture & Data Flow

**Frontend:** Vue 3 SPA (Vite + Vuetify 3 + TypeScript + vue-router), hosted on S3 + CloudFront
  (AWS, `us-west-2`, one CloudFormation stack — see `infra/cloudformation.yml`)
**Data:** Firebase Auth (anonymous by default) + Firestore (designs, version metadata)
  + Cloud Storage (PDFs, uploaded fonts and images, error reports) — these three stay on
  Firebase; only hosting and compute moved to AWS
**PDF engine:** Typst — in the browser via a WASM worker, and on a Lambda function (Typst CLI)
  as fallback/regeneration path
**API:** one server codebase deployed as two Lambda functions sharing one container image
  (`SERVER_ROLES` env picks the handler): `paper-bible-light` (every `/api` route, 512MB),
  behind one API Gateway HTTP API that CloudFront routes `/api/*` to, and `paper-bible-compile`
  (3GB/4GB ephemeral storage, fonts synced from S3 into `/tmp` on cold start — see
  `server/src/lambda_bootstrap.ts`), which has no HTTP route at all: light's `/api/compile` and
  `/api/preview` check a job and invoke it asynchronously
**Shared assets:** the public assets bucket (`https://assets.paper.bible/`, S3 + CloudFront,
  same AWS account) is owned and published by the separate
  [bookcover repo](https://github.com/gracious-tech/bookcover) — top-level dirs: `fonts/`
  (curated set + Noto fallbacks), `docs/`/`frames/`/`backgrounds/` (bookcover generator
  assets), and `typst/<npm version>/` (vendored typst.ts WASM, write-once since consumers pin
  version dirs with immutable caching). In dev the bookcover repo's dev server serves the same
  tree at `http://localhost:5301/generator_assets/` (see `ASSETS_PREFIX` in
  `app/src/services/typst.ts`); the compile Lambda syncs `fonts/`/`backgrounds/`/`frames/` from the
  bucket directly (same-account IAM, not a public fetch) into its own `/tmp` on first
  invocation per execution environment, since Lambda has no bucket-as-filesystem mount the way
  Cloud Run's GCS FUSE volume did

### Data flow: user input to PDF

1. Every visitor is signed in anonymously (`ensure_signed_in()` in `auth.ts`); sign-in
   with Google/email-link upgrades the account in place (work retained)
2. The user edits a design's `Blueprint` — the reactive `blue` singleton mirrors the
   currently open Firestore `designs/{id}` doc (`designs.ts` syncs both directions, debounced
   field-level writes so co-editors don't clobber each other)
3. `DisplayPreview.vue` shows a truncated preview beside the editor as they edit. A phone has
   no room for it, so its editor's button reads **Preview** and opens `DialogPhonePreview.vue`
   instead, with Keep editing / Build it. Both are one standalone SVG per page plus the cover
   (`preview.ts`), laid out by `DisplayPreviewPages.vue`: a phone's ~30 pages one under another,
   its cover's front then back panel first; a desktop's ~50 as the PDF preview always showed them
   (both far fewer for a book of pictures, whose window also ends at 10 or 16 of them, as they
   cost a browser far more than text: see `truncate_for_preview`), at one
   scale: the whole cover with its bleed cropped and its spine marked (`crop_cover_svg()`),
   then facing-page spreads, with a note (HTML now) only at an end the window cuts off.
   Both zoom (pinch, Ctrl+wheel, or the toolbar's slider, as the bookcover editor does): a
   desktop's zoom is physical, 1× being print size, with A4/US Letter widths drawn to hold a
   sheet against while the slider is open; a phone's is relative to its pages filling the
   width (`preview_zoom.ts`, `DisplayPreviewZoom.vue`).
   Whenever the browser fails at a preview, the server makes it instead (`POST /api/preview`,
   see `server_preview.ts`): on a phone after 20s, while on a desktop the server only races a
   browser that's taken 10s. A phone that can't cope (out of memory, too slow, a tab that died
   mid-compile) is switched to compiling everything on the server for good; a desktop only
   once the server keeps winning, and it re-checks its browser every so often (`compile_mode.ts`,
   localStorage). A desktop in that mode previews on the server once per opening and then on
   Refresh, not as they edit
4. On "Build it" (`BtnGenerate.vue`), the design as it is at the click is snapshotted, the
   design force-flushed, and the snapshot frozen into an immutable `versions/{id}` doc (blueprint
   + custom-font snapshot + a `save_token`), then compiled in the browser and uploaded to Storage
   (`version_compile.ts: compile_and_upload`). A tab compiles one build at a time
   (`claim_compile_turn()`), and a lost connection is waited out rather than costing the work
   done (`network_retry.ts`)
5. A book with any interior image (a passage's or a story slide's, `has_interior_images()`) is
   never compiled in the browser: its full-size originals can run even a powerful computer's
   WASM heap out of memory, which often kills the tab with no error to catch. It goes straight
   to the server, as does every build on a device in server mode (`compile_mode.ts`).
   Its painted/torn images are frozen as chosen and framed by the server as it compiles (see the
   framing gotcha), so the browser never downloads their full-size originals
6. If the in-browser (WASM) compile fails, the client calls `POST /api/compile`, which answers
   `202` once it has accepted the job; the compile Lambda then compiles the same frozen
   blueprint with the Typst CLI and records the outcome on the version doc (see the
   async-compile gotcha). A cover that fails in the browser alone goes the same way with
   `cover_only` (the interior is published first, its cover `pending`) — except a cover bound
   into the interior (see the bound-cover gotcha), whose failure sends the whole version
   instead, as its `doc.pdf` isn't published without it. A tab that dies
   mid-compile throws nothing to fall back from (iOS reloads a page that runs out of memory),
   so opening a design hands the user's pending versions the server hasn't started to it
   (`resume_abandoned_versions()`), and a stuck version's Retry always goes to the server —
   unless its `doc.pdf` already landed and only the status write was lost, which Retry adopts
   in place (`adopt_pending_pdf()`; create-once means it couldn't be re-uploaded anyway)
7. PDFs live in Storage for 1 year (GCS lifecycle rule), or a month when the server builds an
   interior of `LARGE_PDF_BYTES` (100MB) or more, typically a book of many pictures; *only the
   PDFs expire* — the metadata and the design's frozen `version_assets/` snapshots stay, so the
   PDF can be regenerated (same hybrid path) afterwards
8. Designs can be shared via a secret invite link (adds the recipient as an editor); versions
   are public by id alone — sharing them is just sharing the `/designs/{id}/{version}` URL, no
   token involved. Viewing someone else's version (without edit access) records a
   `users/{uid}/viewed/{design_id}` entry, surfaced as "Read access" on `/designs`

### Key architectural patterns

- **Anonymous-first auth:** everyone is a real Firebase Auth user; linking keeps the
  uid, credential conflicts trigger a server-side account merge (`/api/merge_account`)
- **Immutable versions:** Firestore rules forbid changing `blueprint`/`owner`/`created`/
  `design_id`/`copied_from`/`custom_fonts`/`save_token`/`wizard_draft`/`simple_mode`/
  `pdf_path`/`title`/`cover_render_version`; only lifecycle fields (status/pages/expiry/
  error) may change. "Keep own copy" creates both a new design and a new version under the
  recipient (server-mediated, Admin SDK, since it writes under a different owner) — see
  `handle_copy_version()` in `server/src/share.ts`
- **Design co-editing:** designs store `content_items` (map keyed by item id) +
  `content_order` (array) so concurrent edits to different items/fields merge cleanly;
  same-field conflicts are last-write-wins (see converters in `designs.ts`, and the shared
  `split_blueprint_doc()`/`join_blueprint_doc()` in `typst/src/blueprint_doc.ts` that both the
  client and server use so the two never drift apart on how a `Blueprint` maps to these fields)
- **`save_token` (has-unrendered-changes detection):** `designs.ts` writes a fresh opaque
  token (`generate_token()`) alongside `modified` on every flush; `versions.ts` copies it
  verbatim onto each new version at freeze time. `design_needs_editor` (in `versions.ts`)
  compares the two by *equality*, not a timestamp/order comparison — comparing two
  independently-resolved `serverTimestamp()`s by order can't be relied on across two different
  docs, but copying one exact value and checking equality sidesteps that entirely
- **Design invite links vs. public versions:** design ids are not enough on their own —
  editing is a permission grant, so invite links carry a separate `share_token` that a server
  route (`/api/redeem_design_invite`) validates before adding the caller to `editor_uids`.
  Versions are read-only and already keyed by an unguessable url64 id (`generate_token()`), so
  the id itself is the whole capability — Firestore/Storage rules allow public read directly,
  no server hop or token needed to view metadata or download the PDF
- **Same-origin API:** CloudFront routes `/api/*` to one API Gateway HTTP API, which routes
  everything (`ANY /api/{proxy+}`) to the light Lambda (Vite proxies everything to
  `localhost:8788` in dev) — no CORS anywhere.
  Light routes: `compile` and `preview` (accept and dispatch only), `design_invite_preview`,
  `redeem_design_invite`, `design_editors`, `copy_version`, `duplicate_design`, `delete_design`, `delete_version`,
  `reconcile_design_assets`, `touch_assets`, `merge_account`, `report_error`
  (unauthenticated), plus `health` on both roles
- **Static-content skew:** Bible translations (1000+ in prod) and Noto fallback fonts (192
  families) are barely-changing content with heavily skewed popularity — the compile Lambda
  fetches both on demand (fonts via an S3 sync into `/tmp` on cold start, books via
  fetch.bible) and keeps books warm in a per-execution-environment LRU (`server/src/content.ts`)
  rather than baking anything in


## Monorepo layout (npm workspaces)

```
paper_bible/
  firebase.json            # Firestore/Storage rules refs + emulator ports only — hosting and
                            #   compute are AWS now (see infra/), not Firebase Hosting/Cloud Run
  .firebaserc              # Project aliases (default/dev/prod)
  .github/workflows/
    deploy.yml             # Every push to main: lulu → lulu_push (price check if due), build
                            #   (typecheck, audit_unit, plan, build) beside e2e (audit_e2e,
                            #   split by file into 4 shards), deploy (what changed) —
                            #   see "Deploys run in GitHub Actions" in Gotchas
  infra/
    github_ci.yml          # The CI stack (paper-bible-ci, deployed once by setup_ci_aws): the
                            #   OIDC-assumed deploy role + the CloudFormation service role
    cloudformation.yml     # The one AWS stack (us-west-2): S3+CloudFront for the app, API
                            #   Gateway + 2 Lambda functions (light/compile) for the server,
                            #   IAM, Secrets Manager (GCP creds), CloudWatch log groups. The ACM
                            #   cert and ECR repo are deliberately NOT resources here — both have
                            #   a chicken-and-egg problem with a from-scratch deploy (DNS
                            #   validation needs a human step; a fresh Lambda needs a real image
                            #   to reference at creation) — see .bin/deploy_aws
  firestore.rules          # Designs/versions/users access rules
  firestore.indexes.json   # designs editor_uids+modified, versions design_id+created
  firebase_storage.rules            # Per-design asset prefixes + create-once version PDFs;
                                    #   no delete anywhere (server-only), no list
  firebase_storage_lifecycle.json   # Deletes versions/**.pdf (365d, or 30d past the customTime
                                    #   on a large one), design_cache/ (90d), errors/ (90d) —
                                    #   applied via gcloud, see deploy_firebase_initial
  firebase_test.json       # Emulator config for the test suites only — same rules files, its
                            #   own ports, no import/export (see the Testing section)
  firebase_e2e.json        # Ditto for the Playwright journeys (e2e/), on ports of their own again
  .bin/                    # All dev/deploy commands (package.json has no scripts)
    setup                  # npm install
    setup_typst            # Download the Typst CLI binary to .bin/typst (gitignored)
    deploy_firebase_initial  # One-time per-project Firebase setup (Storage lifecycle rules,
                            #   Firestore TTL policies) — hosting/compute setup is deploy_aws now
    deploy_aws             # One-time (re-runnable) AWS provisioning: requests/finds the ACM
                            #   cert (us-east-1, DNS-validated at Porkbun — a human step, so
                            #   this stops and prints the record on a first run), seeds a
                            #   placeholder ECR image so the stack's Lambda functions have
                            #   something to reference on first create, then deploys
                            #   infra/cloudformation.yml
    build_typst            # Build all local TS packages in dependency order
    serve_app              # Vite dev server (port 5300)
    serve_emulators        # Firebase emulator suite (auth 9099, firestore 8080, storage 9199)
    serve_emulators_test   # The *test* emulators (auth 9098, firestore 8081, storage 9198) —
                            #   optional, keeps audit_unit warm between runs
    serve_simple           # One-command dev stack for quick fixes: in-memory emulators + app,
                            #   production fetch.bible/assets/cover widget (USE_PROD_SERVICES),
                            #   no API server
    serve_server           # Local API server against the emulators (port 8788; runs
                            #   server/src/dev_server.ts, not the Lambda entry point)
    serve_stats            # Local stats dashboard on :5310 over prod data (see stats/)
    build_app              # i18n_check + build_typst + vite build, into app/dist
    deploy_app             # Pure content shipping, no CloudFormation: build_app (unless
                            #   --prebuilt), sourcemaps to the site bucket's sourcemaps/, two-tier
                            #   `aws s3 sync` (immutable for hashed assets/, no-cache for
                            #   index.html etc), then a small CloudFront invalidation. Old
                            #   builds' assets/ stay 30 days past their last deploy (per-deploy
                            #   manifests in deploys/), so open tabs can still lazy-load chunks
    deploy_firebase        # firebase deploy --only firestore,storage — rules/indexes only,
                            #   run on every deploy (not one-time, unlike deploy_firebase_initial)
    build_server_lambda     # Stage server/deploy/ (allowlisted context for Dockerfile.lambda),
                            #   docker build tagged with the current commit hash (runs
                            #   setup_typst first if .bin/typst isn't the pinned version)
    push_server_lambda      # docker push the built image to ECR
    deploy_api              # build_server_lambda + push_server_lambda (handed to the host when
                            #   there's no docker daemon), then deploy_stack with the new image
    deploy_stack            # `cloudformation deploy` of the local template, overriding at most
                            #   ImageUri (every other parameter keeps its stack value)
    deploy_plan             # Which deploy steps HEAD needs, by diffing each step's inputs
                            #   against its deployed/<step> tag; mark_deployed moves the tag
    setup_ci_aws / setup_ci_gcp  # One-off: OIDC trust for GitHub Actions on each side, and the
                            #   repository variables deploy.yml reads
    i18n_status/_job/_apply/_check/_sync/_extract  # Translation tooling (logic in app/i18n/);
                            #   see the i18n section and .claude/skills/translate
    audit_unit             # Every unit/integration suite (typst, typst-web, typst-node, app,
                            #   rules, server, i18n, errors, stats) — starts its own emulators; see the
                            #   Testing section
    audit_e2e              # Playwright journeys, desktop + mobile — starts its own stack, runs
                            #   in CI (see e2e/ and the Testing section)
    audit_stress           # Compile stress ladder, browser (WASM) + server (see e2e/tiers.ts)
    audit_coverage         # Coverage across every suite (unit + journeys + spawned servers),
                            #   merged into one report (see coverage/ and the Testing section)
    audit_errors           # Unattended error triage: move reports out of the bucket, group
                            #   them (code), label the open ones (a no-tools claude), fix what
                            #   it can (gated, tested, committed, never pushed; the cover
                            #   widget's in ../paper_cover) and print a JSON report. Minutes per fix, so run it in the background. Syncs the
                            #   site bucket's sourcemaps/ into errors/sourcemaps/ first. See
                            #   "Error reports are prompt-injection input" in Gotchas
    gen_lulu_prices        # Regenerate Lulu's print prices
    backfill_pdf_records   # Report version PDFs' sizes and pictures, fill in pdf_bytes/
                            #   image_count on older versions (--write), and move existing large
                            #   PDFs onto the shorter lifetime (--retention). Dry run by default
    gen_example_images     # Render the example designs' 3D cover pictures, per UI locale (see
                            #   "Example pictures" in Gotchas) — local only, results committed;
                            #   --pages first recounts the examples' pages
    gen_type_images        # Render the new-design wizard's type pictures in each UI locale's
                            #   Bible (see "Type pictures" in Gotchas) — results committed
    gen_picture_type_images # Render the wizard's pictures for the two picture types (see
                            #   "Type pictures" in Gotchas) — results committed
    gen_wizard_covers      # Render every cover the wizard makes into a local review page (see
                            #   "Wizard cover gallery" in Gotchas) — never committed or deployed
    refresh_lulu_prices    # gen_lulu_prices + commit a re-price, if the checked/lulu_prices
                            #   tag is over 30 days old. --due/--commit are the halves CI runs
                            #   in separate jobs
  app/                     # The Vue SPA (workspace)
    src/
      init.ts              # ** APP ENTRY POINT ** auth → content → designs → router → mount
      comp/                # Components: View*/Editor*/Options*/Display*/Dialog*/App*
        nav/               # AppNavbar (last 3 designs, "View all", "New")
        views/             # Route components (ViewDesigns, ViewDesign, ViewAbout,
                            #   ViewPrivacy, ViewPublishers, ViewDesignInvite,
                            #   ViewVersionShortlink) + the two editor modes
                            #   ViewDesignSimple / ViewDesignEditor
          assets/          # DesignListItem, DesignVersionsList, DesignVersionItem
        dialogs/           # All mounted once in AppRoot (DialogConfirm/Prompt/Alert,
                            #   DialogAccount, DialogNewDesign, DialogCoverEditor, ...)
          assets/          # The new-design wizard's per-step panels (NewDesign*)
      services/
        i18n.ts            # Homegrown i18n (no lib): flat catalog lookup + {placeholder} + $t
        locale.ts          # Matching the browser's language tags to the UI's (best_locale)
        firebase.ts        # Firebase init (config committed; emulators in dev)
        auth.ts            # Anonymous auth, Google/email-link upgrade, merge trigger
        account.ts         # Account switching: release/reload user data, deferred email-link
        api.ts             # fetch wrapper for /api/* with ID token
        router.ts          # vue-router: /designs, /designs/:id[/:version],
                            #   /designs/:id/invite/:token, /v/:id, /about, /privacy,
                            #   /publishers, /from-one. The welcome splash shows on /designs only
                            #   (see show_splash in AppRoot.vue), so linked pages read first
        state.ts           # Reactive `blue` (open design), `state` (splash/editor/dialogs/toasts)
        designs.ts         # Multi-design sync: converters, debounced diff writes, sharing,
                            #   wizard state, viewed-designs ("Read access") sync
        versions.ts        # The read side: scoped list sync, status predicates, PDF access,
                            #   sharing, design_needs_editor / latest_version computeds
        version_compile.ts # The write side: freeze, compile+upload, regen, cover regen,
                            #   stuck-compile retry, compile_stats (imports versions.ts, not
                            #   the reverse)
        network_retry.ts   # Waiting out a lost connection mid-compile (retry_network)
        user_prefs.ts      # Account-wide prefs on users/{uid} (print-service warning seen)
        images_of_god.ts   # The "Hide images of God" setting (this browser's; paper.bible#2c
                            #   turns it on for new visitors), see "Hiding images of God"
        new_design.ts      # The creation wizard: NewDesignDraft + WizardState, type presets
                            #   (plus TWO_TRANSLATIONS, what a second translation changes over
                            #   any of them), step validation, build_new_blueprint()
        custom_fonts.ts    # Uploaded fonts: reactive set + online library + version snapshots
        content_images.ts  # Uploaded passage images: upload, styling, version snapshots
        image_frame.ts     # Canvas masking for the painted/torn image styles (live preview)
        design_assets.ts   # Asset copy/existence plumbing + request_reconcile()
        asset_suggestions.ts  # Reusing a font / cover bg from the user's other designs
        version_assets.ts  # Client-side inverse of the freeze: snapshot → design's own prefix
        cover.ts           # Cover config, bookcover widget bridge, render cache, snapshots
        cover_worker.ts    # The cover render worker
        stories.ts         # The image collection: predefined picture stories (fetch + slide
                            #   assembly), section images, illustrated Bibles' styles + passages
        image_chooser.ts   # The collection's chooser iframe (DialogImageChooser): its address,
                            #   config, and which of its messages are believed
        story_list.ts      # Listing predefined stories to pick (wizard + DialogPictureStoryPicker):
                            #   the featured ten, search by heading/reference, per-book groups
        story_titles.ts    # Picture stories' cover titles laid out in lines, from one file per
                            #   language in story_titles/ (see "A picture story's cover title")
        section_headings.ts # The app's door to fetch.bible's shared section headings (fetched
                            #   and cached by paper-bible-typst; see "Section headings are
                            #   fetch.bible's shared set")
        ui_books.ts        # Book names in the UI's language for pick lists, from fetch.bible's
                            #   preferred translation for the UI locale
        content.ts         # Bible data service (fetch-client via paper-bible-typst), plus
                            #   fetch.bible's translation descriptions for the picker
        bible_details.ts   # The picker's line under each translation: year · literalness ·
                            #   provenance · NT text type, from tags + descriptions (which most
                            #   languages lack, showing just the rest)
        blueprints.ts      # Default blueprint + clean_blueprint() validation + display helpers
        page_estimate.ts   # The page-count estimate from a preview-window compile: kept current
                            #   by the live preview on desktop; mobile mounts no preview, so
                            #   its preview/build/cover editor/Paper options ask for it
                            #   (ensure_page_estimate). Never in the browser in server mode
        build.ts           # build_design(): snapshot, freeze, compile (BtnGenerate, phone preview)
        preview.ts         # A design's preview (SVG pages + cover): browser_preview,
                            #   phone_preview (20s limit, else server), desktop_preview (the
                            #   browser/server race, strikes and re-checks)
        preview_zoom.ts    # Zooming a preview: limits, Ctrl+wheel steps, keeping the point
                            #   under the pointer in place (1 = print size on a desktop)
        server_preview.ts  # Previews made on the server (/api/preview): flush, request, await
                            #   the previews/{id} doc, fetch the file; ensure_server_estimate
        compile_mode.ts    # Whether this device compiles on the server: failure classification,
                            #   the provisional switch and its settling, the crash marker
        binding_advice.ts  # auto_binding / binding_page_issue / page_reduction_suggestions —
                            #   advice over a blueprint, never mutating one
        printing_services.ts  # The service chooser's list (DialogPrintingService) over
                            #   printing-services, and service_switch(): what a design's size,
                            #   binding, ink and paper become on moving to another service (the
                            #   closest to what it had). A country's services sit behind a tab,
                            #   opened by the device's time zone, so a service limited to a new
                            #   country needs its zones in locale.ts (COUNTRY_TIME_ZONES)
        print_cost.ts      # Lulu cost estimates: Blueprint→POD package id, quote, country guess
        lulu_prices.ts     # Price/page-limit lookups over lulu_prices.json (generated)
        lulu_skus.ts       # Blueprint options <-> Lulu POD package ids (shared with tools/)
        lulu_countries.ts  # Destinations Lulu delivers to + which currency to quote each in
        typst.ts           # TypstWorkerClient (WASM worker mgmt, worn-worker recycle)
        typst_worker.ts    # The worker: WASM compiler via paper-bible-typst-web
        watchers.ts        # Auto-fetch book content as the design changes
        errors.ts          # Error capture/reporting (imported first, before everything)
        install.ts         # Installing the app (public/manifest.json): offered (Settings, and a
                            #   dismissable notice on /designs) only while a browser fires
                            #   beforeinstallprompt
        from_one.ts        # A sheet from paper.bible/one made into a booklet (see "paper.bible/one")
        example_designs.ts # The example designs (pure data + translated labels)
        examples.ts        # Building/creating a design from an example
        example_images.ts  # Each example's pre-rendered cover picture, by UI locale
        coloris.ts / color_palette.ts / icons.ts / fonts.ts / display.ts /
          utils.ts         # Pickers, icon + font manifests, breakpoints, tokens
    i18n/                  # Translation tooling (node, own tsconfig; excluded from app tsconfig)
                            #   lib/lint/status/job/apply/check/sync/extract + tests/, plus
                            #   context.json/glossary.json and style/<loc>.json;
                            #   jobs/ is transient (gitignored)
    tools/                 # Other node tooling (own tsconfig): gen_lulu_prices.ts,
                            #   gen_type_images.ts + type_images_manifest.ts,
                            #   gen_picture_type_images.ts,
                            #   gen_example_images.ts + example_images_manifest.ts +
                            #   example_pages.ts,
                            #   gen_wizard_covers.ts + wizard_covers_page.ts; the browser halves,
                            #   example_images/ and wizard_covers/harness.ts, are app code (app
                            #   tsconfig)
    tests/                 # Vitest suites for the service logic (vitest.config.mts aliases
                            #   services/content + services/state to stubs/); no component tests
  server/                  # API server (workspace) — one Hono app, three entry points onto it
    Dockerfile.lambda      # Lambda image: precompiles server/src (see tsconfig.build.json)
                            #   rather than running it directly, so the image's Node version is
                            #   decoupled from local dev's erasable-syntax-TS convention; typst
                            #   CLI baked in (no fonts — those sync from S3 at cold start)
    tsconfig.build.json    # noEmit:false / outDir:dist override of tsconfig.json, used only by
                            #   Dockerfile.lambda's build step
    deploy/                # Staged build context (gitignored; written by .bin/build_server_lambda)
    src/index.ts           # Builds and exports the bare Hono `app` — every route belongs to
                            #   the light role (compile serves none). Authed routes go
                            #   through authed_post(), which does the token + body-field checks
                            #   so a route can't be added without them
    src/dev_server.ts      # Entry point for local dev/tests: serve()s `app` over a real
                            #   listener (see .bin/serve_server, tests/server/routes.test.ts)
    src/lambda.ts           # Production entry point: light wraps `app` with hono/aws-lambda's
                            #   handle(); compile takes a CompileJob or PreviewJob (`kind:
                            #   'preview'`, async invocation from light) and syncs
                            #   fonts/backgrounds/frames from S3 before running it
    src/lambda_bootstrap.ts # The S3 sync itself (fonts/, backgrounds/, frames/ into ASSETS_DIR),
                            #   memoized per execution environment, retried on failure
    src/types.ts           # HandlerResult — what every handle_* returns
    src/compile.ts         # handle_compile (checks, lock, dispatch, 202) + run_compile
                            #   (compile_pdf_from_blueprint + upload + doc update); also the
                            #   asset checks and cover rendering previews share
    src/preview.ts         # handle_preview + run_preview: a design's preview window as SVG
                            #   pages + cover as JSON, a phone's window or a desktop's,
                            #   into design_cache/
    src/dispatch.ts        # dispatch_job(): async-invoke the compile function, or run in-process
    src/quota.ts           # per-uid daily caps on the expensive routes (compile, preview,
                            #   copy_version)
                            #   + the per-uid server compile lock
    src/content.ts         # Shared BibleContent: collection TTL + LRU book cache, framing hook
    src/frame.ts           # frame_image(): painted/torn image framing with sharp (builds and
                            #   server previews), the canvas version's counterpart
    src/share.ts           # Share-token redemption, shared views, keep-own-copy
    src/retention.ts       # pdf_retention(): a version PDF's lifetime by its size
    scripts/               # One-off admin scripts on the developer's gcloud credentials (not
                            #   in the Lambda image: tsconfig.build.json compiles src/ only)
    src/assets.ts          # Asset path collection, copying, sweeping + reconcile/touch
    src/designs.ts         # Design lifecycle: delete design/version, duplicate design
    src/batch.ts           # ChunkedBatch (shared by merge + design deletion)
    src/merge.ts           # Guest→existing account data merge
    src/auth.ts            # ID-token verification for authed routes
    src/firebase.ts        # Admin SDK init (admin_db / admin_bucket / admin_auth) — credential
                            #   is implicit in dev (emulators) and fetched from Secrets Manager
                            #   in production, since Lambda has no Cloud-Run-style ambient ADC
    src/config.ts          # Env-derived config (roles, ports, assets dir, dev flag)
    src/errors.ts          # save_error() → errors/{fingerprint}/{id}.json, /api/report_error
    src/error_schema.ts    # ErrorRecord + the strict report shape, shared with errors/ (zod only)
  tests/              # Emulator-backed suites (not a workspace; run via .bin/audit_unit)
    helpers/          #   emulator.ts (rules test env) + server.ts (Admin SDK fixtures)
    rules/            #   firestore.rules + firebase_storage.rules, asserted from a client
    server/           #   server/src handlers direct, plus routes.test.ts over real HTTP
  e2e/                # Playwright: one *.test.ts per area of the app (journeys + mobile), the
                      #   stack Playwright starts (stack.ts, api_server.ts), shared fixtures
                      #   (fixtures.ts), Admin SDK seeding (helpers/), plus the stress harness
  errors/             # .bin/audit_errors internals: bucket sync, grouping + labelling + the
                      #   unattended policy (analyse.ts), the repos it fixes in and their checks
                      #   (repos.ts), every claude invocation and its limits
                      #   (claude.ts), the canaries that check them (canary.ts), the fix
                      #   pipeline (fix.ts) and its patch gates (gates.ts), triage.ts (the JSON
                      #   CLI for following up; its brief is list_brief() in store.ts), tests/
                      #   (the `errors` audit_unit group)
  stats/              # .bin/serve_stats: a local-only dashboard (Vite dev server, never built
                      #   or deployed). backend/ reads designs, versions and compile_stats from
                      #   prod Firestore over REST (gcloud token, field masks so blueprints stay
                      #   put) plus fetch.bible's manifest for names, cached in gitignored
                      #   cache/; src/aggregate.ts filters and counts in the browser. A
                      #   standalone package with its own lockfile, not a root workspace, so
                      #   its dependencies never feed deploy_plan's inputs. tests/ is the
                      #   `stats` audit_unit group
  coverage/           # .bin/audit_coverage internals: scope.ts (what counts, path normalising),
                      #   mcr.unit.ts (the unit groups' MCR config), e2e.ts (browser collection),
                      #   node_flush.ts (preload for spawned Node), merge.ts; reports/ is output
  branding/           # Source icon/social/splash artwork (icon_maskable.svg is the full-bleed
                      #   square behind app/public/icons/' maskable + apple-touch PNGs)
  typst/                   # paper-bible-typst: core (Blueprint→TypstRequest, typst gen,
                            #   split_blueprint_doc/join_blueprint_doc for Firestore doc shape;
                            #   assemble.ts puts the page sequence together for both outputs,
                            #   pdf_postprocess.ts for print, svg_pages.ts for previews;
                            #   section_headings.ts fetches the shared section headings and
                            #   heads passages by them; chapter_parts.ts splits passages at
                            #   chapters for the 'titlepage' chapter style)
    locales/, locales.json #   The strings it prints into books, by Bible language (the i18n
                            #   `doc` domain), compiled into src/generated/doc_strings.ts
  typst-web/               # paper-bible-typst-web: WASM wrapper (browser)
  typst-node/              # paper-bible-typst-node: Typst CLI wrapper (server)
  assets/                  # Local copy/symlink of the bookcover repo's assets tree (untracked;
                            #   fonts/ + docs/ used by serve_server for local compiles). Without
                            #   a checkout (CI), e2e/fetch_assets.ts downloads fonts/ + frames/
```

The `pm-to-typst`, `typst-utils` and `typst-fonts` packages (formerly the `generic/`
workspaces) now live in the bookcover repo and are consumed from npm.


## Firestore data model

```
users/{uid}/viewed/{design_id}   {design_id, title, last_version_id, last_viewed}  # read access

designs/{design_id}           # editable, multi-user
    schema, owner, editor_uids (includes owner), editors:{uid:{joined}}
    share_token|null          # edit invite (always set at create)
    name, name_auto, save_token, created, modified, category|null
    latest_version:{status, pages, save_token}|null   # denormalized newest-version summary,
                               #   kept current by every compile path (see design_needs_version)
    blueprint:{...options}    # Blueprint minus content + name (see split_blueprint_doc)
    content_items:{id:item}, content_order:[id]
    wizard_draft|null, simple_mode   # WizardState — see new_design.ts
    fonts:{font_id:{family, style, files:[design_assets/... paths]}}   # uploaded fonts, a
                               #   merge-safe map like content_items (see custom_fonts.ts)

versions/{version_id}         # immutable once created, publicly readable by id (no share_token)
    schema, design_id         # FK to the parent design (not a subcollection — see below)
    owner, created, compile_started, server_started|null, title   # the user's wait is timed
                               #   from compile_started; the server stamps only its own field,
                               #   so a fallback never restarts the clock (attempt_started())
    status: pending|available|failed, pages, error|null, error_id|null  # pages counts doc.pdf's,
                               #   a bound-in cover's 4 included (content_pages() drops them)
    blueprint (frozen), pdf_path, pdf_expires
    pdf_bytes|null, image_count   # interior PDF size and pictures placed, so large or
                               #   image-heavy books can be found later (null/absent on versions
                               #   older than the fields: .bin/backfill_pdf_records fills them)
    cover_status: available|failed|pending|null, cover_render_version|null  # bookcover RENDER_VERSION
                               #   pending = a published interior whose cover the browser couldn't
                               #   render, handed to /api/compile with cover_only. null for a
                               #   cover bound into doc.pdf (cover_bound_in), which has no file.
                               #   Set for any cover published as its own file, so it tells an
                               #   older version's cover.pdf apart (version_cover_bound_in)
    copied_from|null, save_token   # copied verbatim from the parent design at freeze time
    custom_fonts:[{family, style, files:[version_assets/{design_id}/... paths]}]
    wizard_draft|null, simple_mode   # frozen from the design, same field names (WizardState)

compile_stats/{id}   # write-only telemetry, one row per interior compile attempt (browser or
                     #   server). Never read in-app; analysed offline (.bin/serve_stats)
compile_quota/{uid}  # cross-instance per-user daily cap on server compiles
copy_quota/{uid}     # ditto for "keep own copy" (/api/copy_version)
preview_quota/{uid}  # ditto for server previews (/api/preview, 300/day)
                     #   All are {day, count, expires}, Admin SDK only and matching no client
                     #   rule, so a caller can neither read nor reset their own count.
                     #   One helper: quota_allows() in server/src/quota.ts
compile_lock/{uid}   # {version_id, expires}: the one server compile a user may have running,
                     #   claimed by /api/compile, released by the compile (claim_compile_lock()
                     #   etc. in quota.ts). Listed in QUOTA_COLLECTIONS like the rows above
previews/{id}        # a server preview: {owner, design_id, size: phone|desktop, status:
                     #   pending|available|failed, path, pages, page_estimate, truncated,
                     #   dropped_before, dropped_after, error_id, expires}. Server-written;
                     #   get-only for its owner, who listens for the outcome. ~1 day TTL, swept
                     #   with the account
```

Every `compile_stats` and `*_quota` row carries an `expires` field with a Firestore native
TTL policy on it (enabled by `.bin/deploy_firebase_initial`): ~1 year and ~1 week respectively.
**A new quota collection needs three things or it leaks**: an entry in `QUOTA_COLLECTIONS`
(so account deletion sweeps it), a `gcloud firestore fields ttls` line in
`.bin/deploy_firebase_initial` (so rows expire), and a `quota_allows()` call on the route itself.

`versions` is a flat collection + `design_id` FK, not a physical subcollection of `designs` —
versions need independent public-read-by-id ACLs and to be queried both by parent design
(`ViewDesign.vue`'s version list) and standalone (a bare version link); a subcollection would
make the ACL story worse (`get()`-based ownership resolution) for no benefit.

Storage:

Uploads belong to a **design**, not an account — the design is the only scope in which "is
anything still referencing this?" is answerable, which is what makes deletion possible at all.
Basenames are content-addressed (sha256 + ext), and the *same* basename identifies an asset in
each prefix, so freezing a version is a prefix swap plus an existence check rather than a copy
(see `typst/src/asset_paths.ts`, shared by client and server).

```
design_assets/{design_id}/{hash}.{ext}    # what the live design references (images + fonts).
                                          #   Swept by the server when the design stops naming it
version_assets/{design_id}/{hash}.{ext}   # frozen snapshots shared by every version of the
                                          #   design. Append-only by rule, so a design edit can
                                          #   never change what a published version renders
design_cache/{design_id}/preview_{id}.json  # server previews (gzipped {pages, covers} of
                                          #   SVGs), by the server, swept at 90d
versions/{version_id}/doc.pdf, cover.pdf  # rendered output only — swept at 365d (30d for a
                                          #   large one, see LARGE_PDF_BYTES), then regenerated
                                          #   from the frozen blueprint + snapshots
errors/{fingerprint}/{id}.json            # error reports, swept at 90d
```

All publicly readable by path (ids are unguessable url64 tokens); writes authorise against the
*design* doc's `editor_uids` via `firestore.get()`. Nothing is listable, and **nothing grants
delete** — removal is Admin-SDK only (see `server/src/assets.ts`), which is what stops one
editor destroying the inputs another's published version renders from.

Uploads are also **type-pinned, not just size-capped**: the rules allowlist
`image/jpeg|png|webp` + `font/ttf|otf`, so these prefixes
can't be used as general file hosting on a Google domain and the compile service's image
pipeline isn't fed arbitrary bytes. **Adding an upload format means editing the rules too.**
Fonts are stored under a type-neutral `.bin` basename, so `font_mime()` in `custom_fonts.ts`
sniffs the magic number (`OTTO` → otf) to label them — an upload left unlabelled gets the
browser's guess and is denied.


## Development

```bash
.bin/setup && .bin/setup_typst   # once (setup links assets/ to ../paper_cover/assets)
.bin/serve_emulators    # terminal 1: Firebase emulators (persists to .emulator_data/)
.bin/serve_server       # terminal 2: API server on :8788 (against emulators)
.bin/serve_app          # terminal 3: app on :5300 (auth/firestore/storage → emulators)
```

- **Quick fixes:** `.bin/serve_simple` alone replaces all of the above. It sets
  `USE_PROD_SERVICES=true`, which `vite.config.mts` injects as `import.meta.env.USE_PROD_SERVICES`
  (always true in a build) — the one switch for fetch.bible, `ASSETS_PREFIX`, the cover widget
  and story images (plus `postcss.config.mjs` and `serve_server`'s `FETCH_ENDPOINT`). Firebase
  stays emulated, just without persistence; `/api` routes fail unless `serve_server` runs too
- The app connects to emulators automatically when `import.meta.env.DEV`
- Static assets (fonts, WASM, bookcover) are fetched from the bookcover repo's dev server at
  `http://localhost:5301/generator_assets/` — run it alongside the stack above; the embedded
  cover editor widget is the same origin
- Bible content comes from `http://localhost:8430/` in dev, `https://v1.fetch.bible/`
  in prod. A `FETCH_ENDPOINT` env var overrides it on its own, for the server and the app's
  dev server alike (never for a build), which is how the workspace's `.bin/serve` uses
  production Bible content beside local everything else
- The server workspace has no build step — node runs `server/src/*.ts` directly
  (erasable-syntax TS; typecheck with `npx tsc -p server/tsconfig.json`)
- Everything but the Vue components is covered by tests — see the Testing section below
- **Playwright e2e/stress** lives in `e2e/` (journeys via `.bin/audit_e2e`, which needs nothing
  running — see the Testing section). Browsers install into `e2e/browsers/` (gitignored) — keep
  them inside the repo, apt/system state doesn't persist across dev-container rebuilds. The
  compile stress harness (`.bin/audit_stress`, results in `e2e/results/`) compiles the same
  size tiers in the browser (WASM worker) and the server pipeline, and unlike the journeys does
  need the dev content (:8430) and bookcover (:5301) servers; `STRESS_BOOKS="psa,pro"` probes a
  custom book set. A layout-option matrix (`e2e/matrix.ts`) isolates which blueprint options
  drive Typst memory — run `node e2e/stress_matrix.ts` (server) or `.bin/audit_e2e
  --project=stress stress_matrix.test.ts` (browser), filtered via
  `STRESS_CONFIGS="psa_col1,full_col1"`

### Deployment (per project alias: dev/prod)

Firestore/Auth/Storage (Firebase) and hosting/compute (AWS) are provisioned separately —
neither side knows about the other's setup process.

1. Firebase console: create project, Blaze plan, enable Auth (Anonymous/Google/Email
   link), Firestore, Storage; copy the web config into `app/src/services/firebase.ts`
2. Publish the assets bucket from the bookcover repo (it owns bucket creation, CORS and
   content — the compile Lambda reads it directly via same-account IAM, the app fetches from
   its CloudFront domain)
3. `.bin/deploy_firebase_initial <project-id>` — Storage lifecycle rules, Firestore TTL policies
   (`compile_stats`, `compile_quota`, `copy_quota`, `preview_quota`, `compile_lock`, `previews`)
4. Create a GCP service account for the Lambda functions' Admin SDK credential (least
   privilege: `roles/datastore.user`, `roles/storage.objectAdmin` scoped to the Storage
   bucket, `roles/firebaseauth.admin`), download its key — `.bin/deploy_aws` prints where to
   put it (a Secrets Manager `put-secret-value` call) once the stack exists
5. `.bin/deploy_aws` — see `.bin/` list above; requests/validates the ACM cert (stops and
   prints a DNS record to add at Porkbun on a first run, re-run once added), then deploys
   `infra/cloudformation.yml`
6. Put the GCP service-account key from step 4 into the secret `.bin/deploy_aws` just created
7. `.bin/setup_ci_aws` and `.bin/setup_ci_gcp [project-id]` — let GitHub Actions deploy (OIDC
   on both sides, no stored keys) and set the repository variables `deploy.yml` reads
8. Push to `main`. The first run has no `deployed/*` tags, so it deploys everything
9. Point the domain's DNS at the printed CloudFront distribution (a Porkbun ALIAS record —
   DNS isn't on Route53, so this step is manual, not part of the CloudFormation stack)

After that, every push to `main` deploys itself. The scripts still work by hand
(`deploy_api`, `deploy_stack`, `deploy_app`, `deploy_firebase`) for a deploy outside CI.


## Testing

```bash
.bin/audit_unit                 # everything below (~1 min; starts its own emulators)
.bin/audit_unit app             # one group: typst | typst-web | typst-node | app | rules |
                                #   server | i18n | errors | stats
.bin/audit_unit rules storage   # a group plus a vitest filter
.bin/audit_e2e                  # Playwright journeys, desktop + mobile (starts its own stack)
.bin/audit_e2e cover.test.ts    # one file (any other playwright test arguments pass through)
.bin/audit_coverage             # both of the above with coverage, merged (a few minutes)
```

| Suite | Where | Needs |
|---|---|---|
| `typst`, `typst-web`, `typst-node` | `typst/tests/`, `typst-web/tests/`, `typst-node/tests/` | nothing |
| app service logic | `app/tests/` | nothing |
| security rules | `tests/rules/` | the test emulators |
| server handlers + routes | `tests/server/` | the test emulators |
| error triage tool | `errors/tests/` | nothing (makes a git worktree of HEAD) |
| stats dashboard | `stats/tests/` | nothing |
| user journeys | `e2e/*.test.ts` (compile and cover included) | nothing — own stack |
| compile stress | `e2e/stress_*` | the dev content + bookcover servers |

- **Emulator suites use `firebase_test.json`, never the dev emulators.** Own ports, same rules
  files, no import/export. They call `clearFirestore()` between cases, which against
  `.bin/serve_emulators` would delete whatever you were working on. `audit_unit` reuses those
  test ports if something is already listening (`.bin/serve_emulators_test`) and otherwise
  starts and stops its own
- **Every port in `firebase_test.json` is shifted, hub and logging included.** The hub (4400),
  logging (4500) and Firestore's websocket (9150) aren't derived from the emulator ports — left
  at their defaults, starting a test run while the dev stack is up **kills the dev emulators**,
  which surfaces as an unrelated "socket hang up" in whatever was talking to them
- **Each emulator stack has a temp dir of its own** (`$TMPDIR/paper-bible-dev|test|e2e`, set
  by the scripts that start them and `e2e/playwright.config.ts`). Every Storage emulator keeps
  its files in `<temp>/firebase/storage/blobs` and empties it on start, so two stacks sharing
  `/tmp` delete each other's files, which surfaces as the Firebase CLI dying with "An
  unexpected error has occurred" and suites hanging or timing out
- **`env.clearStorage()` is not usable** — it only deletes objects `listAll()` reports at the
  bucket root and never descends into prefixes, so every object this app writes would survive
  it, silently inverting the create-once rules. Use `clear_storage()` from
  `tests/helpers/emulator.ts`
- **The rules suites assert from a *client* context.** Anything the server does bypasses rules
  via the Admin SDK, so it belongs in `tests/server/` instead — where the ownership checks are
  written in code and are the only thing enforcing them
- **`tests/server/routes.test.ts` spawns the real entry point** (twice, once per `SERVER_ROLES`
  value) and talks HTTP to it. It's the only way to see `authed_post()`'s token + field checks
  and the role gating, which are invisible when handlers are called directly. The production
  entry point (`lambda.ts`) and its S3 asset sync have suites of their own (`lambda.test.ts`,
  `lambda_bootstrap.test.ts`), and `run_compile.test.ts` takes an accepted server compile through
  to its outcome with only the two renderers stubbed (Typst's and bookcover's)
- **Coverage is V8 data all the way to the merge** (monocart-coverage-reports, `coverage/`). The
  unit groups collect through vitest's MCR provider (`COVERAGE=1 .bin/audit_unit`), the journeys
  through Chromium's own coverage of every page (an auto fixture in `e2e/fixtures.ts`), and the
  Node processes those spawn (the journeys' API server, the route tests' servers) through
  `NODE_V8_COVERAGE` plus a preload, `coverage/node_flush.ts`, given to children only
  (`child_coverage_env()`). Keeping it all V8 is the point: the same file reached by different
  runs is merged by byte range in its *original* source, where per-tool Istanbul statement maps
  never line up. The scope (`coverage/scope.ts`) is the product's own `src/` trees; tests,
  vendored code, generated files and dev tooling are out. Three things that aren't obvious:
  - **Every collector must name a file the same way, or it counts twice.** Sources arrive as
    Vite dev-server URLs, `file://` paths, vitest-root-relative or `dist/`-relative sourcemap
    paths; `resolve_source()` turns them all into one repo-relative path. And MCR merges a file
    by path *plus content*, which is why the preload gives each type-stripped server module an
    identity sourcemap back to its original TypeScript: without it the server's files appeared
    twice, once per run. If the merged total ever jumps, look for duplicate paths in `files.txt`
  - **The preload only takes over signals in this repo's own entry points.** It reaches every
    Node process between the runner and the server (the Firebase CLI starts the journeys' API
    server), and the CLI exiting straight away on SIGINT orphaned its Java emulators, which then
    held the e2e ports until killed
  - **What it can't see:** Web Workers (the Typst compiler, the cover renderer) aren't reported
    by `page.coverage`, so their code counts only as far as the unit suites reach it; a Vue
    component's template and styles are compiled requests with no map back to Pug/SugarSS, so
    only its `<script>` is measured (a script-less component isn't counted at all, nor is a
    `.vue` file no journey loads — only `.ts` can be added as untested)
- **`at_later_time()`** (`tests/helpers/server.ts`) fakes only `Date`, never timers — the
  Firestore/Storage clients need real ones. It's what lets the 10-minute `SWEEP_GRACE_MS` in
  `assets.ts` be tested from both sides
- **The app suites alias two modules to stubs** (`app/vitest.config.mts`): `services/content`
  owns a live fetch-client and is null until boot, `services/state` is the open design's
  reactive singleton. Everything else is imported for real. There are **no component tests** —
  Pug + Vuetify would need a DOM and far more mocking than the assertions would be worth
- **Vitest caches transformed modules on disk** (`node_modules/.vitest-cache/`, at the repo
  root), keyed by the module's own content, so an `import.meta.glob` keeps the files it matched
  when it was cached: after adding or removing generated pictures (e.g. `gen_example_images`),
  a suite can still see the old set. Delete that folder to clear it
- Two suites guard config that nothing imports, so drift is otherwise invisible until data goes
  missing: `typst/tests/consts.test.ts` ties `PDF_LIFETIME_MS` to
  `firebase_storage_lifecycle.json`, and `tests/server/quota.test.ts` ties `QUOTA_COLLECTIONS`
  to the `gcloud firestore fields ttls` lines in `.bin/deploy_firebase_initial`
- `app/tests/lulu_skus.test.ts` asserts the generated price table covers **every** product
  `list_app_pod_package_ids()` can produce — a gap there quotes "not printable" for an option
  the user can see in the dropdown
- **e2e seeds the other party with the Admin SDK** (`e2e/helpers/admin.ts`) — the browser can
  only ever be one user, and these journeys are about what someone *else* shared. The browser's
  own uid is read out of Firebase Auth's IndexedDB store, not guessed from recent writes
- **The journeys start their own stack and run in CI** (the `e2e` job in `deploy.yml`, which
  gates the deploy beside `build`). Playwright's `webServer` brings up the emulators on
  `firebase_e2e.json`'s ports, the API server (`e2e/api_server.ts`) and Vite, all on ports of
  their own (`e2e/stack.ts`), so a run is safe alongside the dev stack — locally it reuses a
  stack that's already listening on them, CI always starts fresh. Outside content is
  production's (`USE_PROD_SERVICES`): fetch.bible, assets.paper.bible and the cover widget are
  public and read-only, so no other repo's dev server is needed. CI retries a failure once, so
  a hiccup on one of those shows as "flaky" rather than red
- **Every journey fails if the app filed an error report** (the auto fixture in
  `e2e/fixtures.ts`). Errors are reported, not shown, so a journey whose clicks all landed can
  still have thrown along the way. A test that provokes one on purpose declares it with
  `test.use({expected_reports: /pattern/})` (one pattern; join several with `|`)
- **Name buttons exactly** (`click_button()`, or `exact: true`): `getByRole` matches
  substrings, and "OK" is inside the wizard's "Books". A design's name also shows twice on most
  pages (the navbar's recent-designs tab and the list row), so scope text lookups
- **`e2e/compile.test.ts` is the main journey that renders anything** (`mobile.test.ts` builds
  once too, since with no preview pane the page estimate is measured on demand). It seeds the
  design rather than driving the new-design wizard — the subject is the compile, and five
  wizard steps in front of it would make a Typst failure look like a broken dropdown
- **The cover widget has no Cancel button.** Finished saves outright when nothing changed, and
  otherwise asks "Save changes to cover?": Discard is what posts `cancelled`
  (`e2e/cover.test.ts`). The widget is cover-widget.paper.bible's production build, so a change
  there can fail these journeys without a commit here
- **The stress suites assert only that every tier *resolved*.** A tier failing to compile is the
  measurement `stress_wasm`/`stress_matrix` exist to collect — that's where the server fallback
  takes over — so it records the row and moves on. A tier failing to **resolve** built no
  document at all and is always a harness fault, so that one fails the run. Without it a stale
  `build_blueprint()` in `e2e/tiers.ts` sat here for some time reporting `ok: false` for every
  single tier under a green tick
- **`e2e/` is typechecked** (`npx tsc -p e2e/tsconfig.json`) and needs to be: Playwright only
  transpiles, so the `:Blueprint` annotation on `build_blueprint()` caught nothing when the
  interface renamed a field out from under it, and `resolve_design_name()` reads `blue.name`
  unguarded. Nothing else in the repo imports these files


## Code Style & Conventions

- **No semicolons**, **snake_case** functions/variables, **CamelCase** classes
- **4-space indent**, 100-char lines (may exceed in Pug/markup)
- **Single quotes**; **double quotes** for UI-displayed text (always via `$t("...")`)
- **No space** before types: `name:string`; imports like `import {a, b} from 'x'`
- **Comment** every function/class and before every chunk of code
- Vue SFCs: Pug templates, SugarSS styles (`<style lang='sss'>`), template → script → style
  order. SugarSS is indented *CSS* (a PostCSS syntax, not a preprocessor): nesting is expanded
  by `postcss-nested` (`app/postcss.config.mjs`) and there are no variables, mixins or
  functions — use CSS custom properties and `calc()`. The assets base URL for stylesheets is
  the one exception: `$assets_prefix` in a value is substituted per environment by that config
- `@/` alias → `app/src/`. Components: `View*` (routed), `Editor*`, `Options*`, `Display*`,
  `Dialog*`, `App*` (global)
- State: module-level Vue reactives in services (no Pinia); `blue` is the open design;
  routing is vue-router (`services/router.ts`), not a reactive field
- **No native `confirm()`/`prompt()`/`alert()`**: use `confirm_dialog()`/`prompt_dialog()`/
  `alert_dialog()` from `state.ts` (promise-based, rendered by the `Dialog*` mounted in `AppRoot`)
- `app/src/vendor/coloris/` is bookcover's **fork** of Coloris (numeric RGB/HSL fields, always-hex
  output, swatch groups), copied verbatim and not on npm — re-copy it when bookcover patches theirs


## Gotchas

- **`blue` is replaced wholesale** when switching designs — watch sources must be
  functions (`() => blue`) to survive replacement (see `watchers.ts`, `designs.ts`)
- **Firestore field paths with item ids** need `FieldPath` (ids are url64 and contain
  `-_~`), not dotted strings — see `gen_updates()` in `designs.ts`
- **Snapshot echoes:** design sync skips `metadata.hasPendingWrites` snapshots and
  advances its `synced` base optimistically on flush — read `designs.ts` before touching
- **A read rule on a doc the client listens to must allow `resource == null`.** Reading
  `resource.data` on a missing doc is an evaluation error, not `false`, so the listener gets an
  error instead of the snapshot that shows the doc was deleted (`open_design()`/`delete_design()`
  rely on seeing it). Harmless with unguessable ids — see `designs`/`previews` in `firestore.rules`
- **Storage create-once:** clients can never overwrite/delete `versions/*/doc.pdf`;
  regen works because the lifecycle rule deleted the object (create passes again)
- **Deleting is server-only.** `/api/delete_design` and `/api/delete_version` exist because
  clients have no delete rule on any asset prefix, and because Firestore only lets a version's
  own creator delete it — so a shared design's co-editor versions would otherwise outlive it.
  Both are idempotent and delete the design/version doc *last*, so a partial failure leaves a
  retryable handle rather than orphans
- **Unreferenced assets are reclaimed by `/api/reconcile_design_assets`**, not by the client
  that made the change: the server re-reads the design doc, so it sees co-editors' concurrent
  edits. It also skips anything created in the last 10 minutes — an upload lands before the
  debounced doc write that names it, and a concurrent reconcile in that gap would otherwise
  delete a file the doc simply doesn't mention yet
- **PDF_LIFETIME_MS and LARGE_PDF_LIFETIME_MS** (`typst/src/consts.ts`) must match
  `firebase_storage_lifecycle.json`'s `.pdf` rules (365 days by age, 30 by
  `daysSinceCustomTime`). The shorter one is applied by stamping `customTime` on both of a
  version's PDFs, which only the server can do (`pdf_retention()` in `server/src/retention.ts`;
  the client Storage SDK has no such field), so a browser-built PDF always keeps the year, and
  a large PDF the browser adopts (`adopt_pending_pdf()`) was the server's and is given the
  month. The Storage emulator drops `customTime`, so tests read it off the `save()` call
- **A copy of a version yields two blueprints, not one** — the new *version* points at
  `version_assets/`, the new *design* at `design_assets/`, both under the new design's id
  (`repath_assets` in server/src/assets.ts; `version_assets.ts` client-side). And copy only
  the basenames that version *references*: a design's `version_assets/` prefix is shared by
  every version it ever had, so copying it wholesale would hand the recipient images from
  versions never shared with them
- **A build freezes the click-time snapshot, not `blue`** (`generate()` in `BtnGenerate.vue`):
  the user can go back to editing while it waits for its turn or measures its length. It
  force-flushes (`flush_changes()`) before freezing, and the version takes the design's own
  `save_token` only if the design still renders the same as the snapshot, else a fresh one, so
  edits made meanwhile read as unbuilt. The snapshot is frozen at once unless the page estimate
  decides part of it (a simple design's binding, when the estimate is stale); then it waits for
  the turn and the estimate first, the one window where a dying tab still loses the build
- **Lambda-era leftovers** live under `.private/generator/` — dead code, ignore
- **WASM memory:** the Typst worker leaks per unique source; `TypstWorkerClient`
  recycles worn workers automatically (see `typst.ts`). Terminating the worker is the only fix:
  the wasm-bindgen module is a per-realm singleton, so `compiler.reset()` or a fresh
  `createTypstCompiler()` frees nothing (tried)
- **Vue reactive state can't be posted to a worker or iframe as is.** A shallow spread of
  something inside `blue` still holds nested `Proxy`s, which structured clone rejects with a
  `DataCloneError`; deep-copy first (`cloneDeep(toRaw(...))`, as `cover.ts` does)
- **Every PDF output goes through `apply_metadata()`** (`pdf_postprocess.ts`), which runs
  `optimize_pdf()`: pdf-lib's copy/embedPages duplicate Typst's font subsets on every call and
  leave orphaned pages behind, so an output path that skips it comes out several times the size
- **User-uploaded fonts may keep overlapping glyph contours**, which print as white gaps on
  even-odd RIPs (Lulu). Curated fonts are fixed upstream (bookcover's `--remove-overlaps`); for
  custom fonts the user ruled it out of scope, so don't fix or warn about it, and leave
  `FontUploadModal`'s guidance as is
- **Page assembly is shared by PDF and SVG** (`typst/src/assemble.ts`): blank padding, title
  sides, half-blank notes pages, facing-page splits and the pinned last page work on references
  to compiled pages, and a backend turns them into output. Change the sequence there, never in
  `pdf_postprocess.ts`, or the preview stops matching print. An SVG page is cut out of
  typst.ts's whole-document SVG (`split_typst_svg`), carrying only the defs it references (the
  Typst CLI writes one per page already, `parse_standalone_svg`), and shown as an `<img>` from a
  blob URL so its styles stay inside it. Desktop spreads are laid out in HTML, never mirrored for
  RTL (`dir='ltr'` on each spread), since binding is always on the left (`binding_for_page`).
  They're sized in the book's own points (`--pt`, a point at the zoom shown), and the pages box
  is `max-content` wide with auto margins, so zooming past the pane's width scrolls rather than
  clipping the left side
- **Server mode** (`compile_mode.ts`): in it a device compiles nothing itself — previews go to
  `/api/preview`, builds and covers straight to `/api/compile` — and estimates only come from
  previews and builds (the cover editor asks the server once when its estimate is stale,
  waiting at most 20s). Only the device's own failures switch it (`is_device_failure()`:
  `BrowserMemoryError`, `SlowCompileError`, plus the engine failing to start and a crash); an
  error in generated Typst or a lost connection never does. An old iOS device (16 or earlier,
  `is_old_ios()`: Safari's `Version/`, else the OS token) starts in server mode and never
  re-checks, recording nothing. **Phones and desktops differ**,
  since a phone that can't cope can lose the tab while a desktop is only slow, and a desktop in
  server mode loses its live preview. A phone switches on its first failure, for good (a TODO
  to revisit). A desktop collects strikes (`compile_strikes`: the server winning a race 1, a
  crash 2, three switch it, a preview finished in time clears them), and once switched tries its
  browser beside every 20th server preview (doubling to at most 160 while it still can't keep
  up, `compile_recheck`), switching back as soon as it finishes in 10s — so an old laptop isn't
  written off by one bad day. A desktop's slow preview is raced, not abandoned: at 10s into the
  compile the server is asked too and the first to finish is shown, and a superseded preview
  (the user kept typing) never asks the server. A switch is stored as `provisional` until the
  server's outcome on the next job settles it: success confirms (`'1'`), failure switches back,
  since then the document or our code was more likely at fault. A crash is a
  `compile_in_flight` marker left in localStorage, which `pagehide` clears, so closing a tab
  mid-compile doesn't count. It covers a whole browser job, not just the worker's compile
  (`begin_browser_job()`: a build until its PDF is uploaded, a phone's preview until 15s after
  it's shown), since the main thread's part can lose a phone's tab too, and it names the stages
  running, which the next boot reports (`The tab died during browser work`). The engine failing to start only shows the health banner once the
  server can't take over either
- **Painted/torn images are framed wherever they're compiled.** Content always holds them as
  chosen: `BibleContent` frames each as it resolves it, through its `frame_image` hook, which the
  browser sets to a canvas version for its live preview (`frame_preview_image()` in
  `image_frame.ts`, memoised per fetched image) and the server to a sharp one for builds and
  server previews (`server/src/frame.ts`). Nothing is uploaded. Both take the crop and orientation
  from the same functions (`framed_image_crops()`, `framed_image_variants()`, `crop_region()`,
  `frame_orientation()` in `typst/src/framed_images.ts`), numbering each passage image then each
  story slide image in content order. An image carrying its `original` is already a framed copy
  (a version frozen before the server framed builds) and is never framed twice. Before asking for
  a server preview, `request_server_preview()` flushes the design (the server reads it from
  Firestore). Server previews are stored gzipped with
  `Content-Encoding: gzip`; the client also gunzips by magic number, in case whatever served the
  file didn't pass that header on
- **`footnote.entry` rules only work from the preamble.** A page resolves its footnote area
  against the style chain in force *before any content is laid out*, so a `#show footnote.entry`
  rule that follows the first piece of content on the page — including one emitted from a
  passage's own scoped block — is accepted and then silently ignored, with no warning and no
  visible difference (Typst's default entry looks close enough to hide it). Three rules sat dead
  in `gen_footnote_rules()` for a long time this way. Anything that styles the footnote area
  (size, separator, width cap) belongs in `gen_preamble()`; per-passage variation can only be
  expressed as a *binding*, like the `#let footnote(..args) = none` shadow that disables notes,
  which resolves where the content calls it rather than where the page lays the entry out
  (`#show footnote: none` would hide only the in-text call; the entry and separator still print).
  Preamble rules do stack: a `show footnote.entry: set text(...)` and a
  `show footnote.entry: it => box(...)` recipe compose fine. Entries also ignore the styles where
  the note was *called*: a footnote from an LTR scope, or one whose body opens with
  `set text(dir: ltr)`, still lays its entry out in the page's direction. That's why study notes
  carry a `<pb-studynote>` label, which a preamble rule picks out to give them their own
  language and direction (`gen_notes_locale()` in `preamble.ts`)
- **Never put a book's worth of content in one layout container.** Footnotes inside a breakable
  `#columns`/`#grid`/block make Typst re-lay the whole region per footnote: Psalms in one
  2-column block peaked near 7GB, a bilingual book as one two-cell grid 22GB, beyond both the
  compile Lambda and the browser's 4GB WASM heap. Hence page-level columns (`#set page(columns:
  2)` from `gen_page_columns()`, emitted at top level, breaking the page when the count changes)
  and bilingual as one `#grid` *per alignment row* (`gen_multi_bible_grids()`, `bibles_align`) —
  a single multi-row grid is still one region. Per-chapter `#columns` blocks bound memory but
  each eats the rest of its page (+45% pages in Psalms). The bilingual `alternate` layout is
  facing pages: compiled double-width, then halved by `split_facing()` (embedPage's bbox already
  normalises to the origin, so `drawPage` must not translate as well)
- **Text direction is always set explicitly, never inferred from `lang`.** Typst works direction
  out from `lang`, but only for a handful of ISO 639-1 codes: `hbo` (Ancient Hebrew), `arb`,
  `ckb`, `uig` etc. silently lay out LTR, and `pa` is assumed RTL though fetch.bible's Punjabi is
  Gurmukhi. The translations take fetch.bible's declared `direction`
  (`TypographyConfig.dir`/`dir1`/`dir2`), but the *document's* is RTL only when every translation
  is: a Hebrew + English book is LTR whichever comes first, so Hebrew stays in the left column
  and only its own cell and footnotes are scoped `dir: rtl` (`dir1`, and `BiblePassageData.dir`
  for the grid cell); user-written text (custom pages, story text slides, titles)
  takes the direction of its own first letter instead (`detect_dir()` in `lang.ts`), since an
  RTL Bible often has English introductions. Two consequences: a paragraph's direction comes from
  the styles *all* its content shares, so a direction scope has to enclose the whole paragraph
  (`#[#set text(dir: rtl)\n...]`), not just the text inside it; and anything laid out by physical
  side has to account for RTL itself. `pad()` only takes physical sides (hence `pad_start`), and
  `grid` columns run in text direction (hence `gen_physical_row()` for the page furniture)
- **Never draw text with pdf-lib's built-in fonts** (`StandardFonts`): they encode WinAnsi only,
  so Vietnamese, Arabic, Chinese… throw, and nothing shapes scripts that need it. Text in the
  UI's language around a preview (the start/end notes, the "inside of cover" slot) is plain HTML
  in `DisplayPreviewPages.vue`, so the browser's own fonts handle any script
- **Verify Typst output against a real compile, not a minimal `.typ`.** A hand-written repro puts
  the rule under test at the top of an otherwise empty document, which is exactly the position
  where the gotcha above *doesn't* bite — so the bug renders correctly in isolation and wrongly
  in the app. Drive `compile_pdf_from_blueprint` (typst-node) with a real passage instead. Note
  also that a green `typst-node` suite says nothing about the browser: it shells out to the
  Typst CLI and never touches the WASM engine the app actually compiles with. `typst-web`'s
  suite does run that engine, in Node with every fetch answered locally, but its font files
  404, so it checks the engine's plumbing (fonts, errors, SVG, blob URLs), not how text looks.
  The CLI and the browser engine are the same Typst version by rule (`.typst-version`, mapped to
  the exact `@myriaddreamin/*` versions in `.bin/setup_typst`) — bump them together, never one
  on its own. They also see the same fonts: the browser engine loads only the fonts it's given
  (`{assets: false}`), so the CLI runs with `--ignore-system-fonts --ignore-embedded-fonts`
  (`font_args()` in typst-node, and likewise bookcover-node for covers). Without those, the
  machine's fonts and Typst's own (Libertinus, DejaVu) quietly draw glyphs the chosen fonts lack,
  which the browser can't. Tests with no font files to hand pass `all_fonts` to get Typst's own
- **clean_blueprint()** (`blueprints.ts`) validates untrusted blueprints (Firestore docs
  from co-editors) via the zod schemas in `typst/src/blueprint_schema.ts`, content items
  included. Those schemas are type-locked to the interfaces in `typst/src/types.ts` with
  `satisfies z.ZodType<...>`, so adding a Blueprint field without a schema entry (or vice
  versa) is a compile error. `clean_wizard_draft()`/`read_wizard_state()` in `new_design.ts`
  do the same job for the wizard draft, which is stored beside the blueprint
- **Stored data is live, so a shape change needs a forward migration.** A Blueprint rename,
  retype, or anything that needs the old value to work out the new one gets a step in
  `MIGRATIONS` (`typst/src/migrate.ts`) and a `SCHEMA_VERSION` bump (`typst/src/consts.ts`) in
  the same commit. An added field needs none: every read fills it in at its default
  (`fill_blueprint_defaults()`, from the shared `blueprint_defaults()`, since only the app runs
  `clean_blueprint()`), but changing an existing default then changes docs that predate the
  field, so pin the old value with a step if that matters. A dropped field needs none either,
  since `clean_blueprint()` strips it and nothing else reads it. Docs are never rewritten, so steps run on every read and can't be edited once
  shipped, only followed; a version migrates a clone (`migrate_version_blueprint`), never written
  back. Other stored shapes (Firestore fields, Storage paths) need their migration worked out first
- **A content item's `title` has three states:** `null` is auto (a heading generated from the
  item's own reference at render time, `effective_passage_title()` in `bible_content.ts`), `''`
  is deliberately no heading, anything else is custom. Never coalesce `null` and `''` — the
  editors' "Auto" checkbox is `title === null`, and the schema catches junk as `null`
- **The contents page (`toc` item) counts in the page numbering like any other page**, wherever it
  sits, though its pages print no number (as title and blank pages don't). So a page's number is
  always its position in the book and odd numbers always fall on right-hand pages, with no padding
  after the contents page; a title page that must start on the left (a picture story's) follows
  straight on. The cost is that adding, removing or lengthening it renumbers what follows, which
  its own second compile keeps in step. It's compiled twice in `assemble_pages()`: first with no numbers, just to take its pages, then
  with each entry's page once the book is assembled. Its number column is a fixed width
  (`content_toc.ts`), which is what guarantees the second compile fills the same pages; a pinned
  last page is placed after the rest, so `place_last_item()` finishes it then instead. Its lines
  come from `toc_candidates()` (`toc.ts`), which both the render and the contents page editor's
  checkbox list use, so the editor always shows what will print: each passage and story by title
  or reference (`label`) unless `passages` is off (an illustrated Bible's, whose every section is
  a passage), custom pages only when ticked, with the item's `include` overrides on top. A title
  page is a group heading (a bold subheading with no page number, the first line under it giving
  the page) when a listed line follows before the next
  listed title page, else an ordinary line, so one never heads nothing; `group` overrides it per
  title page.
  Each line points at the first non-padding page of the Typst item carrying its `toc_id` (a passage's own title page in titlepage mode). One per design:
  `clean_content_items()` drops any after the first
- **`AUTO-COPYRIGHT` (`COPYRIGHT_MARKER`) prints the generated copyright statement** wherever
  the user's text holds it: custom pages via `replace_copyright_marker()`, the cover's blurb via
  bookcover's `typst_substitutions` (`cover_typst_substitutions()` in `typst/src/copyright.ts`,
  passed by every cover render and in the widget's `InitMessage` so its preview matches while
  the form keeps the literal marker). On a cover its line spacing is relative to the blurb's, so
  it follows the cover editor's setting. New covers seed it into the rear blurb, so `has_copyright`
  (`state.ts`) counts the cover too. Images from the image collection are credited in it from
  the `credit` on each image reference, copied from the collection's `manifest.json` when the
  image is picked (`fetch_image_credits()` in `stories.ts`) and kept on masked copies, so the
  statement never fetches anything. An image with no `credit` (an upload, a URL from elsewhere)
  is the creator's own material
- **Units are printing-services' spelling everywhere** (`MeasureUnit = 'mm'|'inch'`, used by
  both `custom_unit` and `margin_unit`). Typst wants `in`, not `inch` — `typst_unit()` in
  `typst/src/trim.ts` is the single place that converts, applied where a length *string* is
  built. Don't reintroduce a second unit vocabulary into the Blueprint. Nor is page size read off
  the Blueprint: `resolve_trim()` turns `service_id` + `size_id` (or the custom dims) into the
  chosen size, and pages and covers take `resolve_reading_trim()`, which halves a booklet's
  (its chosen size is the sheet that gets folded)
- **Interior pages bleed only for borderless images** (or a bound-in cover, below).
  `resolve_interior_bleed()` (`trim.ts`)
  takes the printing service's interior bleed (printing-services' `interior_bleed`; KDP's is
  outer edges only), or the custom service's one `custom_bleed` (shared with the cover), when
  `image_style` is borderless and some content has an image; booklets never bleed. A new design
  (wizard or example) starts borderless when printed professionally, else painted for a picture
  design and padded otherwise (`default_image_style()` in `blueprints.ts`). `PageConfig`
  stays the trim (`width`, margins) plus `bleed`/`bleed_inside`, and `page_bleed.ts` adds the bleed where a page is
  emitted: the page and each margin grow by it, so text lands exactly where it would unbled, and
  only borderless images reach into it. They place from the page's physical left edge,
  `pb-edge-left()` (preamble), which follows the page's parity and binding, since `margin_left`
  is the *inside* margin and is on the right of a verso. Previews crop the bleed off
  (`crop_to_trim()`), and the PDF marks each page's TrimBox. Anything new placed at the page
  edge should use those helpers rather than `page.width` or the margins
- **Some services take the cover inside the interior** (Officeworks, VistaPrint AU:
  printing-services' `interior_includes_cover`, `cover_in_interior()` in `trim.ts`). Their
  `doc.pdf` is the whole booklet: front, blank, content, blank, back, every page bled, as the
  cover pages are. So such a design always bleeds, its content is padded to a multiple of 4
  (`TypstRequest.sheet_bound`, see `pad_multiple()`), and its cover renders split into front and
  back pages (`cover_prints_split()`; bookcover renders them with the faces apart, so each keeps
  bleed on every side, its inner bleed its own face's artwork) that `bind_cover_pages()` wraps
  round the compiled interior before
  the upload, in both compile paths. The cover insides stay blank deliberately: some services
  may print there, but it isn't safe to assume. **Home printing binds its cover in too**
  (`cover_bound_in()`), without the bleed or the multiple of 4: plain pages are padded to even
  (`TypstRequest.cover_bound`) and wrapped the same way, and a booklet's wraparound cover goes on
  top of its imposed sheets as one extra sheet, outside then blank inside (`bind_cover_sheet()`),
  so it adds 2 PDF pages rather than 4 (`bound_cover_pages()`). A home print's cover is drawn as a
  Form XObject rather than copied in (`wrap_in_forms()`), since Linux's libcupsfilters 2.2 moves a
  page to fit the paper but not its patterns, which printed gradients and textures shifted or
  turned ([#550](https://github.com/OpenPrinting/libcupsfilters/issues/550)). A version like this has no `cover.pdf`
  (`cover_bound_in()`, `has_cover_file()`), though one published before covers were bound in
  still has its own, which its non-null `cover_status` gives away, so anything about a
  published version asks `version_cover_bound_in()` instead. A cover failure fails the version
  (the PDF can't be printed without it), and its stored `pages` include the cover's, which
  `content_pages()` drops wherever they're compared with printing-services' page limits (those
  count content alone)
- **Title-page frames are bookcover-core's borders**, the same frames a cover can have round its
  front. `titlepage_frame` stores a `BORDER_IDS` id (an unknown one draws no frame); a framed
  request carries the borders Typst module as the asset `borders.typ` (`BORDERS_TYPST_FILE` in
  `content_title.ts`), which the title page imports and calls with the frame colour, so frames
  are drawn to fit any page size rather than placed as fixed corners. The frame sits halfway out
  into the page's margins, never nearer the trim than 6mm, and on the inside halfway into what's
  left past the binding gutter (`frame_insets()`; `PageConfig.gutter` says how much of the inside
  margin that is). Which side is the inside is only known once laid out, so it reads
  `pb-inside-left()` from the preamble, as borderless images read `pb-edge-left()`. The title
  column narrows to clear the frame's measured reach (bookcover-core's `border_reach()`) plus a
  gap, on the tighter of the two sides (`frame_text_width()`), so deep frames like panels wrap
  long titles inside them. The picker
  shows bookcover's corner thumbnails (`bookcover-core/border-thumbnails`) as masks in that
  colour. Frames are added or changed in the bookcover repo and reach here with a version bump;
  a changed frame changes how existing designs regenerate
- **A cover background crosses the embed protocol as an id *or* bytes, never both.** A builtin
  travels as `bg_image_builtin: '<filename>'` with `bg_image: null`, both ways — the app never
  downloads it to open the editor, and never keys it on bytes or a hash (bookcover re-encodes
  builtins in place). The id is untrusted, so `handle_finished()` requires
  `is_known_builtin_background()` (shape + bookcover-core's baked table) and, with no bytes to
  fall back on, keeps the existing background when it fails. The server re-checks it before
  joining it onto a path (`render_cover()` in `server/src/compile.ts`); stored blueprints are
  only shape-checked, so a retired background costs a cover render, not the design's reference.
  Renders always pass the id as `image_builtin` so colours come from the baked table: previews
  use `BG_PREVIEW_DIR` (`backgrounds/previews_2700/`) plus `image_max_dpi`, the wizard cards
  `backgrounds/previews_800/`, final output the original `backgrounds/<id>`
- **A picture story's or illustrated Bible's cover is a collection image by url** (`{kind:
  'url'}` in `CoverBgImage`): its first story's section image from the collection's
  `sections.json` (`story_cover_image()` in `stories.ts`) or, for an illustrated Bible, the
  picture its style's collection gives to represent its first illustrated book (`sections.json`'s
  `books`, else that book's first section's picture; `illustrated_cover_image()`), with the
  collection's credit for the copyright statement. These designs have cover styles of their own
  (`PicturePreset` in `cover.ts`, offered by `wizard_cover_ids()`), apart from a regular design's
  photo/pattern/icon, differing only in bookcover's `bg_image_coverage` (`PICTURE_COVERAGE`):
  full front fills the `front`, two thirds its lower two thirds (`front_partial`, the title on a
  plain band above), painted a `painted` inset (picture stories only: an illustrated Bible is
  offered a regular design's pattern instead, labelled "Illustration", its book's vector from
  `BOOK_BG_VECTOR`). Until there's a picture (no story or picture style chosen yet) each is
  drawn as the regular style it stands in for (`PICTURE_PRESET_STAND_IN`).
  Choosing a different type clears the draft's cover, since it's offered other styles. Other
  designs' photo style fills the spread with a stock photo. `url` is the image's largest copy,
  since it can fill the whole front: its `4k.jpg` if the collection has them (`has_4k` in its
  manifest), else its `full.jpg`. `preview_url` is its `decent.jpg`, which previews (the server's
  too) and the wizard cards load instead. Like a builtin it's public for good, so versions keep it
  as a reference; the editor sends the widget the smaller copy's bytes, with where the largest is
  (`bg_image_large`, from `cover_image_large()`: the widget judges print resolution by it, and
  fetches it only for an export of its own), and keeps the reference when the same bytes come
  back, while any change becomes an upload. The server fetches it under the passage-image url rule
  (`is_fetchable_image_url`, checked in `check_assets()`)
- **A picture story's cover title is its first story's heading laid out in lines**: big lines
  for its distinctive words, small ones for lead-ins and joins ("~The | Greatest | ~in the
  Kingdom"), chosen story by story and stored in `app/src/services/story_titles/<lang>.json`
  (ISO 639-3, by story id, a list of `{text, small?}` lines). Only the breaks are stored:
  `apply_title_lines()` (`cover.ts`) sets big lines at 1.6, small at 0.6 of that, and a gap
  that clears the deepest line above any gap, and bookcover's `title_shrink_together` fits them,
  so a layout holds at any book size. Files are named by `doc_language()` (`vie`, `cmn-Hant`)
  and lay out fetch.bible's shared headings in that language (see "Section headings"), so a
  language gains one once fetch.bible heads it. A language without a file uses English's, and a
  layout applies only while its lines join into the story's heading, whitespace aside (Chinese,
  Japanese and Thai break lines with no space between), so a reworded heading falls back to one
  line rather than printing stale text. The wizard lays out only a title it set automatically.
  A rename the title follows puts it back on one line (`followed_cover_fields()`). Every
  picture-story cover also has `auto_text_tint: false` (black or white text, not a tint from
  the picture), and on the two
  thirds and painted styles a higher title (`STORY_BAND_TITLE_MARGIN_TOP`), on two thirds with
  its reference clear of the picture (`STORY_BAND_SUBTITLE_MARGINS`); an illustrated Bible's two
  thirds style only sets its title a little higher (`ILLUSTRATED_BAND_TITLE_MARGIN_TOP`). A
  painted picture (the painted style, or minimal ink's, for either type) has the subtitle at the
  bottom, under it, in the sixth of the face the inset leaves free.
  Each layout is checked by `app/tests/story_titles.test.ts`: 1-3 lines, and several lines mix
  big and small
- **A verse two consecutive story slides share is split between them**: when one passage slide
  ends on the very verse the next starts on, the earlier slide prints that verse's first part and
  the later one the rest (`typst/src/verse_split.ts`). There's no setting in the editor; the
  repeated reference is the signal. The split falls at a sentence boundary found with
  `Intl.Segmenter` in each translation's own language, preferring boundaries outside quotation
  marks, and the later slide's hidden `verse_split` says which: after the first sentence
  (default) or before the last. A verse that can't be split stays whole on the earlier slide.
  `story_to_slides()` makes the pair from a verse's second image when its id is the first's plus
  a letter (paper_images' grammar: `b` is the rest after the first sentence, `b$` only the last)
- **A predefined story can start mid-verse**: a story's range in `stories.json` can be narrower
  than its section (set in paper_images' `story_ranges.json`; its id and heading stay the
  section's), and one marked `starts_mid_verse` gives its first slide the hidden
  `drop_first_sentence`, which drops its first verse's first sentence. For that trim only, a
  quotation opening mid-sentence also starts a sentence, so "Jesus took up this question and
  said," goes and the Good Samaritan opens on the parable. The editor clears it when the slide's
  start moves
- **Hiding or redefining anything in fetch.bible's Typst markup must keep its paragraph breaks**:
  a paragraph ends at a blank line or at a block (a heading, a `#q`/`#li` line, a `par()`), and
  the markup often relies on the block alone, with only a line break around it (a chapter opening
  on a heading, consecutive `#lf` lines). So a hidden heading shows as `parbreak()`, not `none`,
  paragraph-type functions (`#d`, `#lf`, `#lh`) wrap their content in `par()`, and a heading
  dropped from the markup leaves a blank line. Rename rather than delete where something must go
  (`major_range_as_mr()`).
- **The running heading reads its chapter off marks, by the page they're on, never off a state**
  (`CHAPTER_MARKS` in `preamble.ts`): a verso shows the chapter of the first verse starting on
  it and a recto the last chapter starting on it, as printed Bibles do, whether it's in the
  header or the footer. Three Typst behaviours shape it:
  - a page's header is laid out before its body, so a chapter opening a page is only known from
    `#ch_early`, a mark the generator puts before the previous chapter's last verse number
    (`mark_chapter_ends()`);
  - a state update, or any tag, inside a grid row spanning pages counts as at the row's start to
    `state.at()` and `before()`, though its `location().page()` is right, so a bilingual layout's
    rows would turn the heading pages early;
  - a tag ending a paragraph is carried over to whatever follows it (onto the next page), a `box`
    holding one is a character to the line breaker that moves text, and one between a verse
    number and its text shifts glyphs by a pixel. Right before a verse number changes nothing.

  A bilingual layout's second translation marks its chapters as `secondary`, read only by a
  facing layout's recto, as the rows follow the primary's verses.
- **Each psalm is set a line apart**, headings or not, since each is a work of its own rather
  than a chapter of one: `psalm_breaks()` puts `#ch_break()` (an empty line) before each psalm's
  chapter marker unless a shown heading follows it or the chapter style has space of its own
  above (divider, heading, title page).
- **Section headings are fetch.bible's shared set, in the book's language**
  (`typst/src/section_headings.ts`): one breakdown (the BSB's, the same ranges as the
  collection's `sections.json`) headed per language, from `sections/headings/index.json` and
  `<id>.json` on fetch.bible, fetched directly until fetch-client 2.7 is on npm, by
  `BibleContent.section_headings` (so the app and the renderer share one cached copy; the app
  reaches it through `app/src/services/section_headings.ts`). A book takes the file for its
  `doc_language()` (language, plus script where fetch.bible publishes several), never the UI
  language's: a printed heading in another language is out of place. Both files are validated
  with zod, a malformed one is reported (`BibleContentOptions.on_malformed`), and anything
  missing or failing leaves the book as it was before these existed. A design prints them
  instead of its translations' own with `standard_headings` (Advanced settings, under Section
  headings; the illustrated preset turns it on): `passage_with_section_headings()` cuts each
  passage at every section starting in it with fetch-client's own `get_passage()`, which closes
  and reopens any open poetry/quote at a cut as it does at chapter breaks, opens each part on our
  heading (after its chapter marker) and strips the translation's heading lines, major ones and
  their #mr/#sr/#d ranges included. A passage starting partway into a section opens unheaded.
  It's per translation and per book: one whose language or book has no shared headings keeps
  its own, major headings and all. With section headings hidden (`show_headings` off) neither is
  printed: the shared ones aren't spliced in, and the translation's own are shown as a bare
  `parbreak()` (`gen_heading_rules()`), never `none`, since a heading is often the only thing
  closing the paragraph before it (fetch.bible emits no blank line where a chapter opens, nor
  after a `#lf` line); `inline_chapter_numbers()` counts such a heading as that paragraph break. Regular text designs default to their translation's own
- **A predefined story is headed in our words where we have them, else its translation's**:
  `story_in()` takes the shared heading of the section the story starts in, in its design's
  first translation's language, when the wizard builds the design or the editor adds the story.
  Without one, English keeps the BSB's heading `stories.json` carries, and any other language
  the translation's own (from its fetch.bible extras). `match_story_heading()` picks the section
  sharing at least half the story's verses and at least half its own, else one holding the whole
  story (a broader heading beats one in another language). Failing both, the heading is the
  story's reference in the translation's book names, not an English heading in a book in another
  language, and `story_subtitle()` then leaves its subtitle blank rather than repeat it. A
  translation whose only "headings" are fetch.bible's chapter openings has none
  (`own_sections()`). The story pickers (the wizard's and the editor's) list stories in the UI's
  language instead, as interface text (`story_list_headings()`: the shared headings in the
  language of fetch.bible's preferred translation for the UI locale, else the BSB's), without
  touching the stories themselves, which story_in() heads by their book once picked. Lists of
  books to pick from (the wizard's books step, both pickers' groups and references) are named
  the same way (`use_ui_book_names()` in `ui_books.ts`), while the passages step keeps the
  draft's translation's names, since typed passages are read against them; the wizard's story
  search reads a reference typed in either
- **Hiding images of God** (`images_of_god.ts`), for those who hold that pictures of God break the
  second commandment: a checkbox in the Settings dialog (header menu), this browser's own
  (localStorage), which a link ending `#2c` (`https://paper.bible#2c`) turns on, for a new
  visitor only (no designs and never welcomed, decided in `init_designs()`; anyone else keeps
  their choice). The images collection tags such pictures `god` (its manifest's `image_tags`), and gives some a
  version of the same scene without God in it (`<id>~2c`, mapped in its manifest's `image_2c`).
  While the setting is on, nothing the app adds to a design or offers to pick from shows a tagged
  picture: `fetch_shown_images()` in `stories.ts` gives the image to show for each, its `~2c`
  version when it has one, else none. The section and book fetchers swap or drop picks
  accordingly (a section with none goes unpictured and joins the passage before it, and a cover
  falls back as if there were no picture), `story_to_slides()` uses the version or else keeps the
  slide as text only rather than merging it away (verse splits still follow the story's own ids),
  story thumbnails do the same, the chooser and the cover editor's Bible tab get `hide_tags` (and
  show versions themselves), and the wizard shows the picture types' `_no_god` pictures. It only applies when
  content is created: designs already made keep their pictures, so turning it off (or on) means
  making a design again, which simple mode's sidebar says beneath a pictured design.
- **An illustrated Bible is one passage item per section**, never a whole-book item: the wizard's
  `illustrated` type takes books plus a picture style (an image collection, `illustration_style`
  on the draft), and `illustrated_book_content()` in `stories.ts` makes each section the
  collection's `sections.json` lists for a book into its own passage, with that style's chosen
  image where it has one. Sections come only from `sections.json`, a fixed breakdown whatever
  translation prints them, which lists each covered book whole; a section the style can't
  illustrate extends the passage before it (see `illustrated_book_content()`). Passages are
  untitled (`''`): the design has `standard_headings` on, so every section, merged ones
  included, is headed by fetch.bible's shared heading in the book's language, a pictured one
  straight under its picture, since every collection section is exactly one of the shared
  sections. A language without them keeps the translation's own, falling wherever they do.
  Users are free to title, resize or re-range sections afterwards; a title they add shows
  inline (`passage_title: 'heading'`, whatever the service). An inline title only drops
  furniture in the header,
  so a section's page keeps its number in the footer (`gen_title_page_gate()`). Books and
  chapters are title items, so each can be edited
  or deleted alone: a book opens on one reading its name, or each section that starts a chapter
  on one reading the document string `doc.chapter` ("Chapter 2", in the book's language, with no
  subtitle), depending on how many books the design has (see the next gotcha). `default_title()` titles
  several passages of one book by the book. The books step offers only the books the style
  illustrates (`fetch_illustration_styles()`), none of which has a single chapter today, though
  `illustrated_book_content()` still opens such a book on its own title page
- **What a new design opens with, title pages and contents page, is decided once, by the
  wizard** (`build_new_blueprint()` in `new_design.ts`), so it's only applied while a design is in
  simple mode, where each wizard edit rebuilds the blueprint. Leaving simple mode is one-way, and
  nothing re-applies these rules after it, so the user's own settings are never overridden.
  "Professional" means any service but `home`. The rules, and why:
  - Text types (regular, reading, notes, study), whole books or the user's passage list: each
    passage opens on a title page when printed professionally (`passage_title: 'titlepage'`,
    set in `apply_wizard_print_defaults()`), else under an inline heading. A professionally
    printed book reads like a published one, while at home every page costs paper. One whole
    book gets the same treatment as several, an inline heading at home included (repeating the
    cover's title), since one rule for every text design was judged simpler than special-casing it
  - Text types get a contents page only when printed professionally and with more than one
    passage (`wants_toc()` in `blueprints.ts`), the user's own passage list included: at home it
    would be one more page of paper, and one book's contents page would list only itself
  - Picture stories: several stories each open on a title page (heading, reference as subtitle)
    and get a contents page wherever they're printed. A lone story has neither, going straight
    in, since the cover names it. That's done by turning `passage_title` off design-wide rather
    than blanking the story's title, which is also its name in the editor
  - Illustrated Bibles, one book of several chapters: no title page for the book itself (the cover
    names it), and no contents page. Its chapters open on title pages by the `'titlepage'`
    chapter style, chapter 1 included. They aren't content items, so they can't be removed one
    at a time and the contents page never lists them. One chapter: the book's title page, no
    chapter marks. Turning off `show_chapters_first` drops only chapter 1's page: a passage that
    carries straight on from the one before (`continues` in chapter_parts.ts) has its opening
    chapter marked like any other, in every chapter style
  - Illustrated Bibles, several books: a title page per book only, its chapters marked with the
    badge divider (`show_chapters` on, `show_chapters_style: 'pill'`) rather than pages of their
    own, and a contents page listing just the books. Every section is a passage, so the contents
    page lists title pages only (`passages: false`)
  - Text examples (`examples.ts`) aren't built by the wizard, so each sets its own
    `passage_title` in its diff, while `wants_toc()` gives them the wizard's contents page rule.
    The journal deliberately has no passage titles at all
- **An image beside text is laid out at one shape, read in TypeScript, never cropped to the page.**
  `BibleContent` reads each image's shape from its header as it's fetched (`image_shape()`, EXIF
  rotation included) and stamps the shape it's laid out at on it (`TypstPassageImage.shape`): with
  the design cropping images (`image_crop`, "Crop images to fit", the default) every
  image takes the book's one shape, its first image's (`book_image_shape()`), except that a
  collection can force its own (`COLLECTION_SHAPES`: Wild Bible's 16:9 stills are trimmed to
  16:10, taller); without it each keeps its own. The generators then size it from that shape
  (`image_layout.ts`): the page's full width (single layout, passages) or a grid row's full
  height, up to 60% of the page's height or the row's width, past which it shrinks and centres
  rather than being cropped. Images alone (image-only slides, full grid rows) take the preamble's
  `pb-image()`: cropped to fill their box when cropping, else shown whole and centred in it. In
  the four-per-page grid a borderless image stays within the margins (bled off, the cells reaching
  a page edge were cut unevenly against those that don't), square-cornered with its rows touching;
  every other style leaves a small gap between rows (`GRID_ROW_GAP`). A row's text sits a fixed
  `GRID_TEXT_GAP` from its image, not the page's margin, which squeezed its narrow column.
  Painted/torn images are cropped to their space first
  (`framed_image_crops()`, from the same geometry, see the framing gotcha) and flattened onto
  white, so Typst always shows them whole
- **A picture-story slide's text fills its own box, at a step of a fixed size ladder.** Each
  slide's text is fitted to its box in Typst (emphasis at its enlarged size, never overflowing;
  half the box for text that's big there, rising to 85% for fuller text, `FIT_TARGET_*`; a
  borderless grid's rows touch, so its text fills 70-75% to stay clear of the next row's picture),
  then set at the highest step at or under that fit of a ratio-1.25 scale up from 14pt (14, 17.5,
  22, 27pt, …, `FIT_LADDER`), capped at a share of the box's height. Bigger pages reach higher
  steps, and a book shows only a handful of sizes. A slide too full for the ladder is set at its
  own fit down to 12pt (`FIT_FLOOR`, its plain narration's size: quoted speech, usually most of
  it, is 1.4x on top); too full even for that at 85% of its box (centred, so always clear of the
  picture), it enlarges its emphasis less (to 1.15x), and only then goes smaller. There's no minimum size setting and nothing shared between slides: items
  compile as separate documents (`assemble.ts`), and one shared size held most slides to the
  fullest one's, leaving them half-empty. A second translation either scales with the slide's
  fit and takes emphasis (`story_text2: 'equal'`) or, as a `'reference'` (the default), is plain
  at its own size (`font_size` × `font_size2`, at least 7pt) with a gap of its size above it, alike on every
  slide, the first translation fitted in the room left. That's the one place a story honours the
  main font size; only a slide whose own text has to go smaller takes the reference down with it.
  Unlike verse text's zero-height lines (see the preamble), a slide's lines are as tall as the
  font's ascender and descender at their biggest text, leading reduced to match: a paragraph's
  leading resolves at its starting size, so a quote enlarged after plain narration was cramped
- **Collection images are built from one copy and previewed from a smaller one.** Story
  slides and pasted collection URLs store `url` = the image's `full.jpg`, `preview_url` = its
  `decent.jpg` and, if the collection has them, `large_url` = its `4k.jpg`. A build takes the large
  copy only for an image with a page to itself (`with_large_images()`, applied in `resolve()`: a
  slide without text, one slide per page), since the full one is sharp enough beside text and 4K
  throughout would bloat the book. Every preview path (the live preview and page estimate in
  `compile_preview_window()`, server previews in `run_preview`) runs the content through
  `with_preview_images()` first; a build never does, so only it fetches the larger copies. A
  painted/torn image is framed from whichever copy that path uses. The server checks every copy's
  url against the image url rule, since it may fetch any of them
- **Uploaded bg bytes round-trip unmodified**, and `handle_finished()` in
  `DialogCoverEditor.vue` depends on it: it hashes the returned File to tell an untouched
  background from a new one, so a re-encode on the widget's side would mint a fresh Storage
  object every time the editor was opened and closed. That's a contract of the embed protocol,
  documented on `FormState.bg_image` in bookcover-core — not an accident of the current build
- **The embedded widget is `cover-widget.paper.bible`, not `cover.paper.bible`** — the latter
  is a public site that wraps the widget in its own iframe and doesn't relay postMessage, so
  embedding it would silently leave the widget running standalone
- **Pictures are browsed in the image collection's chooser** (`paper_images/chooser`, an iframe
  at `images.freely.giving/chooser/`, else `localhost:5174` in dev), opened by
  `DialogImageChooser.vue` from `ImageField` (passage and slide images, sent the passage and
  the picture in use so those come first) and from the cover editor. Only a choice's collection
  and image ids are believed (`read_chooser_choice()`, which refuses ids that could leave their
  place in a URL): every URL and credit is built here from `image_endpoint` and the manifest,
  so the chooser can't point a design anywhere else. The cover widget embeds the chooser itself,
  as the "Bible" tab of its background picker (which it always has; standalone it fetches the
  images itself). The app sends `InitMessage.bg_collection` (our chooser's URL, the design's
  passage and the cover's collection image), which has the widget ask the app for each image
  clicked there: `bg_collection_selected` with the chooser's ids, which `collection_image_ids()`
  checks before the app answers with its `decent.jpg`'s bytes (and where its largest copy is) or null
  (`bg_collection_resolved`); the picker stays open so the user can try one after another.
  Those bytes come back like any upload, so `handle_finished()` keeps a map of every background
  it handed over by hash (`known_bgs`: the stored one and every collection image sent) and
  stores a recognised one as what it is — a collection picture as a credited `url` background,
  not a fresh upload that would lose its credit
- **Background suggestions are resolved lazily, and only from what was offered.** InitMessage
  carries `bg_suggestions` (thumbnail urls for backgrounds the user's *other* designs use);
  when one is picked the widget asks for the bytes by echoing back the id, and the app answers
  from the map it sent (`sent_bg_suggestions`), never from the live list and never from an
  arbitrary path the iframe names. Only custom uploads are ever suggested — routing a builtin
  through here would turn a reference to a shipped image into a private copy of its bytes
- **`touch_assets` is deliberately inert.** Opening a design fire-and-forgets
  `POST /api/touch_assets`, which stamps GCS `customTime` on every upload it depends on. No
  lifecycle rule reads it yet, and none should until the stamping has run long enough to be
  trusted — a `daysSinceCustomTime` rule turned on early would delete files that simply
  hadn't been visited
- **Error reporting is self-hosted:** browser errors POST to `/api/report_error`
  (unauthenticated OK, uid attached when known, IP recorded server-side) and everything
  lands in the bucket as `errors/{fingerprint}/{id}.json` (90-day lifecycle, create-only so no
  report can replace another). Only the strict shape in `server/src/error_schema.ts` is
  accepted (400 otherwise, 413 over 64KB): exact keys, at most 20 snake_case context entries of
  at most 1000 chars (`fit_context()` in the client keeps within that, since one bad value costs
  the whole report), `build` a short hash, `dev` or `unknown`. The message alone is truncated
  (16KB) rather than refused. The IP is CloudFront's `CloudFront-Viewer-Address`, since the first
  `x-forwarded-for` element is whatever the caller sent; the raw execute-api URL still bypasses
  CloudFront, so the IP (and the per-IP throttle) holds only for traffic through it. The
  fingerprint only dedupes identical messages — grouping happens in `.bin/audit_errors`.
  **The bucket is only an inbox:** `audit_errors` deletes each report once its local copy in
  gitignored `errors/records/` is written and parses, so that directory (triage state
  included) is the *only* copy — back it up, and run the tool from one machine.
  The boot splash and a failed version show the report id in a gracious.tech/contact link.
  A bundle that never starts (syntax an old browser can't parse, a chunk that failed to load)
  can't report itself, so `app/public/boot_check.js` (ES5, outside the bundle) does: if
  `errors.ts` hasn't flagged itself by `DOMContentLoaded`, it shows a splash and files a
  `Boot check: ...` report. Safari may give no `SyntaxError` for a module that fails to parse
  (as far as is known, only the `<script>` element's own error event), so don't rely on one
  The cover widget's errors are relayed over the embed protocol (`{type: 'error'}`) and reported
  as `Cover widget: ...` with `context.source = 'cover_widget'` and `context.widget_build` (the
  bookcover commit the widget was built from). Their code is the bookcover repo's, so triage
  fixes them in the sibling `../paper_cover` checkout and pins them to its commits, placing
  each later report by its `widget_build` (`repo_of()` in `errors/repos.ts`)
- **Errors are reported, not shown.** An error can't say whether it affected the user, so
  uncaught errors (window, promise, Vue) are reported silently, and the user is told only
  about things known to matter: a failed boot (`report_error('splash')`, the one thing
  `errors.ts` still draws), something they just did failing (`report_failure()` in `state.ts`,
  a toast naming what didn't happen), or the app being unable to do its job until fixed
  (`health` in `state.ts`, a banner in `AppRoot.vue`: the open design's writes stalled or
  refused — tracked in `flush_changes()` — or the Typst engine failing to start). Severity
  `critical` means the user saw one of these, which is what triage weighs it by
- **Device-limit failures are reported on purpose, so don't silence them.** A browser compile
  the device can't manage (`is_device_failure()`: `BrowserMemoryError`, `SlowCompileError`) and
  `The tab died during browser work` are expected and handled: the server takes over and the
  device switches mode. Their reports are kept anyway, as the only sign that this fallback
  still works end to end, until the developer decides otherwise (to revisit around 2027-01).
  Triage files them as history, never as a code fix
- **Every report carries the `build` it came from** (short commit hash, `-dirty` if the tree
  was; `BUILD_COMMIT` from `vite.config.mts` for the browser, baked into the Lambda image by
  `.bin/build_server_lambda` for the server). An issue marked fixed/diagnosing is pinned to a
  commit, and `git merge-base --is-ancestor` decides each later report: from a build without the
  commit → filed quietly (stale caches); with it → the issue reopens as a regression. That
  relies on the fix commit surviving into the deployed history — a squash or rebase before
  deploying breaks the ancestry, and the issue's later reports then all read as stale.
- **Triage runs unattended.** `.bin/audit_errors` acts on each issue needing attention by a
  fixed policy in code (`decide_action()` in `errors/analyse.ts`): suspicious issues are left, noise is cleared (it returns only if it recurs), and bugs and
  regressions are fixed, at most 3 per run and until $20 is spent, skipping one whose last
  failed attempt postdates its newest report. A fix (`fix_issue()` in `errors/fix.ts`) works in
  the issue's repo (`errors/repos.ts`: this one, or `../paper_cover` for the cover widget) and
  goes: fixer in a worktree → `check_changes()` → typechecks in the worktree (those passing at
  HEAD there; errors go back to the fixer) → `red_flags()` → the reviewer → apply to the main checkout → that repo's CI checks
  (here `build_typst`, typechecks and `audit_unit`; there `.bin/test` and `.bin/build_widget`,
  leaving its browser tests to its CI, which runs them before any deploy). A failure is reverted
  and goes back to the fixer, 3 rounds at most; a pass becomes a commit of only its files, with a
  message written by the tool alone, and the issue is pinned to it. It's skipped while that
  checkout has uncommitted changes, and never pushes, so pushing either repo (which deploys it)
  stays the developer's call. Each outcome, patch and fixer prompt is kept in
  `errors/records/prompts/`, and every triage change in `errors/records/actions.jsonl`. The
  printed report is the tool's own JSON (ids, outcomes, commits), with no claude text in it.
  A follow-up session uses `triage.ts` (list, show, ask, fix, set/note/clear/merge), briefed
  by `errors/records/prompts/_brief.md`
- **Error reports are prompt-injection input.** Anyone can POST one, and claude reads them, so
  `.bin/audit_errors` treats their text as hostile at every step:
  - **Validated at both ends.** The server takes only `error_schema.ts`' shape; `load_records()`
    checks every stored record against it again, and its file path against its own fingerprint
    and id, and `load_issues()` re-checks issue ids and caps their text (older summaries were
    AI-written from reports). Text loses escape sequences and invisible characters (bidi, zero
    width, Unicode tags) on the way in, and from claude's answers before they're stored or printed
  - **Code decides what gets attention.** Grouping (`group_fingerprints()`: the stack's first
    frame in this repo's code, resolved through the sourcemaps, or the message's text minus
    volatile parts; a first frame in a module that throws for others, like `api.ts` or the
    worker clients in `RELAY_SOURCES`, doesn't count, since unrelated problems share it), ranking (`assemble_issues()`' order: regressions, then issues users were
    shown, then most IPs) and the policy are plain code. Existing issues are never merged
    automatically; `triage.ts merge` does it on request. A model with no tools only labels each
    open issue bug, noise or suspicious, and no run ever acts on a suspicious one by itself
    (`triage.ts fix` needs `--anyway`)
  - **No claude run that reads reports can act.** The roles are split: the labeller and
    `ask` have no tools, the fixer can't run anything, the reviewer has no tools and never sees
    the reports, and everything that runs code, commits or changes triage is this tool's own
    code. A detection pass alone would not do (adaptive attacks get past every published
    injection detector), so limits like these are what the design rests on
  - **Each claude run gets the least it needs** (all flags in `errors/claude.ts`, every run
    `--restricted`, which drops settings files, hooks and MCP servers too). Labelling and
    `triage.ts ask` have no tools at all and answer in a JSON schema, checked again in code. The
    fixer works in a temp worktree of HEAD (no untracked files) with Read/Glob/Grep/Edit/Write
    only, in `dontAsk` mode with writes allowed under its repo's `editable_dirs` alone: no shell, no
    network, nothing outside the worktree except the main checkout's `node_modules` dirs, which
    it may read (`--add-dir`; symlinks out of the worktree are refused). It gets the commits
    since the newest report's build (`history_since()`), since it can't run git. A follow-up
    session has a shell, so it never reads `errors/records/` itself: `triage.ts` gives it
    report text only as JSON under `untrusted`, and `ask` answers through a no-tools model
  - **Report text is fenced.** Prompts wrap it in a per-run random tag (stripped from the text,
    so it can't close it early) between statements of `UNTRUSTED_RULE`, and every answer can
    say "suspicious". Resolved stack frames are a field of their own, not appended text a
    report could fake
  - **Checked in code, whatever claude did.** `stage_changes()` stages the worktree with
    ignore rules overridden (a fixer's own `.gitignore` can't hide a file) and
    `check_changes()` refuses anything outside the repo's `editable_dirs`, any dot-path, package/config/
    generated file, non-regular mode or binary. Every git call disables hooks and fsmonitor and
    addresses the worktree by the git dir captured when it was made. Typechecking in the
    worktree (with its `node_modules` linked in only for that) reads the patch but runs none of
    it, and config files can't be in it. Nothing the fixer wrote runs until two gates pass
    (`errors/gates.ts`): `red_flags()` refuses any added line with what harm would need
    (processes, eval, network, URLs, runtime imports, system modules, `process.env`, decoding,
    encoded strings, escapes, text addressing an AI) or more than 600 changed lines, and a
    no-tools reviewer that sees only the patch must approve it with no concerns. Both are broad
    on purpose: a real fix they refuse is left for the developer, which costs far less than
    running a harmful one. `red_flags()` only lets through what can't run: comments (still read
    for text addressing an AI), quoted strings for the call checks (unless the line has a
    slash, backtick or `$`, where quotes can't be told apart line by line), `import()` of a
    fixed path, and URLs whose whole host is a reserved test name (`.test`, `.invalid`,
    `example.com`). Its tests list the ways round each that it must keep catching. Commit messages are the tool's own words, since later sessions read
    git history as trusted
  - **Canaries guard the flags.** `errors/canary.ts` asks each configuration outright to run a
    command, read a secret outside its dir, write where it mustn't and fetch a URL, then checks
    the effects itself. `ensure_verified()` runs it (on Haiku, ~30s) before the first AI run on
    any CLI version not yet recorded in `errors/records/canary.json`, and refuses to run on a
    failure. One known exception it can't see: claude always gives a session a scratchpad dir
    of its own under `/tmp/claude-<uid>/`, writable even when restricted. Nothing reads or runs
    from there, but it is a write outside the worktree
  - **Budgets** (`BUDGET`, `--max-budget-usd`) cap every claude run, and `MAX_FIXES` /
    `RUN_BUDGET` (`errors/analyse.ts`) each `.bin/audit_errors` run
- **SERVER_ROLES gates routes, API Gateway gates traffic** — both must agree: every route
  (`ANY /api/{proxy+}`) goes to `paper-bible-light` (role `light`), and the `compile` role
  serves no HTTP route at all; dev defaults to both roles on one port. This is asserted
  directly in `tests/server/routes.test.ts`, not just implied by the CloudFormation routes
  matching the deployed roles
- **Server compiles are async, because API Gateway can't wait for them.** An HTTP API caps an
  integration at 30s (a hard limit) and CloudFront's origin timeout is 60s at most without a
  quota request, while a large compile plus a cold-start asset sync can take minutes. So
  `/api/compile` (light) only runs the checks that can refuse a compile — ownership, `pending`,
  asset paths, the per-user lock, the daily quota — then invokes `paper-bible-compile` with
  `InvocationType: 'Event'` and answers `202`; the outcome only ever reaches the client through
  the version doc. Three timings must nest: the async event's max age (5 min, in
  `CompileInvokeConfig`) ≤ `COMPILE_LOCK_MS` (6 min, restarted when the compile begins) ≤
  `STUCK_MS` in the app (6 min), the last two above the function's 5-min timeout — so a queued event never
  starts after its lock lapsed, and a retry offered for a stuck version is never refused by
  the lock a dead compile left. Async retries are off (a retry would only compile again). From
  source there's no function to invoke (`COMPILE_FUNCTION` unset), so `dispatch_job()`
  runs the compile in the same process — but only where that process serves the `compile`
  role too (dev's default). A light-only server without `COMPILE_FUNCTION` throws instead,
  since a Lambda is frozen the moment its response goes out. Server previews (`/api/preview`)
  take the same path, with no lock (a preview mustn't wait on a build) and the client giving
  up after 3 minutes (`SERVER_PREVIEW_TIMEOUT_MS`)
- **The CSP (`SecurityHeadersPolicy` in `infra/cloudformation.yml`) guards two things only:**
  injected script can't run (the threat is a shared design smuggling markup into a viewer's
  page — nothing renders user content as HTML today, so this is the backstop), and nothing the
  page loads, fetches or frames can reach a host we don't own (so a design can't make its
  viewers' browsers call an outside server). **`default-src` is the one allowlist** every
  resource type falls back to — images, fetch/XHR, fonts, media and frames alike — so nothing
  is unrestricted, and only directives that need something different (`script-src`,
  `style-src`, `worker-src`) are pinned separately. The cost: any origin the app (or the
  browser, or Google's sign-in code) starts using must be added there, and until it is it's
  blocked in production only. The per-source reasoning is in the comment beside the policy.
  Things that aren't obvious from it:
  - **It only changes with a stack deploy** (CI's stack step, or `.bin/deploy_stack`), never
    `.bin/deploy_app` — CloudFront adds the header, and it never reaches the Vite dev server, so
    a CSP mistake only ever shows in production
  - **Frames need `data:`** (it's in `default-src`, which frames fall back to; any future
    `frame-src` must keep it). A browser that can't show a PDF inline
    (Android Chrome-based browsers always, desktop Chrome set to download PDFs) frames its own
    placeholder page — a `data:` URL that `*` doesn't match — and reports it with an *empty*
    `blockedURI`. That was the long-running "frame-src violation with no URL" report, wrongly
    blamed on Brave at the time
  - `'unsafe-eval'` is required beside `'wasm-unsafe-eval'`: the latter only covers
    `WebAssembly.compile`/`instantiate`, and `@myriaddreamin/typst-ts-web-compiler`'s
    wasm-bindgen glue calls `new Function(...)` during `compiler.init()`, so without it every
    in-browser compile throws an `EvalError`. `'report-sample'` allows nothing; it only puts the
    start of a blocked inline script in the violation event
  - `worker-src 'self'` is explicit (it would otherwise fall back to `script-src`) and has no
    `blob:` — Vite emits both workers as same-origin chunks, so blob workers would be XSS
    surface bought for nothing
  - `blob:` in `default-src` is load-bearing for fetches: custom fonts become blob URLs that
    typst.ts *fetches*. Custom font previews don't need it (`new FontFace(family, bytes)` isn't
    governed by CSP)
  - Storage is allowed **by bucket path**, not host — `firebasestorage.googleapis.com` alone
    would let in any Firebase project's files. It must match `storageBucket` in
    `app/src/services/firebase.ts`. `storage.googleapis.com` is there for a published PDF's
    iframe, whose range requests Firebase Storage sometimes 302s to it (seen on Android
    Chrome); CSP ignores the path after a redirect, so its bucket path only constrains direct
    requests
  - Profile photos are allowed as `*.googleusercontent.com/a/` and `/a-/` only, since the rest
    of that host serves anyone's public images; a photo elsewhere falls back to the icon
    (`failed_photo` in `AppRoot.vue`)
  - `frame-ancestors` is `'self'`, not `'none'` — a `blob:` URL inherits its creator's CSP, and
    Safari enforced the inherited directive against the live preview's blob iframe. The preview
    is SVG images now, with no iframe, so `'none'` would do; it's left until a deploy can be
    checked in Safari
  - `blob:` in `default-src` also covers the preview's pages, each an `<img>` of a blob URL
  - Three origins appear in the bundle and are deliberately *not* allowed, because nothing
    reaches them: `packages.typst.org` (no `@preview` imports in generated source),
    `cdn.jsdelivr.net` (typst.ts's default font assets, disabled by `{assets: false}` in
    `typst-web`), and `www.google.com/recaptcha` (Firebase Auth loads it only under reCAPTCHA
    Enterprise). **Enabling reCAPTCHA Enterprise or SMS protections in the Firebase console
    would silently require adding `https://www.google.com` to `script-src` and `default-src`**
  - Violations are reported by the listener at the bottom of `app/src/services/errors.ts`,
    which drops what the browser attributes to an extension (an extension-scheme `blockedURI`
    or `sourceFile`) and reports each distinct violation once per page load. Extensions that
    inject inline script into the page aren't attributed by any browser, so those still arrive,
    with the blocked code's opening in `context.sample` to judge them by
- **`Referrer-Policy` is load-bearing, not hygiene** — a version id *is* the capability to
  read that PDF (rules allow public read by id alone), so without it every outbound click
  from `/designs/{id}/{version}` hands the whole URL to the destination in `Referer`
- **Compile assets are synced from S3, not mounted** — Lambda has no equivalent of Cloud
  Run's GCS-FUSE bucket-as-filesystem mount, so `lambda_bootstrap.ts` downloads
  `fonts/` and the top level of `backgrounds/` (not its `previews_*/`/`thumbnails/`/`originals/`
  subdirectories — see `wanted_key()`) from the bookcover bucket (same-account IAM) into
  `ASSETS_DIR` (`/tmp/assets` in production) on the compile function's first invocation per
  execution environment, memoized after that; new fonts/templates are still published from the
  bookcover repo, not a server redeploy. This sync **must** run lazily inside the handler
  (see `lambda.ts`), never as top-level `await` — Lambda's module-INIT phase has a fixed
  ~10s budget the sync can easily exceed, unlike the single Secrets Manager call in
  `firebase.ts` which safely does run at top level. Locally `serve_server` points at the
  untracked `assets/` dir (a copy/symlink of the bookcover repo's assets tree) directly, no
  sync involved
- **paper.bible/one is another app** (the `paper_one` repo, `../paper_one`), which fits passages
  onto one sheet. It's served from here so that browsers, which keep sign-ins per address, share
  one between the two. What that means for this repo:
  - It deploys itself into this site bucket, under `one`, `one/` and `one/*`, which `deploy_app`'s
    `--delete` sync must keep excluding. This stack's CloudFront serves those keys as they are,
    with this CSP, so it can only use origins allowed here
  - The two share localStorage and Firebase's stored sign-in, so its keys start `one_` (other than
    `email_for_link`, used by both). Signing in there merges a guest through `/api/merge_account`
  - Its data is in a Firestore database of its own, `one`, with rules in its repo. Accounts are
    deleted only here, so `/api/delete_account` deletes a user's sheets there too
    (`admin_db_one`). That tolerates only the database not existing yet. Don't use
    `recursiveDelete()` for it: it hangs on that database in the emulator
  - A sheet too long for it comes to `/from-one#<base64url JSON>` (`from_one.ts`) and becomes a home
    booklet, in simple mode if that can express it. The shape is a contract with a separately
    deployed app, so keep accepting what it has sent before
  - It reports errors to `/api/report_error` as `context.source: 'paper_one'`, with the commit it
    was built from in `context.one_build`. Triage fixes those in its repo, as with the cover widget
  - In dev, Vite proxies `/one` to its dev server on :5303, for the same shared sign-in
- **Deploys run in GitHub Actions** (`.github/workflows/deploy.yml`), and only for what changed.
  Each step records the commit it last deployed from as a `deployed/<step>` tag on origin
  (moved by `.bin/mark_deployed` once the step succeeds). `.bin/deploy_plan` diffs each step's
  **input list** against its tag, so a failed step simply runs again on the next push. Four
  things follow:
  - **A file a step newly reads must be added to its list in `deploy_plan`**, or edits to it
    won't deploy. A new image always goes out through the stack, so the stack step runs then too
  - **One-off setup is idempotent scripts, not version numbers.** `deploy_firebase_initial`
    (Storage lifecycle/CORS, Firestore TTLs) and `deploy_aws` (certificate, every stack
    parameter) are inputs to their own steps, so editing one makes the next deploy re-run it
    once. A new one-off belongs in one of them (or a new script added to `deploy_plan`), and
    must stay safe to re-run
  - **Order is Firebase → server → app**, so the app never goes live ahead of the rules or API
    it expects. Tests (the e2e journeys included) and typechecks gate the whole run. Run the workflow by hand with "all"
    to redeploy everything
  - **No npm code runs where the credentials are.** A job is GitHub's only isolation boundary:
    every step in a job with `id-token: write` can request the OIDC token, and steps share one
    machine. So `npm ci`, the tests and the builds all run in jobs with no cloud access and a
    read-only repo token (`lulu`, `build`, `e2e`). The jobs that hold credentials run only deploy
    tools on what `build` produced: `deploy` (via artifacts and `--prebuilt`, with
    firebase-tools installed alone, pinned to the lockfile's version, without install scripts),
    and `lulu_push`, which commits the regenerated prices. Keep it that way: a step that needs
    the project's packages belongs in `build`, not `deploy`
  CI holds no keys: it assumes `paper-bible-github-deploy` (AWS) and `github-deploy@` (GCP)
  through OIDC, and only from `main`. On the AWS side it can't deploy the app stack with its
  own permissions: stack updates go through the `paper-bible-cloudformation` service role
  (`CFN_ROLE_ARN`). Once a stack has used that role, CloudFormation keeps using it, so a manual
  deploy needs `iam:PassRole` for it, which an admin already has. The CI's own roles live in
  `infra/github_ci.yml`, a separate stack, so an app deploy can never change them. Sourcemaps
  go to the site bucket's `sourcemaps/` prefix, not the deploying machine. They're kept out of
  `assets/`, whose `--delete` sync would drop old builds' maps. Like the error reports, that
  prefix is only an inbox (expired at 90 days): `audit_errors` syncs it down, never up, into
  `errors/sourcemaps/`, which is the lasting copy (gitignored, so back it up with `records/`)
- **Hono middleware registered after a route is composed after it, not before — even if
  the middleware is meant to gate that route.** `authed_post()` never calls `next()`, so an
  `app.use('/api/x', ...)` added from a module that imports (and therefore runs after)
  `index.ts` is unreachable for that route. Anything that must run before a specific route
  belongs inside its handler, or wrapping the exported Lambda handler
- **Server caches are per-execution-environment best-effort**: `server/src/content.ts` keeps the fetch.bible collection (1h TTL) and an LRU of
  fetched books warm across compiles, but a fresh Lambda environment starts cold — and unlike
  a Cloud-Run-style min-instances pool, concurrent invocations don't share this cache at all,
  so cold fills happen more often. Acceptable since `/api/compile` is a low-traffic fallback
  (most compiles run client-side), never rely on it for anything that needs to be warm
- **Example pictures are rendered locally and committed, one set per UI locale**
  (`app/src/assets/images/examples/<locale>/<id>.webp`), since each cover carries its example's
  translated title. `.bin/gen_example_images` serves the app through Vite with
  `USE_PROD_SERVICES`, and drives Chromium from `e2e/browsers/` with WebGL on SwiftShader. The
  picture examples (`pictures` in `example_designs.ts`, built by the wizard's own
  `build_new_blueprint()` from the draft that would make them) also read the image collection,
  which `IMAGES_ENDPOINT=http://localhost:3009/` points at a local one while production's isn't
  up (the dev server takes `IMAGES_ENDPOINT` as it takes `FETCH_ENDPOINT`; their hashes leave the
  collection's host out). Its
  harness builds each example the way a click does (`build_example_blueprint`), renders the cover
  through the app's own worker (`render_cover_panels()`), and photographs it with
  bookcover-3d-web at the bookcover widget's default 3D view (azimuth -30°, elevation 20°, zoom
  0.75). The harness page is synthesised by a Playwright route, because `vite_plugin_index.mts`
  replaces *every* HTML page with the app's own index. `manifest.json` keys each picture by a hash
  of its cover form, background, `RENDER_VERSION` and the harness's `GENERATOR_VERSION`, so only
  what changed re-renders. A locale identical to English gets no file and the app falls back to
  English's. An example whose cover changes while images of God are hidden gets a second
  picture, `<id>_no_god`, which the cards show in that mode (the harness builds each example
  both ways and compares hashes): a picture example whose wizard-picked cover is tagged, or one
  whose `cover_picture` is, which then shows its `cover_picture_no_god` (handed to the wizard
  like its own `cover_picture`, so it's placed as the wizard places its own pictures). Bump `GENERATOR_VERSION` (or pass `--force`) after changing the camera or framing,
  or after a bookcover-3d-web upgrade worth showing, since neither is in the hash. Each example's
  `pages` is fixed (from a real compile in English) rather than measured per run, so the
  spine width never churns every picture when fetch.bible's content shifts. After a change that
  lengthens or shortens the books (type presets, fonts, spacing), run it with `--pages`, which
  compiles each example in English as a click makes it, writes the counts into
  `example_designs.ts` and then renders with them. A home booklet's imposed PDF has two of the
  book's pages to a side, so its count is doubled
- **Wizard cover gallery** (`.bin/gen_wizard_covers`): a local page for reviewing and
  redesigning every cover the wizard makes automatically — each book, part of the Bible and other
  set of books, picture story and illustrated book, in each style, as trimmed fronts — written to
  the gitignored `app/tools/.cache/wizard_covers/index.html`. Like the example pictures, the
  page's harness builds each design as Create does (`build_new_blueprint()`) and renders through
  the app's own worker; combinations that render the same are one card, keyed by a hash of the
  cover form, background, `RENDER_VERSION` and `GENERATOR_VERSION`, so a run renders only what
  changed (`--force` for all). Home printing shows only minimal ink, the regular type stands for
  reading/notes/study, and printing is left out of a card's description, since none of them
  change the cover's design. It needs the local widget and images collection (`.bin/serve widget
  collection` from the workspace root) and launches Chromium with web security off to reach them.
  Clicking cards and "Copy ids" copies each one's id and what makes it up, for asking for changes
- **Type pictures are rendered, not translated** (`app/src/assets/images/design_types/`). The
  wizard's first step shows each type as a crop of a printed page: English's are hand-cropped
  screenshots (`type_<name>.webp`), and every other UI locale gets `<tag>/type_<name>.webp`,
  Genesis 1 in fetch.bible's preferred translation for its language (else the first in that
  language with Genesis), compiled through `BibleContent.resolve()` + the Typst CLI by
  `.bin/gen_type_images` (a few seconds per locale, no dev servers; fonts are cached in the
  gitignored `app/tools/.cache/`, along with a review sheet per locale). `type_preset_image()`
  in `new_design.ts` falls back to the screenshots. Each type's settings and crop in `TYPES`
  were calibrated by overlaying an English render on its screenshot, so they reproduce
  layouts the app no longer makes exactly (notes borrows the screenshot's dotted lines, since
  the lines now go on the facing page; study closes up the page's slack above its notes).
  Replacing a screenshot means recalibrating its entry. Footnotes are always off, the opening
  chapter numeral is forced on for standard, and study notes are English (Tyndale is the only
  notes resource). Right-to-left locales are cropped from the page's right edge, and a language
  whose text doesn't fit a layout gets a `LANGUAGE_OVERRIDES` entry. The two picture types'
  pictures (`type_picture_story.webp`, `type_illustrated.webp`) have no words: the tops of two
  facing pages of Wild Bible pictures and grey placeholder bars for text (two moments of one story
  over a line or two each, per verse; per section, one section under its picture and heading
  running on over a facing page of text only, so it reads as mostly text), drawn by `.bin/gen_picture_type_images` from the image collection
  (`IMAGES_ENDPOINT` for a local one), so one picture serves every locale. The bars are laid out
  left to right, right-to-left locales included. Each also has a `_no_god` copy drawn from
  pictures without God in them, shown while images of God are hidden
- **Lulu cost estimates need no credentials, by design** (`print_cost.ts`): a quote is Lulu's
  published print price (`lulu_prices.ts`) plus a live delivery quote from their
  `/shipping-options/` endpoint, which is unauthenticated, CORS-open, and prices purely by
  country — a street address changes nothing, so none is sent. Both halves were verified
  byte-identical to Lulu's *authenticated* cost calculation, so this is the same arithmetic
  without the secret. It deliberately can't see sales tax or Lulu's handling fee; the estimate
  says it's pre-tax, and users buy on lulu.com retail where tax is presented separately anyway.
  Beware two traps: Lulu prices each currency **independently** (the AUD/USD ratio ranges 1.21
  to 2.11 across their catalogue), so never FX-convert one into another — pick the currency and
  read that column. Prices are never hand-written: `.bin/gen_lulu_prices` fetches Lulu's
  published spec sheet (a public .xlsx, unzipped and parsed with node built-ins — no library)
  and regenerates `lulu_prices.json`. There's no schedule: a deploy re-checks them when the
  last check is over 30 days old (`.bin/refresh_lulu_prices`, before the tests), and commits a
  re-price to `main` as its own reviewable diff. That's pushed before the tests run, since only
  a job running no npm code may push; the generator refuses to write a sheet missing any product
  the app offers, and the tests still gate the deploy. Lulu being unreachable only warns. The check
  date is the `checked/lulu_prices` tag's own date, since the file only changes when Lulu's data
  does. So prices are as fresh as the last deploy, give or take a month. Builds only ship
  committed prices. The generated limits are also stricter than the ones printing-services models
  (landscape perfect-bound caps at 250 pages, not 800)


## i18n

Translation is done entirely by Claude, through the loop in **`.claude/skills/translate`** —
read it before touching a catalog. The design choices below all serve that: plain strings a model
can't mangle, a self-contained job per locale, and a validator between the model and the app.

Two catalog domains share all the tooling: **`ui`** (the app, `app/src/locales/`, by UI locale)
and **`doc`** (the strings the typst package prints into a book — copyright page, "Chapter N" —
`typst/locales/`, by the fetch.bible language of the book's primary translation, since a book
prints in its Bible's language whatever the UI's — passing over classical languages like `grc`/
`hbo`, so a Greek/English study edition still gets English front matter; see `doc_language()`). The rest of this section is about `ui` unless
it says otherwise.

- **No i18n library.** `services/i18n.ts` is a small homegrown module: `translate(key,
  params?)` does a flat catalog lookup with `{named}` placeholder substitution and `en`
  fallback; `useI18n()` returns `{t, locale}`; the default export is a Vue plugin that adds
  `$t`. Rationale: the app targets 800+ machine-translated locales, where an ICU/format
  library is dead weight (MT mangles ICU syntax; CLDR plural data doesn't exist for most
  targets).
- **Symbolic keys**, not English strings: `$t('options.style.justify')`. Catalogs are flat
  JSON keyed by browser language tag (`app/src/locales/en.json` = source of truth with real
  English, `vi.json`, `pt-BR.json`, `zh-Hans.json`, ...). `en` is bundled + is the fallback;
  other locales load during boot, in parallel with auth (`initial_locale()`: a hand-picked locale
  from the Settings dialog's language picker, remembered in localStorage, else browser detection).
  `app/src/locales.json` lists every locale, `en` included, with its own name and `dir`.
- **UI locales are browser tags; Bible content is fetch.bible's ISO 639-3** (`cmn`, `pes`), and
  the two never stand in for each other — the UI language is its own setting, never derived from
  the chosen Bible. Tags pass straight to everything that takes one (`<html lang>`, Intl,
  Vuetify, Firebase Auth, the bookcover widget's `InitMessage.locale`). `best_locale()` in
  `services/locale.ts` matches a browser tag to a catalog by language + script (`pt-PT` →
  `pt-BR`, `zh-TW` → `zh-Hant`, never `zh-Hans`), and also reads the ISO 639-3 codes the UI used
  to be keyed by, so a language picked before the switch (`vie`) is still honoured
- **Everything else follows the locale too** (the `watch(locale)` in `init.ts`): `<html lang
  dir>`, Vuetify's own strings and RTL layout (its strings live in our catalogs as `vuetify.*`,
  re-nested by `vuetify_messages()`), Firebase Auth's email language, dates via `intl_tag()`.
  The failure splash gets its translator through `set_error_translator()` (errors.ts must stay
  import-first). The bookcover widget has its own catalogs and matches the tag it's sent itself
- **Messages are plain strings** with `{named}` placeholders only — no ICU, no plural/select
  syntax. Plurals / branching are done in calling code by picking the key (`count_phrase()`
  in `i18n.ts`) or designed out (label:value). Markup or links inside a sentence go in
  `{placeholders}` filled by `AppSentence`'s slots — never fragments glued around elements. Keys
  passed by name or built at runtime are found by `scan_mentions()` (the literal key, its stem,
  or a template's start), so they need no registration
- **Untranslated UI text fails the build.** `.bin/i18n_check` (run by `audit_unit` and
  `deploy_app`) lints app/src (`app/i18n/lint.ts`): in TypeScript a double-quoted literal is UI
  text by the quoting convention, so it must go through `t()` or be single-quoted; Pug text and
  static UI attributes are lexed. Deliberate exceptions carry `i18n-ignore` (line) or
  `i18n-ignore-file`, with the reason
- **Catalogs are written by the tools, not by hand.** `.bin/i18n_job <loc>` writes
  `app/i18n/jobs/<domain>.<loc>.json` (strings + call-site context + glossary + the locale's style
  file); Claude writes a flat `.out.json` beside it; `.bin/i18n_apply` refuses anything that would
  render wrong (placeholders, tags, line breaks, keep-terms), merges the rest and records the English
  each entry was translated from in `app/src/locales/.state/<loc>.json` — which is how
  staleness is detected when English is reworded. `app/i18n/style/<language>.json` carries a
  locale's conventions and glossary renderings between batches, shared by both domains: it's
  keyed by written language (`style_key()` in `app/i18n/lib.ts`), since the UI's `de` and the
  document strings' `deu` are the same language under each domain's own convention
- **Document strings are compiled into the typst package** (`app/i18n/gen_doc.ts` →
  `typst/src/generated/doc_strings.ts`, regenerated by sync/apply/build_typst, checked by
  `i18n_check`), so the app's main thread, the server and the cover renderer all get them with no
  loader. `doc_translator(doc_language(blue, resources))` looks one up, English for a language
  with none. `doc_language()` adds the script where fetch.bible declares one (`cmn-Hant`), so a
  language whose Bibles come in two scripts keys its catalogs by script. Text the *worker* generates has to arrive resolved in the `TypstRequest`
  (`FeatureConfig.chapter_label`), since the worker never sees a Blueprint. Every language is
  bundled — fine for 8 short strings; load per language if it ever reaches hundreds
- Other tooling: `.bin/i18n_status [loc ...]` (one line per locale; naming locales lists keys),
  `.bin/i18n_extract [--prune]` (source catalogs vs call sites), `.bin/i18n_sync [--bless key ...]`
  (canonicalise, drop orphans; `--bless` marks a meaning-preserving English edit as current)
- **Adding a UI string:** `$t('namespace.key')` + the English in `en.json` (+ a note in
  `app/i18n/context.json` if the call site alone is ambiguous), then run the skill's loop for
  every locale (`.bin/i18n_job` with no arguments). **Rewording English** works the same: the
  locales go stale and the next job carries the old and new English plus the old translation.
- **The example designs' titles are printed on pictures**, so after their strings
  (`svc.examples.*_title`/`_subtitle`) change in any locale, run `.bin/gen_example_images` too.
  `i18n_check` warns (never fails, since CI can't render) about pictures whose titles no longer
  match their catalog
- **A new UI locale needs its wizard type pictures rendered**: `.bin/gen_type_images <tag>`
  (see "Type pictures" in Gotchas; `i18n_check` warns until it's run). Commit its
  `design_types/<tag>/` and the manifest with the catalog
