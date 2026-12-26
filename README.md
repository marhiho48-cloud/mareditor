# MAREDITOR Studio — Build 05 (26 Desember 2026)

MAREDITOR is a browser-based multi-POV editor. Project files are kept flat in the repository root for easier upload from Android.

## Upload ke GitHub Pages (Android)
1. Extract ZIP ini di HP.
2. Buka repository `mareditor` → **Add file** → **Upload files**.
3. Pilih keenam file di dalam ZIP ini (jangan upload file ZIP-nya): `index.html`, `main.css`, `app.js`, `manifest.json`, `service-worker.js`, dan `README.md`.
4. Pastikan keenam file berada langsung di root repository, bukan di dalam folder.
5. Tekan **Commit changes**. Setelah GitHub Pages selesai deploy, buka ulang situs dan lakukan refresh. Bila versi lama masih muncul, tutup tab situs lalu buka lagi agar cache lama terlepas.

## Build lanjutan (26 Desember 2026)
- Pegangan kiri/kanan klip di timeline untuk trim In/Out langsung dengan sentuhan; menggeser badan klip tetap memindahkan posisinya.
- Solo audio diterapkan sebagai campuran global yang konsisten, termasuk pada klip yang baru dibuat setelah Solo aktif.
- Overlay teks mempunyai kontrol isi, ukuran, warna teks, warna outline, dan ketebalan outline.
- Pintasan keyboard: Space untuk play/pause, Ctrl/Cmd+Z untuk undo, Ctrl/Cmd+Shift+Z untuk redo, Delete/Backspace untuk menghapus klip (saat fokus bukan di kolom input).

## Perubahan Hotfix 02
- Crop manual sekarang dilakukan langsung di preview. Tekan **Adjust** → **Mulai crop manual**, lalu tarik sudut atau sisi bingkai kuning memakai jari. Tidak perlu mengetik nilai crop. Tekan **Selesai crop** untuk kembali ke komposisi hasil.
- Crop edit menampilkan gambar sumber utuh di dalam kotak klip dan menggelapkan area di luar bingkai crop.
- Memperbaiki hit-test dan pemilihan klip supaya klik track tidak merusak drag timeline.
- Memperbaiki penanganan gerakan dua jari dan snapshot undo pada gerakan POV.
- Export menunggu media siap dan memosisikan semua klip ke titik In sebelum merekam. Semua POV tetap berada di satu komposisi 16:9 dan audio track dicampur melalui Web Audio.
- Export bergerak berdasarkan waktu nyata proyek, bukan menghitung jumlah callback animasi. File hasil diberi ekstensi sesuai container yang benar.
- Jika MP4 tidak didukung langsung oleh browser, aplikasi mencoba konversi lokal menggunakan FFmpeg WebAssembly H.264/AAC. Bila browser atau memori HP tidak mampu menjalankan encoder tersebut, file WebM cadangan akan diunduh—tidak akan disamarkan sebagai MP4.
- Cache Service Worker dinaikkan versinya supaya file baru dimuat setelah deploy.

## Fitur di build ini
- Import beberapa file video dan audio; tiap video menjadi klip/POV terpisah.
- Kanvas komposisi permanen 1920 × 1080 (16:9); semua POV aktif digambar bersamaan. Rasio sumber dijaga dan area sisa diberi letterbox/padding, bukan dipotong otomatis atau diregangkan.
- Pilih POV dari preview atau timeline, geser di preview, ubah ukuran dengan handle, dan pinch memakai dua jari.
- Crop visual manual dengan handle sudut dan sisi; tiap POV menyimpan crop sendiri.
- Timeline dengan track terpisah, geser klip, playhead, split, duplikat, hapus, dan zoom.
- Satu jam proyek bersama; tiap klip punya posisi mulai dan titik In/Out sendiri.
- Audio dari semua POV dapat bercampur bersama; volume, mute, dan solo per klip.
- Autosave metadata proyek dan file sumber ke IndexedDB di browser yang sama.
- Export satu komposisi video dari preview proyek.

## Batasan yang perlu diketahui
- **Export MP4 belum bisa dijamin di semua Android/browser.** Browser yang tidak menyediakan MediaRecorder MP4 harus memakai konversi FFmpeg WebAssembly. Encoder pertama kali perlu mengunduh sekitar 30 MB lebih dan menggunakan memori besar. Jika gagal, WebM cadangan diunduh. WebM bukan MP4.
- Export berlangsung real-time. Proyek 10 menit dapat memerlukan sekitar 10 menit atau lebih. Jangan pindah tab atau mengunci layar saat export. Browser dapat menghentikan proses di latar belakang.
- Konversi FFmpeg memerlukan koneksi internet saat pertama kali memuat library, kecuali aset telah tersimpan di cache browser.
- Jumlah POV praktis dibatasi oleh RAM, kemampuan decode video, panas perangkat, dan browser. Tidak ada batas angka tetap di kode, tetapi perangkat tidak bisa memproses jumlah POV tak terbatas.
- Jika file sumber tidak didukung browser, preview/export tidak dapat membacanya. Simpan file sumber asli secara terpisah.
- Penyimpanan IndexedDB dapat dihapus browser atau terkena kuota perangkat. Tombol Simpan tidak menggantikan backup file sumber.
- Fitur lanjutan seperti keyframe, transisi, efek warna, waveform, ripple editing, dan animasi teks belum tersedia.
- Build ini belum dapat dijanjikan bebas bug di semua perangkat. Browser Android, codec sumber, jumlah POV, memori, dan perilaku ekspor berbeda-beda. Pengujian nyata di HP tetap wajib sebelum dipakai untuk proyek penting.

## Pemeriksaan sebelum dipakai untuk proyek panjang
Coba terlebih dahulu dengan klip pendek: import dua video, putar bersamaan, pilih dan geser POV, buka crop manual dan tarik tiap handle, tekan Selesai crop, geser playhead, uji volume audio, lalu export. Periksa file hasil di pemutar video dan pastikan durasi serta format/codec sesuai. Pengujian pada HP Android milik pengguna tetap diperlukan; pemeriksaan kode di paket ini bukan pengganti pengujian di perangkat target.
