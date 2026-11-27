/**
 * .sa — Sticker Audio (sound sticker WhatsApp).
 *
 * Cara pakai (dari yang paling gampang):
 *  1. Kirim gambar/stiker dengan caption `.sa halo semua`, atau balas
 *     gambar/stiker dengan `.sa halo semua` -> suaranya dari TTS (Google TTS).
 *  2. Kirim/balas VIDEO dengan `.sa` -> stiker animasi + suara videonya sendiri.
 *  3. Gambar/stiker/video dan VN/audio yang SUDAH ADA di chat tapi tidak saling
 *     membalas: balas salah satunya dengan `.sa` (diingat 1 menit), lalu balas
 *     yang lain dengan `.sa` -> digabung. Urutan bebas. `.sa batal` buat batalin.
 *  4. Balas VN/audio yang SENDIRINYA membalas gambar/stiker/video, dengan `.sa`
 *     -> gambar/stiker/video itu + suara VN-nya.
 *
 * Hasilnya stiker yang bunyi kalau diputar di WhatsApp ("sound sticker").
 * Bentuk pesannya: `{ stickerMessage: { ...media webp, audioMessage: {...} } }`
 * — media stiker & audio diunggah manual lewat `client.message.upload` lalu
 * dikirim sebagai proto mentah (zapo-js belum punya builder khusus buat ini).
 *
 * Catatan: penerima cuma akan DENGAR suaranya kalau WhatsApp-nya udah dapet
 * fitur sound sticker (lagi bertahap dirilis). Di klien lama, tampil sebagai
 * stiker biasa tanpa suara — tapi stikernya sendiri tetap terkirim normal.
 */

import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { getContextInfo, getContentType } from 'zapo-js'
import { TEMP_DIR, ensureTempDir } from '../../system/tempDir.js'
import {
  videoToAnimatedWebp,
  imageToAnimatedWebp,
  audioToOpusOgg,
  probeDuration
} from '../../system/ffmpeg.js'
import { addStickerMeta } from '../../system/stickermeta.js'

export const meta = {
  name: 'stickeraudio',
  alias: ['sa', 'stikeraudio'],
  category: 'maker'
}

const DURASI_MAKS = 10
const MASA_PILIHAN = 60_000
const JENIS_VISUAL = new Set(['image', 'video', 'sticker'])
const MIME_AUDIO_STIKER = 'audio/ogg; codecs=opus'

// === Pilihan dua langkah (in-memory, per remoteJid+sender) ===
const pilihan = new Map()
const kunciPilihan = (to, sender) => `${to}|${sender}`

function setPilihan(to, sender, data) {
  pilihan.set(kunciPilihan(to, sender), { ...data, expireAt: Date.now() + MASA_PILIHAN })
}
function getPilihan(to, sender) {
  const k = kunciPilihan(to, sender)
  const v = pilihan.get(k)
  if (!v) return null
  if (Date.now() > v.expireAt) {
    pilihan.delete(k)
    return null
  }
  return v
}
function hapusPilihan(to, sender) {
  pilihan.delete(kunciPilihan(to, sender))
}

/**
 * Baca jenis media dari sebuah proto pesan (`event.message` atau
 * `contextInfo.quotedMessage`), sekaligus bungkus jadi bentuk siap-download
 * (`{ imageMessage: {...} }`, dst) buat dilempar ke `client.message.download*`.
 */
function classify(message) {
  if (!message) return null
  const key = getContentType(message)
  if (!key) return null
  const value = message[key]
  if (value == null) return null

  if (key === 'imageMessage') return { type: 'image', msg: { imageMessage: value }, mime: value.mimetype }
  if (key === 'videoMessage') return { type: 'video', msg: { videoMessage: value }, mime: value.mimetype }
  if (key === 'stickerMessage') return { type: 'sticker', msg: { stickerMessage: value }, mime: value.mimetype }
  if (key === 'audioMessage') return { type: 'audio', msg: { audioMessage: value }, mime: value.mimetype }
  if (key === 'documentMessage') {
    const audio =
      /^audio\//i.test(value.mimetype || '') ||
      /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|amr|wma|3gp)$/i.test(value.fileName || '')
    if (!audio) return null
    return { type: 'audio', msg: { documentMessage: value }, mime: value.mimetype }
  }
  return null
}

