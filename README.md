# MAREDITOR Studio

Browser-based multi-POV editor prototype for GitHub Pages. The project is static; editing runs locally in the browser.

## Deploy to GitHub Pages
1. Extract the complete ZIP.
2. Upload **all files and folders** inside `MAREDITOR/` to the repository root (not the outer folder).
3. Keep the structure: `index.html`, `main.css`, `app.js`, `manifest.json`, `service-worker.js`.
4. In GitHub: Settings → Pages → Deploy from branch → `main` → `/ (root)`.
5. Open the Pages URL and refresh after deployment.

## Hotfix 01 changes
- Fixed export timing: project time now follows elapsed real time instead of adding one frame per animation callback (which made the output too short/fast).
- Export waits briefly for video frames, reports the actual container extension, and finalizes the recorder before downloading.
- Added an Android **Adjust** button to open the inspector; crop and audio controls are no longer hidden behind a permanently hidden desktop panel.
- Added draggable corner handles to resize the selected POV in the preview.
- Reset Transform no longer resets every other POV layout.
- Updated the service-worker cache version so GitHub Pages can fetch the new files.

## Implemented in this build
- Multi-file video/audio import; each imported item creates its own timeline clip.
- Canvas composition at fixed 1920×1080 (16:9), all active video clips are drawn together.
- Tap/click selection, drag positioning, two-pointer pinch resize/position, numeric transform controls.
- Manual crop edges, rotation, per-clip volume, mute and solo controls.
- Timeline clip movement, playhead seek, split, duplicate, delete, zoom.
- Synchronized project clock; independent clip start and source in/out points.
- Web Audio gain routing and simultaneous track audio mix.
- Local IndexedDB autosave for project metadata and imported file blobs; source files remain local to this browser profile.
- Export via browser MediaRecorder, preferring MP4 when the browser supports it and otherwise WebM. Export follows real elapsed time; it is real-time and still depends on browser codec support.

## Known limitations — read before relying on it
- **MP4/H.264 + AAC is not guaranteed on Android browsers.** Export uses MediaRecorder's codecs available in the browser. If MP4 is unsupported, this build exports WebM; it does not silently claim WebM is MP4 and does not include an FFmpeg transcode pipeline.
- Export is real-time: a 10-minute project can take about 10 minutes or longer. Keep the tab open and screen awake. Android may suspend background tabs or run out of memory.
- The preview supports free positioning, pinch resize, draggable corner resize handles, and manual edge crop values in the Adjust inspector. Crop itself is adjusted with the four numeric edge controls; draggable crop-edge handles are not implemented yet.
- Split/trim are source-time clip boundaries. Advanced ripple editing, keyframes, waveform display, transitions, filters, text styling, noise/echo reduction, and a full undo history for every gesture are not included yet.
- Autosave stores project data and media blobs in IndexedDB, which can be cleared by the browser or exceed device storage quota. Keep original source files.
- Practical POV count depends on device decode, RAM, and browser limits; “unlimited” means no arbitrary app count cap, not infinite performance.

## Test checklist
Test on the target Android browser with short sample clips first: import, simultaneous playback, select/drag, pinch, crop values, timeline seek/move, split, volume, save/reload, then export. Verify the downloaded file in a media player and check its actual codec/container. Browser support differs by device.
