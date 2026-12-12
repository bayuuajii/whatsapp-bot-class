const fs = require('fs');
const path = require('path');
const P = require('pino');
const qrcode = require('qrcode-terminal');
const dayjs = require('dayjs');
const customParseFormat = require('dayjs/plugin/customParseFormat');
const utc = require('dayjs/plugin/utc');
const timezone = require('dayjs/plugin/timezone');
require('dayjs/locale/id');

const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  Browsers
} = require('@whiskeysockets/baileys');

dayjs.extend(customParseFormat);
dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.locale('id');

const TZ = 'Asia/Jakarta';
const CONFIG = require('./config');

const OWNER_NUMBER = '6287888746399'; 
const OWNER_JID = `${OWNER_NUMBER}@s.whatsapp.net`;

const DATA_DIR = path.join(__dirname, 'data');
const TASKS_FILE = path.join(DATA_DIR, 'tasks.json');
const REMINDER_FILE = path.join(DATA_DIR, 'reminders.json');

let sock = null;
let tasks = [];
let reminders = {};

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function saveJson(file, data) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}
function ensureData() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(TASKS_FILE)) saveJson(TASKS_FILE, []);
  if (!fs.existsSync(REMINDER_FILE)) saveJson(REMINDER_FILE, {});
  tasks = readJson(TASKS_FILE, []);
  reminders = readJson(REMINDER_FILE, {});
}
function formatDeadline(iso) {
  return `${dayjs(iso).tz(TZ).format('dddd, D MMMM YYYY HH:mm')} WIB`;
}

function menuText() {
  return `*MENU BOT KELAS*
/menu - Lihat daftar perintah bot
/jadwal - Lihat jadwal kuliah hari ini
/jadwallengkap - Lihat semua jadwal kuliah
/infotugas - Lihat daftar tugas & info aktif
/addtugas - Tambah tugas matkul (contoh: /addtugas 1_writing_30-11-2026_20:00)
/pengingat - Tambah info umum (contoh: /pengingat bayar_ukt_10-12-2026_20:00)
/hapustugas - Hapus tugas (/hapustugas 1 atau /hapustugas all)
/absen - Lihat daftar absen kelas

*Info Otomatis:* Pengingat grup otomatis aktif tiap Senin, Rabu, Kamis, Jumat jam 12:01 WIB.`;
}

function jadwalText() {
  const now = dayjs().tz(TZ);
  const hari = now.format('dddd');
  const list = CONFIG.schedule[hari] || [];

  let out = `*JADWAL KULIAH HARI INI*\n_${now.format('dddd, D MMMM YYYY')}_\n\n`;

  if (!list.length) return `${out}Tidak ada jadwal kuliah hari ini.`;

  list.forEach((mk) => {
    out += `[Matkul ${mk.id}] *${mk.name}*\n`;
    out += `   ${mk.start} - ${mk.end} WIB\n`;
    out += `   ${mk.dosen} (Ruang ${mk.ruang})\n`;
    out += '-\n';
  });
  return out.replace(/-\n$/, '').trim();
}

function jadwalLengkapText() {
  let out = `*JADWAL KULIAH LENGKAP*\n\n`;
  const days = ['Senin', 'Rabu', 'Kamis', 'Jumat'];
  
  days.forEach(day => {
    out += `*${day.toUpperCase()}*\n`;
    CONFIG.schedule[day].forEach((mk) => {
      out += `[Matkul ${mk.id}] *${mk.name}*\n`;
      out += `   ${mk.start} - ${mk.end} WIB | ${mk.dosen}\n`;
    });
    out += '\n';
  });
  return out.trim();
}

function infoTugasText() {
  const now = dayjs().tz(TZ);
  let out = `*DAFTAR TUGAS & INFO AKTIF*\n_${now.format('HH:mm:ss dddd, D MMMM YYYY')} WIB_\n\n`;

  if (!tasks.length) return `${out}Belum ada tugas atau info.`;

  tasks.forEach((t, i) => {
    const deadline = dayjs(t.deadline).tz(TZ);
    const telat = deadline.isBefore(now) ? ' [TERLAMBAT]' : '';
    
    if (t.courseId === 'GENERAL') {
      out += `${i + 1}. *[INFO UMUM]*${telat}\n`;
    } else {
      const matkulName = CONFIG.subjects[t.courseId] || `MATKUL ${t.courseId}`;
      out += `${i + 1}. *[Matkul ${t.courseId}] ${matkulName}*${telat}\n`;
    }
    
    out += `📝 ${t.taskDesc}\n`; 
    out += `⏰ deadline: ${formatDeadline(t.deadline)}\n`;
    if (i < tasks.length - 1) out += '\n';
  });
  return out.trim();
}