/** Media yang bisa diunduh ulang (punya kunci + lokasi CDN). */
function bisaDiunduh(media) {
  const value = media?.msg?.[Object.keys(media.msg)[0]]
  return !!(value?.mediaKey && (value.directPath || value.url))
}

function extFor(media) {
  const mime = media.mime || ''
  if (media.type === 'image') {
    if (/png/i.test(mime)) return '.png'
    if (/webp/i.test(mime)) return '.webp'
    return '.jpg'
  }
  if (media.type === 'video') return /gif/i.test(mime) ? '.gif' : '.mp4'
  if (media.type === 'sticker') return '.webp'
  if (media.type === 'audio') return /mp3|mpeg/i.test(mime) ? '.mp3' : '.oga'
  return '.bin'
}

async function unduh(client, media, label) {
  ensureTempDir()
  if (!bisaDiunduh(media)) {
    throw new Error(`${label} tidak bisa diunduh (media sudah lama/kedaluwarsa).`)
  }
  const out = path.join(TEMP_DIR, `sa-${label}-${Date.now()}${extFor(media)}`)
  await client.message.downloadToFile(media.msg, out)
  return out
}

function teksBantuan(cmd) {
  const menit = MASA_PILIHAN / 60_000
  return (
    `🔊 *Cara pakai ${cmd}* — stiker bersuara (maks ${DURASI_MAKS} detik)\n\n` +
    `*1.* Kirim gambar/stiker dengan caption *${cmd} halo semua*, atau balas gambar/stiker dengan *${cmd} halo semua*\n` +
    `_Teksnya dibacakan pakai Google TTS._\n\n` +
    `*2.* Kirim/balas VIDEO dengan *${cmd}* -> pakai suara videonya sendiri\n\n` +
    `*3.* Balas gambar/stiker/video dengan *${cmd}*, lalu balas VN/audionya dengan *${cmd}*\n` +
    `_Urutan bebas, maks ${menit} menit. Batal: *${cmd} batal*_\n\n` +
    `*4.* Balas VN/audio yang SENDIRINYA membalas gambar/stiker/video, dengan *${cmd}*`
  )
}

/**
 * Tentukan dari mana visual & suara diambil.
 * Hasil: `{ visual, audioFrom: { kind: 'tts'|'self'|'quoted', ... } }`
 * atau `{ help: '...' }` kalau cuma perlu balas teks (bantuan/pilihan).
 */
function rencana({ own, dibalas, text, to, sender, cmd }) {
  const stored = getPilihan(to, sender)

  // Gambar/stiker/video ber-caption .sa (medianya ada di pesan ini sendiri).
  if (own && JENIS_VISUAL.has(own.type)) {
    if (dibalas?.type === 'audio') return { visual: own, audioFrom: { kind: 'quoted', media: dibalas } }
    if (text) return { visual: own, audioFrom: { kind: 'tts', text } }
    if (stored?.type === 'audio') return { visual: own, audioFrom: { kind: 'quoted', media: stored.media } }
    if (own.type === 'video') return { visual: own, audioFrom: { kind: 'self' } }
    return {
      help:
        `⚠️ Media ini belum ada suara. Tambahkan teks setelah *${cmd}*, mis. *${cmd} halo semua*, ` +
        `atau kirim media ini sambil membalas VN.\n\n${teksBantuan(cmd)}`
    }
  }

  // Membalas gambar/stiker/video.
  if (dibalas && JENIS_VISUAL.has(dibalas.type)) {
    if (text) return { visual: dibalas, audioFrom: { kind: 'tts', text } }
    if (stored?.type === 'audio') return { visual: dibalas, audioFrom: { kind: 'quoted', media: stored.media } }
    if (dibalas.type === 'video') return { visual: dibalas, audioFrom: { kind: 'self' } }
    setPilihan(to, sender, { type: 'visual', media: dibalas })
    return {
      help:
        `✅ ${dibalas.type} dipilih.\n\n` +
        `Sekarang *balas VN/audio* yang mau dipakai dengan *${cmd}* (maks ${MASA_PILIHAN / 60_000} menit).\n` +
        `_Atau balas media ini dengan *${cmd} teks* buat suara dari teks._`
    }
  }

  // Membalas VN/audio.
  if (dibalas?.type === 'audio') {
    if (stored?.type === 'visual') return { visual: stored.media, audioFrom: { kind: 'quoted', media: dibalas } }

    // VN ini sendiri membalas gambar/stiker/video.
    const nestedCtx = getContextInfo(dibalas.msg)
    const nested = nestedCtx?.quotedMessage ? classify(nestedCtx.quotedMessage) : null
    if (nested && JENIS_VISUAL.has(nested.type)) {
      return { visual: nested, audioFrom: { kind: 'quoted', media: dibalas } }
    }

    setPilihan(to, sender, { type: 'audio', media: dibalas })
    return {
      help:
        `✅ VN/audio dipilih.\n\n` +
        `Sekarang *balas gambar/stiker/video* yang mau dipakai dengan *${cmd}* (maks ${MASA_PILIHAN / 60_000} menit).`
    }
  }

  const catatan = stored
    ? `📌 Kamu udah milih ${stored.type === 'audio' ? 'VN/audio' : 'gambar/stiker/video'}. ` +
      `Tinggal balas ${stored.type === 'audio' ? 'gambar/stiker/video' : 'VN/audio'}-nya dengan *${cmd}*.\n\n`
    : ''
  return { help: catatan + teksBantuan(cmd) }
}

