const { default: makeWASocket, useMultiFileAuthState, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');
const P = require('pino');

async function testTag() {
  const { state } = await useMultiFileAuthState('auth');
  const { version } = await fetchLatestBaileysVersion();
  
  const sock = makeWASocket({ version, auth: state, logger: P({ level: 'silent' }) });

  sock.ev.on('connection.update', async (update) => {
    if (update.connection === 'open') {
      const groupId = '120363410320553031@g.us'; // ID Grup Kelas lu
      const meta = await sock.groupMetadata(groupId);
      const participants = meta.participants.map(p => p.id);

      await sock.sendMessage(groupId, {
        text: `@semua\n_Test Tag Otomatis_\n\nKalo HP lu bunyi/notif, berarti tag @semua BERHASIL!`,
        mentions: participants // Ini yang bikin beneran nge-tag
      });
      
      console.log('Pesan test tag terkirim ke grup!');
      setTimeout(() => process.exit(0), 3000);
    }
  });
}
testTag();
