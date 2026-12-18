# Cutline · AI Video Editor v5

The V5 release introduces a full-screen surf cover, a new light workspace, a project sidebar and a redesigned player. Pick a preset card to start with its aspect ratio and style. Stars and theme preferences stay in your browser. Use the same port for the same browser preferences. Projects and renders remain on the server. Select Looks in the desktop editor to change the style. On mobile, use Edit and Style preset.

This release includes a redesigned workspace and a local eight-second sample. On an empty project, select **Try sample edit** to import four landscape images, a reference and original audio, then render a landscape draft. Choose **New** to start a separate project with your own footage. On narrow screens, use Media, Edit and Timeline below the preview. Manrope, Space Grotesk and Lucide are bundled with their licenses in static/fonts.

A local Flask editor for cutting your photos and video to a reference. You can complete an edit with the base installation. Additional models enable semantic matching, voice transcription and text recognition.

## Studio overview

Sign in to see your projects. Search by name, sort, switch between list and grid, or rename a project from its three-dot menu. **Try sample edit** creates a new, editable Alpine glow project. The surfing and Riviera covers are AI-generated artwork. It is separate from the sample footage.

Use the sun and moon button to switch themes. Use + and − in the timeline toolbar to zoom. Click the ruler to seek in a rendered draft. Press ? for keyboard shortcuts. The project screen reopens in the same browser tab after a refresh. Press Escape to return to the library.

Upgrading from v3 or v4 on the same computer? Stop the previous server and back up the entire data directory. Copy the whole folder into the new Cutline folder before launch to keep your local accounts, project files and saved edits. Do not overwrite another installation's existing data. PostgreSQL users should retain the same database and media volume.

## Start on Windows

1. Install 64-bit Python 3.12. Extract the whole ZIP to a writable folder.
2. Double-click **Start-Windows.bat**. The first launch downloads the core packages. Leave the console open.
3. Use the new browser tab that opens automatically. Look for the wave logo and V5. If the browser does not open, use the exact address printed by the launcher. Choose **Create account**, enter a username and a password of at least eight characters, then submit the form. Each account lives on this installation.
4. Stop the server with Ctrl+C. Back up the complete data folder before moving machines or upgrading. If setup fails, run the commands below to see the full error. If you move the installed directory, recreate its virtual environment.

## Manual installation

From the directory containing app.py with Python 3.12 available, run the following commands.

```sh
python -m venv .venv
# Windows PowerShell
.venv\Scripts\Activate.ps1
# macOS or Linux instead
# source .venv/bin/activate
python -m pip install -r requirements.txt
python launcher.py
```

The app tries the FFMPEG environment variable, then a local ffmpeg binary, then imageio-ffmpeg's binary. Use a build with libx264 and AAC. The launcher prefers port 5055 and picks another free port when necessary. Docker Compose continues to use port 5000. No Node build or paid API is needed.

## Make your first edit

1. Choose **New project**, give it a title and select a reference video. H.264 MP4 gives the widest in-browser compatibility. Drop footage into the second box. Upload optional music in the third box.
2. Choose a style, frame, and soundtrack. **Build & preview** analyzes the reference, selects shots and renders a small draft. **Build only** stops after creating the timeline. **Compare 3 drafts** saves three variations under Versions and selects your preferred style. Rebuilding replaces the editable sequence. Render any manual edits you want saved as versions first.
3. Click a shot to edit source start, duration, motion, incoming effect, effect length and caption. Drag to reorder or use the arrows. The + beside a file adds a shot. Edits save on change or when leaving a field. Undo and redo cover the last 40 timeline edits in the open project. Rebuilding, changing sources or reloading can clear undo history.
4. Use **Render preview** after manual edits. Compare shows the reference first. Play the draft to start both. The draft supplies audio. Take care with music and text rights before sharing.
5. Select **Export MP4**, review the export settings, confirm **Export MP4**, then select **Download**. **Versions** lists previews and exports. Restore requires the same reference and any required music and footage. A replaced source leaves earlier videos playable and downloadable.
6. Use **+ New** for a separate edit. The account button displays media storage, logout and permanent project deletion. Rendered versions accumulate on disk. Back up important exports first.

## What the editor does

