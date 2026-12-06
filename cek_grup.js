const { default: makeWASocket, useMultiFileAuthState, fetchLatestBaileysVersion } = require('@whiskeysockets/baileys');
const P = require('pino');

async function cekGrup() {
  const { state, saveCreds } = await useMultiFileAuthState('auth');
  const { version } = await fetchLatestBaileysVersion();
  
  const sock = makeWASocket({
    version,
    auth: state,
    logger: P({ level: 'silent' }),
    syncFullHistory: false
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (update) => {
    const { connection } = update;
    if (connection === 'open') {
      console.log('\nTerhubung ke WhatsApp. Mencari nama grup...\n');
      const groups = [
        '120363414542945164@g.us',
        '120363410320553031@g.us',
        '120363411814270066@g.us'
      ];

      for (const id of groups) {
        try {
          const metadata = await sock.groupMetadata(id);
          console.log(`[VALID] ID: ${id}`);
          console.log(`Nama Grup: ${metadata.subject}\n`);
        } catch (err) {
          console.log(`[ERROR / SALAH] ID: ${id}`);
          console.log(`Pesan: Bot tidak ada di grup ini atau ID tidak valid.\n`);
        }
      }
      process.exit(0); // Keluar otomatis setelah selesai
    }
  });
}

cekGrup();
