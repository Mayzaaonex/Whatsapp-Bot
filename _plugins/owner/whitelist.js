import { normalizeOwnerInput } from '../../system/config.js'

export const meta = {
  name: 'whitelist',
  alias: ['wl'],
  category: 'owner',
  ownerOnly: true
}

// Simpan nomornya di .DATABASE/whitelist.json (lewat config.whitelist).
// Pemakaian: .whitelist add 6281234567890 | .whitelist del 6281234567890 | .whitelist list
export async function handler(client, { to, args, config, saveConfig }) {
  if (!Array.isArray(config.whitelist)) config.whitelist = []

  const sub = (args[0] || '').toLowerCase()
  const target = args[1] ? normalizeOwnerInput(args[1]) : null

  if (sub === 'list' || !sub) {
    if (!config.whitelist.length) {
      await client.message.send(to, 'Whitelist masih kosong.')
      return { ok: true }
    }
    await client.message.send(to, `*Whitelist:*\n${config.whitelist.map((n) => `• ${n}`).join('\n')}`)
    return { ok: true }
  }

  if ((sub === 'add' || sub === 'del' || sub === 'remove') && !target) {
    await client.message.send(to, `Contoh: *.whitelist ${sub} 6281234567890*`)
    return { ok: false }
  }

  if (sub === 'add') {
    if (config.whitelist.includes(target)) {
      await client.message.send(to, 'Nomor itu udah ada di whitelist.')
      return { ok: false }
    }
    config.whitelist.push(target)
  } else if (sub === 'del' || sub === 'remove') {
    if (!config.whitelist.includes(target)) {
      await client.message.send(to, 'Nomor itu gak ada di whitelist.')
      return { ok: false }
    }
    config.whitelist = config.whitelist.filter((n) => n !== target)
  } else {
    await client.message.send(to, 'Pilihan: *.whitelist add/del/list <nomor>*')
    return { ok: false }
  }

  const saved = saveConfig(config)
  if (!saved) {
    await client.message.send(to, '❌ Gagal simpan whitelist.')
    return { ok: false }
  }

  await client.message.send(to, `✅ Whitelist di-update: *${target}*`)
  return { ok: true }
}