- Detects scene changes from downsampled frames. Very long shots are subdivided around eight seconds. It falls back to one shot for a short reference without cuts. Analysis limits the number of automatic shots to 90.
- Samples up to 12 moments per video. It compares color, layout and horizontal motion, considers exposure, sharpness and usable duration, and penalizes repeated footage. The three-draft run reuses samples. The optional CLIP setting adds image embedding similarity. Moment selection is approximate.
- The style selector scales durations and changes transition defaults. Reference strength influences matching and pacing. Color match applies a bounded channel offset. Audio sync nudges nearby cuts toward detected energy peaks. The waveform summarizes the source audio. Reported timing and effect matches compare the timeline with detected shot lengths and effect labels by index. They do not measure artistic quality.
- Media fills the frame with a centered crop. Clip audio is muted. Select reference audio, custom music or silence. Short footage and soundtracks loop. Each shot caption takes precedence over automatic subtitles.
- Previews use a 360-pixel short edge. Final outputs are H.264 MP4 at 30 fps, with AAC when a track is present. Portrait and landscape use a 9 by 16 ratio or its inverse with even pixel rounding. Square is supported. Choose 1080 for 1080 × 1920 portrait or 1920 × 1080 landscape.
- This is a render-on-demand editor. Preview changes require rendering. It does not generate missing video, infer a narrative, or guarantee exact reproduction of a reference. Flash effects can produce abrupt bright frames. Switch to cut or dissolve as needed.

## Limits and recovery

Use up to 60 assets, 120 timeline shots, 512 MiB per request, 3 minutes of reference or output, 10 minutes per video asset, 10 megapixels per video frame and 32 megapixels per photo. Photos support JPEG, PNG and WebP. Videos support MP4, M4V, MOV, MKV, AVI and WebM subject to installed decoders. Music supports WAV, MP3, AAC, M4A, FLAC and OGG. Variable frame rate sources can drift. Transcode to constant frame rate H.264 MP4 when needed.

If interrupted while rendering, reopen the project and press Cancel to release the job, then retry. Cancellation takes effect at processing checkpoints. An in-progress model download or decoder call can take longer to stop. To clear a failed optional feature, disable its checkbox and rebuild. If a second browser tab changes the same project, reload before editing again.

## Optional local AI

Install inside the same virtual environment. Enable the desired options in Style & export and rebuild.

```sh
python -m pip install -r requirements-ai.txt
```

- CLIP uses openai/clip-vit-base-patch32 by default. CLIP_MODEL may point to a compatible local model directory.
- Faster Whisper uses the base model on CPU with int8 inference. It transcribes the selected track. A repeated track does not repeat subtitle timestamps.
- For OCR alone install pytesseract and the system Tesseract executable with English data on PATH. It samples one frame per shot. Review detected text before export. FONT_PATH can point to a TrueType font supporting your language.
- CLIP and Whisper download model weights on first use and can require several GB of storage and memory. The base editor uses OpenCV and signal processing. No footage is sent to a cloud model by the editor.

## Storage and worker options

Local mode uses data/editor.db, a persistent session key and project-specific folders under data. DATA_DIR can override this location. Two worker threads handle background jobs. The web app and queue worker must share the same data directory and database.

For optional Docker Compose mode, put DB_PASSWORD and SECRET_KEY in a private .env file, one assignment per line. Generate two independent values using the following command twice.

```sh
python -c "import secrets;print(secrets.token_hex(32))"
docker compose up --build
```

Compose starts PostgreSQL, Redis, Gunicorn and an RQ worker on separate services with persistent volumes. It binds the web port to loopback. This separate installation starts empty. The image includes OCR. Add requirements-ai.txt to the worker build to use CLIP and Whisper. Outside Docker, install requirements-server.txt and set DATABASE_URL (postgresql+psycopg), REDIS_URL and SECRET_KEY. Start an RQ worker from the project root using the same Redis URL. Keep a single host or use a shared filesystem.

This release is intended for local or trusted use. Public registration is open on the server. Before exposing it publicly, add managed access, rate limits, HTTPS with HTTPS=1, resource quotas, isolated media workers, backup and retention policies, and monitoring. There is no hosted object storage, password reset service or migration of the original prototype’s temporary files.

## Verification

```sh
python -m pip install pytest
python -m pytest -q
# Optional browser test
python -m pip install playwright
python -m playwright install chromium
python tests/browser_smoke.py
```

The tests use isolated temporary storage and generated fixtures. CHROMIUM_PATH overrides the Playwright browser executable.

## Changes from the uploaded prototype

The new app.py and backend/media.py and backend/render.py replace the separate scripts, duplicate routes, intermediate profile files and MoviePy pipeline. The editor combines project selection, analytics, settings, preview, timeline and history in one interface. The old portfolio site, duplicate scripts, music samples, experimental watermark extraction and temporary outputs are excluded. Keep the original ZIP for those assets. No original files are overwritten.
