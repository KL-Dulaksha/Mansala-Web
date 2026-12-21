# Mansala (මංසල) — Open Educational Platform

> **Faculty of Science Students' Union &bull; University of Ruhuna, Sri Lanka**  
> Free bilingual (English / Sinhala) G.C.E. O/L Science & Mathematics study materials, interactive practice quizzes, community outreach & relief projects, bank-slip donation verification, and staff CMS dashboards.

---

## 🏗️ Serverless Architecture (\$0 Free Tier)

This platform runs completely without a dedicated university server or paid database:

- **Static Frontend:** HTML, CSS, and vanilla JS hosted on **GitHub Pages** (via `.github/workflows/static.yml`) or **Cloudflare Pages**, ready to point to a custom `.ruh.ac.lk` domain via CNAME.
- **Backend & Database:** **Supabase Free Tier** (project: `mansala-web`, ref: `nspswifehjncpeuxpgig`, region: `ap-south-1` Mumbai).
- **Frontend Config:** [`js/supabase-config.js`](js/supabase-config.js) contains only the public project URL and `sb_publishable_...` key. **Never** commit a `service_role` or secret key to this repository.
- **Data Access Layer:** [`js/dashboard-db.js`](js/dashboard-db.js) wraps Supabase Auth, Postgres, Storage, and Edge Functions while exposing `MansalaAuth`, `MansalaDB`, and `MansalaFiles`.

### Postgres Tables & Row Level Security (RLS)

All 8 tables in `public` have RLS enabled with explicit least-privilege `GRANT`s and `private.is_admin()` / `private.is_active_staff()` helpers (`SECURITY DEFINER`, `search_path = ''`):

| Table | Purpose | Public (`anon`) Access | Staff (`authenticated`) Access |
| :--- | :--- | :--- | :--- |
| `profiles` | Staff metadata (`admin` / `coordinator`) linked to `auth.users` | None | Own profile or Admin full control |
| `learning_resources` | O/L Science & Maths papers, notes, marking schemes | `SELECT` published only | Own CRUD; Admin full control |
| `quizzes` | Interactive MCQ assessments & worked explanations | `SELECT` published only | Own CRUD; Admin full control |
| `projects` | Upcoming fundraising drives & completed outreach showcases | `SELECT` all | Admin full control |
| `donations` | Bank-transfer slip records (`amount >= 0` while pending, `> 0` once approved) | `INSERT` pending only | Admin `SELECT` / `UPDATE` / `DELETE` |
| `enquiries` | Public Help Desk submissions | `INSERT` pending only | Assigned coordinator / Admin |
| `system_settings` | Programme email & publishing preferences (singleton `id = 1`) | None | Active staff `SELECT`; Admin write |
| `activity_logs` | Audit trail for CMS actions | None | Active staff `INSERT` / own `SELECT`; Admin full read/delete |

**Atomic Donation Trigger:** `private.sync_project_raised_amount()` (`AFTER UPDATE OR DELETE ON public.donations`) automatically keeps `public.projects.raised_amount` accurate whenever an admin approves, revokes, edits, or deletes a donation.

### Supabase Storage Buckets

| Bucket | Visibility | Size Limit | Allowed Types | Usage |
| :--- | :--- | :--- | :--- | :--- |
| `study-materials` | Public | 10 MB | PDF, DOC, DOCX | Study Hub documents (use the optional **External Link (Google Drive / URL)** field for large past papers to preserve free-tier quota) |
| `project-media` | Public | 5 MB | JPEG, PNG, WebP | Outreach cover & gallery images (auto-compressed client-side via `<canvas>`) |
| `donation-slips` | **Private** | 5 MB | JPEG, PNG, WebP, PDF | Public upload-only; Admins view via 10-minute signed URLs (`createSignedUrl`) |

### Edge Functions

- **`manage-coordinators`**: Verifies the caller's live JWT and active `admin` profile before calling Supabase Auth Admin APIs for `create`, `update` (including password reset and `Suspended`/`Active` ban toggling), and `delete`. Rolls back the Auth user if profile creation fails.
- **`bootstrap-staff`**: Used once during initial setup to create the 4 staff accounts, then replaced with a permanent `410 Gone` stub.

