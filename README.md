# MAREDITOR Studio — Build Multi-POV Baru

MAREDITOR adalah editor video multi-POV berbasis browser. Kanvas proyek tetap **1920 × 1080 (16:9)** dan frame rate export ditetapkan **30 FPS**.

## Fitur build ini

### Komposisi video
- Import banyak video dan audio sekaligus, termasuk drag-and-drop file ke area editor.
- Setiap video POV otomatis mendapat dua jalur timeline yang terpisah: video dan audio sumbernya.
- Video pertama mengisi kanvas; POV berikutnya masuk sebagai layer kecil yang dapat digeser dan diubah ukurannya secara manual.
- Geser POV pada preview, ubah ukuran, rotasi, opasitas, posisi X/Y, dan urutan layer.
- Crop manual dengan mouse atau sentuhan, serta preset crop 16:9, 9:16, 1:1, 4:3, dan Asli.
- Smart Guides membantu menyelaraskan objek ke tengah, tepi kanvas, serta objek lain.

### Timeline
- Track video, audio, dan teks terpisah.
- Klip dapat dipindah, di-trim dari sisi kiri/kanan, di-split pada playhead, diduplikasi, dan dihapus.
- Audio POV dapat digeser terpisah tanpa menggeser gambar.
- Play, pause, seek, scrub, zoom timeline, Undo, dan Redo.

### Audio mix
- Semua audio POV dan audio eksternal masuk ke master mix; tidak ada satu POV yang otomatis dipilih sebagai satu-satunya sumber.
- Setiap audio track punya volume, pan kiri/kanan, mute, solo, fade in/out, dan offset sinkronisasi.
- Normalisasi level otomatis per track memakai pengukuran RMS dan batas penguatan. Pengaturan volume manual tetap tersedia.
- Master audio memakai compressor/limiter untuk membantu mengurangi clipping.
- Karena tiap kamera dapat merekam dengan jeda berbeda, offset sinkronisasi tetap perlu disesuaikan bila terdengar gema. Normalisasi volume sendiri tidak menghilangkan echo atau perbedaan fase.

### Teks
- Beberapa layer teks dapat ditambahkan dan diatur pada timeline.
- Template awal: Judul, Nama member, Subtitle, dan Label.
- Atur isi, font, ukuran, warna, outline, shadow, background, posisi, ukuran, rotasi, opasitas, serta fade in/out.

### Proyek dan penyimpanan
- Auto-save lokal ke IndexedDB setelah perubahan editing.
- Media sumber juga disimpan di IndexedDB browser selama kuota dan izin browser memungkinkan.
- Format file proyek **`.mareditor`** berisi metadata, susunan timeline, dan pengaturan proyek.
- File `.mareditor` tidak mengemas seluruh video/audio sumber. Pada perangkat atau browser lain, media perlu ditautkan ulang melalui nama file yang cocok.
- Proyek yang disimpan di IndexedDB hanya tersedia pada browser dan perangkat tempat media tersebut disimpan.

### Export
- Format utama: MP4 H.264 + AAC.
- Resolusi 1920 × 1080, 30 FPS tetap, pixel format yuv420p dan MP4 Fast Start pada jalur konversi FFmpeg.
- Audio dikodekan AAC 192 kbps; jalur FFmpeg meminta sample rate 48 kHz.
- Bila browser tidak mendukung rekaman MP4 langsung, build merekam WebM sementara lalu mencoba konversi lokal melalui FFmpeg WebAssembly.
- Jika konversi MP4 gagal, file cadangan akan disimpan sebagai `.webm` dan formatnya ditampilkan secara jelas. Build tidak mengganti nama WebM menjadi MP4.

## Deploy ke GitHub Pages dari Android

1. Unduh dan ekstrak ZIP ini.
2. Buka repository `marhiho48-cloud/mareditor` di GitHub.
3. Pilih **Add file → Upload files**.
4. Upload isi folder build ini langsung ke root repository: `index.html`, `main.css`, `app.js`, `manifest.json`, `service-worker.js`, `README.md`, `icon-192.png`, dan `icon-512.png`.
5. Commit perubahan, tunggu GitHub Pages selesai deploy, lalu buka ulang `https://marhiho48-cloud.github.io/mareditor/`.
6. Bila tampilan lama masih muncul, tutup semua tab situs dan buka kembali agar service worker versi baru aktif.

## Batasan yang perlu diketahui

- Preview dan export menggunakan kemampuan browser. Banyak POV beresolusi tinggi dapat membebani RAM, decoder video, baterai, serta suhu perangkat.
- Export berjalan real-time. Selama export, biarkan tab tetap terbuka di depan dan jangan mengunci layar.
- Ketersediaan codec bergantung pada browser dan codec file sumber. Ekstensi file saja tidak menjamin media dapat didekode.
- FFmpeg WebAssembly perlu koneksi internet untuk mengunduh encoder saat pertama kali digunakan dan membutuhkan memori tambahan. Pada beberapa HP proses konversi MP4 dapat gagal.
- IndexedDB dapat dihapus melalui pembersihan data browser, mode privat, atau batas kuota. Simpan salinan video/audio asli secara terpisah.
- Normalisasi RMS menyamakan level rata-rata secara otomatis, bukan pengukuran loudness profesional LUFS. Ia dapat menaikkan noise pada rekaman yang sangat pelan. Periksa hasil mix dan sesuaikan volume per track.
- Tidak ada jaminan hasil bebas cacat pada semua HP sebelum diuji secara langsung pada perangkat target.

## Tes sebelum dipakai untuk proyek penting

1. Import dua video; pastikan masing-masing menampilkan video track dan audio track.
2. Geser, resize, dan crop setiap POV; periksa preset crop dan Smart Guides.
3. Putar semua POV bersamaan; atur volume, pan, normalisasi, serta offset audio hingga tidak terdengar gema.
4. Tambah teks, pakai template, lalu uji fade in/out.
5. Split/trim klip, tutup dan buka proyek, lalu uji file `.mareditor` dan relink media.
6. Export klip pendek dan cek video, audio, durasi, sinkronisasi, serta pemutaran di Galeri Android dan YouTube sebelum membuat video panjang.

Pemeriksaan kode dan render browser bukan pengganti pengujian pada HP fisik. Pengujian akhir tetap harus dilakukan pada perangkat yang akan dipakai.
