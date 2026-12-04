# Branding and V2 design system

Applies to every V2 screen and every printed document.

## Branding rules (mandatory)

1. Use the original registered True Jesus Church logo file, `tjc-logo.png`, exactly as supplied.
2. Never replace, recreate, recolour, crop, distort or edit the logo. Keep its original colours and proportions.
3. Only the displayed size, the placement and the surrounding spacing may change. Size comes from one token, `--tjc-logo-size`, and the image keeps its square ratio (`object-fit: contain`, no filter, no opacity, no mask, no border radius).
4. Keep the official application name: **Church Service & Membership Recorder**.
5. `design-system.test.js` fails if the logo file's SHA-256 digest changes, if the logo is recoloured or distorted in CSS, or if the application name changes. Replacing the logo requires a deliberate, reviewed change to that test.

Printed documents and exports follow the same rules. Print styles hide the interface header and navigation, and never restyle the logo.

## Design tokens

All tokens live in `v2-design.css` under `:root`. Screens use tokens, not raw colours.

| Token | Value | Use |
| --- | --- | --- |
| `--tjc-primary` | `#18354D` | Primary actions, headings, the Edit permission level |
| `--tjc-accent` | `#3978A8` | Links, focus, the View permission level, in-progress state |
| `--tjc-success` | `#23865B` | Connected and saved state |
| `--tjc-warning` | `#D69A35` | Unsaved changes, offline, attention |
| `--tjc-surface-secondary` | `#E9EEF3` | Navigation bar, segmented controls, secondary surfaces |
| `--tjc-danger` | `#B4362F` | Destructive actions only |

Neutral backgrounds and borders, radii, spacing, type scale, shadows, focus ring and touch sizes are tokens too (`--tjc-bg`, `--tjc-border`, `--tjc-radius*`, `--tjc-space-*`, `--tjc-touch`, `--tjc-logo-size`, `--tjc-font`).

## Shared components

| Class | Purpose |
| --- | --- |
| `.btn` with `.btn-primary`, `.btn-secondary`, `.btn-ghost`, `.btn-danger`, `.btn-danger-solid`, `.btn-sm` | One primary action per area, secondary actions outlined, destructive actions in the danger colour |
| `.field`, `.field-label`, `.field-hint`, `.input`, `.select`, `.check` | Labelled inputs, dropdowns and checkboxes. Every dropdown has a visible label |
| `.badge` with `data-tone="primary|accent|success|warning|danger"` and `.badge-dot` | Role, connection and save indicators |
| `.segmented` | None / View / Edit controls. View uses the accent colour, Edit the primary colour |
| `.tjc-card`, `.tjc-section`, `.alert` | Surfaces and notices. Avoid nesting boxes inside boxes |
| `.icon` | Outline icons, 24 px grid, 1.75 stroke, coloured by the text |
| `.tjc-header`, `.tjc-nav`, `.tjc-tab`, `.tjc-status`, `.tjc-identity` | Application header, main navigation, account and connection status |

The stylesheet uses CSS cascade layers (`theme, base, components, utilities`), so the Tailwind utility classes still used by screens that have not been redesigned keep priority over the design system.

## Touch

Controls are at least 44 px high when the device reports a coarse pointer (iPad). Desktop uses compact 36 px controls. Inputs use a 16 px font so iPad Safari does not zoom on focus.

## Scope of Build 2026-12-04.10

Restyled: header (logo, name, build), main navigation, user identity, role and connection badges, shared buttons, inputs, dropdowns, badges and segmented controls, and the Roles & Permissions layout. Other screens keep their layout and behaviour until the visual design is approved.

## Scope of Build 2026-12-04.11 (Phase 2)

- **Overview** is the first tab and the landing screen. It is role-aware: every figure, panel and quick action is built only when the signed-in roles may read the underlying records (ChurchModel.uiAccess), so a restricted account never receives hidden data. The layout is an original design based on the V2 tokens.
- **Services**: the Service Records heading sits above three labelled filters (Service type, From, To) that share one row where space permits. The Add Service form is two columns when its container is wide enough (iPad portrait and landscape), with ESSC dates side by side and the three ESSC counts together. Layout uses container queries, so the narrow desktop sidebar falls back gracefully.
- Roles & Permissions is unchanged from the approved design.
- **Overview figures** are labelled for what they count: *Active members* (Member category, not Inactive or Lost; True Seekers, visiting and inactive are listed as not included), *Services held* (up to today, for the reporting period), and *Latest attendance* (people present at the most recent recorded service). A reporting period selector (This month, Last 30 days, Last 90 days, This year, All time) drives the service statistics only. Membership and the attendance-to-record alert are not period-bound.
- **Navigation**: Quick Add stays on the tab row from 800 px wide. On portrait tablets it reads + Add and keeps the accessible name Quick Add.
