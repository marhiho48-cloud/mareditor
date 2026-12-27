# MAREDITOR Studio — Android Browser Build

MAREDITOR adalah editor video multi-POV berbasis browser. Komposisi proyek selalu **16:9 (1920 × 1080)**. Semua POV yang aktif tampil bersamaan dalam satu frame; klip audio dan overlay teks berada di track timeline masing-masing.

## Pasang ke GitHub Pages dari Android

1. Unduh dan ekstrak ZIP ini di HP.
2. Buka repository `marhiho48-cloud/mareditor` di GitHub.
3. Pilih **Add file → Upload files**.
4. Upload file berikut langsung ke root repository (jangan masukkan ke folder):
   - `index.html`
   - `main.css`
   - `app.js`
   - `manifest.json`
   - `service-worker.js`
   - `README.md`
   - `icon-192.png`
   - `icon-512.png`
5. Tekan **Commit changes**. Tunggu GitHub Pages selesai deploy, kemudian tutup tab lama dan buka `https://marhiho48-cloud.github.io/mareditor/` lagi.
6. Saat melakukan pembaruan, cache Service Worker memakai versi baru. Kalau tampilan lama masih terlihat, tutup semua tab situs tersebut lalu buka ulang.

## Fitur yang tersedia

### Komposisi multi-POV
- Import beberapa video dan audio lokal.
- Masing-masing video menjadi POV/track tersendiri; setiap POV dapat dipilih melalui preview atau timeline.
- Semua POV diputar bersamaan mengikuti satu garis waktu proyek. Tiap klip mempunyai waktu Mulai, In, dan Out sendiri.
- Kanvas proyek tetap 1920 × 1080. Video sumber ditampilkan utuh dengan metode *contain*; rasio sumber tidak diregangkan dan tidak dipotong otomatis.
- Geser POV di preview, ubah ukuran dengan empat handle, dan gunakan dua jari untuk memperbesar/memperkecil serta memindahkan.
- Crop manual per POV menggunakan handle sisi/sudut. Saat mode crop aktif, gambar sumber utuh ditampilkan sebagai panduan sebelum area crop diterapkan.
- Rotasi, opasitas, posisi X/Y, lebar, tinggi, susunan layer, dan tata letak otomatis.
- Smart Guides hijau dan magnetic snap ke tengah kanvas, tepi, serta sisi/titik tengah POV lain. Garis muncul hanya selama penyelarasan; tidak ada getaran.
- Tombol tampil/sembunyikan video per track.

### Timeline dan sinkronisasi
- Track terpisah untuk setiap video/POV, audio, dan teks.
- Geser klip untuk mengubah waktu Mulai; tarik pegangan kiri/kanan untuk mengubah In/Out.
- Split pada playhead, duplikat, hapus, pilih track, dan zoom timeline.
- Snap waktu untuk awal dan akhir klip.
- Play, pause, seek awal/akhir, dan scrub playhead.
- Undo/redo serta pintasan keyboard: Space, Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl/Cmd+S, Delete/Backspace.

### Audio
- Audio bawaan tiap POV dan file audio eksternal dapat diputar bersamaan.
- Kontrol volume independen, mute, solo, aktif/nonaktif, fade in, dan fade out per klip.
- Campuran audio diteruskan ke preview dan jalur audio export melalui Web Audio API.

### Teks dan proyek
- Tambahkan beberapa overlay teks dengan durasi dan posisi pada timeline.
- Atur isi teks, font, ukuran, jarak baris, perataan, warna, outline, bayangan, background, padding, opasitas, rotasi, dan ukuran/posisi.
- Simpan proyek di IndexedDB, buka proyek tersimpan, buat proyek baru, dan hapus proyek lokal.
- Backup/import JSON untuk metadata proyek. Media sumber disimpan terpisah di IndexedDB browser yang sama; bila backup dibuka di perangkat lain, tombol **Tautkan media yang hilang** muncul di panel Media; pilih ulang file sumber (*relink*) dengan nama file yang cocok.
- Autosave lokal setelah perubahan.

### Export
- Render satu komposisi video 16:9 dari semua POV aktif, overlay teks, dan campuran audio.
- Pilihan 25, 30, atau 60 FPS.
- Format utama MP4 H.264 + AAC. Bila browser mendukung `MediaRecorder` MP4, format itu digunakan langsung. Bila tidak, aplikasi merekam WebM sementara lalu mencoba konversi FFmpeg WebAssembly menjadi MP4.
- Jika konversi MP4 tidak dapat berjalan, aplikasi mengunduh file WebM cadangan dan menuliskan format sebenarnya pada pesan hasil; file WebM tidak diberi ekstensi MP4.
- Ada indikator progres dan pesan kegagalan.

## Batas kemampuan dan hal yang perlu diketahui

- **Tidak ada aplikasi browser yang bisa menjamin “100% tanpa cacat” di semua HP.** Dekode video bersamaan, codec sumber, RAM, panas perangkat, ukuran file, penyimpanan, serta versi browser memengaruhi hasil. Jumlah POV tidak dikunci angka tertentu, tetapi semakin banyak video makin berat. Aplikasi memberi peringatan saat jumlah POV melewati empat.
- **Export berjalan real-time.** Video proyek berdurasi 5 menit dapat memerlukan sekitar 5 menit atau lebih. Jaga tab tetap terbuka di depan dan jangan kunci layar. Browser Android dapat menangguhkan tab atau membatasi unduhan ketika aplikasi berada di latar belakang.
- **MP4 bukan jaminan di tiap browser.** Konversi FFmpeg WebAssembly membutuhkan koneksi internet untuk mengambil encoder saat pertama kali digunakan dan memerlukan memori tambahan yang cukup besar (puluhan MB, belum termasuk buffer video). Pada HP dengan memori rendah, proses dapat gagal; dalam kasus itu WebM cadangan tersedia.
- Format video/audio yang dapat dibuka bergantung pada codec yang didukung browser, bukan hanya ekstensi file. File yang tidak dapat didekode tidak akan bisa dipreview atau diekspor.
- IndexedDB dapat dihapus oleh browser, mode privat, pembersihan data, atau batas kuota. Simpan salinan asli semua media. Backup JSON berisi struktur proyek, bukan file video/audio.
- Mode layar penuh, decoding simultan, penyimpanan besar, dan hasil export harus diuji pada HP serta browser yang akan digunakan.
- Fitur seperti keyframe, transisi, efek warna, stabilisasi, waveform audio, ripple editing, chroma key, dan subtitle otomatis belum disertakan dalam build ini.

## Tes sebelum proyek penting

Mulai dari proyek pendek: import dua video, pastikan keduanya tampak bersamaan, geser dan resize masing-masing POV, uji Smart Guides, lakukan crop manual, tambah teks, import audio eksternal, tes mute/solo/fade, trim/split/duplicate klip, simpan lalu reload, kemudian export. Buka file hasil pada pemutar lain dan periksa durasi, rasio 16:9, sinkronisasi gambar, dan audio.

Pengujian yang dilakukan pada paket ini adalah pemeriksaan kode dan uji alur pada Chromium desktop serta simulasi viewport Android 412 × 915. Itu **bukan** pengujian pada HP fisik pengguna. Lakukan tes akhir pada perangkat target sebelum mengerjakan video penting atau berdurasi panjang.