function absenText() {
  let out = `*DAFTAR ABSEN KELAS*\n_${CONFIG.absen.length} mahasiswa_\n\n`;
  CONFIG.absen.forEach((a, i) => {
    out += `${i + 1}. *${a.nama}*\n   ${a.nim}\n`;
  });
  return out.trim();
}

function parseAddArgs(args) {
  const match = args.match(/^(\d+)_(.+)_(\d{2}-\d{2}-\d{4})_(\d{2}:\d{2})$/);
  if (!match) return null;

  const courseId = match[1];
  const taskDesc = match[2].replace(/_/g, ' ').trim();
  const deadline = dayjs.tz(`${match[3]} ${match[4]}`, 'DD-MM-YYYY HH:mm', TZ);

  if (!deadline.isValid()) return null;
  return { courseId, taskDesc, deadline };
}

function parsePengingatArgs(args) {
  const match = args.match(/^(.+)_(\d{2}-\d{2}-\d{4})_(\d{2}:\d{2})$/);
  if (!match) return null;

  const taskDesc = match[1].replace(/_/g, ' ').trim();
  const deadline = dayjs.tz(`${match[2]} ${match[3]}`, 'DD-MM-YYYY HH:mm', TZ);

  if (!deadline.isValid()) return null;
  return { taskDesc, deadline };
}

async function handleMessage(m) {
  try {
    const jid = m.key.remoteJid;
    if (!jid || !jid.endsWith('@g.us')) return;
    if (!CONFIG.groupIds.includes(jid)) return;
    if (m.key.fromMe) return;

    const msg = m.message || {};
    const text = msg.conversation || msg.extendedTextMessage?.text || msg.imageMessage?.caption || '';
    const trimmed = text.trim();
    if (!trimmed.startsWith('/')) return;

    const firstSpace = trimmed.search(/\s/);
    const cmd = (firstSpace === -1 ? trimmed : trimmed.slice(0, firstSpace)).toLowerCase();
    const args = firstSpace === -1 ? '' : trimmed.slice(firstSpace + 1).trim();

    if (cmd === '/menu') return await sock.sendMessage(jid, { text: menuText() });
    if (cmd === '/jadwal') return await sock.sendMessage(jid, { text: jadwalText() });
    if (cmd === '/jadwallengkap') return await sock.sendMessage(jid, { text: jadwalLengkapText() });
    if (cmd === '/infotugas') return await sock.sendMessage(jid, { text: infoTugasText() });
    if (cmd === '/absen') return await sock.sendMessage(jid, { text: absenText() });

    if (cmd === '/addtugas') {
      const parsed = parseAddArgs(args);
      if (!parsed) {
        return await sock.sendMessage(jid, { 
          text: `*FORMAT SALAH* ❌\n\nGunakan format:\n/addtugas [NomorMatkul]_[InfoTugas]_[DD-MM-YYYY]_[HH:mm]\n\n*Contoh Benar:*\n/addtugas 1_praktek_array_30-11-2026_20:00\n\n*Keterangan:*\n• *NomorMatkul*: Angka 1-8 (Lihat daftar di /jadwallengkap)\n• *InfoTugas*: Pakai garis bawah (_) jika lebih dari 1 kata, jangan pakai spasi.\n• *DD-MM-YYYY*: Tanggal deadline.\n• *HH:mm*: Jam deadline.` 
        });
      }

      tasks.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        courseId: parsed.courseId,
        taskDesc: parsed.taskDesc,
        deadline: parsed.deadline.toISOString(),
        createdAt: new Date().toISOString()
      });
      saveJson(TASKS_FILE, tasks);

      const matkulName = CONFIG.subjects[parsed.courseId] || `MATKUL ${parsed.courseId}`;
      return await sock.sendMessage(jid, {
        text: `*Tugas ditambahkan:*\n${tasks.length}. *[Matkul ${parsed.courseId}] ${matkulName}*\n📝 ${parsed.taskDesc}\n⏰ deadline: ${formatDeadline(parsed.deadline.toISOString())}`
      });
    }

    if (cmd === '/pengingat') {
      const parsed = parsePengingatArgs(args);
      if (!parsed) {
        return await sock.sendMessage(jid, { 
          text: `*FORMAT SALAH* ❌\n\nGunakan format:\n/pengingat [InfoPengingat]_[DD-MM-YYYY]_[HH:mm]\n\n*Contoh Benar:*\n/pengingat bayar_ukt_10-12-2026_20:00` 
        });
      }

      tasks.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        courseId: 'GENERAL',
        taskDesc: parsed.taskDesc,
        deadline: parsed.deadline.toISOString(),
        createdAt: new Date().toISOString()
      });
      saveJson(TASKS_FILE, tasks);

      return await sock.sendMessage(jid, {
        text: `*Info Umum ditambahkan:*\n${tasks.length}. *[INFO UMUM]*\n📝 ${parsed.taskDesc}\n⏰ deadline: ${formatDeadline(parsed.deadline.toISOString())}`
      });
    }

    if (cmd === '/hapustugas') {
      if (!args) return await sock.sendMessage(jid, { text: `Format: /hapustugas 1\nAtau: /hapustugas all` });

      if (args.toLowerCase() === 'all') {
        const jumlah = tasks.length;
        tasks = [];
        saveJson(TASKS_FILE, tasks);
        return await sock.sendMessage(jid, { text: `*Semua tugas & info dihapus.*\nTotal: ${jumlah} data` });
      }

      const nomor = Number(args);
      if (!Number.isInteger(nomor) || nomor < 1 || nomor > tasks.length) {
        return await sock.sendMessage(jid, { text: `Nomor tidak valid.\nGunakan /infotugas.` });
      }

      const removed = tasks.splice(nomor - 1, 1)[0];
      saveJson(TASKS_FILE, tasks);
      
      const label = removed.courseId === 'GENERAL' ? '*[INFO UMUM]*' : `*[Matkul ${removed.courseId}] ${CONFIG.subjects[removed.courseId] || 'MATKUL'}*`;
      return await sock.sendMessage(jid, {
        text: `*Data dihapus:*\n${nomor}. ${label}\n📝 ${removed.taskDesc}\n\nSisa data: ${tasks.length}`
      });
    }
  } catch (err) {
    console.error('handleMessage error:', err);
  }
}

