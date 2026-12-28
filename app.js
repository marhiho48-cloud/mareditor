'use strict';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const canvas = $('#preview');
const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
const stage = $('#stage');
const labelWidth = () => window.matchMedia('(max-width: 600px)').matches ? 104 : 132;
const DB_NAME = 'mareditor-studio';
const DB_VERSION = 2;
// Keep the last decoded frame per clip so transient decoder/seek gaps never paint a black flash.
const frameCaches = new WeakMap();
const syncState = new WeakMap();

const state = {
  assets: [], clips: [], selected: null, playing: false, time: 0, duration: 0,
  zoom: 58, raf: 0, lastTick: 0, undo: [], redo: [], audio: null,
  exporting: false, cropEditing: false, projectName: 'Proyek MAREDITOR',
  projectId: makeId('project'), dirty: false, autoSaveTimer: 0,
  gestures: new Map(), dragGesture: null, resizeGesture: null, cropGesture: null,
  timelineScrubbing: false, inputUndoTarget: null, exportRaf: 0
};

function makeId(prefix = 'id') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const fmt = value => {
  const t = Math.max(0, Number(value) || 0);
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}.${String(Math.floor((t % 1) * 100)).padStart(2, '0')}`;
};
const safeName = value => String(value || 'mareditor').replace(/[^a-z0-9-_]+/gi, '_').replace(/^_+|_+$/g, '') || 'mareditor';
const clipBy = id => state.clips.find(clip => clip.id === id);
const assetBy = id => state.assets.find(asset => asset.id === id);
const selected = () => clipBy(state.selected);
const clipDuration = clip => Math.max(0, Number(clip.out) - Number(clip.in));
const clipEnd = clip => Number(clip.start || 0) + clipDuration(clip);
const localTime = clip => Number(clip.in || 0) + (state.time - Number(clip.start || 0));
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
function inferMediaType(file) {
  const mime = String(file?.type || '').toLowerCase();
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('video/')) return 'video';
  const extension = String(file?.name || '').split('.').pop().toLowerCase();
  if (['mp3','m4a','m4b','aac','wav','wave','ogg','opus','flac','amr','wma','aiff','aif','mid','midi','3ga'].includes(extension)) return 'audio';
  if (['mp4','m4v','mov','webm','mkv','avi','3gp','3g2','mpeg','mpg','ogv','ts','mts','m2ts'].includes(extension)) return 'video';
  return null;
}

let toastTimer = 0;
function toast(message, duration = 2600) {
  const node = $('#toast');
  node.textContent = message;
  node.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('show'), duration);
}

function setSaveStatus(message, saved = false) {
  const node = $('#saveStatus');
  node.textContent = message;
  node.style.color = saved ? '#72dbaa' : '';
}

function markDirty() {
  state.dirty = true;
  setSaveStatus('Perubahan belum disimpan');
  clearTimeout(state.autoSaveTimer);
  state.autoSaveTimer = setTimeout(() => saveProject(true), 1800);
}

function snapshot() {
  return JSON.stringify({
    clips: state.clips.map(({ el, audioNode, gainNode, analyser, normalizerNode, panNode, levelBuffer, lastLevelCheck, appliedAudioGain, appliedPan, appliedNormalizerGain, ...clip }) => clip),
    selected: state.selected,
    time: state.time
  });
}

function pushUndo() {
  state.undo.push(snapshot());
  if (state.undo.length > 80) state.undo.shift();
  state.redo.length = 0;
  updateUndoButtons();
  markDirty();
}

function disposeClip(clip) {
  try { clip.el?.pause(); } catch {}
  try { clip.gainNode?.disconnect(); } catch {}
  try { clip.audioNode?.disconnect(); } catch {}
  try { clip.analyser?.disconnect(); } catch {}
  try { clip.normalizerNode?.disconnect(); } catch {}
  try { clip.panNode?.disconnect(); } catch {}
}

function disposeCurrentClips() {
  for (const clip of state.clips) disposeClip(clip);
}

function ensureLinkedAudioTracks() {
  let added = false;
  const videos = state.clips.filter(clip => clip.type === 'video');
  for (const video of videos) {
    if (Object.prototype.hasOwnProperty.call(video, 'linkedAudioId')) continue;
    const audioClip = {
      id: makeId('audio'), assetId: video.assetId, name: `${video.name} · Audio`, type: 'audio',
      start: video.start, in: video.in, out: video.out, linkedVideoId: video.id,
      volume: Number(video.volume ?? 100), pan: 0, audioOffset: 0, normalizeEnabled: true,
      muted: !!video.muted, solo: !!video.solo, enabled: video.audioEnabled !== false, fadeIn: Number(video.fadeIn || 0), fadeOut: Number(video.fadeOut || 0),
      el: null, audioNode: null, gainNode: null, analyser: null, normalizerNode: null, panNode: null, levelBuffer: null
    };
    video.linkedAudioId = audioClip.id;
    state.clips.push(audioClip);
    added = true;
  }
  return added;
}

function restoreSnapshot(serialized) {
  const data = JSON.parse(serialized);
  disposeCurrentClips();
  state.clips = data.clips.map(clip => ({ ...clip, el: null, audioNode: null, gainNode: null, analyser: null, normalizerNode: null, panNode: null, levelBuffer: null, lastLevelCheck: 0, appliedAudioGain: undefined, appliedPan: undefined, appliedNormalizerGain: undefined }));
  ensureLinkedAudioTracks();
  state.selected = data.selected;
  state.time = data.time || 0;
  for (const clip of state.clips) {
    if (clip.type === 'video' || clip.type === 'audio') {
      const asset = assetBy(clip.assetId);
      if (asset?.url) makeElement(clip, asset);
    }
  }
  renderAll();
  markDirty();
}

function undo() {
  if (!state.undo.length) return;
  state.redo.push(snapshot());
  restoreSnapshot(state.undo.pop());
  updateUndoButtons();
}
function redo() {
  if (!state.redo.length) return;
  state.undo.push(snapshot());
  restoreSnapshot(state.redo.pop());
  updateUndoButtons();
}
function updateUndoButtons() {
  $('#undoBtn').disabled = !state.undo.length;
  $('#redoBtn').disabled = !state.redo.length;
  if ($('#mobileUndoBtn')) $('#mobileUndoBtn').disabled = !state.undo.length;
  if ($('#mobileRedoBtn')) $('#mobileRedoBtn').disabled = !state.redo.length;
}

function containRect(sourceW, sourceH, x, y, width, height) {
  const scale = Math.min(width / Math.max(1, sourceW), height / Math.max(1, sourceH));
  const w = sourceW * scale;
  const h = sourceH * scale;
  return { x: x + (width - w) / 2, y: y + (height - h) / 2, w, h };
}

function autoLayout() {
  const videos = state.clips.filter(clip => clip.type === 'video' && !clip.customTransform);
  if (!videos.length) return;
  const columns = Math.ceil(Math.sqrt(videos.length));
  const rows = Math.ceil(videos.length / columns);
  const cellW = 1920 / columns;
  const cellH = 1080 / rows;
  videos.forEach((clip, index) => {
    clip.x = (index % columns) * cellW;
    clip.y = Math.floor(index / columns) * cellH;
    clip.w = cellW;
    clip.h = cellH;
  });
}

function recalcDuration() {
  state.duration = Math.max(0, ...state.clips.map(clipEnd));
  $('#durationLabel').textContent = fmt(state.duration).slice(0, 5);
}

function showGuides(x = null, y = null) {
  const root = $('#smartGuides');
  const vertical = $('.guide-v', root);
  const horizontal = $('.guide-h', root);
  const cross = $('.guide-cross', root);
  const hasX = x !== null && Number.isFinite(x);
  const hasY = y !== null && Number.isFinite(y);
  root.classList.toggle('active', hasX || hasY);
  root.classList.toggle('cross', hasX && hasY);
  vertical.style.display = hasX ? 'block' : 'none';
  horizontal.style.display = hasY ? 'block' : 'none';
  if (hasX) vertical.style.left = `${(x / 1920) * 100}%`;
  if (hasY) horizontal.style.top = `${(y / 1080) * 100}%`;
  if (hasX && hasY) {
    cross.style.left = `${(x / 1920) * 100}%`;
    cross.style.top = `${(y / 1080) * 100}%`;
  }
}

function snapAxis(position, size, axis, currentClip) {
  const extent = axis === 'x' ? 1920 : 1080;
  const anchors = [position, position + size / 2, position + size];
  const targets = [0, extent / 2, extent];
  for (const other of state.clips) {
    if (other.id === currentClip.id || (other.type !== 'video' && other.type !== 'text')) continue;
    const p = axis === 'x' ? other.x : other.y;
    const s = axis === 'x' ? other.w : other.h;
    targets.push(p, p + s / 2, p + s);
  }
  let best = null;
  for (const anchor of anchors) {
    for (const target of targets) {
      const delta = target - anchor;
      if (Math.abs(delta) <= 14 && (!best || Math.abs(delta) < Math.abs(best.delta))) best = { delta, target };
    }
  }
  return best;
}

function smartSnap(clip, x, y) {
  const sx = snapAxis(x, clip.w, 'x', clip);
  const sy = snapAxis(y, clip.h, 'y', clip);
  showGuides(sx?.target ?? null, sy?.target ?? null);
  return { x: x + (sx?.delta || 0), y: y + (sy?.delta || 0) };
}

function activeAtTime(clip, time = state.time) {
  return time >= clip.start - 0.0001 && time < clipEnd(clip) - 0.0001;
}

function makeElement(clip, asset) {
  if (!asset?.url) return;
  if (clip.el) {
    try { clip.el.pause(); } catch {}
  }
  const element = document.createElement(clip.type === 'audio' ? 'audio' : 'video');
  element.src = asset.url;
  element.preload = 'auto';
  element.playsInline = true;
  element.controls = false;
  element.loop = false;
  element.crossOrigin = 'anonymous';
  if (clip.type === 'video') element.muted = true;
  element.addEventListener('loadedmetadata', () => {
    if (!Number.isFinite(clip.out) || clip.out <= clip.in) clip.out = element.duration || asset.duration || 0;
    asset.duration = element.duration || asset.duration || 0;
    draw();
  });
  element.addEventListener('loadeddata', draw);
  element.addEventListener('seeked', draw);
  element.addEventListener('error', () => {
    clip.mediaError = true;
    toast(`Browser tidak dapat membaca media: ${asset.name}`, 4200);
  });
  clip.el = element;
  try { element.load(); } catch {}
  if (clip.type === 'audio') setupAudio(clip);
}

function setupAudio(clip) {
  if (!state.audio || clip.type !== 'audio' || !clip.el || clip.audioNode) return;
  try {
    const ctx = state.audio.ctx;
    const source = ctx.createMediaElementSource(clip.el);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.78;
    const normalizer = ctx.createGain();
    const gain = ctx.createGain();
    const pan = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
    source.connect(analyser);
    analyser.connect(normalizer);
    normalizer.connect(gain);
    if (pan) {
      gain.connect(pan);
      pan.connect(state.audio.master);
    } else {
      gain.connect(state.audio.master);
    }
    clip.audioNode = source;
    clip.analyser = analyser;
    clip.normalizerNode = normalizer;
    clip.gainNode = gain;
    clip.panNode = pan;
    clip.levelBuffer = new Float32Array(analyser.fftSize);
    updateAudioMix();
  } catch (error) {
    console.warn('Audio routing:', error);
  }
}

function ensureAudio() {
  if (state.audio) return state.audio;
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) {
    toast('Web Audio API tidak didukung browser ini. Audio mix/export tidak tersedia.');
    return null;
  }
  let audioContext;
  try { audioContext = new AudioContextClass({ sampleRate: 48000 }); }
  catch { audioContext = new AudioContextClass(); }
  const master = audioContext.createGain();
  const limiter = audioContext.createDynamicsCompressor();
  limiter.threshold.setValueAtTime(-8, audioContext.currentTime);
  limiter.knee.setValueAtTime(5, audioContext.currentTime);
  limiter.ratio.setValueAtTime(10, audioContext.currentTime);
  limiter.attack.setValueAtTime(0.004, audioContext.currentTime);
  limiter.release.setValueAtTime(0.22, audioContext.currentTime);
  const record = audioContext.createMediaStreamDestination();
  master.connect(limiter);
  limiter.connect(audioContext.destination);
  limiter.connect(record);
  state.audio = { ctx: audioContext, master, limiter, record };
  for (const clip of state.clips) setupAudio(clip);
  updateAudioMix();
  return state.audio;
}

function audioEnabled(clip) {
  return clip.type === 'audio' && clip.enabled !== false;
}

function visualEnabled(clip) {
  return clip.type === 'video' && clip.enabled !== false;
}

function audioEnvelope(clip) {
  if (!audioEnabled(clip) || clip.muted) return 0;
  const soloClips = state.clips.filter(item => item.solo && audioEnabled(item));
  if (soloClips.length && !soloClips.some(item => item.id === clip.id)) return 0;
  if (!activeAtTime(clip)) return 0;
  const elapsed = clamp(localTime(clip), 0, clipDuration(clip));
  const duration = clipDuration(clip);
  let factor = clamp((Number(clip.volume) || 0) / 100, 0, 2);
  const fadeIn = Math.max(0, Number(clip.fadeIn) || 0);
  const fadeOut = Math.max(0, Number(clip.fadeOut) || 0);
  if (fadeIn > 0) factor *= clamp(elapsed / fadeIn, 0, 1);
  if (fadeOut > 0) factor *= clamp((duration - elapsed) / fadeOut, 0, 1);
  return factor;
}

function updateAudioMix() {
  if (!state.audio) return;
  const now = state.audio.ctx.currentTime;
  const wallNow = performance.now();
  for (const clip of state.clips) {
    if (clip.type !== 'audio' || !clip.gainNode) continue;
    const targetVolume = audioEnvelope(clip);
    if (clip.appliedAudioGain === undefined || Math.abs(clip.appliedAudioGain - targetVolume) > 0.003) {
      clip.gainNode.gain.setTargetAtTime(targetVolume, now, 0.035);
      clip.appliedAudioGain = targetVolume;
    }
    const targetPan = clamp((Number(clip.pan) || 0) / 100, -1, 1);
    if (clip.panNode && (clip.appliedPan === undefined || Math.abs(clip.appliedPan - targetPan) > 0.003)) {
      clip.panNode.pan.setTargetAtTime(targetPan, now, 0.04);
      clip.appliedPan = targetPan;
    }
    if (!clip.normalizerNode) continue;
    if (clip.normalizeEnabled === false || !clip.el || clip.el.paused || !clip.analyser || !clip.levelBuffer) {
      if (clip.appliedNormalizerGain === undefined || Math.abs(clip.appliedNormalizerGain - 1) > 0.003) {
        clip.normalizerNode.gain.setTargetAtTime(1, now, 0.22);
        clip.appliedNormalizerGain = 1;
      }
      continue;
    }
    if (wallNow - (clip.lastLevelCheck || 0) < 110) continue;
    clip.lastLevelCheck = wallNow;
    try {
      clip.analyser.getFloatTimeDomainData(clip.levelBuffer);
      let sum = 0;
      for (let i = 0; i < clip.levelBuffer.length; i++) sum += clip.levelBuffer[i] * clip.levelBuffer[i];
      const rms = Math.sqrt(sum / Math.max(1, clip.levelBuffer.length));
      // Track-level RMS matching keeps quieter POV feeds audible without unlimited gain.
      const normalizedGain = rms < 0.008 ? 1 : clamp(0.095 / rms, 0.45, 2.6);
      if (clip.appliedNormalizerGain === undefined || Math.abs(clip.appliedNormalizerGain - normalizedGain) > 0.025) {
        clip.normalizerNode.gain.setTargetAtTime(normalizedGain, now, 0.28);
        clip.appliedNormalizerGain = normalizedGain;
      }
    } catch { /* Analyser may not have samples while media is seeking. */ }
  }
}

function addAsset(file, options = {}) {
  const type = inferMediaType(file);
  if (!type) {
    toast(`Format file tidak dikenali: ${file?.name || 'file'}`);
    return;
  }
  const asset = {
    id: makeId('asset'), file, name: file.name, type,
    size: file.size, duration: 0, url: URL.createObjectURL(file), missing: false
  };
  state.assets.push(asset);
  renderMedia();
  persistMedia(asset).catch(error => { console.warn('Media belum tersimpan ke IndexedDB:', error); toast(`File sumber tidak bisa disimpan browser (kuota/izin). Simpan file asli secara terpisah.`, 5200); });

  const probe = document.createElement(type === 'audio' ? 'audio' : 'video');
  probe.preload = 'metadata';
  probe.src = asset.url;
  probe.onloadedmetadata = () => {
    asset.duration = Number.isFinite(probe.duration) ? probe.duration : 0;
    if (options.createClip !== false) createClip(asset);
    renderMedia();
    if (state.clips.filter(item => item.type === 'video').length > 4) {
      toast('Catatan performa: jumlah POV aktif cukup tinggi. Kemampuan decode bergantung pada HP dan codec sumber.', 4600);
    }
    markDirty();
  };
  probe.onerror = () => {
    asset.invalid = true;
    renderMedia();
    toast(`File tidak dapat dibaca browser: ${file.name}`, 4200);
  };
}

function createClip(asset, options = {}) {
  pushUndo();
  const duration = Number(asset.duration) || 0;
  const clip = {
    id: makeId('clip'), assetId: asset.id, name: asset.name, type: asset.type,
    start: options.start ?? 0, in: options.in ?? 0, out: options.out ?? duration,
    x: 0, y: 0, w: 1920, h: 1080, rotation: 0, opacity: 100,
    cropL: 0, cropT: 0, cropR: 0, cropB: 0,
    enabled: true, customTransform: false,
    el: null, audioNode: null, gainNode: null, analyser: null, normalizerNode: null, panNode: null, levelBuffer: null
  };
  if (clip.type === 'video') {
    const existingVideos = state.clips.filter(item => item.type === 'video').length;
    if (existingVideos > 0) {
      const insetIndex = existingVideos - 1;
      clip.w = 640; clip.h = 360;
      clip.x = 90 + (insetIndex % 4) * 72;
      clip.y = 90 + (insetIndex % 4) * 54;
      clip.customTransform = true;
    }
  }
  state.clips.push(clip);
  makeElement(clip, asset);
  if (clip.type === 'video') {
    const audioClip = {
      id: makeId('audio'), assetId: asset.id, name: `${asset.name} · Audio`, type: 'audio',
      start: clip.start, in: clip.in, out: clip.out, linkedVideoId: clip.id,
      volume: 100, pan: 0, audioOffset: 0, normalizeEnabled: true,
      muted: false, solo: false, enabled: true, fadeIn: 0, fadeOut: 0,
      el: null, audioNode: null, gainNode: null, analyser: null, normalizerNode: null, panNode: null, levelBuffer: null
    };
    clip.linkedAudioId = audioClip.id;
    state.clips.push(audioClip);
    makeElement(audioClip, asset);
  } else {
    Object.assign(clip, { volume: 100, pan: 0, audioOffset: 0, normalizeEnabled: true, muted: false, solo: false, fadeIn: 0, fadeOut: 0 });
  }
  state.selected = clip.id;
  renderAll();
  return clip;
}

function addTextClip() {
  pushUndo();
  const clip = {
    id: makeId('text'), assetId: null, name: 'Teks baru', type: 'text',
    text: 'Teks baru', start: state.time, in: 0, out: Math.max(2, state.duration - state.time || 4),
    x: 120, y: 120, w: 700, h: 170, rotation: 0, opacity: 100,
    fontSize: 82, fontFamily: 'Arial', fontWeight: '700', textAlign: 'left', lineHeight: 1.12,
    textColor: '#ffffff', outlineColor: '#111111', outlineWidth: 5,
    shadowColor: '#000000', shadowBlur: 10, backgroundColor: '#000000', backgroundOpacity: 0,
    padding: 12, cropL: 0, cropT: 0, cropR: 0, cropB: 0,
    fadeIn: 0, fadeOut: 0, volume: 0, muted: true, solo: false, enabled: true, customTransform: true
  };
  state.clips.push(clip);
  state.selected = clip.id;
  renderAll();
  markDirty();
  toast('Overlay teks ditambahkan. Geser teks langsung pada preview.');
}

function renderMedia() {
  const root = $('#mediaList');
  $('#mediaCount').textContent = `${state.assets.length} file`;
  const relinkButton = $('#relinkMediaBtn');
  if (!state.assets.length) {
    root.innerHTML = '<div class="empty">Import video atau audio untuk mulai.</div>';
    if (relinkButton) relinkButton.classList.add('hidden');
    return;
  }
  root.innerHTML = '';
  for (const asset of state.assets) {
    const card = document.createElement('div');
    card.className = `media-item ${asset.missing ? 'missing' : ''}`;
    card.dataset.id = asset.id;
    card.innerHTML = `<div class="media-thumb">${asset.type === 'audio' ? '♫' : '▣'}${asset.missing ? ' ⚠' : ''}</div><strong title="${escapeHtml(asset.name)}">${escapeHtml(asset.name)}</strong><small>${asset.type === 'audio' ? 'Audio' : 'Video'} · ${fmt(asset.duration || 0).slice(0, 5)}</small><button class="media-add" type="button" aria-label="Tambahkan ${escapeHtml(asset.name)} ke timeline">＋</button>`;
    card.addEventListener('click', () => {
      if (asset.missing) { toast('File sumber belum ditautkan. Gunakan Import JSON lalu relink media.'); return; }
      createClip(asset);
    });
    root.append(card);
  }
  const missingCount = state.assets.filter(asset => asset.missing || !asset.url).length;
  if (relinkButton) {
    relinkButton.classList.toggle('hidden', missingCount === 0);
    relinkButton.textContent = missingCount ? `Tautkan ${missingCount} file hilang` : 'Tautkan media';
  }
}

function renderAll() {
  recalcDuration();
  renderTimeline();
  renderInspector();
  updateSelectionBox();
  draw();
  updateTimeReadout();
  updateAudioMix();
  updateUndoButtons();
}

function renderTimeline() {
  const inner = $('#timelineInner');
  const tracks = $('#tracks');
  const scroll = $('#timelineScroll');
  const oldScroll = scroll.scrollLeft;
  const timelineWidth = Math.max(720, state.duration * state.zoom + 220);
  inner.style.width = `${labelWidth() + timelineWidth}px`;
  inner.style.setProperty('--labelw', `${labelWidth()}px`);
  const tickSeconds = state.zoom >= 76 ? 5 : 10;
  $('#ruler').style.setProperty('--tick', `${tickSeconds * state.zoom}px`);
  $('#ruler').innerHTML = '';
  for (let seconds = 0; seconds <= Math.max(tickSeconds, state.duration + tickSeconds); seconds += tickSeconds) {
    const label = document.createElement('span');
    label.style.left = `${seconds * state.zoom}px`;
    label.textContent = fmt(seconds).slice(0, 5);
    $('#ruler').append(label);
  }
  tracks.innerHTML = '';
  for (const clip of state.clips) {
    const row = document.createElement('div');
    row.className = 'track';
    row.dataset.id = clip.id;
    const label = document.createElement('div');
    label.className = 'track-label';
    const icon = clip.type === 'audio' ? '♫' : clip.type === 'text' ? 'T' : '▣';
    label.innerHTML = `<div class="track-name" title="${escapeHtml(clip.name)}">${icon} ${escapeHtml(clip.name)}</div><div class="track-buttons"></div>`;
    const buttons = $('.track-buttons', label);
    if (clip.type === 'video') {
      buttons.innerHTML = `<button type="button" data-track-action="visible" title="Tampilkan / sembunyikan video" class="${clip.enabled === false ? 'active' : ''}">${clip.enabled === false ? 'OFF' : 'VIS'}</button>`;
    } else if (clip.type === 'audio') {
      buttons.innerHTML = `<button type="button" data-track-action="enabled" title="Aktifkan / nonaktifkan track" class="${clip.enabled === false ? 'active' : ''}">${clip.enabled === false ? 'OFF' : 'ON'}</button><button type="button" data-track-action="mute" title="Mute" class="${clip.muted ? 'active' : ''}">M</button><button type="button" data-track-action="solo" title="Solo" class="${clip.solo ? 'active' : ''}">S</button>`;
    } else {
      buttons.innerHTML = `<button type="button" data-track-action="enabled" title="Tampilkan / sembunyikan teks" class="${clip.enabled === false ? 'active' : ''}">${clip.enabled === false ? 'OFF' : 'ON'}</button>`;
    }
    label.addEventListener('click', event => {
      const actionButton = event.target.closest('[data-track-action]');
      if (actionButton) {
        const action = actionButton.dataset.trackAction;
        pushUndo();
        if (action === 'visible') clip.enabled = clip.enabled === false;
        if (action === 'enabled') clip.enabled = clip.enabled === false;
        if (action === 'mute') clip.muted = !clip.muted;
        if (action === 'solo') clip.solo = !clip.solo;
        updateMediaPlayback();
        updateAudioMix();
        renderAll();
      } else selectClip(clip.id);
    });
    row.append(label);

    const lane = document.createElement('div');
    lane.className = 'track-lane';
    const clipNode = document.createElement('div');
    clipNode.className = `clip ${clip.type} ${state.selected === clip.id ? 'selected' : ''} ${(clip.enabled === false) ? 'disabled' : ''}`;
    clipNode.dataset.id = clip.id;
    clipNode.style.left = `${Math.max(0, clip.start) * state.zoom}px`;
    clipNode.style.width = `${Math.max(14, clipDuration(clip) * state.zoom)}px`;
    const name = document.createElement('span');
    name.textContent = clip.name;
    const leftGrip = document.createElement('i');
    leftGrip.className = 'trim-grip left';
    leftGrip.dataset.trim = 'left';
    const rightGrip = document.createElement('i');
    rightGrip.className = 'trim-grip right';
    rightGrip.dataset.trim = 'right';
    clipNode.append(name, leftGrip, rightGrip);
    clipNode.addEventListener('pointerdown', timelinePointerDown);
    clipNode.addEventListener('click', event => { event.stopPropagation(); selectClip(clip.id); });
    lane.append(clipNode);
    lane.addEventListener('click', event => { if (event.target === lane) selectClip(clip.id); });
    row.append(lane);
    tracks.append(row);
  }
  updatePlayheadPosition();
  scroll.scrollLeft = oldScroll;
}

function selectClip(id) {
  state.selected = id;
  state.cropEditing = false;
  renderInspector();
  updateSelectionBox();
  $$('.clip').forEach(node => node.classList.toggle('selected', node.dataset.id === id));
  draw();
}

function renderInspector() {
  const clip = selected();
  const root = $('#inspectorContent');
  $('#selectedLabel').textContent = clip ? clip.name : 'Tidak ada pilihan';
  if (!clip) {
    root.innerHTML = '<div class="empty">Pilih POV atau klip di timeline.</div>';
    return;
  }
  const field = (label, key, value, type = 'number', extra = '') => `<div class="field"><label>${label}</label><input data-k="${key}" type="${type}" value="${escapeHtml(value)}" ${extra}></div>`;
  const range = (label, key, value, min, max, suffix = '') => `<div class="field"><label>${label}<em><span data-val="${key}">${escapeHtml(value)}</span>${suffix}</em></label><input data-k="${key}" type="range" min="${min}" max="${max}" step="0.1" value="${value}"></div>`;
  const checkbox = (label, key, checked) => `<label class="check-row"><input type="checkbox" data-prop="${key}" ${checked ? 'checked' : ''}> ${label}</label>`;
  const textClip = clip.type === 'text';
  const videoClip = clip.type === 'video';
  let html = `
    <div class="section-title">DASAR</div>
    ${field('Nama klip', 'name', clip.name, 'text')}
  `;
  if (clip.type !== 'audio') {
    html += `
      <div class="field-row"><div class="field"><label>Posisi X</label><input data-k="x" type="number" value="${Math.round(clip.x)}"></div><div class="field"><label>Posisi Y</label><input data-k="y" type="number" value="${Math.round(clip.y)}"></div></div>
      <div class="field-row"><div class="field"><label>Lebar</label><input data-k="w" type="number" min="20" value="${Math.round(clip.w)}"></div><div class="field"><label>Tinggi</label><input data-k="h" type="number" min="20" value="${Math.round(clip.h)}"></div></div>
      ${range('Rotasi', 'rotation', Number(clip.rotation) || 0, -180, 180, '°')}
      ${range('Opasitas', 'opacity', Number(clip.opacity ?? 100), 0, 100, '%')}
    `;
  }
  html += `
    <div class="section-title">DURASI & POSISI WAKTU</div>
    <div class="field-row three"><div class="field"><label>Mulai</label><input data-k="start" type="number" min="0" step="0.05" value="${Number(clip.start).toFixed(2)}"></div><div class="field"><label>In</label><input data-k="in" type="number" min="0" step="0.05" value="${Number(clip.in).toFixed(2)}"></div><div class="field"><label>Out</label><input data-k="out" type="number" min="0.05" step="0.05" value="${Number(clip.out).toFixed(2)}"></div></div>
  `;
  if (videoClip) {
    html += `
      <div class="section-title">TAMPILAN POV</div>
      ${checkbox('Tampilkan video', 'enabled', clip.enabled !== false)}
      <p class="helper-copy">Audio POV punya track terpisah di timeline, jadi sinkronisasi dan mix bisa diatur tanpa menggeser gambar.</p>
      <div class="field"><label>Preset crop</label><div class="field-actions crop-presets"><button data-crop-preset="original">Asli</button><button data-crop-preset="16:9">16:9</button><button data-crop-preset="9:16">9:16</button><button data-crop-preset="1:1">1:1</button><button data-crop-preset="4:3">4:3</button></div></div>
      <div class="field-actions"><button data-action="cropMode" class="primary">${state.cropEditing ? 'Selesai crop' : 'Crop manual'}</button><button data-action="resetCrop">Reset crop</button></div>
    `;
  } else if (clip.type === 'audio') {
    html += `<div class="section-title">TRACK AUDIO</div>${checkbox('Aktifkan track', 'enabled', clip.enabled !== false)}`;
  }
  if (clip.type === 'audio') {
    html += `
      <div class="section-title">MIX AUDIO</div>
      ${range('Volume', 'volume', Number(clip.volume ?? 100), 0, 200, '%')}
      ${range('Pan kiri / kanan', 'pan', Number(clip.pan || 0), -100, 100, '')}
      <div class="field"><label>Offset sinkronisasi audio (detik)</label><input data-k="audioOffset" type="number" min="-3" max="3" step="0.01" value="${Number(clip.audioOffset || 0).toFixed(2)}"></div>
      ${checkbox('Ratakan volume otomatis', 'normalizeEnabled', clip.normalizeEnabled !== false)}
      <div class="field-row"><div class="field"><label>Fade in (detik)</label><input data-k="fadeIn" type="number" min="0" step="0.1" value="${Number(clip.fadeIn || 0).toFixed(1)}"></div><div class="field"><label>Fade out (detik)</label><input data-k="fadeOut" type="number" min="0" step="0.1" value="${Number(clip.fadeOut || 0).toFixed(1)}"></div></div>
      ${checkbox('Mute track', 'muted', !!clip.muted)}
      ${checkbox('Solo track', 'solo', !!clip.solo)}
      <p class="helper-copy">Semua POV dicampur. Normalisasi memakai pengukuran RMS per track dengan batas gain; offset menggeser audio tanpa menggeser gambar.</p>
    `;
  }
  if (textClip) {
    html += `
      <div class="section-title">TEMPLATE TEKS</div>
      <div class="field-actions text-presets"><button data-text-template="title">Judul</button><button data-text-template="member">Nama member</button><button data-text-template="subtitle">Subtitle</button><button data-text-template="label">Label</button></div>
      <div class="section-title">ISI & TIPOGRAFI</div>
      <div class="field"><label>Isi teks</label><textarea data-k="text" rows="3">${escapeHtml(clip.text || '')}</textarea></div>
      <div class="field-row"><div class="field"><label>Ukuran font</label><input data-k="fontSize" type="number" min="8" max="300" value="${Number(clip.fontSize || 82)}"></div><div class="field"><label>Jarak baris</label><input data-k="lineHeight" type="number" min="0.7" max="2.5" step="0.05" value="${Number(clip.lineHeight || 1.12)}"></div></div>
      <div class="field"><label>Font</label><select data-k="fontFamily"><option ${clip.fontFamily === 'Arial' ? 'selected' : ''}>Arial</option><option ${clip.fontFamily === 'Georgia' ? 'selected' : ''}>Georgia</option><option ${clip.fontFamily === 'Impact' ? 'selected' : ''}>Impact</option><option ${clip.fontFamily === 'Verdana' ? 'selected' : ''}>Verdana</option><option ${clip.fontFamily === 'Trebuchet MS' ? 'selected' : ''}>Trebuchet MS</option></select></div>
      <div class="field-row"><div class="field"><label>Warna teks</label><input data-k="textColor" type="color" value="${clip.textColor || '#ffffff'}"></div><div class="field"><label>Warna outline</label><input data-k="outlineColor" type="color" value="${clip.outlineColor || '#111111'}"></div></div>
      ${range('Ketebalan outline', 'outlineWidth', Number(clip.outlineWidth ?? 5), 0, 30, 'px')}
      <div class="field-row"><div class="field"><label>Fade in (detik)</label><input data-k="fadeIn" type="number" min="0" max="5" step="0.1" value="${Number(clip.fadeIn || 0).toFixed(1)}"></div><div class="field"><label>Fade out (detik)</label><input data-k="fadeOut" type="number" min="0" max="5" step="0.1" value="${Number(clip.fadeOut || 0).toFixed(1)}"></div></div>
      <div class="field"><label>Perataan teks</label><select data-k="textAlign"><option value="left" ${clip.textAlign === 'left' ? 'selected' : ''}>Kiri</option><option value="center" ${clip.textAlign === 'center' ? 'selected' : ''}>Tengah</option><option value="right" ${clip.textAlign === 'right' ? 'selected' : ''}>Kanan</option></select></div>
      <div class="section-title">BACKGROUND & BAYANGAN</div>
      <div class="field-row"><div class="field"><label>Warna background</label><input data-k="backgroundColor" type="color" value="${clip.backgroundColor || '#000000'}"></div><div class="field"><label>Warna shadow</label><input data-k="shadowColor" type="color" value="${clip.shadowColor || '#000000'}"></div></div>
      ${range('Opasitas background', 'backgroundOpacity', Number(clip.backgroundOpacity || 0), 0, 100, '%')}
      <div class="field-row"><div class="field"><label>Blur shadow</label><input data-k="shadowBlur" type="number" min="0" max="80" value="${Number(clip.shadowBlur || 0)}"></div><div class="field"><label>Padding</label><input data-k="padding" type="number" min="0" max="120" value="${Number(clip.padding || 0)}"></div></div>
    `;
  }
  if (clip.type !== 'audio') {
    html += `
      <div class="section-title">LAYER</div>
      <div class="field-actions"><button data-action="sendBack">Kirim ke belakang</button><button data-action="bringFront">Bawa ke depan</button><button data-action="resetTransform">Reset posisi</button></div>
      <p class="helper-copy">Smart Guides hijau hanya muncul saat objek mendekati garis tengah, tepi kanvas, atau objek lain.</p>
    `;
  }
  root.innerHTML = html;
}

function updateTimeReadout() {
  $('#timeReadout').textContent = `${fmt(state.time)} / ${fmt(state.duration)}`;
}
function updatePlayheadPosition() {
  $('#playhead').style.left = `${labelWidth() + state.time * state.zoom}px`;
}

function updateSelectionBox() {
  const clip = selected();
  const selection = $('#selectionBox');
  const crop = $('#cropBox');
  if (!clip || (clip.type !== 'video' && clip.type !== 'text')) {
    selection.classList.add('hidden');
    crop.classList.add('hidden');
    return;
  }
  const rect = stage.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const sx = rect.width / 1920;
  const sy = rect.height / 1080;
  if (state.cropEditing && clip.type === 'video') {
    selection.classList.add('hidden');
    crop.classList.remove('hidden');
    const sourceW = clip.el?.videoWidth || 1920;
    const sourceH = clip.el?.videoHeight || 1080;
    const fit = containRect(sourceW, sourceH, clip.x, clip.y, clip.w, clip.h);
    const left = clamp(Number(clip.cropL) || 0, 0, 94) / 100;
    const top = clamp(Number(clip.cropT) || 0, 0, 94) / 100;
    const right = clamp(Number(clip.cropR) || 0, 0, 94) / 100;
    const bottom = clamp(Number(clip.cropB) || 0, 0, 94) / 100;
    crop.style.left = `${(fit.x + fit.w * left) * sx}px`;
    crop.style.top = `${(fit.y + fit.h * top) * sy}px`;
    crop.style.width = `${Math.max(8, fit.w * (1 - left - right) * sx)}px`;
    crop.style.height = `${Math.max(8, fit.h * (1 - top - bottom) * sy)}px`;
  } else {
    crop.classList.add('hidden');
    selection.classList.remove('hidden');
    selection.style.left = `${clip.x * sx}px`;
    selection.style.top = `${clip.y * sy}px`;
    selection.style.width = `${Math.max(12, clip.w * sx)}px`;
    selection.style.height = `${Math.max(12, clip.h * sy)}px`;
  }
}

function wrapTextLines(text, maxWidth, font) {
  ctx.font = font;
  const lines = [];
  for (const paragraph of String(text || '').split('\n')) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (!words.length) { lines.push(''); continue; }
    let line = '';
    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(test).width > maxWidth) {
        lines.push(line);
        line = word;
      } else line = test;
    }
    lines.push(line);
  }
  return lines;
}

function drawTextClip(clip) {
  if (clip.enabled === false) return;
  const fontSize = clamp(Number(clip.fontSize) || 82, 8, 300);
  const fontFamily = clip.fontFamily || 'Arial';
  const font = `${clip.fontWeight || '700'} ${fontSize}px "${fontFamily}"`;
  const padding = Math.max(0, Number(clip.padding) || 0);
  const maxWidth = Math.max(20, Number(clip.w) - padding * 2);
  const lines = wrapTextLines(clip.text || '', maxWidth, font);
  const lineHeight = fontSize * clamp(Number(clip.lineHeight) || 1.12, 0.7, 2.5);
  const totalHeight = Math.max(lineHeight, lines.length * lineHeight) + padding * 2;
  const align = clip.textAlign || 'left';
  const left = clip.x;
  const top = clip.y;
  let alpha = clamp(Number(clip.opacity ?? 100) / 100, 0, 1);
  const textElapsed = clamp(localTime(clip), 0, clipDuration(clip));
  const textDuration = clipDuration(clip);
  if (Number(clip.fadeIn) > 0) alpha *= clamp(textElapsed / Number(clip.fadeIn), 0, 1);
  if (Number(clip.fadeOut) > 0) alpha *= clamp((textDuration - textElapsed) / Number(clip.fadeOut), 0, 1);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(left + clip.w / 2, top + totalHeight / 2);
  ctx.rotate((Number(clip.rotation) || 0) * Math.PI / 180);
  if (Number(clip.backgroundOpacity) > 0) {
    ctx.globalAlpha = alpha * clamp(Number(clip.backgroundOpacity) / 100, 0, 1);
    ctx.fillStyle = clip.backgroundColor || '#000000';
    ctx.fillRect(-clip.w / 2, -totalHeight / 2, clip.w, totalHeight);
  }
  ctx.globalAlpha = alpha;
  ctx.font = font;
  ctx.textBaseline = 'top';
  ctx.textAlign = align;
  const x = align === 'left' ? -clip.w / 2 + padding : align === 'center' ? 0 : clip.w / 2 - padding;
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(0, Number(clip.outlineWidth) || 0) * 2;
  ctx.strokeStyle = clip.outlineColor || '#111111';
  ctx.fillStyle = clip.textColor || '#ffffff';
  ctx.shadowColor = clip.shadowColor || '#000000';
  ctx.shadowBlur = Math.max(0, Number(clip.shadowBlur) || 0);
  ctx.shadowOffsetX = 1;
  ctx.shadowOffsetY = 2;
  lines.forEach((line, index) => {
    const y = -totalHeight / 2 + padding + index * lineHeight;
    if (ctx.lineWidth > 0) ctx.strokeText(line, x, y, maxWidth);
    ctx.fillText(line, x, y, maxWidth);
  });
  ctx.restore();
}

function draw() {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, 1920, 1080);
  for (const clip of state.clips) {
    if (!activeAtTime(clip)) continue;
    if (clip.type === 'video' && !visualEnabled(clip)) continue;
    if (clip.type === 'text' && clip.enabled === false) continue;
    if (clip.type === 'video') {
      const video = clip.el;
      if (!video) continue;
      let cache = frameCaches.get(clip);
      if (video.readyState >= 2 && !video.seeking && video.videoWidth > 0 && video.videoHeight > 0) {
        try {
          if (!cache || cache.width !== video.videoWidth || cache.height !== video.videoHeight) {
            cache = document.createElement('canvas');
            cache.width = video.videoWidth;
            cache.height = video.videoHeight;
            frameCaches.set(clip, cache);
          }
          cache.getContext('2d', { alpha: false }).drawImage(video, 0, 0, cache.width, cache.height);
        } catch (error) { /* Retain the last successfully decoded frame. */ }
      }
      if (!cache || !cache.width || !cache.height) continue;
      const sourceW = cache.width;
      const sourceH = cache.height;
      const editingThisCrop = state.cropEditing && state.selected === clip.id;
      const left = editingThisCrop ? 0 : clamp(Number(clip.cropL) || 0, 0, 94) / 100;
      const top = editingThisCrop ? 0 : clamp(Number(clip.cropT) || 0, 0, 94) / 100;
      const right = editingThisCrop ? 0 : clamp(Number(clip.cropR) || 0, 0, 94) / 100;
      const bottom = editingThisCrop ? 0 : clamp(Number(clip.cropB) || 0, 0, 94) / 100;
      const croppedW = sourceW * (1 - left - right);
      const croppedH = sourceH * (1 - top - bottom);
      if (croppedW <= 0 || croppedH <= 0) continue;
      const fit = containRect(croppedW, croppedH, 0, 0, clip.w, clip.h);
      ctx.save();
      ctx.globalAlpha = clamp(Number(clip.opacity ?? 100) / 100, 0, 1);
      ctx.translate(clip.x + clip.w / 2, clip.y + clip.h / 2);
      ctx.rotate((Number(clip.rotation) || 0) * Math.PI / 180);
      try {
        ctx.drawImage(cache, sourceW * left, sourceH * top, croppedW, croppedH,
          fit.x - clip.w / 2, fit.y - clip.h / 2, fit.w, fit.h);
      } catch (error) {
        // A video may briefly be unavailable while the browser decodes or seeks.
      }
      ctx.restore();
    } else if (clip.type === 'text') {
      drawTextClip(clip);
    }
  }
  ctx.restore();
}

function syncPlaybackElement(clip, element, shouldRun, target, key, now, sync) {
  if (!element) return;
  const safeTarget = clamp(target, 0, Math.max(0, Number(element.duration) || clip.out || 0));
  if (shouldRun) {
    const drift = Math.abs((element.currentTime || 0) - safeTarget);
    const correctionDue = !state.playing
      ? drift > 0.035
      : drift > 0.55 && now - (sync[key] || 0) > 1400 && !element.seeking;
    if (Number.isFinite(safeTarget) && correctionDue && element.readyState >= 1) {
      try { element.currentTime = safeTarget; sync[key] = now; } catch {}
    }
    if (state.playing && element.paused) {
      const result = element.play();
      if (result?.catch) result.catch(() => {});
    } else if (!state.playing && !element.paused) element.pause();
  } else if (!element.paused) {
    element.pause();
  }
}

function updateMediaPlayback() {
  const now = performance.now();
  for (const clip of state.clips) {
    if (!clip.el || (clip.type !== 'video' && clip.type !== 'audio')) continue;
    const inRange = activeAtTime(clip);
    const shouldRun = inRange && clip.enabled !== false;
    const sync = syncState.get(clip) || { videoLastCorrection: 0, audioLastCorrection: 0 };
    const offset = clip.type === 'audio' ? (Number(clip.audioOffset) || 0) : 0;
    syncPlaybackElement(clip, clip.el, shouldRun, localTime(clip) + offset, 'videoLastCorrection', now, sync);
    syncState.set(clip, sync);
  }
  updateAudioMix();
}

function tick(now) {
  if (!state.playing) return;
  const delta = Math.min(0.12, Math.max(0, (now - state.lastTick) / 1000));
  state.lastTick = now;
  state.time = Math.min(state.duration, state.time + delta);
  if (state.time >= state.duration) {
    state.time = state.duration;
    pause();
  }
  updateMediaPlayback();
  draw();
  updateTimeReadout();
  updatePlayheadPosition();
  state.raf = requestAnimationFrame(tick);
}

function play() {
  if (!state.clips.some(clip => clip.type === 'video' || clip.type === 'audio')) {
    toast('Import video atau audio terlebih dahulu.');
    return;
  }
  if (state.time >= state.duration) state.time = 0;
  const audio = ensureAudio();
  if (audio?.ctx.state === 'suspended') audio.ctx.resume().catch(() => {});
  state.playing = true;
  $('#playBtn').textContent = 'Ⅱ';
  state.lastTick = performance.now();
  updateMediaPlayback();
  state.raf = requestAnimationFrame(tick);
}

function pause() {
  state.playing = false;
  cancelAnimationFrame(state.raf);
  for (const clip of state.clips) {
    if (clip.el && !clip.el.paused) clip.el.pause();
  }
  $('#playBtn').textContent = '▶';
  updateAudioMix();
}

function seek(time) {
  state.time = clamp(Number(time) || 0, 0, state.duration);
  updateMediaPlayback();
  draw();
  updateTimeReadout();
  updatePlayheadPosition();
}

function selectAtPoint(x, y) {
  return [...state.clips].reverse().find(clip => {
    if (!activeAtTime(clip)) return false;
    if (clip.type === 'video') return clip.enabled !== false && x >= clip.x && x <= clip.x + clip.w && y >= clip.y && y <= clip.y + clip.h;
    if (clip.type === 'text') return clip.enabled !== false && x >= clip.x && x <= clip.x + clip.w && y >= clip.y && y <= clip.y + clip.h;
    return false;
  });
}

function stagePoint(event) {
  const rect = stage.getBoundingClientRect();
  return { x: ((event.clientX - rect.left) / rect.width) * 1920, y: ((event.clientY - rect.top) / rect.height) * 1080 };
}

function startDragGesture(clip, point, pointerId) {
  state.dragGesture = { mode: 'drag', clip, pointerId, startX: point.x, startY: point.y, baseX: clip.x, baseY: clip.y };
}

function startPinchGesture(clip) {
  const points = [...state.gestures.values()];
  if (points.length < 2) return;
  const first = points[0];
  const second = points[1];
  const rect = stage.getBoundingClientRect();
  const p1 = { x: ((first.x - rect.left) / rect.width) * 1920, y: ((first.y - rect.top) / rect.height) * 1080 };
  const p2 = { x: ((second.x - rect.left) / rect.width) * 1920, y: ((second.y - rect.top) / rect.height) * 1080 };
  state.dragGesture = {
    mode: 'pinch', clip, baseDistance: Math.max(1, Math.hypot(p1.x - p2.x, p1.y - p2.y)),
    baseW: clip.w, baseH: clip.h, baseX: clip.x, baseY: clip.y,
    baseMidX: (p1.x + p2.x) / 2, baseMidY: (p1.y + p2.y) / 2
  };
}

stage.addEventListener('pointerdown', event => {
  if (event.target.closest('#selectionBox') || event.target.closest('#cropBox')) return;
  const point = stagePoint(event);
  const hit = selectAtPoint(point.x, point.y);
  if (!hit) {
    if (event.target === canvas || event.target === stage) selectClip(null);
    return;
  }
  if (state.selected !== hit.id) selectClip(hit.id);
  if (!state.gestures.size) pushUndo();
  state.gestures.set(event.pointerId, { x: event.clientX, y: event.clientY });
  try { stage.setPointerCapture(event.pointerId); } catch {}
  if (state.gestures.size === 1) startDragGesture(hit, point, event.pointerId);
  else if (state.gestures.size === 2) startPinchGesture(hit);
  event.preventDefault();
});

stage.addEventListener('pointermove', event => {
  if (!state.gestures.has(event.pointerId) || !state.dragGesture) return;
  state.gestures.set(event.pointerId, { x: event.clientX, y: event.clientY });
  const gesture = state.dragGesture;
  const clip = gesture.clip;
  const rect = stage.getBoundingClientRect();
  if (state.gestures.size >= 2 && gesture.mode === 'pinch') {
    const values = [...state.gestures.values()];
    const p1 = { x: ((values[0].x - rect.left) / rect.width) * 1920, y: ((values[0].y - rect.top) / rect.height) * 1080 };
    const p2 = { x: ((values[1].x - rect.left) / rect.width) * 1920, y: ((values[1].y - rect.top) / rect.height) * 1080 };
    const distance = Math.max(1, Math.hypot(p1.x - p2.x, p1.y - p2.y));
    const scale = distance / gesture.baseDistance;
    clip.w = Math.max(40, gesture.baseW * scale);
    clip.h = Math.max(40, gesture.baseH * scale);
    const midX = (p1.x + p2.x) / 2;
    const midY = (p1.y + p2.y) / 2;
    const snapped = smartSnap(clip, gesture.baseX + (midX - gesture.baseMidX), gesture.baseY + (midY - gesture.baseMidY));
    clip.x = snapped.x;
    clip.y = snapped.y;
  } else {
    const current = stagePoint(event);
    const snapped = smartSnap(clip, gesture.baseX + current.x - gesture.startX, gesture.baseY + current.y - gesture.startY);
    clip.x = snapped.x;
    clip.y = snapped.y;
  }
  clip.customTransform = true;
  updateSelectionBox();
  draw();
  event.preventDefault();
});

function endStageGesture(event) {
  if (!state.gestures.has(event.pointerId)) return;
  state.gestures.delete(event.pointerId);
  if (!state.gestures.size) {
    showGuides();
    state.dragGesture = null;
    renderInspector();
    renderTimeline();
    markDirty();
    return;
  }
  const clip = state.dragGesture?.clip || selected();
  if (clip && state.gestures.size === 1) {
    const remaining = [...state.gestures.entries()][0];
    const point = stagePoint({ clientX: remaining[1].x, clientY: remaining[1].y });
    startDragGesture(clip, point, remaining[0]);
  }
}
stage.addEventListener('pointerup', endStageGesture);
stage.addEventListener('pointercancel', endStageGesture);

$('#selectionBox').addEventListener('pointerdown', event => {
  const handle = event.target.dataset.handle;
  const clip = selected();
  if (!handle || !clip || (clip.type !== 'video' && clip.type !== 'text')) return;
  event.preventDefault();
  event.stopPropagation();
  pushUndo();
  const rect = stage.getBoundingClientRect();
  state.resizeGesture = { pointerId: event.pointerId, handle, clip, startX: event.clientX, startY: event.clientY,
    x: clip.x, y: clip.y, w: clip.w, h: clip.h, sx: 1920 / rect.width, sy: 1080 / rect.height };
  try { $('#selectionBox').setPointerCapture(event.pointerId); } catch {}
});
$('#selectionBox').addEventListener('pointermove', event => {
  const g = state.resizeGesture;
  if (!g || g.pointerId !== event.pointerId) return;
  const dx = (event.clientX - g.startX) * g.sx;
  const dy = (event.clientY - g.startY) * g.sy;
  const clip = g.clip;
  if (g.handle.includes('r')) clip.w = Math.max(40, g.w + dx);
  if (g.handle.includes('l')) { clip.w = Math.max(40, g.w - dx); clip.x = g.x + (g.w - clip.w); }
  if (g.handle.includes('b')) clip.h = Math.max(40, g.h + dy);
  if (g.handle.includes('t')) { clip.h = Math.max(40, g.h - dy); clip.y = g.y + (g.h - clip.h); }
  clip.customTransform = true;
  const snapped = smartSnap(clip, clip.x, clip.y);
  clip.x = snapped.x;
  clip.y = snapped.y;
  updateSelectionBox();
  draw();
});
function endResize(event) {
  if (!state.resizeGesture || event.pointerId !== state.resizeGesture.pointerId) return;
  state.resizeGesture = null;
  showGuides();
  renderInspector();
  renderTimeline();
  markDirty();
}
$('#selectionBox').addEventListener('pointerup', endResize);
$('#selectionBox').addEventListener('pointercancel', endResize);

$('#cropBox').addEventListener('pointerdown', event => {
  const edge = event.target.dataset.edge;
  const clip = selected();
  if (!edge || !clip || clip.type !== 'video') return;
  event.preventDefault();
  event.stopPropagation();
  pushUndo();
  state.cropGesture = { pointerId: event.pointerId, edge, clip, startX: event.clientX, startY: event.clientY,
    left: Number(clip.cropL) || 0, right: Number(clip.cropR) || 0,
    top: Number(clip.cropT) || 0, bottom: Number(clip.cropB) || 0 };
  try { $('#cropBox').setPointerCapture(event.pointerId); } catch {}
});
$('#cropBox').addEventListener('pointermove', event => {
  const g = state.cropGesture;
  if (!g || g.pointerId !== event.pointerId) return;
  const clip = g.clip;
  const rect = stage.getBoundingClientRect();
  const fit = containRect(clip.el?.videoWidth || 1920, clip.el?.videoHeight || 1080, clip.x, clip.y, clip.w, clip.h);
  const displayW = Math.max(1, fit.w * rect.width / 1920);
  const displayH = Math.max(1, fit.h * rect.height / 1080);
  const dx = (event.clientX - g.startX) / displayW * 100;
  const dy = (event.clientY - g.startY) / displayH * 100;
  let left = g.left, right = g.right, top = g.top, bottom = g.bottom;
  if (g.edge.includes('l')) left = clamp(g.left + dx, 0, 94 - g.right - 4);
  if (g.edge.includes('r')) right = clamp(g.right - dx, 0, 94 - g.left - 4);
  if (g.edge.includes('t')) top = clamp(g.top + dy, 0, 94 - g.bottom - 4);
  if (g.edge.includes('b')) bottom = clamp(g.bottom - dy, 0, 94 - g.top - 4);
  clip.cropL = left; clip.cropR = right; clip.cropT = top; clip.cropB = bottom;
  updateSelectionBox(); draw();
});
function endCrop(event) {
  if (!state.cropGesture || event.pointerId !== state.cropGesture.pointerId) return;
  state.cropGesture = null;
  renderInspector(); updateSelectionBox(); draw(); markDirty();
}
$('#cropBox').addEventListener('pointerup', endCrop);
$('#cropBox').addEventListener('pointercancel', endCrop);

function coerceInspectorValue(target) {
  const key = target.dataset.k;
  const clip = selected();
  if (!key || !clip) return;
  let value = target.type === 'number' || target.type === 'range' ? Number(target.value) : target.value;
  if ((target.type === 'number' || target.type === 'range') && !Number.isFinite(value)) return;
  const nonNegative = ['w', 'h', 'start', 'in', 'out', 'volume', 'fadeIn', 'fadeOut', 'fontSize', 'outlineWidth', 'shadowBlur', 'padding'];
  if (nonNegative.includes(key)) value = Math.max(0, value);
  if (key === 'w' || key === 'h') value = Math.max(20, value);
  if (key === 'start') value = Math.max(0, value);
  if (key === 'in') value = clamp(value, 0, Math.max(0, clip.out - 0.05));
  if (key === 'out') value = Math.max(clip.in + 0.05, value);
  if (key === 'rotation') value = clamp(value, -180, 180);
  if (key === 'opacity' || key === 'volume' || key === 'backgroundOpacity') value = clamp(value, 0, key === 'volume' ? 200 : 100);
  if (key === 'pan') value = clamp(value, -100, 100);
  if (key === 'audioOffset') {
    value = clamp(value, -3, 3);
    if (clip.type === 'audio' && clip.el && Number.isFinite(clip.el.duration)) {
      const target = clamp(localTime(clip) + value, 0, Math.max(0, clip.el.duration - 0.04));
      try { clip.el.currentTime = target; } catch {}
    }
  }
  if (key === 'text') { clip.text = value; clip.name = String(value).split('\n')[0].slice(0, 60) || 'Teks'; }
  else if (key === 'name') clip.name = String(value).slice(0, 80);
  else clip[key] = value;
  if (['x', 'y', 'w', 'h', 'rotation'].includes(key)) clip.customTransform = true;
  if (key === 'fontSize') clip.fontSize = clamp(value, 8, 300);
  if (key === 'lineHeight') clip.lineHeight = clamp(value, 0.7, 2.5);
  if (key === 'out' && clip.type !== 'text') {
    const asset = assetBy(clip.assetId);
    if (asset?.duration) clip.out = Math.min(clip.out, asset.duration);
  }
  if (clip.type === 'video' && ['start', 'in', 'out'].includes(key) && clip.linkedAudioId) {
    const linkedAudio = clipBy(clip.linkedAudioId);
    if (linkedAudio) linkedAudio[key] = clip[key];
  }
  const label = $(`[data-val="${key}"]`, $('#inspectorContent'));
  if (label) label.textContent = value;
  $('#selectedLabel').textContent = clip.name;
  recalcDuration();
  updateTimeReadout();
  updateSelectionBox();
  updateMediaPlayback();
  draw();
  updateAudioMix();
  markDirty();
}

$('#inspectorContent').addEventListener('focusin', event => {
  if (event.target.dataset.k && state.inputUndoTarget !== event.target) {
    pushUndo();
    state.inputUndoTarget = event.target;
  }
});
$('#inspectorContent').addEventListener('input', event => {
  if (event.target.dataset.k) coerceInspectorValue(event.target);
});
$('#inspectorContent').addEventListener('change', event => {
  if (event.target.dataset.k) {
    coerceInspectorValue(event.target);
    renderTimeline(); renderInspector();
    state.inputUndoTarget = null;
  }
  const property = event.target.dataset.prop;
  if (property) {
    const clip = selected();
    if (!clip) return;
    pushUndo();
    clip[property] = event.target.checked;
    updateMediaPlayback();
    updateAudioMix();
    renderAll();
  }
});
$('#inspectorContent').addEventListener('focusout', event => {
  if (event.target === state.inputUndoTarget) state.inputUndoTarget = null;
});
function applyCropPreset(clip, preset) {
  if (!clip || clip.type !== 'video') return;
  if (preset === 'original') {
    Object.assign(clip, { cropL: 0, cropR: 0, cropT: 0, cropB: 0 });
    return;
  }
  const ratios = { '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:3': 4 / 3 };
  const target = ratios[preset];
  if (!target) return;
  const width = clip.el?.videoWidth || 1920;
  const height = clip.el?.videoHeight || 1080;
  const source = width / Math.max(1, height);
  let horizontal = 0, vertical = 0;
  if (source > target) horizontal = (1 - target / source) * 50;
  else vertical = (1 - source / target) * 50;
  Object.assign(clip, { cropL: horizontal, cropR: horizontal, cropT: vertical, cropB: vertical });
}

function applyTextTemplate(clip, preset) {
  if (!clip || clip.type !== 'text') return;
  const templates = {
    title: { fontSize: 112, fontFamily: 'Impact', textColor: '#ffffff', outlineColor: '#111111', outlineWidth: 9, shadowBlur: 12, x: 100, y: 100, w: 1500, h: 260, textAlign: 'left', padding: 10 },
    member: { fontSize: 84, fontFamily: 'Arial', textColor: '#ffffff', outlineColor: '#151515', outlineWidth: 7, shadowBlur: 10, x: 120, y: 760, w: 1500, h: 180, textAlign: 'left', padding: 10 },
    subtitle: { fontSize: 52, fontFamily: 'Arial', textColor: '#ffffff', outlineColor: '#111111', outlineWidth: 4, shadowBlur: 5, x: 120, y: 850, w: 1450, h: 110, textAlign: 'center', padding: 8 },
    label: { fontSize: 42, fontFamily: 'Arial', textColor: '#ffffff', outlineColor: '#111111', outlineWidth: 3, shadowBlur: 4, x: 100, y: 80, w: 760, h: 100, textAlign: 'left', padding: 8, backgroundColor: '#202020', backgroundOpacity: 45 }
  };
  if (templates[preset]) Object.assign(clip, templates[preset]);
}

$('#inspectorContent').addEventListener('click', event => {
  const action = event.target.dataset.action;
  const clip = selected();
  if (!clip) return;
  const cropPreset = event.target.dataset.cropPreset;
  if (cropPreset) {
    pushUndo(); applyCropPreset(clip, cropPreset); renderAll(); markDirty(); return;
  }
  const textTemplate = event.target.dataset.textTemplate;
  if (textTemplate) {
    pushUndo(); applyTextTemplate(clip, textTemplate); renderAll(); markDirty(); return;
  }
  if (!action) return;
  if (action === 'cropMode') {
    if (clip.type !== 'video') return;
    state.cropEditing = !state.cropEditing;
    renderInspector(); updateSelectionBox(); draw();
    return;
  }
  pushUndo();
  if (action === 'resetTransform') {
    clip.rotation = 0; clip.customTransform = false; clip.opacity = 100;
    if (clip.type === 'text') { clip.x = 120; clip.y = 120; clip.w = 700; clip.h = 170; }
    else autoLayout();
  }
  if (action === 'resetCrop') Object.assign(clip, { cropL: 0, cropR: 0, cropT: 0, cropB: 0 });
  if (action === 'sendBack' || action === 'bringFront') {
    const index = state.clips.findIndex(item => item.id === clip.id);
    if (index >= 0) {
      state.clips.splice(index, 1);
      if (action === 'sendBack') state.clips.unshift(clip); else state.clips.push(clip);
    }
  }
  renderAll();
});

function snapTimeline(value, currentClip) {
  const candidates = [0];
  for (const other of state.clips) {
    if (other.id === currentClip.id) continue;
    candidates.push(other.start, clipEnd(other));
  }
  let best = null;
  for (const target of candidates) {
    const delta = target - value;
    if (Math.abs(delta) <= 0.12 && (!best || Math.abs(delta) < Math.abs(best.delta))) best = { delta, target };
  }
  return best ? best.target : Math.max(0, Math.round(value * 20) / 20);
}

function timelinePointerDown(event) {
  const node = event.currentTarget;
  const clip = clipBy(node.dataset.id);
  if (!clip) return;
  event.preventDefault();
  event.stopPropagation();
  selectClip(clip.id);
  pushUndo();
  const trim = event.target.dataset.trim || '';
  const startX = event.clientX;
  const original = { start: clip.start, in: clip.in, out: clip.out };
  const px = state.zoom;
  try { node.setPointerCapture(event.pointerId); } catch {}
  const move = moveEvent => {
    const delta = (moveEvent.clientX - startX) / px;
    if (trim === 'left') {
      const d = clamp(delta, -original.start, original.out - original.in - 0.05);
      clip.start = original.start + d;
      clip.in = original.in + d;
    } else if (trim === 'right') {
      const asset = assetBy(clip.assetId);
      const maxOut = asset?.duration || Number.POSITIVE_INFINITY;
      let proposed = clamp(original.out + delta, original.in + 0.05, maxOut);
      const snappedEnd = snapTimeline(clip.start + (proposed - clip.in), clip);
      if (Math.abs(snappedEnd - (clip.start + (proposed - clip.in))) < 0.12) proposed = clip.in + (snappedEnd - clip.start);
      clip.out = Math.max(clip.in + 0.05, proposed);
    } else {
      clip.start = snapTimeline(original.start + delta, clip);
    }
    if (clip.type === 'video' && clip.linkedAudioId) {
      const linked = clipBy(clip.linkedAudioId);
      if (linked) { linked.start = clip.start; linked.in = clip.in; linked.out = clip.out; }
    }
    node.style.left = `${clip.start * px}px`;
    node.style.width = `${Math.max(14, clipDuration(clip) * px)}px`;
    recalcDuration(); updateTimeReadout(); updateMediaPlayback(); draw(); updateSelectionBox(); updatePlayheadPosition();
    moveEvent.preventDefault();
  };
  const finish = finishEvent => {
    node.removeEventListener('pointermove', move);
    node.removeEventListener('pointerup', finish);
    node.removeEventListener('pointercancel', finish);
    renderAll(); markDirty();
  };
  node.addEventListener('pointermove', move);
  node.addEventListener('pointerup', finish);
  node.addEventListener('pointercancel', finish);
}

function scrubAtClientX(clientX) {
  const rect = $('#timelineInner').getBoundingClientRect();
  const seconds = (clientX - rect.left - labelWidth()) / state.zoom;
  seek(seconds);
}
$('#timelineScroll').addEventListener('pointerdown', event => {
  if (event.target.closest('.clip') || event.target.closest('.track-label')) return;
  state.timelineScrubbing = true;
  scrubAtClientX(event.clientX);
  try { $('#timelineScroll').setPointerCapture(event.pointerId); } catch {}
});
$('#timelineScroll').addEventListener('pointermove', event => {
  if (state.timelineScrubbing) scrubAtClientX(event.clientX);
});
function endTimelineScrub() { state.timelineScrubbing = false; }
$('#timelineScroll').addEventListener('pointerup', endTimelineScrub);
$('#timelineScroll').addEventListener('pointercancel', endTimelineScrub);

function deleteSelectedClip() {
  if (!state.selected) return;
  pushUndo();
  const clip = selected();
  if (clip) disposeClip(clip);
  if (clip?.type === 'audio' && clip.linkedVideoId) {
    const parentVideo = clipBy(clip.linkedVideoId);
    if (parentVideo) parentVideo.linkedAudioId = null;
  }
  const removeIds = new Set([state.selected]);
  if (clip?.type === 'video') {
    for (const linked of state.clips.filter(item => item.type === 'audio' && item.linkedVideoId === clip.id)) removeIds.add(linked.id);
  }
  for (const item of state.clips) if (removeIds.has(item.id) && item.id !== clip?.id) disposeClip(item);
  state.clips = state.clips.filter(item => !removeIds.has(item.id));
  state.selected = null;
  state.cropEditing = false;
  renderAll();
  markDirty();
}

function duplicateSelectedClip() {
  const clip = selected();
  if (!clip) { toast('Pilih klip yang akan diduplikat.'); return; }
  pushUndo();
  const copy = { ...clip, id: makeId('clip'), start: clipEnd(clip), el: null, audioNode: null, gainNode: null, analyser: null, normalizerNode: null, panNode: null, levelBuffer: null, lastLevelCheck: 0, appliedAudioGain: undefined, appliedPan: undefined, appliedNormalizerGain: undefined };
  if (copy.type === 'video') { copy.x = Math.min(1920 - 40, copy.x + 32); copy.y = Math.min(1080 - 40, copy.y + 32); copy.customTransform = true; }
  state.clips.push(copy);
  const asset = assetBy(copy.assetId);
  if (asset?.url) makeElement(copy, asset);
  if (clip.type === 'video' && clip.linkedAudioId) {
    const linked = clipBy(clip.linkedAudioId);
    if (linked) {
      const audioCopy = { ...linked, id: makeId('audio'), name: `${linked.name.replace(/ · Audio$/, '')} · Audio`, start: copy.start, in: copy.in, out: copy.out, linkedVideoId: copy.id, el: null, audioNode: null, gainNode: null, analyser: null, normalizerNode: null, panNode: null, levelBuffer: null, lastLevelCheck: 0, appliedAudioGain: undefined, appliedPan: undefined, appliedNormalizerGain: undefined };
      copy.linkedAudioId = audioCopy.id;
      state.clips.push(audioCopy);
      if (asset?.url) makeElement(audioCopy, asset);
    }
  }
  if (copy.type === 'audio') copy.linkedVideoId = null;
  state.selected = copy.id;
  renderAll(); markDirty();
}

function splitSelectedClip() {
  const clip = selected();
  if (!clip) { toast('Pilih klip yang akan dipotong.'); return; }
  const sourceTime = localTime(clip);
  if (state.time <= clip.start + 0.04 || state.time >= clipEnd(clip) - 0.04) {
    toast('Playhead harus berada di bagian dalam klip.'); return;
  }
  pushUndo();
  const runtimeNulls = { el: null, audioNode: null, gainNode: null, analyser: null, normalizerNode: null, panNode: null, levelBuffer: null, lastLevelCheck: 0, appliedAudioGain: undefined, appliedPan: undefined, appliedNormalizerGain: undefined };
  const second = { ...clip, ...runtimeNulls, id: makeId('clip'), start: state.time, in: sourceTime };
  clip.out = sourceTime;
  state.clips.push(second);
  const asset = assetBy(second.assetId);
  if (asset?.url) makeElement(second, asset);
  if (clip.type === 'video' && clip.linkedAudioId) {
    const linked = clipBy(clip.linkedAudioId);
    if (linked) {
      const audioSecond = { ...linked, ...runtimeNulls, id: makeId('audio'), name: `${linked.name.replace(/ · Audio$/, '')} · Audio`, start: state.time, in: sourceTime, linkedVideoId: second.id };
      linked.out = sourceTime;
      second.linkedAudioId = audioSecond.id;
      state.clips.push(audioSecond);
      if (asset?.url) makeElement(audioSecond, asset);
    }
  }
  state.selected = second.id;
  renderAll(); markDirty();
}

function fitPreview() {
  stage.style.width = '100%';
  stage.style.maxWidth = '100%';
  stage.style.aspectRatio = '16 / 9';
  updateSelectionBox();
}

// IndexedDB project storage: project metadata and media blobs are stored separately.
function openDB() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) { reject(new Error('IndexedDB tidak tersedia di browser ini.')); return; }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('media')) db.createObjectStore('media', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Database tidak dapat dibuka.'));
  });
}
function dbRequest(storeName, mode, action) {
  return openDB().then(db => new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode);
    const store = transaction.objectStore(storeName);
    const request = action(store);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Operasi database gagal.'));
    transaction.onabort = () => reject(transaction.error || new Error('Transaksi database dibatalkan.'));
  }));
}
function mediaKey(assetId) { return `${state.projectId}:${assetId}`; }
async function persistMedia(asset) {
  if (!asset.file) return;
  const record = { id: mediaKey(asset.id), projectId: state.projectId, assetId: asset.id, name: asset.name, type: asset.type, file: asset.file };
  await dbRequest('media', 'readwrite', store => store.put(record));
}

async function createNewProject() {
  if (state.exporting) return;
  const hasCurrentWork = state.assets.length || state.clips.length;
  if (hasCurrentWork && !confirm('Buat proyek baru? Pastikan proyek saat ini sudah disimpan. Perubahan yang belum disimpan akan ditinggalkan.')) return;
  if (state.dirty) await saveProject(true);
  pause();
  disposeCurrentClips();
  for (const asset of state.assets) if (asset.url) URL.revokeObjectURL(asset.url);
  state.assets = [];
  state.clips = [];
  state.selected = null;
  state.time = 0;
  state.duration = 0;
  state.undo = []; state.redo = [];
  state.cropEditing = false;
  state.projectId = makeId('project');
  state.projectName = 'Proyek MAREDITOR';
  $('#projectName').value = state.projectName;
  renderMedia(); renderAll();
  await saveProject(true);
  toast('Proyek baru siap.');
}

async function saveProject(silent = false) {
  if (state.exporting) return;
  try {
    state.projectName = $('#projectName').value.trim().slice(0, 80) || 'Proyek MAREDITOR';
    const record = {
      id: state.projectId, name: state.projectName, updatedAt: Date.now(), time: state.time,
      clips: state.clips.map(({ el, audioNode, gainNode, analyser, normalizerNode, panNode, levelBuffer, lastLevelCheck, appliedAudioGain, appliedPan, appliedNormalizerGain, ...clip }) => clip),
      assets: state.assets.map(asset => ({ id: asset.id, name: asset.name, type: asset.type, duration: asset.duration, size: asset.size }))
    };
    await dbRequest('projects', 'readwrite', store => store.put(record));
    state.dirty = false;
    try { localStorage.setItem('mareditor-last-project', state.projectId); } catch {}
    setSaveStatus(`Tersimpan ${new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}`, true);
    if (!silent) toast('Proyek tersimpan di browser ini.');
  } catch (error) {
    setSaveStatus('Gagal menyimpan');
    if (!silent) toast(`Gagal menyimpan: ${error.message}`, 4000);
    console.error(error);
  }
}

async function getSavedProjects() {
  const projects = await dbRequest('projects', 'readonly', store => store.getAll());
  return (projects || []).sort((a, b) => b.updatedAt - a.updatedAt);
}

async function openProjectsDialog() {
  const dialog = $('#projectsDialog');
  const list = $('#savedProjectsList');
  list.innerHTML = '<div class="empty">Membaca proyek tersimpan…</div>';
  dialog.showModal();
  try {
    const projects = await getSavedProjects();
    if (!projects.length) {
      list.innerHTML = '<div class="empty">Belum ada proyek tersimpan. Tekan Simpan untuk membuat proyek lokal.</div>';
      return;
    }
    list.innerHTML = '';
    projects.forEach(project => {
      const row = document.createElement('div');
      row.className = 'saved-project';
      const details = document.createElement('div');
      details.innerHTML = `<b>${escapeHtml(project.name)}</b><small>${new Date(project.updatedAt).toLocaleString('id-ID')} · ${project.clips.length} klip · ${project.assets.length} media</small>`;
      const loadButton = document.createElement('button');
      loadButton.textContent = 'Buka';
      loadButton.className = 'primary';
      loadButton.addEventListener('click', () => loadProjectFromDB(project.id));
      const deleteButton = document.createElement('button');
      deleteButton.textContent = 'Hapus';
      deleteButton.className = 'danger-quiet';
      deleteButton.addEventListener('click', () => deleteSavedProject(project));
      row.append(details, loadButton, deleteButton);
      list.append(row);
    });
  } catch (error) {
    list.innerHTML = `<div class="empty">Database tidak dapat dibaca: ${escapeHtml(error.message)}</div>`;
  }
}

async function deleteSavedProject(project) {
  if (!confirm(`Hapus proyek "${project.name}" dari penyimpanan browser?`)) return;
  try {
    await dbRequest('projects', 'readwrite', store => store.delete(project.id));
    const db = await openDB();
    const mediaRecords = await new Promise((resolve, reject) => {
      const tx = db.transaction('media', 'readonly');
      const req = tx.objectStore('media').getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    for (const record of mediaRecords.filter(item => item.projectId === project.id)) {
      await dbRequest('media', 'readwrite', store => store.delete(record.id));
    }
    toast('Proyek lokal dihapus.');
    $('#projectsDialog').close();
    openProjectsDialog();
  } catch (error) { toast(`Tidak bisa menghapus proyek: ${error.message}`); }
}

async function loadProjectFromDB(projectId) {
  pause();
  try {
    const project = await dbRequest('projects', 'readonly', store => store.get(projectId));
    if (!project) throw new Error('Proyek tidak ditemukan.');
    disposeCurrentClips();
    for (const asset of state.assets) if (asset.url) URL.revokeObjectURL(asset.url);
    state.assets = [];
    state.clips = [];
    state.undo = []; state.redo = [];
    state.projectId = project.id;
    state.projectName = project.name;
    $('#projectName').value = project.name;
    for (const descriptor of project.assets) {
      const record = await dbRequest('media', 'readonly', store => store.get(`${project.id}:${descriptor.id}`));
      const asset = { ...descriptor, file: record?.file || null, url: record?.file ? URL.createObjectURL(record.file) : null, missing: !record?.file };
      state.assets.push(asset);
    }
    state.clips = project.clips.map(clip => ({ ...clip, el: null, audioNode: null, gainNode: null, analyser: null, normalizerNode: null, panNode: null, levelBuffer: null, lastLevelCheck: 0, appliedAudioGain: undefined, appliedPan: undefined, appliedNormalizerGain: undefined }));
    const migratedAudio = ensureLinkedAudioTracks();
    for (const clip of state.clips) {
      if (clip.type === 'video' || clip.type === 'audio') {
        const asset = assetBy(clip.assetId);
        if (asset?.url) makeElement(clip, asset);
      }
    }
    state.time = project.time || 0;
    $('#projectsDialog').close();
    renderMedia(); renderAll();
    state.dirty = false;
    setSaveStatus('Proyek dibuka', true);
    if (migratedAudio) await saveProject(true);
    try { localStorage.setItem('mareditor-last-project', state.projectId); } catch {}
    const missing = state.assets.filter(asset => asset.missing || !asset.url).length;
    toast(missing ? `${missing} file sumber tidak ditemukan. Tekan tombol Tautkan media yang hilang di panel Media.` : 'Proyek berhasil dibuka.');
  } catch (error) {
    toast(`Gagal membuka proyek: ${error.message}`, 4200);
  }
}

function backupProject() {
  const payload = {
    format: 'MAREDITOR_PROJECT', version: 2, name: $('#projectName').value,
    savedAt: new Date().toISOString(), time: state.time,
    clips: state.clips.map(({ el, audioNode, gainNode, analyser, normalizerNode, panNode, levelBuffer, lastLevelCheck, appliedAudioGain, appliedPan, appliedNormalizerGain, ...clip }) => clip),
    assets: state.assets.map(asset => ({ id: asset.id, name: asset.name, type: asset.type, duration: asset.duration, size: asset.size }))
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  downloadBlob(blob, `${safeName(payload.name)}.mareditor`);
  toast('File .mareditor dibuat. Media sumber tetap perlu tersedia atau ditautkan ulang saat dibuka di perangkat lain.');
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = filename;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 120000);
}

async function importProjectFile(file) {
  if (!file) return;
  try {
    const payload = JSON.parse(await file.text());
    if (payload.format !== 'MAREDITOR_PROJECT' || !Array.isArray(payload.clips) || !Array.isArray(payload.assets)) {
      throw new Error('Format file bukan backup MAREDITOR yang valid.');
    }
    pause();
    disposeCurrentClips();
    for (const asset of state.assets) if (asset.url) URL.revokeObjectURL(asset.url);
    state.assets = payload.assets.map(asset => ({ ...asset, file: null, url: null, missing: true }));
    state.clips = payload.clips.map(clip => ({ ...clip, el: null, audioNode: null, gainNode: null, analyser: null, normalizerNode: null, panNode: null, levelBuffer: null, lastLevelCheck: 0, appliedAudioGain: undefined, appliedPan: undefined, appliedNormalizerGain: undefined }));
    ensureLinkedAudioTracks();
    state.projectId = makeId('project');
    state.projectName = payload.name || 'Proyek hasil import';
    $('#projectName').value = state.projectName;
    state.time = Number(payload.time) || 0;
    state.undo = []; state.redo = [];
    renderMedia(); renderAll();
    markDirty();
    toast('Proyek .mareditor dimuat. Tautkan ulang media jika file sumber tidak ada di browser ini.');
  } catch (error) { toast(`Import proyek gagal: ${error.message}`, 4200); }
}

function relinkSourceFiles(files) {
  const available = [...files];
  const missing = state.assets.filter(asset => asset.missing || !asset.url);
  let linked = 0;
  for (const asset of missing) {
    const index = available.findIndex(file => file.name.toLowerCase() === asset.name.toLowerCase() &&
      inferMediaType(file) === asset.type);
    if (index < 0) continue;
    const file = available.splice(index, 1)[0];
    asset.file = file;
    asset.url = URL.createObjectURL(file);
    asset.size = file.size;
    asset.missing = false;
    const probe = document.createElement(asset.type === 'audio' ? 'audio' : 'video');
    probe.preload = 'metadata'; probe.src = asset.url;
    probe.onloadedmetadata = () => {
      asset.duration = Number.isFinite(probe.duration) ? probe.duration : asset.duration;
      for (const clip of state.clips.filter(item => item.assetId === asset.id)) makeElement(clip, asset);
      persistMedia(asset).catch(console.warn);
      renderAll();
    };
    probe.onerror = () => toast(`Tidak dapat membaca media relink: ${file.name}`);
    linked++;
  }
  renderMedia(); renderAll();
  const stillMissing = state.assets.filter(asset => asset.missing || !asset.url).length;
  if (stillMissing) toast(`${linked} file ditautkan. Masih ${stillMissing} file belum ditemukan; nama file harus cocok.`, 5000);
  else toast(`${linked} file sumber berhasil ditautkan.`);
  markDirty();
}

function waitForEvent(target, eventName, timeout = 15000) {
  return new Promise((resolve, reject) => {
    if (eventName === 'loadeddata' && target.readyState >= 2) { resolve(); return; }
    if (eventName === 'loadedmetadata' && target.readyState >= 1) { resolve(); return; }
    let timer;
    const clean = () => { clearTimeout(timer); target.removeEventListener(eventName, success); target.removeEventListener('error', fail); };
    const success = () => { clean(); resolve(); };
    const fail = () => { clean(); reject(new Error('Media gagal dimuat. Periksa format dan file sumber.')); };
    target.addEventListener(eventName, success, { once: true });
    target.addEventListener('error', fail, { once: true });
    timer = setTimeout(() => { clean(); reject(new Error('Waktu tunggu media habis. Coba file lebih pendek atau codec yang didukung browser.')); }, timeout);
  });
}

async function seekElement(element, time) {
  if (!element || !Number.isFinite(time)) return;
  const duration = Number.isFinite(element.duration) ? element.duration : time;
  const safe = clamp(time, 0, Math.max(0, duration - 0.04));
  if (Math.abs((element.currentTime || 0) - safe) < 0.03 && element.readyState >= 2) return;
  const pending = waitForEvent(element, 'seeked', 10000);
  try { element.currentTime = safe; } catch (error) { throw new Error(`Tidak bisa seek media: ${error.message}`); }
  await pending;
  if (element.readyState < 2) await waitForEvent(element, 'loadeddata', 10000);
}

async function waitForAllMedia() {
  const clips = state.clips.filter(clip => clip.el && (clip.type === 'video' || clip.type === 'audio'));
  for (const clip of clips) {
    const element = clip.el;
    if (element.readyState < 1) { element.load(); await waitForEvent(element, 'loadedmetadata'); }
    if (element.readyState < 2) await waitForEvent(element, 'loadeddata');
  }
  for (const clip of clips) {
    clip.el.pause();
    const offset = clip.type === 'audio' ? (Number(clip.audioOffset) || 0) : 0;
    await seekElement(clip.el, (clip.in || 0) + offset);
  }
}

async function convertWebMToMp4(blob, onProgress) {
  const packageUrl = 'https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.10/dist/esm';
  const coreUrl = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm';
  const { FFmpeg } = await import(`${packageUrl}/index.js`);
  const { toBlobURL } = await import('https://cdn.jsdelivr.net/npm/@ffmpeg/util@0.12.1/dist/esm/index.js');
  const ffmpeg = new FFmpeg();
  let workerURL = null;
  try {
    const [coreJS, wasm, workerResponse] = await Promise.all([
      toBlobURL(`${coreUrl}/ffmpeg-core.js`, 'text/javascript'),
      toBlobURL(`${coreUrl}/ffmpeg-core.wasm`, 'application/wasm'),
      fetch(`${packageUrl}/worker.js`)
    ]);
    if (!workerResponse.ok) throw new Error('Worker encoder tidak bisa diunduh.');
    let workerText = await workerResponse.text();
    workerText = workerText.replace(/(["'])\.\/([^"']+)\1/g, (_match, quote, path) => `${quote}${packageUrl}/${path}${quote}`);
    workerURL = URL.createObjectURL(new Blob([workerText], { type: 'text/javascript' }));
    await ffmpeg.load({ coreURL: coreJS, wasmURL: wasm, classWorkerURL: workerURL });
    ffmpeg.on('progress', ({ progress }) => onProgress?.(clamp(progress || 0, 0, 1)));
    await ffmpeg.writeFile('input.webm', new Uint8Array(await blob.arrayBuffer()));
    const code = await ffmpeg.exec([
      '-i', 'input.webm', '-map', '0:v:0', '-map', '0:a?',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '22', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', 'output.mp4'
    ]);
    if (code !== 0) throw new Error('Encoder H.264/AAC gagal memproses file.');
    const result = await ffmpeg.readFile('output.mp4');
    if (!result?.length) throw new Error('Hasil MP4 kosong.');
    return new Blob([result], { type: 'video/mp4' });
  } finally {
    try { ffmpeg.terminate(); } catch {}
    if (workerURL) URL.revokeObjectURL(workerURL);
  }
}

async function exportVideo() {
  if (state.exporting) return;
  if (!state.clips.some(clip => clip.type === 'video' && clip.enabled !== false)) {
    toast('Tambahkan setidaknya satu POV video yang aktif.'); return;
  }
  recalcDuration();
  if (!(state.duration > 0)) { toast('Durasi proyek kosong. Periksa In / Out klip.'); return; }
  if (!window.MediaRecorder || !canvas.captureStream) {
    toast('Browser ini tidak mendukung perekaman canvas. Gunakan Chrome Android terbaru.'); return;
  }
  if (state.assets.some(asset => asset.missing || !asset.url)) {
    toast('Ada file sumber yang belum ditautkan. Relink semua media sebelum export.'); return;
  }
  const fps = 30;
  const requestedFormat = 'mp4';
  const mp4Types = ['video/mp4;codecs="avc1.42E01E,mp4a.40.2"', 'video/mp4'];
  const webmTypes = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  const directMp4 = mp4Types.find(type => MediaRecorder.isTypeSupported(type));
  const recorderMime = requestedFormat === 'webm' ? webmTypes.find(type => MediaRecorder.isTypeSupported(type)) : (directMp4 || webmTypes.find(type => MediaRecorder.isTypeSupported(type)));
  if (!recorderMime) { toast('Browser tidak menyediakan encoder video yang cocok.'); return; }

  const previousTime = state.time;
  const duration = state.duration;
  const progressBox = $('#exportProgress');
  const progressBar = $('#progressBar');
  const message = $('#exportMessage');
  $('#startExportBtn').disabled = true;
  $('#exportBtn').disabled = true;
  progressBox.classList.remove('hidden');
  progressBar.style.width = '0%';
  message.textContent = 'Menyiapkan media dan audio mix… jangan pindah tab atau mengunci layar.';
  state.exporting = true;
  pause();
  let stream = null;
  let recorder = null;
  let chunks = [];
  let stoppedResolve;
  let stoppedReject;
  const stopped = new Promise((resolve, reject) => { stoppedResolve = resolve; stoppedReject = reject; });
  try {
    const audio = ensureAudio();
    if (audio?.ctx.state === 'suspended') await audio.ctx.resume();
    await waitForAllMedia();
    state.time = 0;
    updateMediaPlayback();
    draw();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    stream = canvas.captureStream(fps);
    const audioTracks = audio?.record.stream.getAudioTracks() || [];
    audioTracks.forEach(track => stream.addTrack(track));
    recorder = new MediaRecorder(stream, { mimeType: recorderMime, videoBitsPerSecond: 8000000, audioBitsPerSecond: 192000 });
    recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
    recorder.onerror = event => stoppedReject(event.error || new Error('Perekaman dihentikan oleh browser.'));
    recorder.onstop = () => stoppedResolve();
    recorder.start(1000);
    state.playing = true;
    $('#playBtn').textContent = 'Ⅱ';
    const startedAt = performance.now();
    let finished = false;
    const renderFrame = now => {
      if (finished) return;
      const elapsed = Math.max(0, (now - startedAt) / 1000);
      state.time = Math.min(duration, elapsed);
      updateMediaPlayback();
      draw();
      updateTimeReadout();
      updatePlayheadPosition();
      progressBar.style.width = `${clamp(elapsed / duration * 100, 0, 100)}%`;
      if (elapsed >= duration) {
        finished = true;
        state.time = duration;
        updateMediaPlayback(); draw();
        setTimeout(() => { if (recorder?.state !== 'inactive') recorder.stop(); }, 150);
        return;
      }
      state.exportRaf = requestAnimationFrame(renderFrame);
    };
    requestAnimationFrame(renderFrame);
    await stopped;
    cancelAnimationFrame(state.exportRaf);
    stream.getTracks().forEach(track => track.stop());
    stream = null;
    const recorded = new Blob(chunks, { type: recorder.mimeType || recorderMime });
    if (!recorded.size) throw new Error('File hasil rekaman kosong. Browser mungkin menghentikan export.');
    const isMp4 = (recorder.mimeType || recorderMime).startsWith('video/mp4');
    if (requestedFormat === 'mp4' && !isMp4) {
      message.textContent = 'Rekaman sementara siap. Mengubah ke MP4 H.264 + AAC; encoder memerlukan memori dan koneksi internet…';
      try {
        const mp4 = await convertWebMToMp4(recorded, progress => {
          progressBar.style.width = `${50 + progress * 49}%`;
          message.textContent = 'Konversi lokal ke MP4 H.264 + AAC…';
        });
        downloadBlob(mp4, `${safeName($('#projectName').value)}.mp4`);
        progressBar.style.width = '100%';
        message.textContent = `Selesai: MP4 H.264 + AAC · ${fmt(duration)}.`;
        toast('Export MP4 selesai.');
      } catch (error) {
        downloadBlob(recorded, `${safeName($('#projectName').value)}.webm`);
        progressBar.style.width = '100%';
        message.textContent = `Konversi MP4 tidak berhasil di perangkat ini. File WebM cadangan diunduh. Detail: ${error.message}`;
        toast('Konversi MP4 gagal; file WebM cadangan sudah dibuat.', 5200);
      }
    } else {
      const ext = isMp4 ? 'mp4' : 'webm';
      downloadBlob(recorded, `${safeName($('#projectName').value)}.${ext}`);
      progressBar.style.width = '100%';
      message.textContent = `Selesai: ${fmt(duration)} · ${ext.toUpperCase()}.`;
      toast(`Export selesai (${ext.toUpperCase()}).`);
    }
  } catch (error) {
    cancelAnimationFrame(state.exportRaf);
    if (recorder && recorder.state !== 'inactive') { try { recorder.stop(); } catch {} }
    if (stream) stream.getTracks().forEach(track => track.stop());
    message.textContent = `Export gagal: ${error?.message || String(error)}`;
    toast(`Export gagal: ${error?.message || 'periksa media dan ruang penyimpanan'}`, 5000);
  } finally {
    state.exporting = false;
    pause();
    $('#startExportBtn').disabled = false;
    $('#exportBtn').disabled = false;
    seek(previousTime);
  }
}

// UI events
let dragDepth = 0;
window.addEventListener('dragenter', event => {
  if (![...(event.dataTransfer?.types || [])].includes('Files')) return;
  event.preventDefault();
  dragDepth++;
  $('#dropOverlay')?.classList.remove('hidden');
});
window.addEventListener('dragover', event => {
  if (![...(event.dataTransfer?.types || [])].includes('Files')) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
});
window.addEventListener('dragleave', event => {
  if (![...(event.dataTransfer?.types || [])].includes('Files')) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) $('#dropOverlay')?.classList.add('hidden');
});
window.addEventListener('drop', event => {
  if (![...(event.dataTransfer?.types || [])].includes('Files')) return;
  event.preventDefault();
  dragDepth = 0;
  $('#dropOverlay')?.classList.add('hidden');
  const files = [...(event.dataTransfer?.files || [])];
  files.forEach(file => addAsset(file));
  if (files.length) toast(`${files.length} file ditambahkan ke Media Library.`);
});

$('#fileInput').addEventListener('change', event => {
  [...event.target.files].forEach(file => addAsset(file));
  event.target.value = '';
});
$('#addMediaBtn').addEventListener('click', () => $('#fileInput').click());
$('#relinkMediaBtn').addEventListener('click', () => $('#relinkInput').click());
$('#playBtn').addEventListener('click', () => state.playing ? pause() : play());
$('#toStartBtn').addEventListener('click', () => seek(0));
$('#toEndBtn').addEventListener('click', () => seek(state.duration));
$('#undoBtn').addEventListener('click', undo);
$('#redoBtn').addEventListener('click', redo);
$('#deleteBtn').addEventListener('click', deleteSelectedClip);
$('#deleteClipBtn').addEventListener('click', deleteSelectedClip);
$('#duplicateBtn').addEventListener('click', duplicateSelectedClip);
$('#splitBtn').addEventListener('click', splitSelectedClip);
$('#addTextBtn').addEventListener('click', addTextClip);
$('#timelineZoom').addEventListener('input', event => { state.zoom = Number(event.target.value); renderTimeline(); });
$('#zoomInBtn').addEventListener('click', () => { state.zoom = clamp(state.zoom + 10, 18, 180); $('#timelineZoom').value = state.zoom; renderTimeline(); });
$('#zoomOutBtn').addEventListener('click', () => { state.zoom = clamp(state.zoom - 10, 18, 180); $('#timelineZoom').value = state.zoom; renderTimeline(); });
$('#autoLayoutBtn').addEventListener('click', () => { pushUndo(); for (const clip of state.clips) if (clip.type === 'video') clip.customTransform = false; autoLayout(); renderAll(); markDirty(); toast('Semua POV video disusun otomatis.'); });
$('#fitBtn').addEventListener('click', fitPreview);
$('#inspectorToggle').addEventListener('click', () => {
  document.body.classList.toggle('show-inspector');
  $('#inspectorToggle').textContent = document.body.classList.contains('show-inspector') ? 'Close' : 'Adjust';
});
$('#fullscreenBtn').addEventListener('click', () => {
  if (stage.requestFullscreen) stage.requestFullscreen().catch(() => toast('Mode layar penuh tidak tersedia.'));
});
$('#projectName').addEventListener('change', () => { state.projectName = $('#projectName').value.trim() || 'Proyek MAREDITOR'; markDirty(); });
$('#newProjectBtn').addEventListener('click', createNewProject);
$('#saveBtn').addEventListener('click', () => saveProject(false));
$('#openProjectBtn').addEventListener('click', openProjectsDialog);
$('#closeProjectsBtn').addEventListener('click', () => $('#projectsDialog').close());
$('#backupBtn').addEventListener('click', backupProject);
$('#importProjectBtn').addEventListener('click', () => $('#projectFileInput').click());
$('#mobileNewProjectBtn').addEventListener('click', () => { $('#mobileMoreMenu').classList.add('hidden'); createNewProject(); });
$('#mobileSaveBtn').addEventListener('click', () => { $('#mobileMoreMenu').classList.add('hidden'); saveProject(); });
$('#mobileOpenBtn').addEventListener('click', () => { $('#mobileMoreMenu').classList.add('hidden'); openProjectsDialog(); });
$('#mobileUndoBtn').addEventListener('click', () => { $('#mobileMoreMenu').classList.add('hidden'); undo(); });
$('#mobileRedoBtn').addEventListener('click', () => { $('#mobileMoreMenu').classList.add('hidden'); redo(); });
$('#mobileBackupBtn').addEventListener('click', () => { $('#mobileMoreMenu').classList.add('hidden'); backupProject(); });
$('#mobileImportBtn').addEventListener('click', () => { $('#mobileMoreMenu').classList.add('hidden'); $('#projectFileInput').click(); });
$('#mobileMoreBtn').addEventListener('click', () => $('#mobileMoreMenu').classList.toggle('hidden'));
document.addEventListener('click', event => { if (!event.target.closest('#mobileMoreBtn') && !event.target.closest('#mobileMoreMenu')) $('#mobileMoreMenu').classList.add('hidden'); });
$('#projectFileInput').addEventListener('change', event => {
  const file = event.target.files?.[0];
  if (file) importProjectFile(file);
  event.target.value = '';
});
$('#relinkInput').addEventListener('change', event => {
  if (event.target.files?.length) relinkSourceFiles(event.target.files);
  event.target.value = '';
});
$('#exportBtn').addEventListener('click', () => {
  $('#exportDialog').showModal();
  $('#exportMessage').textContent = 'Export MP4 H.264 + AAC berjalan secara real-time pada 30 FPS. Jangan pindah tab atau mengunci layar.';
});
$('#closeExportBtn').addEventListener('click', () => { if (!state.exporting) $('#exportDialog').close(); });
$('#startExportBtn').addEventListener('click', exportVideo);

window.addEventListener('keydown', event => {
  if (/INPUT|TEXTAREA|SELECT/.test(event.target.tagName)) return;
  if (event.code === 'Space') { event.preventDefault(); state.playing ? pause() : play(); }
  else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); event.shiftKey ? redo() : undo(); }
  else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); saveProject(false); }
  else if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); deleteSelectedClip(); }
});
window.addEventListener('resize', () => { updateSelectionBox(); });
window.addEventListener('beforeunload', () => {
  if (state.dirty) saveProject(true);
  for (const asset of state.assets) if (asset.url) URL.revokeObjectURL(asset.url);
});
window.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && state.exporting) {
    $('#exportMessage').textContent = 'Perhatian: tab berada di latar belakang. Browser dapat memperlambat atau menghentikan export.';
  }
});

async function restoreLastProject() {
  let lastId = null;
  try { lastId = localStorage.getItem('mareditor-last-project'); } catch {}
  if (!lastId) return;
  try {
    const project = await dbRequest('projects', 'readonly', store => store.get(lastId));
    if (project) await loadProjectFromDB(lastId);
  } catch (error) { console.warn('Autosave restore:', error); }
}

renderMedia();
renderAll();
updateUndoButtons();
restoreLastProject();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('./service-worker.js').catch(error => console.warn('Service worker:', error));
}