---

## 🔑 Initial Staff Accounts (Change Passwords Immediately)

Sign in at [`login.html`](login.html) using either the bare username alias or full email:

| Role | Alias / Email | Initial Temporary Password | Notes |
| :--- | :--- | :--- | :--- |
| **Administrator** | `admin` / `admin@mansala.ruh.ac.lk` | `MansalaAdmin@2026!` | Full system, donations, projects, settings & coordinator management |
| **Science Coordinator** | `coordinator1` (or `cordinator1`) / `coordinator1@mansala.ruh.ac.lk` | `MansalaCoord1@2026!` | Science resources & quizzes |
| **Maths Coordinator** | `coordinator2` (or `cordinator2`) / `coordinator2@mansala.ruh.ac.lk` | `MansalaCoord2@2026!` | Mathematics resources & quizzes |
| **Revision Coordinator** | `coordinator3` (or `cordinator3`) / `coordinator3@mansala.ruh.ac.lk` | `MansalaCoord3@2026!` | Revision materials & quizzes |

> [!WARNING]
> **Security checklist after handover:**
> 1. Rotate **all four** temporary passwords immediately via the Supabase Dashboard (**Authentication → Users**) or Admin Dashboard.
> 2. Consider enabling **Leaked Password Protection** in Supabase Dashboard (**Authentication → Providers / Password Security**).
> 3. **Free-tier auto-pause:** Supabase Free Tier pauses inactive projects after 7 days with no traffic. Data is retained up to 1 year and can be restored from the Supabase Dashboard.

---

## 🚀 Local Preview

```bash
npm start
# Opens http://localhost:8080 (or use start-local-preview.bat on Windows)
```

Or with Python:

```bash
python -m http.server 8080
```

---

## 🌐 Deployment & `.ruh.ac.lk` Custom Domain

### Option 1: GitHub Pages (Pre-configured)
1. Push this repository to GitHub (the included `.github/workflows/static.yml` deploys the static site automatically).
2. In GitHub **Settings → Pages**, set source to **GitHub Actions**.
3. Once your university IT team assigns a subdomain (e.g., `mansala.ruh.ac.lk`):
   - Ask IT to add a DNS `CNAME` record pointing to `<github-username>.github.io`.
   - Enter the custom domain in **Settings → Pages → Custom domain** and enable **Enforce HTTPS**.

### Option 2: Cloudflare Pages
1. Connect the GitHub repo in Cloudflare Pages with no build command and output directory `.`.
2. Add your `.ruh.ac.lk` subdomain under **Custom domains** and point the university `CNAME` record to the `*.pages.dev` target.

---

## 📁 Project Structure

```text
Mansala-Web/
├── assets/images/               # Official logos & sample assets
├── css/styles.css               # Unified responsive EN/SI design system
├── js/
│   ├── supabase-config.js       # Public Supabase URL + publishable key
│   ├── dashboard-db.js          # Live Supabase Auth, Postgres & Storage layer
│   ├── lang.js                  # English <-> Sinhala translation engine
│   └── lucide.js                # Offline Lucide icons fallback
├── about.html                   # Initiative overview & volunteer structure
├── admin-dashboard.html         # Full Admin CMS, donations & coordinator portal
├── contact.html                 # Public Help Desk & bilingual FAQs
├── coordinator-dashboard.html   # Coordinator resources & quizzes workspace
├── index.html                   # Public landing page
├── login.html                   # Staff authentication portal
├── projects.html                # Upcoming drives, slip upload & completed showcase
├── quizzes.html                 # Interactive O/L quiz engine
├── resources.html               # Filterable O/L Science & Maths Study Hub
├── package.json                 # Local preview scripts
├── server.js                    # Zero-dependency Node preview server
└── start-local-preview.bat      # 1-click Windows local server launcher
```

---

## 🤝 Credits

Faculty of Science Students' Union, University of Ruhuna, Matara, Sri Lanka.