async function cekPengingat() {
  if (!sock) return;
  const now = dayjs().tz(TZ);
  const hari = now.format('dddd');
  const today = now.format('YYYY-MM-DD');
  const timeString = now.format('HH:mm');

  // ==========================================
  // AUTO-CLEANUP & PENGINGAT DEADLINE 6 JAM
  // ==========================================
  let updatedTasks = [];
  let tasksChanged = false;

  for (const task of tasks) {
    const deadline = dayjs(task.deadline).tz(TZ);
    const diffMs = deadline.diff(now);
    const sixHoursMs = 6 * 60 * 60 * 1000;

    // Auto Cleanup: Hapus jika waktu sudah lewat 1 detik pun
    if (diffMs <= 0) {
      tasksChanged = true;
      continue; // Data ini tidak dimasukkan ke updatedTasks (artinya dihapus)
    }

    updatedTasks.push(task);

    // Pengingat 6 jam sebelum deadline
    if (diffMs > 0 && diffMs <= sixHoursMs) {
      const taskKey = `deadline:${task.id}`;
      
      if (!reminders[taskKey]) {
        let text = `@semua\n_${now.format('HH:mm:ss dddd, D MMMM YYYY')} WIB_\n*PENGINGAT DEADLINE*\n\n`;
        
        if (task.courseId === 'GENERAL') {
          text += `*[INFO UMUM]*\n`;
        } else {
          text += `[Matkul ${task.courseId}] *${CONFIG.subjects[task.courseId] || 'MATKUL'}*\n`;
        }
        
        text += `📝 ${task.taskDesc}\n`;
        text += `⏰ Deadline: ${formatDeadline(task.deadline)}`;

        for (const groupId of CONFIG.groupIds) {
          try { 
            const groupMetadata = await sock.groupMetadata(groupId);
            const participants = groupMetadata.participants.map(p => p.id);
            await sock.sendMessage(groupId, { text: text, mentions: participants }); 
          } catch (err) {
            console.error(`Gagal kirim pengingat deadline ke ${groupId}:`, err);
          }
        }
        
        reminders[taskKey] = true;
        saveJson(REMINDER_FILE, reminders);
      }
    }
  }

  // Simpan perubahan jika ada tugas yang dihapus otomatis
  if (tasksChanged) {
    tasks = updatedTasks;
    saveJson(TASKS_FILE, tasks);
  }

  // ==========================================
  // PENGINGAT HARIAN (Jam 12:01)
  // ==========================================
  const dailyKey = `harian:${today}`;
  if (timeString === '12:01' && !reminders[dailyKey]) {
    const list = CONFIG.schedule[hari] || [];
    let tugasHariIni = [];

    for (const task of tasks) {
      const deadline = dayjs(task.deadline).tz(TZ);
      if (deadline.format('YYYY-MM-DD') === today) {
        tugasHariIni.push(task);
      }
    }

    // HANYA kirim jika hari ini ada jadwal kuliah ATAU ada tugas/info hari ini
    if (list.length > 0 || tugasHariIni.length > 0) {
      let text = `@semua\n_${now.format('HH:mm:ss dddd, D MMMM YYYY')} WIB_\n*PENGINGAT OTOMATIS*\n\n`;
      
      // 1. Jadwal
      if (list.length === 0) {
        text += `*Jadwal Kuliah:*\n-\n`;
      } else {
        text += `*Jadwal Kuliah:*\n`;
        list.forEach((mk, i) => {
          text += `${i + 1}. [Matkul ${mk.id}] *${mk.name}*\n   ${mk.start} - ${mk.end} WIB | ${mk.dosen}\n`;
        });
      }

      // 2. Tugas Hari Ini
      text += `\n*Daftar Tugas & Info Hari Ini:*\n`;
      if (tugasHariIni.length === 0) {
        text += `-\n`;
      } else {
        tugasHariIni.forEach((task) => {
          const deadline = dayjs(task.deadline).tz(TZ);
          if (task.courseId === 'GENERAL') {
            text += `- *[INFO UMUM]*\n  📝 ${task.taskDesc} (Deadline: ${deadline.format('HH:mm')} WIB)\n`;
          } else {
            text += `- [Matkul ${task.courseId}] *${CONFIG.subjects[task.courseId] || 'MATKUL'}*\n  📝 ${task.taskDesc} (Deadline: ${deadline.format('HH:mm')} WIB)\n`;
          }
        });
      }

      for (const groupId of CONFIG.groupIds) {
        try { 
          const groupMetadata = await sock.groupMetadata(groupId);
          const participants = groupMetadata.participants.map(p => p.id);
          await sock.sendMessage(groupId, { text: text, mentions: participants }); 
        } catch (err) {
          console.error(`Gagal kirim pengingat harian ke ${groupId}:`, err);
        }
      }
    }
    
    // Tandai udah ngecek hari ini biar gak dobel
    reminders[dailyKey] = true;
    saveJson(REMINDER_FILE, reminders);
  }
}