/** Google Translate TTS gratis, sama kayak yang dipakai banyak bot WA lain. */
async function suaraDariTeks(text) {
  ensureTempDir()
  const potongan = text.slice(0, 200)
  const url = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(potongan)}&tl=id&client=tw-ob`
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } })
  if (!res.ok) throw new Error(`Gagal ambil suara TTS (HTTP ${res.status}).`)
  const buffer = Buffer.from(await res.arrayBuffer())
  if (!buffer?.length) throw new Error('Gagal mengubah teks menjadi suara.')
  const file = path.join(TEMP_DIR, `sa-tts-${Date.now()}.mp3`)
  fs.writeFileSync(file, buffer)
  return file
}

/** Stiker/gambar yang dibalas VN itu animasi (multi-frame) atau diam? */
async function cekAnimasi(filePath, type) {
  if (type !== 'sticker') return type === 'video'
  try {
    const meta = await sharp(filePath, { animated: true }).metadata()
    return (meta.pages || 1) > 1
  } catch {
    return false
  }
}

// WhatsApp nolak sticker animasi yang kegedean (upload-nya balikin HTTP 413).
// Batas amannya ~500KB. Kalau kena, coba lagi dari kualitas/ukuran/fps yang
// diturunin, dan kalau masih kebesaran juga baru durasinya dipotong lebih pendek.
const BATAS_STIKER_ANIMASI = 500 * 1024

const TANGGA_KUALITAS = [
  { size: 512, quality: 70, fps: 15 },
  { size: 450, quality: 55, fps: 12 },
  { size: 380, quality: 40, fps: 10 },
  { size: 300, quality: 25, fps: 8 }
]

async function buatStikerWebp({ visualPath, animated, seconds, sampah }) {
  const durasiDicoba = [...new Set([seconds, 7, 5, 4, 3].filter((d) => d <= seconds))]

  let terakhir = null
  for (const durasi of durasiDicoba) {
    for (const tingkat of TANGGA_KUALITAS) {
      const outPath = animated
        ? await videoToAnimatedWebp(visualPath, {
            maxDuration: durasi,
            size: tingkat.size,
            quality: tingkat.quality,
            fps: tingkat.fps
          })
        : await imageToAnimatedWebp(visualPath, {
            seconds: durasi,
            size: tingkat.size,
            quality: tingkat.quality,
            fps: Math.min(tingkat.fps, 4)
          })
      sampah.push(outPath)

      const buffer = addStickerMeta(fs.readFileSync(outPath))
      terakhir = { buffer, durasi, size: tingkat.size }
      if (buffer.length <= BATAS_STIKER_ANIMASI) return terakhir
    }
  }
  return terakhir // udah dicoba abis-abisan, pakai yang terkecil biar jelas dari WA
}

/** Field hasil upload zapo-js -> field media di proto. */
function fieldMedia(up, mimetype) {
  return {
    url: up.url,
    directPath: up.directPath,
    mediaKey: up.mediaKey,
    fileSha256: up.fileSha256,
    fileEncSha256: up.fileEncSha256,
    fileLength: up.fileLength,
    mediaKeyTimestamp: up.mediaKeyTimestamp,
    mimetype,
    ...(up.streamingSidecar ? { streamingSidecar: up.streamingSidecar } : {})
  }
}

export async function handler(client, { to, event, args, prefix }) {
  const cmd = `${prefix}sa`
  const text = args.join(' ').trim()
  const sender = event.key.participant ?? event.key.remoteJid

  if (text.toLowerCase() === 'batal') {
    const ada = getPilihan(to, sender)
    hapusPilihan(to, sender)
    await client.message.send(to, ada ? '✅ Pilihan .sa dibatalkan.' : 'Tidak ada pilihan .sa yang tersimpan.')
    return { ok: true }
  }

  if (typeof client.message?.upload !== 'function') {
    await client.message.send(to, '❌ Fitur ini butuh zapo-js dengan client.message.upload (upload media manual).')
    return { ok: false }
  }

  const own = classify(event.message)
  const ctx = getContextInfo(event.message)
  const dibalas = ctx?.quotedMessage ? classify(ctx.quotedMessage) : null

  const plan = rencana({ own, dibalas, text, to, sender, cmd })
  if (plan.help) {
    await client.message.send(to, plan.help)
    return { ok: true }
  }

  const sampah = []
  try {
    const visualPath = await unduh(client, plan.visual, 'visual')
    sampah.push(visualPath)

    let audioPath
    if (plan.audioFrom.kind === 'self') {
      audioPath = visualPath // suara video itu sendiri
    } else if (plan.audioFrom.kind === 'tts') {
      audioPath = await suaraDariTeks(plan.audioFrom.text)
      sampah.push(audioPath)
    } else {
      audioPath = await unduh(client, plan.audioFrom.media, 'audio')
      sampah.push(audioPath)
    }

    const durasiAsli = await probeDuration(audioPath)
    const audioSeconds = Math.max(1, Math.round(Math.min(durasiAsli || DURASI_MAKS, DURASI_MAKS)))

    let opusPath = await audioToOpusOgg(audioPath, { seconds: audioSeconds }).catch((err) => {
      if (plan.audioFrom.kind === 'self') {
        throw new Error(
          `Video ini gak punya suara.\nTambahkan teks, mis. *${cmd} halo semua*, atau kirim videonya sambil membalas VN.`
        )
      }
      throw err
    })
    sampah.push(opusPath)

    const animated = await cekAnimasi(visualPath, plan.visual.type)
    const hasilSticker = await buatStikerWebp({ visualPath, animated, seconds: audioSeconds, sampah })

    // Kalau sticker-nya kepaksa dipotong lebih pendek buat muat di bawah 500KB,
    // audio-nya ikut dipotong juga biar panjangnya tetep nyambung.
    let audioSecondsFinal = audioSeconds
    if (hasilSticker.durasi < audioSeconds) {
      opusPath = await audioToOpusOgg(audioPath, { seconds: hasilSticker.durasi })
      sampah.push(opusPath)
      audioSecondsFinal = hasilSticker.durasi
    }

    const upSticker = await client.message.upload(hasilSticker.buffer, { type: 'sticker', mimetype: 'image/webp' })
    const upAudio = await client.message.upload(fs.readFileSync(opusPath), {
      type: 'audio',
      mimetype: MIME_AUDIO_STIKER
    })

    const stickerMessage = {
      ...fieldMedia(upSticker, 'image/webp'),
      width: hasilSticker.size,
      height: hasilSticker.size,
      isAnimated: true,
      audioMessage: {
        ...fieldMedia(upAudio, MIME_AUDIO_STIKER),
        seconds: audioSecondsFinal,
        ptt: false
      }
    }

    await client.message.send(to, { stickerMessage })

    hapusPilihan(to, sender)
    return { ok: true }
  } catch (err) {
    console.error('[sa] gagal:', err.message)
    await client.message.send(to, `❌ Gagal membuat sticker audio.\n\n${err.message}`)
    return { ok: false }
  } finally {
    for (const f of sampah) {
      try { fs.unlinkSync(f) } catch {}
    }
  }
}
