import fs from 'node:fs'
import path from 'node:path'

// ============================================================
// === LOKASI FILE ===
// ============================================================
// config.json      -> cuma setting "tampilan" bot (prefix, sticker pack/author)
// .DATABASE/*.json -> data "isi" bot (owner, grup, whitelist, dst)
// Dipisah biar foldernya rapi & gampang di-backup/restore cuma data pentingnya aja.
const CONFIG_PATH = './config.json'
const DB_DIR = './.DATABASE'
const OWNER_PATH = path.join(DB_DIR, 'owner.json')
const GROUP_PATH = path.join(DB_DIR, 'group.json')
const WHITELIST_PATH = path.join(DB_DIR, 'whitelist.json')

const DEFAULT_CONFIG = {
  owner: [],
  prefix: '.',
  sticker: {
    pack: 'Bot Sticker',
    author: '@bot'
  },
  selfGroups: [],
  antilink: {},
  muted: {},
  whitelist: []
}

function ensureDbDir() {
  if (!fs.existsSync(DB_DIR)) {
    fs.mkdirSync(DB_DIR, { recursive: true })
  }
}

function readJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback
    const raw = fs.readFileSync(filePath, 'utf8')
    if (!raw.trim()) return fallback
    return JSON.parse(raw)
  } catch (err) {
    console.error(`[config] gagal baca ${filePath}, pakai default:`, err.message)
    return fallback
  }
}

function writeJson(filePath, data) {
  try {
    ensureDbDir()
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2))
    return true
  } catch (err) {
    console.error(`[config] gagal simpan ${filePath}:`, err.message)
    return false
  }
}

/**
 * Migrasi otomatis: kalau .DATABASE/*.json belum ada tapi config.json lama
 * masih nyimpen owner/selfGroups/antilink/muted, pindahin ke .DATABASE sekali
 * aja. Setelah ini config.json cuma nyisain prefix & sticker.
 */
function migrateLegacyConfigIfNeeded(legacyConfig) {
  ensureDbDir()

  if (!fs.existsSync(OWNER_PATH)) {
    writeJson(OWNER_PATH, {
      owner: Array.isArray(legacyConfig.owner) ? legacyConfig.owner : []
    })
  }

  if (!fs.existsSync(GROUP_PATH)) {
    writeJson(GROUP_PATH, {
      selfGroups: Array.isArray(legacyConfig.selfGroups) ? legacyConfig.selfGroups : [],
      antilink: (legacyConfig.antilink && typeof legacyConfig.antilink === 'object') ? legacyConfig.antilink : {},
      muted: (legacyConfig.muted && typeof legacyConfig.muted === 'object') ? legacyConfig.muted : {}
    })
  }

  if (!fs.existsSync(WHITELIST_PATH)) {
    writeJson(WHITELIST_PATH, { whitelist: [] })
  }

  // Bersihin config.json biar cuma nyisain prefix & sticker (ndak dobel sama .DATABASE)
  writeJson(CONFIG_PATH, {
    prefix: legacyConfig.prefix ?? DEFAULT_CONFIG.prefix,
    sticker: {
      pack: legacyConfig.sticker?.pack ?? DEFAULT_CONFIG.sticker.pack,
      author: legacyConfig.sticker?.author ?? DEFAULT_CONFIG.sticker.author
    }
  })
}

/**
 * Load semua config (gabungan config.json + .DATABASE/*.json) jadi satu
 * object, biar plugin yang udah ada (pakai config.owner, config.selfGroups,
 * config.antilink, dst) ndak perlu diubah sama sekali.
 */
export function loadConfig() {
  const rawLegacy = readJson(CONFIG_PATH, null)

  // Kalau config.json lawas masih nyimpen owner/selfGroups/antilink/muted,
  // atau .DATABASE belum pernah dibikin, migrasi dulu sekali.
  const needsMigration =
    !fs.existsSync(OWNER_PATH) ||
    !fs.existsSync(GROUP_PATH) ||
    !fs.existsSync(WHITELIST_PATH) ||
    (rawLegacy && (
      Array.isArray(rawLegacy.owner) ||
      Array.isArray(rawLegacy.selfGroups) ||
      rawLegacy.antilink ||
      rawLegacy.muted
    ))

  if (needsMigration) {
    migrateLegacyConfigIfNeeded(rawLegacy || DEFAULT_CONFIG)
  }

  const base = readJson(CONFIG_PATH, DEFAULT_CONFIG)
  const ownerData = readJson(OWNER_PATH, { owner: [] })
  const groupData = readJson(GROUP_PATH, { selfGroups: [], antilink: {}, muted: {} })
  const whitelistData = readJson(WHITELIST_PATH, { whitelist: [] })

  return {
    owner: Array.isArray(ownerData.owner) ? ownerData.owner : [],
    prefix: typeof base.prefix === 'string' && base.prefix.length > 0
      ? base.prefix
      : '.',
    sticker: {
      pack: base.sticker?.pack ?? DEFAULT_CONFIG.sticker.pack,
      author: base.sticker?.author ?? DEFAULT_CONFIG.sticker.author
    },
    selfGroups: Array.isArray(groupData.selfGroups) ? groupData.selfGroups : [],
    antilink: (groupData.antilink && typeof groupData.antilink === 'object') ? groupData.antilink : {},
    muted: (groupData.muted && typeof groupData.muted === 'object') ? groupData.muted : {},
    whitelist: Array.isArray(whitelistData.whitelist) ? whitelistData.whitelist : []
  }
}

/**
 * Simpan config — otomatis kepecah balik ke config.json (prefix/sticker)
 * dan .DATABASE/*.json (owner/group/whitelist).
 */
export function saveConfig(config) {
  const okBase = writeJson(CONFIG_PATH, {
    prefix: config.prefix ?? DEFAULT_CONFIG.prefix,
    sticker: {
      pack: config.sticker?.pack ?? DEFAULT_CONFIG.sticker.pack,
      author: config.sticker?.author ?? DEFAULT_CONFIG.sticker.author
    }
  })

  const okOwner = writeJson(OWNER_PATH, {
    owner: Array.isArray(config.owner) ? config.owner : []
  })

  const okGroup = writeJson(GROUP_PATH, {
    selfGroups: Array.isArray(config.selfGroups) ? config.selfGroups : [],
    antilink: (config.antilink && typeof config.antilink === 'object') ? config.antilink : {},
    muted: (config.muted && typeof config.muted === 'object') ? config.muted : {}
  })

  const okWhitelist = writeJson(WHITELIST_PATH, {
    whitelist: Array.isArray(config.whitelist) ? config.whitelist : []
  })

  return okBase && okOwner && okGroup && okWhitelist
}

function normalizeNumber(n) {
  if (!n) return ''
  let s = String(n).replace(/[^0-9]/g, '')
  if (s.startsWith('0')) s = '62' + s.slice(1)
  return s
}

export function isOwner(config, senderNumber) {
  if (!senderNumber || !config.owner?.length) return false
  const target = normalizeNumber(senderNumber)
  return config.owner.some((o) => normalizeNumber(o) === target)
}

export function isWhitelisted(config, senderNumber) {
  if (!senderNumber || !config.whitelist?.length) return false
  const target = normalizeNumber(senderNumber)
  return config.whitelist.some((o) => normalizeNumber(o) === target)
}

export function normalizeOwnerInput(n) {
  return normalizeNumber(n)
}