setInterval(() => { cekPengingat().catch(() => {}); }, 30 * 1000);

async function start() {
  ensureData();
  const { state, saveCreds } = await useMultiFileAuthState(path.join(__dirname, 'auth'));
  const { version } = await fetchLatestBaileysVersion();

  sock = makeWASocket({
    version,
    auth: state,
    logger: P({ level: 'silent' }),
    browser: Browsers.ubuntu('Chrome'),
    syncFullHistory: false,
    markOnlineOnConnect: false
  });

  sock.ev.on('creds.update', saveCreds);
  
  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;
    if (qr) qrcode.generate(qr, { small: true });
    
    if (connection === 'open') {
      console.log('Bot WhatsApp connected.');
      const timeNow = dayjs().tz(TZ).format('HH:mm:ss, DD MMMM YYYY');
      try {
        await sock.sendMessage(OWNER_JID, { 
          text: `🤖 *STATUS BOT KELAS*\n\nBot berhasil dinyalakan kembali / selesai restart.\n🕒 Waktu: *${timeNow} WIB*\n✅ Status: *Online & Siaga*` 
        });
      } catch (err) {
        console.log('Gagal kirim laporan ke owner:', err.message);
      }
    }
    
    if (connection === 'close') {
      const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
      if (shouldReconnect) setTimeout(() => start().catch(() => {}), 3000);
      else process.exit(1);
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const m of messages) await handleMessage(m);
  });
}

start().catch(() => process.exit(1));
