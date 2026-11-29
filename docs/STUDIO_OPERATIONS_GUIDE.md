# CineCraft Studio: Director & Editor Operations Manual

> **Workstation Target:** `http://localhost:5173`  
> **Audience:** Film Directors, Showrunners, Lead Editors, and Sound Designers  

---

## 1. The 6-Stage Autonomous Cinema Pipeline

CineCraft Studio unifies pre-production, generation, non-linear editing, and mastering into a single dark-mode workstation:

```
[1. Production Bible] ➔ [2. Media Bin] ➔ [3. Storyboard Matrix]
                                                  │
[6. FinOps Quota]     ▲   [5. Master Export] ◄ [4. NLE Timeline]
```

### Stage 1: Production Bible & Vault Casting
* **3-Angle Character Turnarounds:** When registering a character, upload three reference angles: **Front**, **Profile (Side)**, and **Back (3/4)**. The consistency engine uses these spatial anchors to preserve facial topology, hairstyles, and wardrobe across multiple shot generations.
* **Acoustic Environment Profiles:** Assign acoustic models to locations (e.g. *Cathedral Reverb*, *Urban Rain*, *Subway Tunnel*). This configures automated room response filters when synthesizing speech or Foley.
* **Cross-Project Vault:** Characters, locations, and props exist globally. You can cast the same character across multiple episodic projects without re-uploading assets.

### Stage 2: Universal Media Bin
* **Multi-Source Ingestion:** Ingest AI-generated takes, practical live-action B-roll (MP4, MOV), reference stills (PNG, JPEG), and external audio (WAV, MP3, AAC).
* **Direct-to-S3 Uploads:** Large media files upload directly from the browser into MinIO Object Storage with real-time upload progress bars and automatic video duration/resolution probing.

### Stage 3: Storyboard Matrix & Multi-Take Engine
* **Spatial Camera Blocking:** For each shot, configure lens focal length (e.g. 24mm, 50mm, 85mm anamorphic), lighting setups, and camera positions respecting the classic **180-degree rule**.
* **Automatic Multi-Angle Coverage:** Click **"Generate Coverage"** to dispatch parallel generation jobs for Wide Establishing, Medium Close-Up, and Over-the-Shoulder takes with prompt consistency.
* **Surgical Segment Refinement:** If a generated video contains a minor artifact in a 2-second sub-clip, select that segment and issue a refined micro-prompt without paying to re-render the entire shot.
* **Continuous Chaining Extension:** Extend a video's duration (e.g. 5s $\to$ 8s) by clicking **"Extend Take"**. The AI engine conditions the new frames on the trailing latents of the parent take.

### Stage 4: Dual-Mode Multi-Track NLE Timeline
* **Auto-Assemble Mode:** Instantly compiles all active takes into a continuous rough cut onto Track `V1` with dialogue synchronized onto `A1`.
* **Manual NLE Editing:**
  - Create arbitrary overlay video tracks (`V2`, `V3`) for B-roll cutaways or native `TEXT_CARD` lower-thirds.
  - Multi-track audio routing (`A1 Dialogue`, `A2 Score/Music`, `A3 Sound FX`).
  - **Blade Tool:** Position the playhead and split any clip surgically into two independent segments.
  - **Ripple Delete:** Delete a clip and automatically ripple all downstream clips to close gaps.
  - **Review Markers:** Drop timestamped color-coded feedback notes (`TODO`, `DIRECTOR_NOTE`, `QC_FLAG`).

### Stage 5: Master Export & Mastering
* **Pre-Flight Diagnostic QC Scan:** The system checks your timeline for aspect ratio mismatches, offline media, broken audio tracks, and clip overlaps before initiating expensive transcode jobs.
* **LUT & Color Grading:** Select from 5 broadcast color grade presets:
  - `NEUTRAL_CLEAN` — Naturalistic Rec.709 color balance.
  - `MATRIX_TEAL_ORANGE` — High-contrast blockbuster grade.
  - `BLEACH_BYPASS` — Desaturated gritty aesthetic.
  - `MONOCHROME_NOIR` — High-contrast silver gelatin black-and-white.
  - `VIBRANT_ANIME` — Saturated cell-shaded color reproduction.
* **NLE Interchange Export:** Export your timeline to **Final Cut Pro XML (`.fcpxml`)** or **CMX 3600 EDL (`.edl`)** to continue editing in DaVinci Resolve or Adobe Premiere Pro.

### Stage 6: FinOps Quota Engine & Version Snapshots
* **Pre-Flight Cost Estimator:** Inspect the calculated cost (USD) of any generation prompt before spending credits.
* **Immutable Version Snapshots:** Save major milestones (`v1.0.0-rough-cut`, `v1.0.0-director-lock`, `v1.0.0-gold-master`). Snapshots freeze the entire project state and allow instant rollback.

---

## 2. Keyboard Shortcuts Cheat Sheet

| Key / Shortcut | Context | Action |
| :--- | :--- | :--- |
| `Space` | Timeline / Player | Toggle Play / Pause |
| `B` | Timeline | Activate Blade Tool (Split clip at playhead) |
| `Delete` / `Backspace` | Timeline | Delete selected clip |
| `Shift + Delete` | Timeline | **Ripple Delete** (Delete clip and close gap) |
| `J` | Player | Rewind Playback (1x, 2x, 4x) |
| `K` | Player | Pause Playback |
| `L` | Player | Fast-Forward Playback (1x, 2x, 4x) |
| `M` | Timeline | Drop timestamped Review Marker at playhead |
| `Ctrl + S` | Workstation | Save current project changes |
| `Ctrl + Shift + S` | Workstation | Open Snapshot Versioning Modal |

---

## 3. Post-Production NLE Interchange Workflows

### Exporting to DaVinci Resolve
1. In CineCraft Studio, navigate to the **Master Export** tab.
2. Under **Interchange Formats**, click **"Generate FCPXML"**.
3. In DaVinci Resolve, go to `File > Import > Timeline...` and select the downloaded `.fcpxml` file.
4. When prompted, link the media directory to your conformed MinIO asset downloads.
5. All cut points, clip durations, and audio tracks will populate directly onto the DaVinci timeline.

### Exporting to Adobe Premiere Pro
1. Download the exported **CMX 3600 EDL (`.edl`)**.
2. In Premiere Pro, select `File > Import...` and choose the `.edl` file.
3. Choose the target frame rate (match your project setting, e.g. 24 fps).
4. Relink the clips to your downloaded project media.
